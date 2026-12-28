import test from "node:test";
import assert from "node:assert/strict";
import {collectFreeBoard} from "./free-board.js";
import {publishPicks} from "./prop-research-feed.js";
const slot=Date.parse("2026-12-21T17:00Z"),now=slot+5000,iso=d=>new Date(now+d).toISOString();
const sport="football_nfl",second="hockey_nhl",player="Fixture Player",id="p1",event="game";
const quote={sport,league:"NFL",eventId:event,playerId:id,player,market:"Receptions",period:"Full game",
  eventStart:iso(3600000),observedAt:iso(-1000),tier:"standard",side:"MORE",line:2.5,books:2,consensus:{n:2},
  reference:.63,quoteExpiry:now+50000};
const log={sport_key:sport,player_id:id,player_name:player,games:Array.from({length:12},(_,i)=>({
  event_id:"past"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"KC",status:"final",season_type:"regular",
  stats:{receptions:i<8?4:1}}))};
const lineup={games:[{event_id:event,commence_time:quote.eventStart,teams:[{team_abbr:"KC",updated_at:iso(-1000),
  status:"confirmed",players:[{player_id:id,player_name:player,status:"confirmed",role:"active"}]}]}]};
const odds=[{id:event,sport_key:sport,commence_time:quote.eventStart,home_team:"Kansas City Chiefs",away_team:"Denver Broncos",
  bookmakers:["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[{key:"player_receptions",
    last_update:iso(-1000),outcomes:["Over","Under"].map(name=>({description:player,player_id:id,point:2.5,
      price:name==="Over"?-180:155,book_outcome_id:name,dfs_odds_type:"standard",name}))}]}))}];
function setup(mode,headroom,reserved=true) {
 const mem=new Map(),db=new Map(),calls=[];
 db.put=db.set;db.transaction=async fn=>fn(db);
 if(reserved)db.set("coverageReads",{day:"2026-12-21",slot,count:1});
 const prior={...quote,...(mode==="roster"?{history:{games:12},rosterIssue:"lineup_expected",blockers:["availability_unverified"]}:
  {confirmedUntil:now+50000,blockers:["history_unverified"]})};
 mem.set("free-board/v1",{checkedAt:iso(-900000),slot:slot-900000,rotation:[sport,second],
    offers:[prior,{...quote,sport:second,league:"NHL",eventId:"nhl",eventStart:iso(3*3600000)}]});
 mem.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(0),reports:{nfl:{status:"ok",records:[]}}});
 if(mode==="roster")mem.set("free-history/v1",[[JSON.stringify([sport,event,id,"fixtureplayer"]),{time:now-1000,log}]]);
 else mem.set("free-roster/v1/"+sport,lineup);
 const headers=headroom?{"X-Daily-Limit":"1000","X-Daily-Remaining":"100"}:{};
 return {mem,db,calls,env:{PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{
  get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}},fetch:async url=>{
    const path=new URL(url).pathname;calls.push(path);
    if(path===`/v1/sports/${sport}/odds`)return Response.json(odds,{headers});
    if(path===`/v1/sports/${sport}/lineups`)return Response.json(lineup,{headers});
    if(path.includes("/players/"))return Response.json(log,{headers});
    return Response.json([],{headers});
 }};
}
test("near-start lineup evidence replaces reserved second odds read and uses cached history",async t=>{
 t.mock.timers.enable({apis:["Date"],now});const f=setup("roster",true);
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage");
 assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,`/v1/sports/${sport}/lineups`]);
 const board=f.mem.get("free-board/v1");
 assert.equal(board.historyStats.evidenceRefresh,"roster");
 assert.ok(board.offers.some(o=>o.player===player&&o.confirmedUntil>now&&o.history?.games===12));
 assert.equal(f.db.get("sgo:additional").count,1);
});
test("missing history gets the reserved second slot when current participation is already supported",async t=>{
 t.mock.timers.enable({apis:["Date"],now});const f=setup("history",true);
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage");
 assert.equal(f.calls.length,2);assert.ok(f.calls[1].includes("/players/Fixture%20Player/games"));
 assert.equal(f.mem.get("free-board/v1").historyStats.evidenceRefresh,"history");
 assert.ok(f.mem.get("free-board/v1").offers.some(o=>o.confirmedUntil>now&&o.history?.games===12));
});
test("no extra evidence call with absent reservation or unconfirmed free headroom",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 for(const [mode,headroom,reserved] of [["roster",false,true],["history",false,true],["roster",true,false],["history",true,false]]){
   const f=setup(mode,headroom,reserved);t.mock.method(globalThis,"fetch",f.fetch);
   await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage");
   assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`]);
 }
});

test("isolated sport collectors use only the reserved lineup request and return the evidence receipt",async t=>{
 t.mock.timers.enable({apis:["Date"],now});const f=setup("roster",true);
 t.mock.method(globalThis,"fetch",f.fetch);
 const routed=[];
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage",{collectSport:async input=>{
   routed.push(input);const local=new Map([["propLineResume",input.resumeAt]]);local.put=local.set;
   return collectFreeBoard(f.env,slot,()=>assert.fail(),local,null,{only:input.league,oddsOnly:input.oddsOnly,
     initialHeadroom:input.headroom,rosterRefresh:input.rosterRefresh});
 }});
 assert.equal(routed.length,1);assert.equal(routed[0].rosterRefresh,true);
 assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,`/v1/sports/${sport}/lineups`]);
 const board=f.mem.get("free-board/v1");
 assert.equal(board.historyStats.evidenceAttempted,true);
 assert.ok(board.offers.some(o=>o.confirmedUntil>now&&o.history?.games===12));
});
test("strong unconfirmed candidates may receive historical research but never availability clearance",async t=>{
 t.mock.timers.enable({apis:["Date"],now});const f=setup("history",true);
 const previous=f.mem.get("free-board/v1");
 delete previous.offers[0].confirmedUntil;
 f.mem.delete("free-roster/v1/"+sport);
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage");
 assert.equal(f.calls.length,2);assert.ok(f.calls[1].includes("/players/"));
 const board=f.mem.get("free-board/v1");
 assert.ok(board.offers.some(o=>o.history?.games===12&&!o.confirmedUntil));
 assert.equal(publishPicks({status:"current",...board},now).picks.length,0);
});

test("mixed targeted polls retain fresh research but revoke failed sport clearance",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=setup("history",true),prior=f.mem.get("free-board/v1");
 // The untouched NBA shard still has its own successful injury-poll receipt.
 f.mem.get("availability/live/v1/"+Math.floor(now/900000)).reports.nba={status:"ok",records:[]};
 prior.offers[0].history={games:12};
 const old=prior.offers[1];
 Object.assign(old,{score:.65,confirmedUntil:now+50000,clearance:"confirmed",expiresAt:now+50000});
 prior.offers.push({...old,eventId:"expired",observedAt:iso(-1800000)},
   {...old,eventId:"untouched",sport:"basketball_nba",league:"NBA"});
 const calls=[];
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage",{collectSport:async({league})=>{
   calls.push(league);
   if(league==="nhl")throw Error("shard unavailable");
   return {report:"no events",offers:[],candidates:[],headroom:true};
 }});
 assert.deepEqual(calls,["nfl","nhl"]);
 const board=f.mem.get("free-board/v1");
 assert.equal(board.reports.nhl,"collector failed");
 assert.deepEqual(board.offers.map(o=>o.eventId),["nhl","untouched"]);
 const [failed,other]=board.offers;
 assert.equal(failed.score,undefined);
 assert.equal(failed.confirmedUntil,undefined);
 assert.equal(failed.clearance,undefined);
 assert.ok(failed.blockers.includes("refresh_failed"));
 assert.equal(failed.observedAt,old.observedAt);
 assert.equal(other.score,.65);
 assert.equal(old.score,.65);
});

test("NFL reserved evidence alternates after an actual roster attempt, preserving history without granting participation",async t=>{
 t.mock.timers.enable({apis:["Date"],now});const f=setup("history",true);
 const previous=f.mem.get("free-board/v1");
 const missing=previous.offers[0];
 delete missing.confirmedUntil;
 f.mem.delete("free-roster/v1/"+sport);
 previous.offers.unshift({...missing,player:"Other Player",playerId:"p2",history:{games:12},rosterIssue:"game_not_listed",blockers:["availability_unverified"]});
 previous.focus=second;
 f.db.set("coverage:evidence",{[sport]:{kind:"roster",slot:slot-1800000}});
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage");
 const board=f.mem.get("free-board/v1");
 assert.equal(board.historyStats.evidenceRefresh,"history");
 assert.equal(board.historyStats.evidenceAttempted,true);
 assert.equal(f.calls.length,2);
 assert.match(f.calls[1],/\/players\//);
 assert.equal(f.db.get("coverage:evidence")[sport].kind,"history");
 assert.ok(board.offers.some(o=>o.player===player&&o.history?.games===12&&!o.confirmedUntil));
 assert.equal(publishPicks({status:"current",...board},now).picks.length,0);
});

test("NFL alternation requires an actual recent same-sport roster turn",async()=>{
 const {targetedEvidence}=await import("./free-board.js");
 const ready={...quote,history:{games:12},rosterIssue:"game_not_listed",blockers:["availability_unverified"]};
 const missing={...quote,playerId:"p2",player:"Other Player",blockers:["history_unverified"]};
 const prior={offers:[ready,missing],focus:second};
 assert.equal(targetedEvidence(prior,sport,slot,{[sport]:{kind:"roster",slot:slot-1800000}}),"history");
 for(const ledger of [{},{[second]:{kind:"roster",slot:slot-1800000}},
  {[sport]:{kind:"roster",slot:slot-3*3600000}},{[sport]:{kind:"roster",slot:slot+900000}},
  {[sport]:{kind:"history",slot:slot-1800000}}])
   assert.equal(targetedEvidence(prior,sport,slot,ledger),"roster");
 assert.equal(targetedEvidence({...prior,offers:[ready]},sport,slot,{[sport]:{kind:"roster",slot:slot-1800000}}),"roster");
});


test("a lone scheduled timeout revokes only the failed sport without renewing the board clock",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=setup("history",true,false),prior=f.mem.get("free-board/v1");
 Object.assign(prior.offers[0],{score:.68,confirmedUntil:now+50000,clearance:"Confirmed starter",clearanceEvidenceAt:now-1000,expiresAt:now+50000,blockers:[]});
 Object.assign(prior.offers[1],{score:.66,confirmedUntil:now+50000,expiresAt:now+50000});
 const calls=[];
 t.mock.method(globalThis,"fetch",()=>assert.fail("no additional provider requests"));
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,"coverage",{collectSport:async({league})=>{
   calls.push(league);return {report:"request timeout",offers:[],candidates:[],headroom:false};
 }});
 assert.deepEqual(calls,["nfl"]);
 const board=f.mem.get("free-board/v1"),[failed,other]=board.offers;
 assert.equal(board.checkedAt,prior.checkedAt);
 assert.equal(board.slot,prior.slot);
 assert.equal(f.db.get("freeBoardPublishedSlot"),undefined);
 assert.equal(failed.observedAt,prior.offers[0].observedAt);
 assert.equal(failed.quoteExpiry,prior.offers[0].quoteExpiry);
 assert.equal(failed.score,undefined);
 assert.equal(failed.confirmedUntil,undefined);
 assert.equal(failed.clearance,undefined);
 assert.equal(failed.clearanceEvidenceAt,undefined);
 assert.equal(failed.expiresAt,undefined);
 assert.ok(failed.blockers.includes("refresh_failed"));
 assert.deepEqual(other,prior.offers[1]);
 assert.equal(board.reports.nfl,"request timeout");
 assert.equal(f.mem.get("target-checks/v1").ledger[sport+":odds"].latest.status,"request timeout");
});

test("a timed out isolated odds read cannot inherit free quota headroom",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=setup("roster",true),calls=[];
 t.mock.method(globalThis,"fetch",async url=>{
   calls.push(new URL(url).pathname);
   throw new DOMException("fixture","TimeoutError");
 });
 const result=await collectFreeBoard(f.env,slot,()=>assert.fail(),f.db,null,{only:"nfl",initialHeadroom:true,oddsOnly:true,rosterRefresh:true});
 assert.deepEqual(calls,[`/v1/sports/${sport}/odds`]);
 assert.equal(result.report,"request timeout");
 assert.equal(result.headroom,false);
 assert.equal(result.evidenceRead,false);
});

test("a known model-history gap can use the existing near-start targeted history turn",async()=>{
 const {targetedEvidence}=await import("./free-board.js");
 const ready={...quote,history:{games:19,rates:[{n:5,hits:4}]},
  blockers:["incomplete_history_window"],confirmedUntil:slot+600000};
 assert.equal(targetedEvidence({offers:[ready]},sport,slot),"history");
 assert.equal(targetedEvidence({offers:[{...ready,blockers:[]}]},sport,slot),null);
 assert.equal(targetedEvidence({offers:[{...ready,blockers:["availability_hold","incomplete_history_window"]}]},sport,slot),null);
});
