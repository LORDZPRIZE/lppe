import test from "node:test";
import assert from "node:assert/strict";
import {historyCheck} from "./sport-checks.js";

const sport="basketball_nba",now=Date.parse("2026-12-01T18:00:00Z");
const line={sport,league:"NBA",eventId:"next",eventStart:new Date(now+3600000).toISOString(),
  playerId:"42",player:"Test Athlete",period:"Full game",market:"Rebounds",line:2.5,
  sides:[{tier:"standard",side:"more"}]};
const rows=Array.from({length:20},(_,i)=>({event_id:String(i+1),team_abbr:"BKN",
  commence_time:new Date(now-(i+1)*86400000).toISOString(),status:"final",season_type:"regular",stats:{rebounds:6}}));
const check=(games,patch={},id=42,club="BKN")=>historyCheck({...line,...patch},
  {sport_key:sport,player_name:line.player,player_id:id,games},sport,now,club);

test("a played final cannot silently win over a same-event DNP or a different club",()=>{
  for(const patch of [{did_not_play:true,stats:{}},{played:false},{team_abbr:"BOS"}]){
    const other={...rows[0],event_id:1,...patch};
    for(const games of [[...rows,other],[other,...rows]])
      assert.equal(check(games).reason,"conflicting_history");
  }
  assert.equal(check([...rows,{...rows[0],team_abbr:"BOS"}],{},42,null).reason,"conflicting_history");
  assert.equal(check([...rows,{...rows[0],team_abbr:"BRK"}]).games,20);
  assert.equal(check([...rows,{...rows[0],event_id:"trade",team_abbr:"BOS"}]).games,20);
  assert.equal(check([...rows.slice(1),{...rows[0],played:false}]).games,19);
});

test("exact NBA expanded research recovers missing offensive or defensive rebounds from the complementary split",()=>{
  for(const [market,known,missing] of [["Offensive rebounds","defensive_rebounds","offensive_rebounds"],
    ["Defensive rebounds","offensive_rebounds","defensive_rebounds"]]){
    const offer={market,expanded:true};
    const games=rows.map(g=>({...g,stats:{rebounds:6,[known]:3}}));
    for(const n of [5,10,15,20])assert.equal(check(games.slice(0,n),offer).games,n);
    assert.equal(check(games,offer).hits,20);
    assert.equal(check(games,offer,null).games,0);
    assert.equal(check(games,{...offer,period:"First half"}).games,0);
    assert.equal(check(games,{...offer,expanded:false}).games,0);
    for(const delta of [{[known]:7},{[known]:null},{[known]:1.5},{rebounds:-1},{[missing]:4}])
      assert.equal(check([{...games[0],stats:{...games[0].stats,...delta}},...games.slice(1)],offer).games,19);
  }
});

test("last-N hit rates stop at missing played stats without shrinking the count of valid observations",()=>{
 const missing={...rows[7],played:true,stats:{}};
 const games=[...rows.slice(0,7),missing,...rows.slice(8)];
 for(const order of [games,[...games].reverse()]){
   const result=check(order);
   assert.equal(result.games,19);
   assert.deepEqual(result.rates.map(r=>r.n),[5]);
   assert.deepEqual(check([...order,rows[7]]).rates.map(r=>r.n),[5,10,15,20]);
 }
 assert.deepEqual(check([{...rows[0],stats:{}},...rows.slice(1)]).rates,[]);
 assert.deepEqual(check([{...rows[0],played:false},...rows.slice(1)]).rates.map(r=>r.n),[5,10,15]);
});

import {rollingRates} from "./history-cache.js";

test("same-team rates cannot skip a played final whose team is unknown",()=>{
 const games=Array.from({length:31},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 const complete=games[7];
 games[7]={...complete,team_abbr:null,played:true};
 const rolling=games=>rollingRates(new Map(),line,sport,
   {sport_key:sport,player_name:line.player,player_id:42,games},"BKN",now);
 for(const order of [games,[...games].reverse()]){
   const result=check(order);
   assert.equal(result.games,20);
   assert.deepEqual(result.rates.map(r=>r.n),[5]);
   assert.equal(rolling(order),undefined);
   const repaired=[...order,complete];
   assert.deepEqual(check(repaired).rates.map(r=>r.n),[5,10,15,20,30]);
   assert.equal(rolling(repaired).n,30);
 }
 assert.equal(rolling([...games.slice(0,7),{...games[7],played:false},...games.slice(8)]).n,30);
});

test("an exact dated duplicate repairs a missing-stat rolling slot in either order",()=>{
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 const missing={...games[7],stats:{}};
 const rolling=(samples,games)=>rollingRates(samples,line,sport,
   {sport_key:sport,player_name:line.player,player_id:42,games},"BKN",now);
 for(const repaired of [[...games,missing],[missing,...games]]){
   const samples=new Map();
   assert.equal(rolling(samples,repaired)?.n,30);
   assert.equal(rolling(samples,games.slice(0,8))?.n,30);
 }
 const wrongTime={...missing,commence_time:new Date(Date.parse(missing.commence_time)+1000).toISOString()};
 assert.equal(rolling(new Map(),[...games,wrongTime]),undefined);
 assert.equal(rolling(new Map(),games.map((g,i)=>i===7?missing:g)),undefined);
});

test("a complete duplicate fills only its exact timestamp in a last-N window",()=>{
 const final=rows[7],missing={...final,stats:{}};
 const other={...missing,commence_time:new Date(Date.parse(final.commence_time)-60000).toISOString()};
 assert.deepEqual(check([...rows,missing]).rates.map(r=>r.n),[5,10,15,20]);
 for(const copies of [[missing,other],[other,missing]]){
   const sample=check([...rows,...copies]);
   assert.equal(sample.games,20);
   assert.deepEqual(sample.rates.map(r=>r.n),[5]);
 }
});
