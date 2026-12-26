import test from "node:test";
import assert from "node:assert/strict";
import {assessOffers} from "./prop-evidence.js";
import {confirmed} from "./sport-checks.js";
import {collectFreeBoard,recheckRetainedAvailability} from "./free-board.js";
const now=Date.parse("2026-12-26T02:45:05Z"),iso=d=>new Date(now+d).toISOString(),slot=Math.floor(now/900000)*900000;
const providerStart=iso(55*60000),scheduledStart=iso(45*60000);
const pid="nba:123",eid="provider-event",athlete="Fixture Player";
const line={league:"NBA",eventId:eid,playerId:pid,player:athlete,team:"DEN",opponent:"GSW",eventStart:providerStart,observedAt:iso(-1000),
  period:"Full game",market:"Points",line:20.5,id:"projection",sides:[{side:"more",tier:"standard"}]};
const game={id:"espn-event",start:scheduledStart,teams:["DEN","GSW"]};
const player={id:"espn-123",player:athlete,team:"DEN",games:Array.from({length:6},(_,i)=>({date:iso(-(i+1)*86400000),minutes:32,starter:true,values:[28,5,4,1]}))};
const quotes=["draftkings","fanduel"].flatMap(book=>["MORE","LESS"].map(side=>({player:athlete,eventId:eid,eventStart:providerStart,period:"Full game",
  market:"Points",line:20.5,bookmakerKey:book,side,americanOdds:side==="MORE"?-180:155,updatedAt:iso(-1000),homeTeam:"DEN",awayTeam:"GSW"})));
const clearance={eventId:eid,eventStart:providerStart,playerId:pid,club:"DEN",until:now+1700000,source:"Confirmed starter"};
const base={schedule:[game],players:[player],availability:{checkedAt:iso(-1000),reports:[]},quotes};
test("exact direct roster clearance survives the independently matched NBA schedule clock without re-dating evidence",()=>{
  const row=assessOffers([line],{...base,directAvailability:clearance},now)[0];
  assert.equal(row.availableUntil,clearance.until);
  assert.equal(row.start,Date.parse(scheduledStart));
  assert.ok(!row.decisions[0].blockers?.includes("availability_unverified"));
  for(const patch of [{playerId:"wrong"},{eventId:"wrong"},{eventStart:iso(56*60000)},{club:"GSW"},{until:now-1},
    {until:now+1800001},{reason:"availability_hold"},{source:"Expected starter"}]){
    assert.equal(assessOffers([line],{...base,directAvailability:{...clearance,...patch}},now)[0].availableUntil,0);
  }
  assert.equal(assessOffers([line],{...base,schedule:[game,{...game,id:"other"}],directAvailability:clearance},now)[0].decisions[0].reason,"ambiguous_matchup");
  assert.equal(assessOffers([line],{...base,schedule:[{...game,start:iso(30*60000)}],directAvailability:clearance},now)[0].decisions[0].reason,"ambiguous_matchup");
  const held={...base,directAvailability:clearance,gameReports:[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]};
  assert.equal(assessOffers([line],held,now)[0].availableUntil,0);
  assert.equal(assessOffers([line],held,now)[0].decisions[0].reason,"availability_hold");
});
function nbaFixture(records=[],rosterStatus="confirmed"){
 const kv=new Map(),storage=new Map(),calls=[];
 storage.put=storage.set;storage.transaction=async fn=>fn(storage);
 const sport="basketball_nba";
 const market=(key,point)=>({key,last_update:iso(-1000),outcomes:["Over","Under"].map(name=>({description:athlete,player_id:pid,point,
  price:name==="Over"?-180:155,book_outcome_id:name+key,dfs_odds_type:"standard",name}))});
 const odds=[{id:eid,sport_key:sport,commence_time:providerStart,home_team:"Denver Nuggets",away_team:"Golden State Warriors",
   bookmakers:["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[market("player_points",20.5),market("player_blocks",0.5)]}))}];
 const roster={games:[{event_id:eid,commence_time:providerStart,teams:[{team_abbr:"DEN",status:rosterStatus,updated_at:iso(-10000),
   players:[{player_id:pid,player_name:athlete,status:rosterStatus,role:"starter"}]}]}]};
 kv.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(-1000),reports:{nba:{status:"ok",records}}});
 kv.set("free-roster/v1/"+sport,roster);
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const fetch=async url=>{const path=new URL(url).pathname;calls.push(path);assert.equal(path,"/v1/sports/"+sport+"/odds");return Response.json(odds)};
 return {env,storage,fetch,calls};
}
test("scheduled NBA collector keeps a direct positive result and respects canonical-game negative evidence across all markets",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 for(const held of [false,true]){
  const f=nbaFixture();t.mock.method(globalThis,"fetch",f.fetch);
  const gameReports=held?[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]:[];
  const result=await collectFreeBoard(f.env,slot,async()=>({...base,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  const more=result.offers.find(o=>o.market==="Points"&&o.side==="MORE");
  assert.ok(more);
  if(held){
    assert.ok(result.offers.every(o=>o.blockers.includes("availability_hold")&&!o.confirmedUntil&&!o.score));
  }else{
    assert.equal(more.confirmedUntil,now+1790000);
    assert.ok(!more.blockers?.includes("availability_unverified"));
  }
 }
});

test("explicit NBA official clearance can use only the independently matched tip and still refuses uncertain or conflicting reports",async t=>{
 const report={athlete:athlete,athleteId:pid,team:"DEN",status:"Available",statusCategory:"available",eventId:eid,sourceUpdatedAt:iso(-2000),
   official:{status:"Available",game:scheduledStart,at:iso(-2000)}};
 const reports={status:"ok",observedAt:iso(-1000),records:[report]};
 assert.equal(confirmed(line,null,reports,now).until,undefined);
 assert.equal(confirmed(line,null,reports,now,{officialGameStart:scheduledStart}).until,now+1798000);
 assert.equal(confirmed(line,null,reports,now,{officialGameStart:iso(20*60000)}).until,undefined);
 assert.equal(confirmed(line,null,{...reports,records:[{...report,official:{...report.official,status:"Questionable"}}]},now,{officialGameStart:scheduledStart}).until,undefined);
 assert.equal(confirmed(line,null,{...reports,records:[{...report,athleteId:"wrong-id"}]},now,{officialGameStart:scheduledStart}).until,undefined);
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([report],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 assert.equal(f.calls.length,1);
 assert.equal(result.offers.find(o=>o.market==="Points"&&o.side==="MORE").confirmedUntil,now+1798000);
});

test("retained NBA offers honor the independently mapped official game on read and scheduled rechecks",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={athlete:athlete,athleteId:pid,team:"DEN",status:"Available",statusCategory:"available",eventId:eid,sourceUpdatedAt:iso(-2000),
   official:{status:"Available",game:scheduledStart,at:iso(-2000)}};
 const prior={...line,sport:"basketball_nba",tier:"standard",side:"MORE",books:2,
   quoteExpiry:now+600000,blockers:["availability_unverified"],
   availabilityContext:{homeName:"Denver Nuggets",awayName:"Golden State Warriors",officialGameStart:scheduledStart}};
 const f=nbaFixture([report],"expected");
 const fresh=await recheckRetainedAvailability(f.env,[prior],now,new Set([prior]));
 assert.equal(fresh[0].confirmedUntil,now+1798000);
 assert.equal(fresh[0].score,undefined);
 const adverse=nbaFixture([{...report,official:{...report.official,status:"Out"}}],"expected");
 const held=await recheckRetainedAvailability(adverse.env,fresh,now);
 assert.equal(held[0].confirmedUntil,undefined);
 assert.ok(held[0].blockers.includes("availability_hold"));
});

test("exact independent NBA game report confirms supported and research-only markets without promoting research",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Active",updatedAt:iso(-2000)};
 const read=async (gameReports,records=[],rosterStatus="expected",context=base)=>{
  const f=nbaFixture(records,rosterStatus);t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>({...context,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  return result.offers;
 };
 const offers=await read([report]);
 const points=offers.find(o=>o.market==="Points"&&o.side==="MORE");
 const blocks=offers.find(o=>o.market==="Blocks"&&o.side==="MORE");
 assert.ok(points&&blocks);
 assert.equal(points.confirmedUntil,now+1798000);
 assert.equal(blocks.confirmedUntil,now+1798000);
 assert.ok(!blocks.blockers.includes("availability_unverified"));
 assert.ok(blocks.blockers.includes("research_market_unvalidated"));
 assert.equal(blocks.score,undefined);
 // Cross-source research evidence must not be treated as direct provider
 // ID proof capable of overturning a previously retained injury hold.
 assert.equal(blocks.clearanceEvidenceAt,undefined);
 for(const patch of [{id:"wrong"},{team:"GSW"},{player:"Somebody Else"},{eventStart:iso(44*60000)},
   {updatedAt:iso(-1800001)},{updatedAt:iso(1000)},{status:"Expected"}]){
  const rows=await read([{...report,...patch}]);
  assert.ok(rows.every(o=>!o.confirmedUntil));
 }
 const held=await read([report,{...report,status:"Out"}]);
 assert.ok(held.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 const heldByRoster=await read([report],[],"out");
 assert.ok(heldByRoster.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 const conflicting=await read([report,{...report,id:"competing"}]);
 assert.equal(conflicting.find(o=>o.market==="Blocks").confirmedUntil,undefined);
 const ambiguous=await read([report],[],"expected",{...base,players:[player,{...player,id:"other"}]});
 assert.ok(ambiguous.every(o=>!o.confirmedUntil));
});

test("confirmed five with independent athlete IDs qualifies both NBA market types but only for the exact game",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const names=[athlete,"Two","Three","Four","Five"];
 const starters={team:"DEN",eventId:game.id,start:scheduledStart,checkedAt:iso(-3000),starters:names,
  starterIds:names.map((player,i)=>({player,id:i?String(i):"espn-123"}))};
 const read=async (rows,gameReports=[],records=[],status="expected")=>{
  const f=nbaFixture(records,status);t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>({...base,starters:rows,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  return result.offers;
 };
 const offers=await read([starters]);
 assert.ok(offers.length>=4);
 assert.ok(offers.every(o=>o.confirmedUntil===now+1797000));
 const blocks=offers.find(o=>o.market==="Blocks");
 assert.equal(blocks.clearance,"Confirmed starter");
 assert.ok(blocks.blockers.includes("research_market_unvalidated"));
 assert.equal(blocks.score,undefined);
 assert.equal(blocks.clearanceEvidenceAt,undefined);
 for(const patch of [{eventId:"wrong"},{start:iso(44*60000)},{checkedAt:iso(-1800001)},
   {checkedAt:iso(1000)},{team:"GSW"},{starterIds:undefined},
   {starterIds:starters.starterIds.map((p,i)=>i===0?{...p,id:"wrong"}:p)},
   {starterIds:starters.starterIds.map((p,i)=>i===1?{...p,id:"espn-123"}:p)}]){
  assert.ok((await read([{...starters,...patch}])).every(o=>!o.confirmedUntil));
 }
 assert.ok((await read([starters,starters])).every(o=>!o.confirmedUntil));
 const held=await read([starters],[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]);
 assert.ok(held.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 assert.ok((await read([starters],[],[],"out")).every(o=>!o.confirmedUntil));
});
