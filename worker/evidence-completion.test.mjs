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
