import test from "node:test";
import assert from "node:assert/strict";
import {evaluate,historyCheck} from "./sport-checks.js";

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

test("older rolling windows cannot resurrect a final invalidated by a later incomplete or contradictory log",async t=>{
 const {enrich}=await import("./history-cache.js");
 t.mock.timers.enable({apis:["Date"],now});
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 const log={sport_key:sport,player_name:line.player,player_id:"42",games};
 const cachedKey=JSON.stringify([sport,line.eventId,line.playerId,"testathlete"]);
 const make=()=>({line:{...line,id:"offer"},sport,offer:{books:2,blockers:["history_unverified"]},
   price:{score:.63,prices:[{more:.63},{more:.63}],spread:.01,until:now+600000},
   availability:{club:"BKN",until:now+600000}});
 const gap={...games[7],played:true,stats:{}};
 const cases=[
   ["incomplete final after seven usable games",[...games.slice(0,7),gap]],
   ["incomplete final in short response",[...games.slice(0,3),gap]],
   ["explicit DNP in short response",[...games.slice(0,3),{...games[7],played:false}]],
   ["conflicting duplicate in short response",[...games.slice(0,3),{...games[1],stats:{rebounds:4}}]],
   ["changed club for previously cached event",[...games.slice(0,3),{...games[7],team_abbr:"MIA"}]],
   ["changed stat for a previously cached event",games.slice(0,3).map((g,i)=>i===1?{...g,stats:{rebounds:4}}:g)],
   ["different ID at a retained game start in a short response",[...games.slice(0,3),{...games[7],event_id:"alternate"}]]
 ];
 for(const [name,disputed] of cases){
   let cache=[[cachedKey,{time:now-3000,log}]];
   const kv={get:async()=>cache,put:async(k,value)=>{assert.equal(k,"free-history/v1");cache=JSON.parse(value);}};
   const run=async()=>{
     const c=make(),r=await enrich([c],kv,()=>assert.fail("no provider lookup"),now,0);
     assert.equal(r.calls,0);
     return c.offer.history?.rates?.map(w=>w.n)??[];
   };
   const replace=(sample,stamp)=>{cache=[[cachedKey,{time:stamp,log:{...log,games:sample}}],...cache.filter(([k])=>k==="rolling")];};
   assert.deepEqual(await run(),[5,10,15,20,30],name);
   // A newer exact correction or incomplete final must revoke stale extension.
   replace(disputed,now-2000);
   await run();
   // A later short response omits the disputed older game (or contains
   // the original value again for one recent game). Neither proves a full
   // 30-game window, so the earlier cached segment must not reappear.
   replace(games.slice(0,5),now-1000);
   assert.deepEqual(await run(),[5],name);
   assert.equal(cache.find(([k])=>k===cachedKey)[1].time,now-1000,name);
   // A genuinely complete new exact response can rebuild the window.
   replace(games,now-500);
   assert.deepEqual(await run(),[5,10,15,20,30],name);
 }
});

test("invalidating one rolling athlete-market-club segment preserves independent samples",()=>{
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 const samples=new Map(),other={...line,player:"Other Athlete",playerId:"43"};
 const run=(l,gs)=>rollingRates(samples,l,sport,{sport_key:sport,player_name:l.player,player_id:l.playerId,games:gs},"BKN",now);
 assert.equal(run(line,games).n,30);
 assert.equal(run(other,games).n,30);
 assert.equal(samples.size,2);
 const bad=games.map((g,i)=>i===7?{...g,stats:{}}:g);
 assert.equal(run(line,bad),undefined);
 assert.equal(samples.size,1);
 assert.equal(run(other,games.slice(0,5)).n,30);
 assert.equal(run(line,games.slice(0,5)),undefined);
 assert.equal(run(line,games).n,30);
});

test("same-start final IDs cannot complete last-N research windows",()=>{
  for(const [key,league,market,stats,club] of [
    ["basketball_nba","NBA","Rebounds",{rebounds:6},"BKN"],
    ["hockey_nhl","NHL","Shots on goal",{shots_on_goal:4},"NYR"],
    ["football_nfl","NFL","Receptions",{receptions:4},"KC"]
  ]){
    const offer={...line,id:"offer",observedAt:new Date(now).toISOString(),sport:key,league,market};
    const price={score:.9,prices:[{more:.9},{more:.89}],spread:.01,until:now+600000};
    const availability={until:now+600000};
    const run=games=>historyCheck(offer,{sport_key:key,player_id:42,player_name:line.player,games},key,now,club);
    for(const n of [5,10,15,20]){
      const sample=rows.slice(0,n-1).map(g=>({...g,team_abbr:club,stats}));
      const last=sample.at(-1);
      // Both clocks identify the same instant, despite the different offsets.
      const alias={...last,event_id:"alternate",commence_time:last.commence_time.replace("18:00:00.000Z","13:00:00-05:00")};
      assert.ok(!run(sample).rates.some(rate=>rate.n===n),league);
      assert.ok(!run([...sample,{...alias,event_id:last.event_id}]).rates.some(rate=>rate.n===n),league);
      for(const colliding of [[...sample,alias],[alias,...sample]]){
        const result=run(colliding);
        assert.deepEqual(Object.keys(result).sort(),["rates","reason"],league);
        assert.equal(result.reason,"conflicting_history",league);
        assert.ok(!result.rates.some(rate=>rate.n===n),league);
        if(n===20){
          assert.deepEqual(result.rates.map(w=>w.n),[5,10,15],league);
          assert.deepEqual(evaluate(offer,price,availability,result,now),{blockers:["conflicting_history"]},league);
        }
      }
      const clean=run([...sample,{...rows[n-1],team_abbr:club,stats}]);
      assert.equal(clean.games,n,league);
      assert.ok(clean.rates.some(rate=>rate.n===n),league);
      if(n>=10){
        assert.ok(Number.isFinite(clean.support),league);
        assert.equal(evaluate(offer,price,availability,clean,now).score,.9,league);
      }
    }
  }
});

test("same-start final IDs cannot be retained or stitched into cached research windows",()=>{
  const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
    commence_time:new Date(now-(i+1)*86400000).toISOString()}));
  const alias={...games[7],event_id:"alternate"};
  const samples=new Map();
  const run=games=>rollingRates(samples,line,sport,{sport_key:sport,player_id:42,player_name:line.player,games},"BKN",now);
  assert.equal(run(games).n,30);
  assert.equal(run([...games.slice(0,8),alias]),undefined);
  assert.equal(samples.size,0);
  assert.equal(run(games.slice(0,8)),undefined);

  // A legacy cache with simultaneous finals cannot extend a clean response.
  const sampleKey=[...samples.keys()][0];
  const retained=games.slice(0,29).concat(alias).map(g=>[g.event_id,[Date.parse(g.commence_time),6]]);
  samples.set(sampleKey,retained);
  assert.equal(run(games.slice(0,8)),undefined);
  assert.equal(run(games).n,30);
});

test("a different final ID at a retained timestamp withdraws the rolling segment even in a short response",()=>{
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 for(const index of [1,7]){
   const samples=new Map();
   const run=games=>rollingRates(samples,line,sport,{sport_key:sport,player_id:42,player_name:line.player,games},"BKN",now);
   assert.equal(run(games).n,30);
   const alias={...games[index],event_id:"alternate"};
   const short=games.slice(0,3).filter(g=>g.event_id!==games[index].event_id).concat(alias);
   assert.equal(run(short),undefined);
   assert.equal(samples.size,0);
   assert.equal(run(games.slice(0,5)),undefined);
   assert.equal(run(games).n,30);
 }
});

test("an observed missing played statistic cannot supply a bridged approval model",()=>{
 const offer={...line,id:"offer",observedAt:new Date(now).toISOString()};
 const price={score:.85,prices:[{more:.85},{more:.84}],spread:.01,until:now+600000};
 const availability={until:now+600000};
 const gap={...rows[7],played:true,stats:{}};
 for(const games of [[...rows.slice(0,7),gap,...rows.slice(8)], [gap,...rows.filter((_,i)=>i!==7).reverse()]]){
   const result=check(games);
   assert.equal(result.games,19);
   assert.equal(result.reason,"incomplete_history_window");
   assert.equal(result.support,undefined);
   assert.equal(result.lineResearch,undefined);
   assert.equal(result.distributionTrial,undefined);
   assert.equal(result.windows,undefined);
   assert.deepEqual(result.rates.map(r=>r.n),[5]);
   assert.deepEqual(evaluate(offer,price,availability,result,now),{blockers:["incomplete_history_window"]});
   const repaired=check([...games,rows[7]]);
   assert.equal(repaired.games,20);
   assert.equal(evaluate(offer,price,availability,repaired,now).score,.85);
 }
 const older={...rows.at(-1),event_id:"older",commence_time:new Date(now-21*86400000).toISOString(),stats:{}};
 assert.equal(evaluate(offer,price,availability,check([...rows,older]),now).score,.85);
 const dnp={...gap,played:false};
 assert.equal(evaluate(offer,price,availability,check([...rows.slice(0,7),dnp,...rows.slice(8)]),now).score,.85);
});

test("undated played finals must not manufacture complete recent-game windows or model forecasts",()=>{
 const bad={...rows[0],event_id:"unplaced",played:true,stats:{}};
 for(const date of [undefined,"2026-11-30T00:00:00","not-a-date"]){
   for(const team of ["BKN",undefined]){
     const game={...bad,commence_time:date,team_abbr:team};
     for(const games of [[...rows,game],[game,...rows]]){
       const result=check(games);
       assert.equal(result.reason,"incomplete_history_window");
       assert.equal(result.games,20);assert.equal(result.consecutiveGames,0);
       assert.deepEqual(result.rates,[]);assert.equal(result.forecast,undefined);assert.equal(result.support,undefined);
     }
   }
 }
 // A definitively different club and a known DNP are outside the played sample.
 for(const game of [{...bad,commence_time:null,team_abbr:"BOS"},{...bad,commence_time:null,played:false}]){
   assert.deepEqual(check([...rows,game]).rates.map(r=>r.n),[5,10,15,20]);
 }
 // A missing ID with a known timestamp limits the recent windows to the
 // unambiguous observations after the event, rather than inventing a count.
 const noId={...rows[7],event_id:null,played:true,stats:{}};
 const partial=check([...rows,noId]);
 assert.equal(partial.reason,"incomplete_history_window");assert.deepEqual(partial.rates.map(r=>r.n),[5]);
 assert.equal(partial.forecast,undefined);
});

test("exact history duplicate opponent conflicts cannot choose the matchup by source order",()=>{
 const context={homeName:"Brooklyn Nets",awayName:"New York Knicks"};
 const games=rows.map(g=>({...g,player_team:"Brooklyn Nets",opponent:"New York Knicks"}));
 const duplicate={...games[0],opponent:"Boston Celtics"};
 for(const copies of [[...games,duplicate],[duplicate,...games]])assert.equal(check(copies,context).reason,"conflicting_history");
 // Abbreviation, full name and omitted metadata must agree independent of order.
 for(const compatible of [{opponent:"NYK"},{opponent:undefined}]){
   const copy={...games[0],...compatible};
   for(const copies of [[...games,copy],[copy,...games]]){
     const r=check(copies,context);
     assert.equal(r.games,20);
     assert.equal(r.research.splits.find(s=>s.label==="Opponent")?.n,20);
   }
 }
});

test("opponent conflicts withdraw a rolling 30-game sample rather than extending it",()=>{
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString(),opponent:"NYK"}));
 const samples=new Map();
 const run=games=>rollingRates(samples,line,sport,{sport_key:sport,player_id:42,player_name:line.player,games},"BKN",now);
 assert.equal(run(games)?.n,30);
 assert.equal(run([...games,{...games[0],opponent:"New York Knicks"}])?.n,30);
 assert.equal(run([...games,{...games[0],opponent:"BOS"}]),undefined);
 assert.equal(samples.size,0);
});

test("an identified undated nonappearance cannot erase an otherwise exact rolling research sample",()=>{
 const games=Array.from({length:30},(_,i)=>({...rows[0],event_id:String(i+1),
   commence_time:new Date(now-(i+1)*86400000).toISOString()}));
 const rolling=(samples,games)=>rollingRates(samples,line,sport,
   {sport_key:sport,player_name:line.player,player_id:42,games},"BKN",now);
 const dnp={...games[0],event_id:"unplayed",commence_time:null,played:false,stats:{}};
 for(const order of [[...games.slice(0,10),dnp],[dnp,...games.slice(0,10)]]){
   const samples=new Map();assert.equal(rolling(samples,games)?.n,30);
   assert.equal(rolling(samples,order)?.n,30);
 }
 for(const bad of [{...dnp,event_id:games[0].event_id},{...dnp,event_id:games[20].event_id},
   {...dnp,event_id:null},{...dnp,played:true}]){
   const samples=new Map();assert.equal(rolling(samples,games)?.n,30);
   assert.equal(rolling(samples,[bad,...games.slice(0,10)]),undefined);
   assert.equal(rolling(samples,games.slice(0,10)),undefined);
 }
});

test("an exact duplicate's missing workload cannot erase measured research in either order",()=>{
  const sample=rows.slice(0,8).map((g,i)=>({...g,stats:{rebounds:i<6?6:2,minutes:25+i}}));
  const missing={...sample[0],stats:{rebounds:sample[0].stats.rebounds}};
  const expected=check(sample);
  assert.equal(expected.research.trial.n,8);
  const offer={...line,id:"offer",observedAt:new Date(now).toISOString()};
  const price={score:.68,prices:[{more:.68},{more:.67}],spread:.01,until:now+600000};
  const availability={until:now+600000};
  const evaluation=evaluate(offer,price,availability,expected,now);
  assert.equal(evaluation.score,.68);
  for(const games of [[...sample,missing],[missing,...sample]]){
    const actual=check(games);
    assert.deepEqual(actual.research,expected.research);
    assert.equal(actual.support,expected.support);
    assert.equal(actual.forecast,expected.forecast);
    assert.equal(actual.reason,expected.reason);
    assert.equal(actual.games,8);
    assert.deepEqual(evaluate(offer,price,availability,actual,now),evaluation);
  }
  // A duplicate at another timestamp still conflicts, and a measured
  // zero is not missing metadata or proof of positive workload.
  const wrongTime={...missing,commence_time:new Date(Date.parse(missing.commence_time)+1000).toISOString()};
  assert.equal(check([...sample,wrongTime]).reason,"conflicting_history");
  const zero={...sample[0],stats:{...sample[0].stats,minutes:0}};
  const zeroSample=[zero,...sample.slice(1)];
  for(const games of [[...zeroSample,missing],[missing,...zeroSample]])
    assert.deepEqual(check(games).research,check(zeroSample).research);
});

test("an exact older fragment cannot publish or replace a rolling window that omits a known newer final",async t=>{
 const {enrich}=await import("./history-cache.js");
 t.mock.timers.enable({apis:["Date"],now});
 const games=Array.from({length:21},(_,i)=>({...rows[0],event_id:`rolling-${i}`,
   commence_time:new Date(now-(i+1)*86400000).toISOString(),stats:{rebounds:i===0?0:6}}));
 const log=games=>({sport_key:sport,player_name:line.player,player_id:line.playerId,games});
 const key=JSON.stringify([sport,line.eventId,line.playerId,"testathlete"]);
 let cache=[];
 const kv={get:async()=>cache,put:async(k,v)=>{cache=JSON.parse(v)}};
 const run=async(games,stamp)=>{
   cache=[[key,{time:stamp,log:log(games)}],...cache.filter(([k])=>k==="rolling")];
   const offer={books:2,blockers:["history_unverified"]};
   const c={sport,line:{...line,id:"offer",observedAt:new Date(now).toISOString()},offer,
     price:{score:.7,spread:0,until:now+600000,prices:[{more:.7},{more:.7}]},
     availability:{club:"BKN",until:now+600000}};
   const result=await enrich([c],kv,()=>assert.fail("cache-only historical replay"),now,0);
   assert.equal(result.calls,0);
   return offer.history;
 };
 const initial=await run(games,now-3000);
 assert.deepEqual(initial.rates.find(w=>w.n===20),{n:20,hits:19,pushes:0});
 const prior=JSON.stringify(cache.find(([k])=>k==="rolling"));
 const older=await run(games.slice(1,6),now-2000);
 assert.deepEqual(older.rates.map(w=>w.n),[5]);
 assert.equal(JSON.stringify(cache.find(([k])=>k==="rolling")),prior);
 const latest=await run(games.slice(0,5),now-1000);
 assert.deepEqual(latest.rates.find(w=>w.n===20),{n:20,hits:19,pushes:0});
 // An explicit dispute in an older fragment must still withdraw the segment.
 const corrected=[{...games[1],stats:{rebounds:1}},...games.slice(2,6)];
 assert.deepEqual((await run(corrected,now-500)).rates.map(w=>w.n),[5]);
 assert.equal((await run(games.slice(0,5),now-100)).rates.some(w=>w.n===20),false);
});
