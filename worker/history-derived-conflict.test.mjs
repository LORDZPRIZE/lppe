import test from 'node:test';
import assert from 'node:assert/strict';
import {enrich} from './history-cache.js';
const now=Date.parse('2026-12-26T19:00:00Z'),minute=60000,day=86400000,iso=delta=>new Date(now+delta).toISOString();
const sport='hockey_nhl',name='Fixture Skater',id='nhl:55';
const base={league:'NHL',sport,player:name,playerId:id,eventId:'next-game',team:'BOS',opponent:'NYR',eventStart:iso(90*minute),observedAt:iso(-minute),period:'Full game',line:.5,id:'projection',sides:[{side:'less',tier:'standard'}]};
const candidate=(market,score)=>({sport,line:{...base,market},offer:{books:2,blockers:['history_unverified']},
 price:{score,spread:.02,until:now+20*minute,prices:[{more:1-score},{more:1-score}]},availability:{until:now+20*minute,club:'BOS'}});
const log=stats=>({sport_key:sport,player_name:name,player_id:id,games:Array.from({length:10},(_,i)=>({event_id:'past-'+i,
 commence_time:iso(-(i+1)*day),team_abbr:'BOS',status:'final',season_type:'regular',stats:{...stats}}))});
const key=event=>JSON.stringify([sport,event,id,'fixtureskater']);
function cache(oldAssists){let data=[[key('older-event'),{time:now-10*minute,log:log({assists:oldAssists})}],
 [key('next-game'),{time:now-5*minute,log:log({points_nhl:1,goals:0})}]];
 return {get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)},data:()=>data};}
const unexpected=()=>assert.fail('no provider read is permitted');
test('derived-stat conflict in a later market withdraws the exact athlete and previously assessed siblings',async t=>{
 t.mock.timers.enable({apis:['Date'],now});const kv=cache(3),goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,unexpected,now,0);
 assert.equal(result.calls,0);assert.equal(result.assessed,0);
 for(const c of [goals,assists]){assert.ok(c.offer.blockers.includes('conflicting_history'));assert.equal(c.offer.score,undefined);assert.equal(c.offer.history,undefined);}
 assert.equal(kv.data().filter(([k])=>k===key('next-game')||k===key('older-event')).length,0);
});
test('agreeing derived and direct exact observations preserve usable market history',async t=>{
 t.mock.timers.enable({apis:['Date'],now});const kv=cache(1),goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,unexpected,now,0);
 assert.equal(result.calls,0);assert.equal(result.assessed,2);
 assert.equal(goals.offer.history.games,10);assert.equal(assists.offer.history.games,10);
 assert.ok(!goals.offer.blockers.includes('conflicting_history'));assert.ok(!assists.offer.blockers.includes('conflicting_history'));
});
test('a reserved short-history retry checks derived conflicts against earlier sibling markets',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 let data=[[key('next-game'),{time:now-45*minute,log:log({points_nhl:3})}]];
 const kv={get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)}};
 const points=candidate('Points',.75),assists=candidate('Assists',.70);
 let reads=0;
 const result=await enrich([points,assists],kv,async()=>{reads++;return log({goals:1,assists:1});},now,1,{retryShort:true});
 assert.equal(result.calls,1);assert.equal(reads,1);assert.equal(result.assessed,0);
 for(const c of [points,assists]){assert.ok(c.offer.blockers.includes('conflicting_history'));assert.equal(c.offer.score,undefined);assert.equal(c.offer.history,undefined);}
 assert.equal(data.filter(([k])=>k===key('next-game')).length,0);
});

for(const source of ['cache','reserved lookup'])test('one exact '+source+' with contradictory duplicated raw finals cannot qualify another market',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const good=log({goals:0,assists:1,points_nhl:1});
 const conflicting={...good,games:[...good.games,{...good.games[0],stats:{goals:0,assists:3,points_nhl:3}}]};
 let data=source==='cache'?[[key('next-game'),{time:now-5*minute,log:conflicting}]]:[];
 const kv={get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)}};
 const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 let reads=0;
 const result=await enrich([goals,assists],kv,async()=>{reads++;return conflicting;},now,source==='cache'?0:1);
 assert.equal(reads,source==='cache'?0:1);
 assert.equal(result.assessed,0);
 for(const c of [goals,assists]){
   assert.ok(c.offer.blockers.includes('conflicting_history'));
   assert.equal(c.offer.history,undefined);
   assert.equal(c.offer.score,undefined);
 }
 assert.ok(!data.some(([k])=>k===key('next-game')));
});

test('consistent duplicates within a single exact log retain research without provider reads',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const good=log({goals:0,assists:1,points_nhl:1});
 const duplicated={...good,games:[...good.games,{...good.games[0]}]};
 const kv={get:async()=>[[key('next-game'),{time:now-5*minute,log:duplicated}]],put:async()=>{}};
 const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,unexpected,now,0);
 assert.equal(result.assessed,2);
 assert.equal(goals.offer.history.games,10);
 assert.equal(assists.offer.history.games,10);
});

test('opposite venue flags across exact cached final copies veto all sibling markets',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const original=log({goals:0,assists:1,points_nhl:1});
 original.games[0].is_home=true;
 const conflicting=structuredClone(original);conflicting.games[0].is_home=false;
 let data=[[key('older-event'),{time:now-10*minute,log:original}],
   [key('next-game'),{time:now-5*minute,log:conflicting}]];
 const kv={get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)}};
 const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,unexpected,now,0);
 assert.equal(result.assessed,0);
 for(const c of [goals,assists])assert.ok(c.offer.blockers.includes('conflicting_history'));
});

test('opponent contradictions across exact cached final copies veto sibling markets',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const original=log({goals:0,assists:1,points_nhl:1});
 original.games[0].opponent="New York Rangers";
 const conflicting=structuredClone(original);conflicting.games[0].opponent="New York Islanders";
 let data=[[key('older-event'),{time:now-10*minute,log:original}],
   [key('next-game'),{time:now-5*minute,log:conflicting}]];
 const kv={get:async()=>data,put:async()=>{}};
 const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,unexpected,now,0);
 assert.equal(result.assessed,0);
 for(const c of [goals,assists])assert.ok(c.offer.blockers.includes('conflicting_history'));
});

test('an identified undated nonappearance conflicts with a played final across retained exact logs',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const good=log({goals:0,assists:1,points_nhl:1});
 const dnp={...good.games[0],commence_time:null,played:false,stats:{}};
 for(const [eventId,blocked] of [[dnp.event_id,true],['other-final',false]]){
   const old={...good,games:[{...dnp,event_id:eventId}]};
   let data=[[key('older-event'),{time:now-10*minute,log:old}],[key('next-game'),{time:now-5*minute,log:good}]];
   const kv={get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)}};
   const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
   const result=await enrich([goals,assists],kv,unexpected,now,0);
   assert.equal(result.calls,0);assert.equal(result.assessed,blocked?0:2);
   for(const c of [goals,assists]){
     assert.equal(c.offer.blockers.includes('conflicting_history'),blocked);
     if(blocked){assert.equal(c.offer.history,undefined);assert.equal(c.offer.score,undefined);}
     else assert.equal(c.offer.history.games,10);
   }
 }
});

test('a reserved short retry cannot discard an identified undated participation contradiction',async t=>{
 t.mock.timers.enable({apis:['Date'],now});
 const prior=log({goals:0,assists:1,points_nhl:1});prior.games=prior.games.slice(0,6);
 const correction={...prior,games:[{...prior.games[0],commence_time:null,played:false,stats:{}}]};
 let data=[[key('next-game'),{time:now-45*minute,log:prior}]];
 const kv={get:async()=>data,put:async(_k,v)=>{data=JSON.parse(v)}};
 const goals=candidate('Goals',.75),assists=candidate('Assists',.70);
 const result=await enrich([goals,assists],kv,async()=>correction,now,1,{retryShort:true});
 assert.equal(result.calls,1);assert.equal(result.assessed,0);
 for(const c of [goals,assists]){assert.ok(c.offer.blockers.includes('conflicting_history'));assert.equal(c.offer.history,undefined);}
 assert.ok(!data.some(([k])=>k===key('next-game')));
});
