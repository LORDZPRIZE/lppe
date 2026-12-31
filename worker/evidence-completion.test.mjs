import test from "node:test";
import assert from "node:assert/strict";
import {collectFreeBoard,recheckRetainedAvailability,rosterObservation} from "./free-board.js";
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

test("the reserved near-start NHL evidence opportunity prioritizes a multi-athlete roster gap, without starving history after an attempt",async()=>{
 const {targetedEvidence}=await import("./free-board.js");
 const strong={...quote,rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const skater={...strong,player:"Other Skater",playerId:"p2"};
 const prior={offers:[strong,skater]};
 assert.equal(targetedEvidence(prior,sport,now),"roster");
 const malformed={offers:prior.offers.map(o=>({...o,rosterIssue:"lineup_malformed"}))};
 assert.equal(targetedEvidence(malformed,sport,now),"roster");
 assert.equal(targetedEvidence({...malformed,focus:sport,historyStats:{evidenceRefresh:"roster",evidenceAttempted:true}},sport,now),"history");
 assert.equal(targetedEvidence({offers:[{...strong,history:{games:20},rosterIssue:"lineup_malformed"}]},sport,now),"roster");
 assert.equal(targetedEvidence({offers:[strong,{...strong,market:"Goals"}]},sport,now),"history");
 assert.equal(targetedEvidence({offers:[strong,{...skater,blockers:["availability_hold"]}]},sport,now),"history");
 assert.equal(targetedEvidence({offers:[strong,{...skater,eventId:"different"}]},sport,now),"history");
 assert.equal(targetedEvidence({...prior,focus:sport,historyStats:{evidenceRefresh:"roster",evidenceAttempted:true}},sport,now),"history");
 assert.equal(targetedEvidence({...prior,focus:"football_nfl",historyStats:{evidenceRefresh:"roster",evidenceAttempted:true}},sport,now),"roster");
 assert.equal(targetedEvidence({offers:prior.offers.map(q=>({...q,eventStart:iso(3*3600000)}))},sport,now),null);
});

test("short overlapping exact-club cached logs extend research windows without extending model history or lookup budget",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const {historyCheck,normal}=await import("./sport-checks.js");
 const key=JSON.stringify([sport,event,id,normal(player)]);
 const mem=new Map(),store={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
 const candidate=(side="more",club="BOS")=>({offer:{books:2,blockers:[]},sport,
   line:{league:"NHL",player,playerId:id,eventId:event,eventStart:start,market:quote.market,period:"Full game",
     id:"projection",line:2.5,sides:[{side,tier:"standard"}]},
   price:{score:side==="more"?.64:.36,spread:.02,until:now+60000,prices:[{more:.64},{more:.64}]},
   availability:{club,until:now+60000}});
 const games=Array.from({length:24},(_,i)=>({...log.games[0],event_id:"window"+i,commence_time:iso(-(i+1)*86400000),stats:{shots_on_goal:i%3?4:1}}));
 const older={...log,games:games.slice(4)},current={...log,games:games.slice(0,10)};
 mem.set("free-history/v1",[[key,{time:now-60000,log:older}]]);
 await enrich([candidate()],store,()=>assert.fail("unexpected provider lookup"),now,0);
 const rolling=mem.get("free-history/v1").find(([id])=>id==="rolling");
 const currentItem={time:now-25000,log:current};
 mem.set("free-history/v1",[[key,currentItem],rolling]);
 const [more,less]=[candidate(),candidate("less")];
 const ordinary=historyCheck(more.line,current,sport,now,"BOS");
 const result=await enrich([more,less],store,()=>assert.fail("unexpected provider lookup"),now,0);
 assert.equal(result.calls,0);
 assert.equal(more.offer.history.games,10);
 assert.equal(more.offer.history.forecast,ordinary.forecast);
 assert.equal(more.offer.history.support,ordinary.support);
 for(const row of [more,less])assert.deepEqual(row.offer.history.rates.map(r=>r.n),[5,10,15,20]);
 for(const r of more.offer.history.rates)assert.equal(r.hits+less.offer.history.rates.find(x=>x.n===r.n).hits+r.pushes,r.n);
 assert.equal(mem.get("free-history/v1")[0][1].time,currentItem.time);
 const reject=async (fresh,club="BOS")=>{
   mem.set("free-history/v1",[[key,{...currentItem,log:fresh}],rolling]);
   const c=candidate("more",club);
   await enrich([c],store,()=>assert.fail("unexpected provider lookup"),now,0);
   assert.ok(!c.offer.history?.rates?.some(r=>r.n===15||r.n===20));
 };
 await reject({...current,games:current.games.map((g,i)=>i===5?{...g,stats:{shots_on_goal:99}}:g)});
 await reject({...current,games:current.games.map((g,i)=>i===5?{...g,stats:{}}:g)});
 await reject({...current,games:current.games.map(g=>({...g,event_id:"disjoint"+g.event_id}))});
 await reject(current,"NYR");
});

test("a shared NHL missing-game roster request stays inside the existing reservation and requires actual positive evidence",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const other={...quote,player:"Other Skater",playerId:"p2"},strong={...quote,rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const marketOdds=odds.map(g=>({...g,bookmakers:g.bookmakers.map(b=>({...b,markets:b.markets.map(m=>({...m,
   outcomes:m.outcomes.flatMap(o=>[o,{...o,description:other.player,player_id:other.playerId,book_outcome_id:o.book_outcome_id+"-other"}])}))}))}));
 for(const headroom of [true,false]){
   const f=fixture({prior:strong,records:[],history:false});
   const prior=f.kv.get("free-board/v1");
   prior.offers.push({...other,rosterIssue:strong.rosterIssue,blockers:strong.blockers},
     {...strong,sport:"football_nfl",league:"NFL",eventId:"future",eventStart:iso(3*3600000)});
   prior.rotation.push("football_nfl");
   f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
   const headers=headroom?{"X-Daily-Limit":"1000","X-Daily-Remaining":"100"}:{};
   const lineups={games:[{event_id:event,commence_time:start,teams:[{team_abbr:"BOS",updated_at:iso(-1000),
     status:"confirmed",players:[{player_id:id,player_name:player,status:"confirmed",role:"active"},
       {player_id:other.playerId,player_name:other.player,status:"expected",role:"active"}]}]}]};
   t.mock.method(globalThis,"fetch",async url=>{
     const path=new URL(url).pathname;f.calls.push(path);
     if(path.endsWith("/odds"))return Response.json(marketOdds,{headers});
     if(path.endsWith("/lineups"))return Response.json(lineups,{headers});
     assert.fail("unreserved provider request "+path);
   });
   await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
   const board=f.kv.get("free-board/v1");
   assert.equal(board.historyStats.evidenceRefresh,"roster");
   assert.equal(board.historyStats.evidenceAttempted,headroom);
   assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,...(headroom?[`/v1/sports/${sport}/lineups`]:[])]);
   const known=board.offers.filter(o=>o.sport===sport&&o.playerId===id);
   assert.equal(known.length,2);
   for(const row of known)assert.equal(row.confirmedUntil>now,headroom);
   assert.ok(board.offers.filter(o=>o.sport===sport&&o.playerId===other.playerId).every(o=>!o.confirmedUntil));
   assert.ok(board.offers.filter(o=>o.sport===sport).every(o=>o.score===undefined));
 }
});

test("an explicit ambiguous-player response cools down the exact athlete for 30 minutes and frees the existing history slot",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const mem=new Map(),store={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
  const candidate=(pid=id,label=player,score=.66,at=now,game=event)=>({offer:{books:2,blockers:["history_unverified"]},sport,
    line:{league:"NHL",player:label,playerId:pid,eventId:game,eventStart:start,market:quote.market,period:"Full game",
      id:"projection",line:2.5,sides:[{side:"more",tier:"standard"}]},
    price:{score,spread:.02,until:at+60000,prices:[{more:score},{more:score}]},
    availability:{reason:"availability_unverified"}});
  const a=candidate();
  const first=await enrich([a],store,async()=>({failure:"ambiguous_player"}),now,1);
  assert.equal(first.calls,1);assert.ok(a.offer.blockers.includes("ambiguous_player"));
  const nextTime=now+900000;
  t.mock.timers.setTime(nextTime);
  const retry=candidate(id,player,.66,nextTime,"another-game");
  const b=candidate("other","Other Skater",.61,nextTime);
  const calls=[];
  const result=await enrich([retry,b],store,async path=>{
    calls.push(path);return {...log,player_id:"other",player_name:"Other Skater"};
  },nextTime,1);
  assert.equal(result.calls,1);assert.equal(calls.length,1);assert.match(calls[0],/Other%20Skater/);
  assert.ok(retry.offer.blockers.includes("ambiguous_player"));assert.equal(retry.offer.history,undefined);
  assert.equal(b.offer.history.games,20);assert.equal(b.offer.score,undefined);
  const after=now+1800000;t.mock.timers.setTime(after);
  const expired=candidate(id,player,.66,after);
  const resumed=await enrich([expired],store,async()=>log,after,1);
  assert.equal(resumed.calls,1);assert.equal(expired.offer.history.games,20);
  assert.equal(expired.offer.score,undefined);
});

test("the existing optional evidence reservation is usable with a single eligible sport, never without quota headroom",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  for(const [reserved,headroom] of [[true,true],[true,false],[false,true]]){
    const prior={...quote,history:{games:20},rosterIssue:"game_not_listed",blockers:["availability_unverified"]};
    const f=fixture({prior,records:[]});
    if(reserved)f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
    const headers=headroom?{"X-Daily-Limit":"1000","X-Daily-Remaining":"100"}:{};
    const lineup={games:[{event_id:event,commence_time:start,teams:[{team_abbr:"BOS",updated_at:iso(-1000),
      status:"confirmed",players:[{player_id:id,player_name:player,status:"confirmed",role:"active"}]}]}]};
    t.mock.method(globalThis,"fetch",async url=>{
      const path=new URL(url).pathname;f.calls.push(path);
      if(path.endsWith("/odds"))return Response.json(odds,{headers});
      if(path.endsWith("/lineups"))return Response.json(lineup,{headers});
      assert.fail("unexpected provider request "+path);
    });
    await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
    const expected=reserved&&headroom;
    assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,...(expected?[`/v1/sports/${sport}/lineups`]:[])]);
    const rows=f.kv.get("free-board/v1").offers;
    assert.equal(rows.length,2);
    for(const row of rows)assert.equal(row.confirmedUntil>now,expected);
    assert.equal(f.kv.get("free-board/v1").historyStats.evidenceAttempted??false,expected);
  }
});

test("rolling history rejects a known missing played game inside overlapping log date ranges",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const key=JSON.stringify([sport,event,id,"fixtureplayer"]);
  const mem=new Map(),store={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
  const candidate=()=>({offer:{books:2,blockers:[]},sport,
    line:{league:"NHL",player,playerId:id,eventId:event,eventStart:start,market:quote.market,period:"Full game",
      id:"projection",line:2.5,sides:[{side:"more",tier:"standard"}]},
    price:{score:.64,spread:.02,until:now+60000,prices:[{more:.64},{more:.64}]},
    availability:{club:"BOS",until:now+60000}});
  const games=Array.from({length:24},(_,i)=>({...log.games[0],event_id:"known"+i,commence_time:iso(-(i+1)*86400000),
    stats:{shots_on_goal:i%3?4:1}}));
  const prior={...log,games:games.slice(4)};
  mem.set("free-history/v1",[[key,{time:now-60000,log:prior}]]);
  await enrich([candidate()],store,()=>assert.fail("unexpected provider lookup"),now,0);
  const rolling=mem.get("free-history/v1").find(([id])=>id==="rolling");
  for(const [sample,extend] of [[games.slice(0,10),true],[games.slice(0,10).filter((g,i)=>i!==6),false],
    // Reverse: current has a game absent in the old overlapping segment.
    [games.slice(0,10).map((g,i)=>i===6?{...g,event_id:"different-event"}:g),false]]){
    const current={...log,games:sample};
    mem.set("free-history/v1",[[key,{time:now-25000,log:current}],rolling]);
    const c=candidate();const result=await enrich([c],store,()=>assert.fail("unexpected provider lookup"),now,0);
    assert.equal(result.calls,0);
    assert.equal(c.offer.history.games,sample.length);
    assert.equal(c.offer.history.rates.some(w=>w.n===20),extend);
  }
});

test("lineup diagnostics distinguish missing events, mismatched same-start IDs, time conflicts and empty payloads without exposing identities",async()=>{
  const {rosterObservation}=await import("./free-board.js");
  const row=(eid,time=start)=>({eventId:eid,eventStart:time,sides:[{tier:"standard"}]});
  const lines=[row("exact"),row("exact"),row("time-conflict"),row("missing"),row("later",iso(86400000))];
  const games=[{event_id:"exact",commence_time:start},{event_id:"time-conflict",commence_time:iso(7200000)},
    {event_id:"other-provider-id",commence_time:start}];
  const result=rosterObservation(lines,{games},false,now);
  assert.deepEqual(result,{source:"cache",status:"listed",evaluatedAt:new Date(now).toISOString(),
    oddsGames:3,providerGames:3,matchedEvents:1,timeConflicts:1,missingEvents:1,sameStartOtherId:1,
    providerTiming:{past:0,upcomingToday:3,futureOtherDay:0,unknownOrConflicting:0}});
  assert.doesNotMatch(JSON.stringify(result),/other-provider-id|time-conflict|exact"/);
  assert.deepEqual(rosterObservation(lines,{games:[
    {event_id:"past",commence_time:iso(-1000)},
    {event_id:"today",commence_time:start},{event_id:"today",commence_time:start},
    {event_id:"tomorrow",commence_time:iso(86400000)},
    {event_id:"uncertain",commence_time:"2026-12-22T10:00:00"},
    {event_id:"conflict",commence_time:start},{event_id:"conflict",commence_time:iso(86400000)},
  ]},true,now).providerTiming,{past:1,upcomingToday:1,futureOtherDay:1,unknownOrConflicting:2});
  assert.equal(rosterObservation(lines,{games:[]},true,now).status,"empty");
  assert.equal(rosterObservation(lines,{failure:"provider_http_503"},true,now).status,"failed");
  assert.equal(rosterObservation(lines,{games:"bad"},false,now).status,"malformed");
  assert.equal(rosterObservation(lines,null,false,now).status,"unavailable");
});

test("research-only history slots favor the exact athlete covering more distinct Standard sides, without displacing verification-ready players",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const c=(pid,label,score,point=2.5,side="more",active=false)=>({
    offer:{books:2,blockers:[]},sport,line:{league:"NHL",player:label,playerId:pid,eventId:event,eventStart:start,
      market:quote.market,period:"Full game",id:"projection",line:point,sides:[{side,tier:"standard"}]},
    price:{score,spread:.02,until:now+60000,prices:[{more:score},{more:score}]},
    availability:active?{until:now+60000,club:"BOS"}:{reason:"availability_unverified"}
  });
  for(const hasReady of [false,true]){
    const narrow=c("one","Single Side",.58);
    const more=c("wide","Wide Player",.55),less=c("wide","Wide Player",.45,2.5,"less"),
      another=c("wide","Wide Player",.54,3.5);
    const ready=c("ready","Ready Player",.61,2.5,"more",true);
    const rows=[narrow,{...narrow,offer:{...narrow.offer}},more,less,another,...(hasReady?[ready]:[])];
    const expected=hasReady?ready:more,calls=[];
    const result=await enrich(rows,{get:async()=>[],put:async()=>{}},async path=>{
      calls.push(path);return {...log,player_id:expected.line.playerId,player_name:expected.line.player};
    },now,1);
    assert.equal(result.calls,1);assert.deepEqual(calls,[sport+"/players/"+encodeURIComponent(expected.line.player)+"/games?limit=30"]);
    if(!hasReady)for(const row of [more,less,another]){
      assert.equal(row.offer.history.games,20);
      assert.equal(row.offer.score,undefined);
    }
  }
});

test("an intervening sport refresh cannot erase an actually attempted NHL roster turn",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const strong={...quote,rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const other={...strong,player:"Other Skater",playerId:"p2"};
 const f=fixture({prior:strong,records:[],history:false});
 const prior=f.kv.get("free-board/v1");
 prior.offers.push(other);
 prior.focus="basketball_nba";
 prior.historyStats={evidenceRefresh:"roster",evidenceAttempted:true};
 f.storage.set("coverage:evidence",{[sport]:{kind:"roster",slot:slot-1800000}});
 f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
 const headers={"X-Daily-Limit":"1000","X-Daily-Remaining":"100"};
 t.mock.method(globalThis,"fetch",async url=>{
   const path=new URL(url).pathname;f.calls.push(path);
   if(path.endsWith("/odds"))return Response.json(odds,{headers});
   if(path.includes("/players/"))return Response.json(log,{headers});
   if(path.endsWith("/lineups"))return Response.json({games:[]},{headers});
   assert.fail("unexpected request "+path);
 });
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
 const board=f.kv.get("free-board/v1");
 assert.equal(board.historyStats.evidenceRefresh,"history");
 assert.equal(board.historyStats.evidenceAttempted,true);
 assert.equal(f.calls.length,2);
 assert.match(f.calls[1],/\/players\//);
 assert.equal(f.storage.get("coverage:evidence")[sport].kind,"history");
 assert.ok(board.offers.every(o=>!o.confirmedUntil&&!o.score));
 assert.ok(board.offers.every(o=>o.history?.games===20));
});

test("only a recent actual roster attempt for the same sport changes the optional NHL turn",async()=>{
 const {targetedEvidence}=await import("./free-board.js");
 const strong={...quote,rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const prior={offers:[strong,{...strong,player:"Other Skater",playerId:"p2"}],focus:"basketball_nba"};
 assert.equal(targetedEvidence(prior,sport,slot,{[sport]:{kind:"roster",slot:slot-1800000}}),"history");
 for(const attempts of [{},{basketball_nba:{kind:"roster",slot:slot-900000}},
   {[sport]:{kind:"roster",slot:slot-3*3600000}},{[sport]:{kind:"roster",slot:slot+900000}},
   {[sport]:{kind:"history",slot:slot-1800000}}])
   assert.equal(targetedEvidence(prior,sport,slot,attempts),"roster");
});

test("a planned NHL history turn without confirmed free headroom does not replace the last actual roster attempt",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const strong={...quote,rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const f=fixture({prior:strong,records:[],history:false});
 f.kv.get("free-board/v1").offers.push({...strong,player:"Other Skater",playerId:"p2"});
 const ledger={[sport]:{kind:"roster",slot:slot-1800000}};
 f.storage.set("coverage:evidence",ledger);
 f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
 t.mock.method(globalThis,"fetch",f.fetch);
 await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
 const board=f.kv.get("free-board/v1");
 assert.equal(board.historyStats.evidenceRefresh,"history");
 assert.equal(board.historyStats.evidenceAttempted,false);
 assert.equal(f.calls.length,1);
 assert.deepEqual(f.storage.get("coverage:evidence"),ledger);
 assert.ok(board.offers.every(o=>!o.confirmedUntil&&!o.score));
});

test("an NHL targeted history reservation repairs a stale short exact log only with confirmed quota headroom",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  for(const [reserved,headroom] of [[true,true],[true,false],[false,true]])for(const games of [
    log.games.slice(0,5),
    // Twenty rows is not twenty playable, unique, stat-bearing finals.
    [...log.games.slice(0,5),...log.games.slice(5,10).map(g=>({...g,event_id:"dnp-"+g.event_id,did_not_play:true,stats:{}})),
      ...log.games.slice(10,15).map(g=>({...g,stats:{}})),...log.games.slice(0,5)]
  ]){
    const prior={...quote,history:{games:5},rosterIssue:"game_not_listed",blockers:["availability_unverified","insufficient_games"]};
    const f=fixture({prior,records:[],history:false});
    const key=JSON.stringify([sport,event,id,"fixtureplayer"]);
    f.kv.set("free-history/v1",[[key,{time:now-1800001,log:{...log,games}}]]);
    if(reserved)f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
    const headers=headroom?{"X-Daily-Limit":"1000","X-Daily-Remaining":"100"}:{};
    t.mock.method(globalThis,"fetch",async url=>{
      const path=new URL(url).pathname;f.calls.push(path);
      if(path.endsWith("/odds"))return Response.json(odds,{headers});
      if(path.endsWith("/games"))return Response.json(log,{headers});
      assert.fail("unexpected provider request "+path);
    });
    await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage");
    const expected=reserved&&headroom,board=f.kv.get("free-board/v1");
    assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,...(expected?[`/v1/sports/${sport}/players/Fixture%20Player/games`]:[])]);
    assert.equal(board.historyStats.evidenceAttempted??false,expected);
    assert.equal(board.historyStats.calls,expected?1:0);
    assert.equal(board.offers.length,2);
    for(const row of board.offers){
      assert.equal(row.history.games,expected?20:5);assert.equal(row.confirmedUntil,undefined);
      assert.equal(row.score,undefined);
    }
  }
});


test("malformed lineup payloads must preserve fresh odds, fail closed, and cannot poison the cache",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const valid={games:[{event_id:event,commence_time:start,teams:[{team_abbr:"BOS",updated_at:iso(-1000),status:"confirmed",
   players:[{player_id:id,player_name:player,status:"confirmed",role:"starter"}]}]}]};
 const headers={"X-Daily-Limit":"1000","X-Daily-Remaining":"100"};
 const rosterKey="free-roster/v1/"+sport;
 for(const [payload,field] of [
   [{unrecognized:[]}, "games_missing"],
   [{games:"bad"}, "games_not_array"],
   [{games:[null]}, "event_rows_invalid"],
   [{games:[{teams:[]}]}, "event_rows_invalid"],
   [{games:[{event_id:event,teams:"bad"}]}, "team_rows_invalid"],
   [{games:[{event_id:event,teams:[null]}]}, "team_rows_invalid"],
   [{games:[{event_id:event,teams:[{team_abbr:"BOS",players:"bad"}]}]}, "player_rows_invalid"],
   [{games:[{event_id:event,teams:[{team_abbr:"BOS",players:[null]}]}]}, "player_rows_invalid"],
 ]) {
   const f=fixture({records:[positive]});
   f.kv.set(rosterKey,valid);
   t.mock.method(globalThis,"fetch",async url=>{
     const path=new URL(url).pathname;f.calls.push(path);
     if(path.endsWith("/odds"))return Response.json(odds,{headers});
     if(path.endsWith("/lineups"))return Response.json(payload,{headers});
     assert.fail("unexpected request "+path);
   });
   const result=await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,
     {only:"nhl",oddsOnly:true,rosterRefresh:true,initialHeadroom:true});
   assert.equal(result.report,"current",field);
   assert.equal(result.offers.length,2,field);
   assert.equal(result.rosterCoverage.status,"malformed",field);
   assert.equal(result.rosterCoverage.malformedField,field);
   assert.equal(result.rosterCoverage.malformedObservedAt,iso(0));
   assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,`/v1/sports/${sport}/lineups`]);
   assert.ok(result.offers.every(o=>!o.confirmedUntil&&!o.score&&o.rosterIssue==="lineup_malformed"),field);
   assert.deepEqual(f.kv.get(rosterKey),{failure:"lineup_malformed",malformedField:field,observedAt:iso(0)});

   f.calls.length=0;
   const replay=await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,
     {only:"nhl",oddsOnly:true,initialHeadroom:true});
   assert.equal(replay.report,"current");
   assert.equal(replay.offers.length,2);
   assert.equal(replay.rosterCoverage.malformedField,field);
   assert.equal(replay.rosterCoverage.malformedObservedAt,iso(0));
   assert.ok(replay.offers.every(o=>!o.confirmedUntil&&!o.score));
   assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`]);
 }
});

test("a full collector failure keeps only the previous same-day scheduling horizon, never stale NBA prices",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const nba="basketball_nba",oldNBA={...quote,sport:nba,league:"NBA",eventId:"nba-pending",
    observedAt:iso(-31*60000),quoteExpiry:now-1000,score:.65,confirmedUntil:now+600000,eventStart:iso(2*3600000)};
  const {rotateTargets}=await import("./free-board.js");
  for(const failed of [true,false]){
    const f=fixture({prior:oldNBA,records:[],history:false});
    f.kv.get("free-board/v1").todaySportEnds={[nba]:Date.parse(oldNBA.eventStart)};
    t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
    const shards=[];
    const collectSport=async ({league})=>{
      shards.push(league);
      if(league==="nba"&&failed)throw Error("fixture collector failure");
      return {offers:league==="nhl"?[{...quote,observedAt:iso(-1000),blockers:["availability_unverified"]}]:[],
        report:league==="nhl"?"current":"no events",candidates:[],headroom:false,resumeAt:0};
    };
    await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,{collectSport});
    const board=f.kv.get("free-board/v1");
    assert.equal(shards.filter(l=>l==="nba").length,1);
    assert.equal(board.reports.nba,failed?"collector failed":"no events");
    assert.ok(board.offers.every(o=>o.sport!==nba));
    assert.equal(board.todaySportEnds[nba],failed?Date.parse(oldNBA.eventStart):undefined);
    const next=rotateTargets(board,slot+900000,1,{[sport]:slot}).targets;
    assert.deepEqual(next,[failed?nba:sport]);
  }
});

test("NHL roster calendar labels explain a date-only feed without inventing event times or matches",async()=>{
  const {rosterObservation}=await import("./free-board.js");
  const row={eventId:"odds-event",eventStart:start,sides:[{tier:"standard"}]};
  const games=[
    {event_id:1,game_date:"2026-12-21"},{event_id:2,game_date:"2026-12-22"},
    {event_id:2,game_date:"2026-12-22"},{event_id:3,game_date:"2026-12-23"},
    {event_id:4,game_date:"2026-12-22"},{event_id:4,game_date:"2026-12-23"},
    {event_id:5,game_date:"2026-02-30"},{event_id:6},
  ];
  const result=rosterObservation([row],{games},true,now);
  assert.deepEqual(result.providerDateLabels,{beforeToday:1,today:1,afterToday:1,unknownOrConflicting:3});
  assert.deepEqual(result.providerTiming,{past:0,upcomingToday:0,futureOtherDay:0,unknownOrConflicting:6});
  assert.equal(result.matchedEvents,0);assert.equal(result.missingEvents,1);assert.equal(result.sameStartOtherId,0);
  assert.doesNotMatch(JSON.stringify(result),/odds-event|2026-12-21|2026-12-23/);
});

test("failed NBA shards leave no partial odds or roster evidence and log only bounded failure details",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const logs=t.mock.method(console,"log",()=>{});
  const network=t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
  for(const stage of ["merge","badIndex","remote","writeCooldown","readCooldown"]){
    const f=fixture({records:[],history:false});
    const get=f.storage.get.bind(f.storage),put=f.storage.put.bind(f.storage);
    let rejectRead=false;
    f.storage.get=k=>{
      if(rejectRead&&k==="propLineResume"){rejectRead=false;throw Error("Too many subrequests: private detail");}
      return get(k);
    };
    f.storage.put=(k,v)=>{
      if(k==="propLineResume"&&stage==="writeCooldown")throw Error("private detail");
      return put(k,v);
    };
    const collectSport=async ({league})=>{
      const result={offers:[],report:"no events",candidates:[],headroom:false,resumeAt:0};
      if(stage==="readCooldown"&&league==="cfb")rejectRead=true;
      if(league==="nhl")return {...result,offers:[{...quote,observedAt:iso(-1000)}],report:"current"};
      if(league!=="nba")return result;
      if(stage==="remote")throw new TypeError("private detail");
      return {...result,report:"current",holds:[{athlete:"ghost"}],rosterCoverage:{status:"listed"},
        offers:[{...quote,sport:"basketball_nba",league:"NBA"},...(stage==="badIndex"?[]:[null])],
        candidates:stage==="badIndex"?[{index:0,line:{},price:{},availability:{}},{index:5}]:[],
        resumeAt:stage==="writeCooldown"?now+60000:0};
    };
    const before=logs.mock.callCount();
    await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,{collectSport});
    const board=f.kv.get("free-board/v1");
    assert.equal(board.reports.nba,"collector failed");
    assert.deepEqual(board.offers.map(o=>o.sport),[sport]);
    assert.equal(board.historyStats.rosterCoverage.nba,undefined);
    assert.equal(f.kv.get("roster-holds/v1")?.nba,undefined);
    const entries=logs.mock.calls.slice(before).map(c=>c.arguments);
    assert.ok(!JSON.stringify(entries).includes("private detail"));
    const failure=entries.find(([name])=>name==="Free board collector failure");
    assert.ok(failure,stage);
    assert.equal(JSON.parse(failure[1]).stage,stage==="badIndex"?"merge":stage);
    if(stage==="readCooldown"){
      const failed=board.coverageChecks.find(x=>x.collectorFailure?.stage==="readCooldown");
      assert.deepEqual(failed?.collectorFailure,{stage:"readCooldown",kind:"resource_limit"});
    }
  }
  assert.equal(network.mock.callCount(),0);
});

test("failed game logs cannot supply history from a lookup or the retained cache",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const key=JSON.stringify([sport,event,id,"fixtureplayer"]);
 const bad={...log,failure:"provider_http_503"};
 const candidate=()=>({offer:{books:2,blockers:["history_unverified"]},sport,
   line:{league:"NHL",player,playerId:id,eventId:event,eventStart:start,market:quote.market,period:"Full game",
     id:"projection",line:2.5,sides:[{side:"more",tier:"standard"}]},
   price:{score:.64,spread:.02,until:now+60000,prices:[{more:.64},{more:.64}]},
   availability:{club:"BOS",until:now+60000}});
 const mem=new Map();
 const store={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
 const fresh=candidate();
 const result=await enrich([fresh],store,async()=>bad,now,1);
 assert.equal(result.calls,1);
 assert.equal(fresh.offer.history,undefined);
 assert.ok(fresh.offer.blockers.includes("provider_http_503"));
 assert.ok(!mem.get("free-history/v1")?.some(([id])=>id===key));
 mem.set("free-history/v1",[[key,{time:now-1000,log:bad}]]);
 const retained=candidate();
 await enrich([retained],store,()=>assert.fail("unexpected provider lookup"),now,0);
 assert.equal(retained.offer.history,undefined);
});


test("scheduled roster supplement forwards definitive status holds to DFS only for the matching game",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const headers={"X-Daily-Limit":"1000","X-Daily-Remaining":"100"};
  for(const [patch,offset,expected,gameDate] of [
    [{status:"out"},0,true],[{active:false},0,true],[{injury_status:"not playing"},0,true],
    [{status:"questionable"},0,false],[{role:"inactive"},60000,false],[{status:"confirmed"},0,false],
    [{status:"out"},0,false,"2026-12-21"],[{status:"out"},0,true,"2026-12-22"]
  ]) {
    const f=fixture({records:[]});
    const roster={games:[{event_id:event,commence_time:new Date(Date.parse(start)+offset).toISOString(),game_date:gameDate,
      teams:[{team_abbr:"BOS",updated_at:iso(-1000),status:"confirmed",players:[
        {player_id:id,player_name:player,status:"confirmed",role:"starter",...patch}
      ]}]}]};
    t.mock.method(globalThis,"fetch",async url=>{
      const path=new URL(url).pathname;f.calls.push(path);
      if(path.endsWith("/odds"))return Response.json(odds,{headers});
      if(path.endsWith("/lineups")){assert.equal(new URL(url).searchParams.has("date"),false);return Response.json(roster,{headers});}
      assert.fail("unexpected provider request "+path);
    });
    const result=await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,
      {only:"nhl",oddsOnly:true,rosterRefresh:true,initialHeadroom:true});
    assert.equal(f.calls.length,2);
    assert.equal(result.holds?.length,expected?1:0,JSON.stringify({patch,offset}));
    if(expected){
      assert.equal(result.holds[0].statusCategory,"inactive");
      assert.ok(result.offers.every(o=>o.blockers.includes("availability_hold")&&!o.confirmedUntil));
    }
  }
});

test("recent prior-day-only NHL receipts reserve a near-start shared roster retry for moderate consensus",async()=>{
 const {targetedEvidence,rosterObservation}=await import("./free-board.js");
 const oddsLine={eventId:event,eventStart:start,sides:[{tier:"standard"}]};
 const previousDay={games:Array.from({length:11},(_,i)=>({event_id:"old"+i,game_date:"2026-12-21"}))};
 const receipt=rosterObservation([oddsLine],previousDay,true,now-15*60000);
 const a={...quote,reference:.53,consensus:{n:2,probability:.53},rosterIssue:"game_not_listed",
  blockers:["availability_unverified","history_unverified"]};
 const b={...a,player:"Other Skater",playerId:"p2"};
 const prior={offers:[a,b],historyStats:{rosterCoverage:{nhl:receipt}}};
 assert.equal(targetedEvidence(prior,sport,slot),"roster");
 assert.equal(targetedEvidence({offers:prior.offers},sport,slot),null);
 for(const changed of [
  {status:"malformed"},{matchedEvents:1,missingEvents:0},{sameStartOtherId:1},
  {evaluatedAt:iso(1)},{evaluatedAt:iso(-3*3600000)},
  {providerDateLabels:{...receipt.providerDateLabels,beforeToday:10,today:1}},
  {providerDateLabels:{...receipt.providerDateLabels,unknownOrConflicting:1}}
 ]) assert.equal(targetedEvidence({...prior,historyStats:{rosterCoverage:{nhl:{...receipt,...changed}}}},sport,slot),null);
 for(const offers of [[a,{...a,market:"Goals"}],[a,{...b,eventId:"other"}],
   [a,{...b,blockers:["availability_hold"]}],[a,{...b,books:1,consensus:{n:1}}],
   [a,{...b,tier:"goblin"}],[a,{...b,line:3}],[a,{...b,rosterIssue:"lineup_expected"}],
   [a,{...b,eventStart:iso(3*3600000)}]]) {
   assert.equal(targetedEvidence({...prior,offers},sport,slot),null);
 }
 assert.equal(targetedEvidence(prior,sport,slot,{[sport]:{kind:"roster",slot:slot-900000}}),null);
 assert.equal(targetedEvidence(prior,sport,slot,{[sport]:{kind:"roster",slot:slot-1800000}}),"roster");
 const strong={...a,reference:.62,consensus:{n:2,probability:.62}};
 assert.equal(targetedEvidence({...prior,offers:[strong,b]},sport,slot,{[sport]:{kind:"roster",slot:slot-900000}}),"history");
});

test("prior-day NHL retry reuses the reserved second read; old roster stays unconfirmed, matching fresh roster recovers",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const {rosterObservation}=await import("./free-board.js");
 const old={games:[{event_id:"yesterday",game_date:"2026-12-21",teams:[{team_abbr:"BOS",status:"confirmed",
   updated_at:iso(-1000),players:[{player_id:id,player_name:player,role:"active",status:"confirmed"}]}]}]};
 const current={games:[{event_id:event,game_date:"2026-12-22",commence_time:start,teams:[{team_abbr:"BOS",status:"confirmed",
   updated_at:iso(-1000),players:[{player_id:id,player_name:player,role:"active",status:"confirmed"}]}]}]};
 const a={...quote,reference:.53,consensus:{n:2,probability:.53},rosterIssue:"game_not_listed",blockers:["availability_unverified","history_unverified"]};
 const receipt=rosterObservation([{eventId:event,eventStart:start,sides:[{tier:"standard"}]}],old,true,now-900000);
 const wrongDate={games:[{...old.games[0],event_id:event}]};
 for(const isolated of [false,true])for(const [payload,headroom,reserved,clear] of [[old,true,true,false],[wrongDate,true,true,false],[{games:[]},true,true,false],[current,true,true,true],[current,false,true,false],[current,true,false,false]]) {
  const f=fixture({prior:a,records:[],history:true});
  const before=f.kv.get("free-board/v1");before.offers.push({...a,player:"Other Skater",playerId:"p2"});
  before.historyStats={rosterCoverage:{nhl:receipt}};
  f.kv.set("free-roster/v1/"+sport,old);
  if(reserved)f.storage.set("coverageReads",{day:"2026-12-22",slot,count:1});
  const headers=headroom?{"X-Daily-Limit":"1000","X-Daily-Remaining":"100"}:{};
  t.mock.method(globalThis,"fetch",async url=>{
   const path=new URL(url).pathname;f.calls.push(path);
   if(path.endsWith("/odds"))return Response.json(odds,{headers});
   if(path.endsWith("/lineups")){
    // The provider's unfiltered reply remained yesterday's roster; only a
    // date-scoped request can reach today's fixture. Never add a fallback call.
    const today=new URL(url).searchParams.get("date")==="2026-12-22";
    return Response.json(today?payload:old,{headers});
   }
   assert.fail("unexpected provider request "+path);
  });
  const collectSport=isolated?async input=>{
    const local=new Map([["propLineResume",input.resumeAt]]);local.put=local.set;
    return collectFreeBoard(f.env,slot,()=>assert.fail(),local,null,{only:input.league,
      oddsOnly:input.oddsOnly,initialHeadroom:input.headroom,rosterRefresh:input.rosterRefresh,dateScopedRoster:input.dateScopedRoster});
  }:null;
  await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,"coverage",{collectSport});
  const after=f.kv.get("free-board/v1");
  assert.deepEqual(f.calls,[`/v1/sports/${sport}/odds`,...(reserved&&headroom?[`/v1/sports/${sport}/lineups`]:[])]);
  assert.ok(after.offers.some(o=>o.player===player),JSON.stringify(after));
  assert.equal(after.offers.some(o=>o.player===player&&o.confirmedUntil>now),clear);
  if(reserved&&headroom) {
   assert.equal(after.historyStats.evidenceAttempted,true);
   assert.equal(f.storage.get("sgo:additional").count,1);
   assert.equal(after.historyStats.rosterCoverage.nhl.matchedEvents,clear?1:0);
   assert.equal(after.historyStats.rosterCoverage.nhl.requestedDate,"2026-12-22");
  }
 }
});

test("ordinary NHL roster read uses current date when cached schedule is exclusively prior-day",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const old={games:[{event_id:"yesterday",game_date:"2026-12-21"}]};
 const current={games:[{event_id:event,game_date:"2026-12-22",commence_time:start,teams:[{
  team_abbr:"BOS",status:"confirmed",updated_at:iso(-1000),
  players:[{player_id:id,player_name:player,role:"active",status:"confirmed"}]}]}]};
 for(const [cached,expectScoped] of [[old,true],[{games:[]},false],[current,false],
   [{games:[...old.games,...current.games]},false],[{games:[{...old.games[0],game_date:"2026-12-23"}]},false]]){
  const f=fixture({records:[]});f.kv.set("free-roster/v1/"+sport,cached);
  t.mock.method(globalThis,"fetch",async url=>{
   const u=new URL(url);f.calls.push(u.pathname+u.searchParams.get("date"));
   const headers={"X-Daily-Limit":"1000","X-Daily-Remaining":"100"};
   if(u.pathname.endsWith("/odds"))return Response.json(odds,{headers});
   if(u.pathname.endsWith("/lineups"))return Response.json(u.searchParams.get("date")==="2026-12-22"?current:old,{headers});
   assert.fail("unexpected provider request "+u.pathname);
  });
  const result=await collectFreeBoard(f.env,slot,()=>assert.fail(),f.storage,null,{only:"nhl"});
  assert.deepEqual(f.calls,[`/v1/sports/${sport}/oddsnull`,`/v1/sports/${sport}/lineups${expectScoped?"2026-12-22":"null"}`]);
  assert.equal(result.offers.every(o=>o.confirmedUntil>now),expectScoped);
  assert.equal(result.rosterCoverage.requestedDate,expectScoped?"2026-12-22":undefined);
 }
});



test("a newer scheduled malformed roster withdraws retained clearance without re-clocking older failures",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const rosterKey="free-roster/v1/"+sport;
 const cleared={...quote,team:"BOS",availabilityContext:{homeName:"BOS",awayName:"NYR"},
   blockers:[],score:.66,expiresAt:now+300000,confirmedUntil:now+600000,
   clearance:"Confirmed lineup",clearanceEvidenceAt:now-1200000};
 const f=fixture({prior:cleared,records:[]});
 f.kv.delete("availability/live/v1/"+Math.floor(now/900000));
 // The collector has sanitized a newly malformed payload; even without an
 // injury snapshot this is newer than the proof on the retained odds row.
 const malformed={failure:"lineup_malformed",malformedField:"event_rows_invalid",observedAt:iso(-1000)};
 f.kv.set(rosterKey,malformed);
 const later=rosterObservation([],malformed,false,now+1800000);
 assert.equal(later.malformedObservedAt,malformed.observedAt);
 assert.equal(later.evaluatedAt,iso(1800000));
 assert.equal(later.source,"cache");
 const [blocked]=await recheckRetainedAvailability(f.env,[cleared],now);
 assert.equal(blocked.confirmedUntil,undefined);
 assert.equal(blocked.score,undefined);
 assert.equal(blocked.rosterIssue,"lineup_malformed");
 assert.ok(blocked.blockers.includes("availability_unverified"));
 // Legacy undated, stale, future and not-newer markers cannot be passed
 // off as a newer observation; a valid roster is also not a failure.
 for(const replacement of [
   {...malformed,observedAt:undefined},
   {...malformed,observedAt:iso(-1800000)},
   {...malformed,observedAt:iso(1000)},
   {...malformed,observedAt:iso(-1200000)},
   {games:[]}
 ]){
   f.kv.set(rosterKey,replacement);
   const [unchanged]=await recheckRetainedAvailability(f.env,[cleared],now);
   assert.equal(unchanged.confirmedUntil,cleared.confirmedUntil);
   assert.equal(unchanged.score,cleared.score);
 }
 assert.deepEqual(f.calls,[]);
});
