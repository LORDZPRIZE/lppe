import test from "node:test";
import assert from "node:assert/strict";
import {collectFreeBoard} from "./free-board.js";
import {enrich} from "./history-cache.js";

const slot=Date.parse("2026-12-22T21:00:00Z"),now=slot+5000,iso=d=>new Date(now+d).toISOString();
const sport="hockey_nhl",id="p1",event="game",player="Fixture Player",start=iso(3600000);
const log={sport_key:sport,player_id:id,player_name:player,games:Array.from({length:20},(_,i)=>({
  event_id:"past"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",
  season_type:"regular",stats:{shots_on_goal:i<15?4:1}
}))};
const odds=[{id:event,sport_key:sport,commence_time:start,home_team:"BOS",away_team:"NYR",bookmakers:
  ["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[{key:"player_shots_on_goal",last_update:iso(-1000),
    outcomes:["Over","Under"].map(name=>({description:player,player_id:id,point:2.5,
      price:name==="Over"?-180:155,book_outcome_id:name,dfs_odds_type:"standard",name}))}]}))}];
const quote={sport,league:"NHL",eventId:event,playerId:id,player,eventStart:start,observedAt:iso(-900000),
  market:"Shots on goal",period:"Full game",tier:"standard",side:"MORE",line:2.5,books:2,
  quoteExpiry:now+400000,reference:.64,consensus:{n:2},blockers:["availability_hold"]};
const positive={athlete:player,athleteId:id,eventId:event,team:"BOS",status:"Available",statusCategory:"available",
  sourceUpdatedAt:iso(-10000)};
function fixture({prior=quote,records=[positive],history=true,measured=now-600000}={}){
 const kv=new Map(),storage=new Map(),calls=[];
 storage.put=storage.set;storage.transaction=async fn=>fn(storage);
 kv.set("free-board/v1",{checkedAt:iso(-900000),slot:slot-900000,rotation:[sport],offers:[prior],evidenceMeasuredAt:measured});
 kv.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(-1000),reports:{nhl:{status:"ok",records}}});
 if(history)kv.set("free-history/v1",[[JSON.stringify([sport,event,id,"fixtureplayer"]),{time:now-60000,log}]]);
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const fetch=async url=>{let path=new URL(url).pathname;calls.push(path);assert.equal(path,"/v1/sports/"+sport+"/odds");return Response.json(odds)};
 return {kv,storage,calls,env,fetch};
}

test("a targeted board uses one cached game log for both Standard directions without a new lookup",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=fixture({prior:{...quote,blockers:["availability_unverified"]},records:[]});
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
 const rows=f.kv.get("free-board/v1").offers;
 const more=rows.find(o=>o.side==="MORE"),less=rows.find(o=>o.side==="LESS");
 assert.equal(f.calls.length,1);
 assert.equal(more.history?.games,20);assert.equal(less.history?.games,20);
 assert.deepEqual(less.history.rates.map(x=>x.n),[5,10,15,20]);
 for(const rate of more.history.rates)assert.equal(rate.hits+less.history.rates.find(x=>x.n===rate.n).hits+rate.pushes,rate.n);
 assert.ok(less.blockers.includes("below_market_threshold"));assert.equal(less.score,undefined);
 assert.equal(more.confirmedUntil,undefined);assert.equal(less.confirmedUntil,undefined);
});

test("market-unfavored candidates may reuse exact evidence but cannot spend lookup budget",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const offer={books:2,blockers:["below_market_threshold"]};
 const line={league:"NHL",player,playerId:id,eventId:event,eventStart:start,market:quote.market,period:"Full game",
   id:"projection",line:2.5,sides:[{side:"less",tier:"standard"}]};
 const result=await enrich([{offer,line,sport,price:{score:.4,spread:.02,until:now+60000,prices:[{more:.6},{more:.6}]},
   availability:{reason:"availability_unverified"}}],{get:async()=>[],put:async()=>{}},
   ()=>assert.fail("research-only direction used a provider lookup"),now,3);
 assert.equal(result.calls,0);assert.equal(offer.history,undefined);
});

test("a previously held exact player can recover during a targeted refresh only with newer explicit participation",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 for(const [prior,records,measured,cleared] of [
   [quote,[positive],now-600000,true],
   [quote,[],now-600000,false],
   [quote,[{...positive,sourceUpdatedAt:iso(-700000)}],now-600000,false],
   [quote,[positive,{...positive,status:"Out",statusCategory:"out"}],now-600000,false],
   [{...quote,playerId:"different"},[positive],now-600000,false],
   [quote,[positive],undefined,false],
 ]){
   const f=fixture({prior,records,measured:measured??null});
   t.mock.method(globalThis,"fetch",f.fetch);
   await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
   const rows=f.kv.get("free-board/v1").offers;
   assert.equal(f.calls.length,1);
   for(const row of rows){
     assert.equal(row.confirmedUntil>now,cleared);
     assert.equal(row.blockers.includes("availability_hold"),!cleared);
     if(!cleared)assert.equal(row.score,undefined);
   }
 }
});

test("a new exact log is shared within one scan but never across conflicting athlete IDs",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 function item(side,pid){
   return {offer:{books:2,blockers:["history_unverified"]},sport,
     line:{league:"NHL",player,playerId:pid,eventId:event,eventStart:start,market:quote.market,period:"Full game",
       id:"projection",line:2.5,sides:[{side,tier:"standard"}]},
     price:{score:side==="more"?.64:.36,spread:.02,until:now+60000,prices:[{more:.64},{more:.64}]},
     availability:{reason:"availability_unverified"}};
 }
 const high=item("more",id),low=item("less",id),different=item("less","other-id");
 let calls=0;
 const result=await enrich([low,different,high],{get:async()=>[],put:async()=>{}},async()=>{calls++;return log},now,3);
 assert.equal(calls,1);assert.equal(result.calls,1);
 assert.equal(high.offer.history.games,20);assert.equal(low.offer.history.games,20);
 assert.equal(different.offer.history,undefined);assert.equal(low.offer.score,undefined);
});

test("NBA rolling research never manufactures a last-20 window by joining nonoverlapping segments",async()=>{
 const {rollingNBA}=await import("./prop-insights.js");
 const {splits}=await import("./prop-insights.js");
 const kv=new Map(),writes=[];
 const store={get:async k=>kv.get(k),put:async(k,v)=>{writes.push(k);kv.set(k,JSON.parse(v));}};
 const games=(start,n)=>Array.from({length:n},(_,i)=>({date:iso(-(start+i)*86400000),minutes:30,values:[i+start,1,2,3]}));
 const p={id:"nba-athlete",team:"BOS",player:"Fixture Player",games:games(25,20)};
 await rollingNBA([p],store,now,String);
 p.games=games(1,6);
 await rollingNBA([p],store,now,String);
 assert.equal(p.rolling30.length,6);
 assert.deepEqual(splits(p.rolling,"MORE",10.5).map(x=>x.n),[5]);
 // A matching adjacent overlapping sample does extend the window.
 p.games=games(5,15);
 await rollingNBA([p],store,now,String);
 assert.equal(p.rolling30.length,19);
 // An older overlapping sample that disagrees cannot overwrite the latest
 // segment or append additional unverified games.
 p.games=games(18,10);p.games[0].values[0]=999;
 await rollingNBA([p],store,now,String);
 assert.equal(p.rolling30.length,0);
 assert.deepEqual(splits(p.rolling,"MORE",10.5),[]);
 // Current duplicate disagreement prevents a rate spanning that game.
 p.games=[...games(1,20),{...games(4,1)[0],values:[999,1,2,3]}];
 await rollingNBA([p],store,now,String);
 assert.equal(p.rolling30.length,3);
 p.games=[];
 await rollingNBA([p],store,now,String);
 assert.equal(p.rolling30.length,0);
 assert.ok(writes.every(k=>k==="nba/rolling-splits/v2"));
});

test("exact history-window acceptance compares valid 5/10/15/20-game rates rather than inferring them from a short gate sample",async()=>{
 const {exactEvidenceCohort,compareExactEvidence}=await import("./prop-audit.js");
 const base={...quote,observedAt:iso(-5000),quotes:["fanduel","draftkings"].map(book=>({book,over:-140,under:120,more:.56,at:iso(-1000)}))};
 const rates=[5,10,15,20].map(n=>({n,hits:n-1,pushes:1}));
 const prior=[{...base,history:{games:6,rates:rates.slice(0,1)}}];
 const next=[{...base,history:{games:6,rates}}];
 const b=exactEvidenceCohort(prior,now),a=exactEvidenceCohort(next,now+1000);
 const comparison=compareExactEvidence(b,a);
 assert.deepEqual(comparison.historyWindows["5"],{before:1,after:1,gained:0,lost:0});
 for(const n of [10,15,20])assert.deepEqual(comparison.historyWindows[String(n)],{before:0,after:1,gained:1,lost:0});
 assert.deepEqual(comparison.currentHistoryWindows,{"5":1,"10":1,"15":1,"20":1});
 const bad={...base,history:{games:20,rates:[...rates,{n:20,hits:25,pushes:0}]}};
 const invalid=compareExactEvidence(null,exactEvidenceCohort([bad],now+1000));
 assert.equal(invalid.currentHistoryWindows["20"],0);
 assert.equal(invalid.currentHistoryWindows["15"],1);
 assert.equal(compareExactEvidence(null,exactEvidenceCohort([base],now+1000)).currentHistoryWindows["5"],0);
 assert.doesNotMatch(JSON.stringify(comparison),/Fixture Player|p1/);
});

test("an NBA near-start exact candidate missing both history and roster can use the already-reserved optional lineup slot",async()=>{
 const {targetedEvidence}=await import("./free-board.js");
 const s="basketball_nba";
 const q={...quote,sport:s,league:"NBA",blockers:["history_unverified","availability_unverified"],rosterIssue:"lineup_expected",reference:.64};
 assert.equal(targetedEvidence({offers:[q]},s,now),"roster");
 assert.equal(targetedEvidence({offers:[{...q,blockers:["availability_hold"]}]},s,now),null);
 assert.equal(targetedEvidence({offers:[{...q,eventStart:iso(3*3600000)}]},s,now),null);
 assert.equal(targetedEvidence({offers:[{...q,books:1,consensus:{n:1}}]},s,now),null);
});

test("integer Standard lines share exact cached last-game history and preserve push accounting without approval",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=fixture({prior:{...quote,blockers:["availability_unverified"]},records:[]});
 const key=JSON.stringify([sport,event,id,"fixtureplayer"]);
 const withPush={...log,games:log.games.map((g,i)=>i<4?{...g,stats:{shots_on_goal:3}}:g)};
 f.kv.set("free-history/v1",[[key,{time:now-60000,log:withPush}]]);
 const alternate=odds.map(g=>({...g,bookmakers:g.bookmakers.map(b=>({...b,markets:b.markets.map(m=>({...m,
   outcomes:m.outcomes.flatMap(o=>[o,{...o,point:3,book_outcome_id:o.book_outcome_id+"3"}])}))}))}));
 t.mock.method(globalThis,"fetch",async url=>{f.calls.push(new URL(url).pathname);assert.match(String(url),/\/odds\?/);return Response.json(alternate)});
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
 const rows=f.kv.get("free-board/v1").offers.filter(o=>o.line===3);
 assert.equal(rows.length,2);
 assert.equal(f.calls.length,1);
 const [more,less]=["MORE","LESS"].map(side=>rows.find(o=>o.side===side));
 for(const row of [more,less]){
   assert.equal(row.history?.games,20);
   assert.deepEqual(row.history.rates.map(r=>r.n),[5,10,15,20]);
   assert.ok(row.blockers.includes("push_possible"));
   assert.equal(row.score,undefined);
   assert.equal(row.confirmedUntil,undefined);
 }
 for(const r of more.history.rates) {
   const l=less.history.rates.find(v=>v.n===r.n);
   assert.equal(r.pushes,4);assert.equal(l.pushes,r.pushes);
   assert.equal(r.hits+l.hits+r.pushes,r.n);
 }
});

test("integer lines cannot reserve optional evidence or spend a history lookup, even on the favored side",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const offer={books:2,blockers:["push_possible"]};
 const line={league:"NHL",player,playerId:id,eventId:event,eventStart:start,market:quote.market,period:"Full game",
   id:"projection",line:3,sides:[{side:"more",tier:"standard"}]};
 const result=await enrich([{offer,line,sport,price:{score:.64,spread:.02,until:now+60000,prices:[{more:.64},{more:.64}]},
   availability:{reason:"availability_unverified"}}],{get:async()=>[],put:async()=>{}},
   ()=>assert.fail("integer research spent a provider lookup"),now,3);
 assert.equal(result.calls,0);assert.equal(offer.history,undefined);
 const {targetedEvidence}=await import("./free-board.js");
 assert.equal(targetedEvidence({offers:[{...quote,line:3,blockers:["push_possible","history_unverified"]}]},sport,now),null);
 assert.equal(targetedEvidence({offers:[{...quote,line:3,history:{games:20},rosterIssue:"game_not_listed",blockers:["push_possible"]}]},sport,now),null);
});
