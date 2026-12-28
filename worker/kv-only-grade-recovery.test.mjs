import test from 'node:test';
import assert from 'node:assert/strict';
import {track} from './pick-tracker.js';
import {retainFinal} from './settled-history.js';
const now=Date.parse('2026-12-26T19:00:00Z'),hour=3600000,iso=t=>new Date(t).toISOString();
function fixture(event,offset=0){
 const start=now-(80+offset)*hour;
 return {kind:'top_ten',sport:'basketball_nba',league:'NBA',eventId:event,playerId:'nba:55',player:'Fixture Player',
  eventStart:iso(start),observedAt:iso(start-hour),capturedAt:start-hour,market:'Points',period:'Full game',tier:'standard',
  side:'MORE',line:10.5,consensus:.6,books:3,result:'unresolved',rank:1};
}
function box(row){return {id:row.eventId,sport_key:row.sport,commence_time:row.eventStart,status:'final',
 stats:[{player_id:row.playerId,player_name:row.player,stat_type:'points',stat_value:14}]};}
function cache(state){const values=new Map([['prop-tracker/v1',structuredClone(state)]]);return {get:async k=>values.get(k),
 put:async(k,v)=>values.set(k,JSON.parse(v)),state:()=>values.get('prop-tracker/v1')};}
const snapshot=at=>({offers:[],checkedAt:iso(at),coverageChecks:[]});
test('unbound D1 does not prevent bounded exact cached KV paper-grade recovery',async()=>{
 const a=fixture('game-a'),b=fixture('game-b',1),settled={...a,kind:'lean',result:'loss',actual:8,gradedAt:now-79*hour};
 const state={rows:[settled],topTenRows:[a,b,{...a,market:'Rebounds'}]};
 assert.equal(retainFinal(state,box(a),a,now-1000),true);
 assert.equal(retainFinal(state,box(b),b,now-1000),true);
 const kv=cache(state),noProvider=()=>assert.fail('unexpected provider read');
 const before=snapshot(now);await track(kv,before,noProvider,now,false,null,false);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['unresolved','unresolved','unresolved']);
 const first=snapshot(now);await track(kv,first,noProvider,now,true,null,false);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['win','unresolved','unresolved']);
 assert.equal(first.models.gradingQueue.cachedTrackerRecovered,1);
 assert.equal(kv.state().rows[0].result,'loss');assert.equal(kv.state().rows[0].actual,8);
 const second=snapshot(now+hour);await track(kv,second,noProvider,now+hour,true,null,false);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['win','win','unresolved']);
 assert.equal(second.models.gradingQueue.cachedTrackerRecovered,1);
});

test('exact cached game logs recover KV-only pending forecasts without corresponding archive rows or provider calls',async()=>{
 const a=fixture('log-game'),b=fixture('other-log-game',1),c=fixture('third-log-game',2);
 const settled={...a,kind:'lean',result:'loss',actual:8,gradedAt:now-79*hour};
 const missing={...a,market:'Rebounds'},wrong={...a,player:'Different Player'};
 const kv=cache({rows:[settled],topTenRows:[a,b,c,missing,wrong]});
 const logs=[a,b,c].map((r,i)=>({event_id:r.eventId,commence_time:r.eventStart,status:'final',
   season_type:'regular',team_abbr:'BOS',stats:{points:14+i}}));
 let reads=0;
 const get=kv.get;
 kv.get=async key=>{
   if(key==='free-history/v1'){
     reads++;
     return [[JSON.stringify([a.sport,'next',a.playerId,'fixtureplayer']),{
       time:now-1000,log:{sport_key:a.sport,player_id:a.playerId,player_name:a.player,games:logs}}]];
   }
   return get(key);
 };
 const run=async(at,grade=true)=>{
   const snap=snapshot(at);
   await track(kv,snap,()=>assert.fail('unexpected provider read'),at,grade,null,false);
   return snap.models.gradingQueue;
 };
 await run(now,false);assert.equal(reads,0);
 const first=await run(now);assert.equal(first.cachedTrackerRecovered,2);
 assert.equal(first.recovered,0);assert.equal(reads,1);
 assert.equal(kv.state().topTenRows.filter(r=>r.result==='win').length,2);
 assert.equal(kv.state().rows[0].actual,8);
 await run(now+1000);
 const last=await run(now+2000);assert.equal(last.cachedTrackerRecovered,1);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['win','win','win','unresolved','unresolved']);
 assert.equal(reads,2);
});

test('isolated paired study forecasts recover from exact cached logs without a D1 binding',async()=>{
 const {identity,studyKey}=await import('./entry-study.js');
 const a=fixture('paired-only'),wrong={...a,player:'Different Player'},missing={...a,market:'Rebounds'},
   settled={...a,line:9.5},other={...a,eventStart:iso(Date.parse(a.eventStart)+60000)};
 const legs=[a,wrong,missing,settled,other];
 const kv=cache({rows:[],entryGrades:{[identity(settled)]:'loss'}});
 const get=kv.get;let reads=0;
 kv.get=async key=>{
   if(key===studyKey)return [{books:legs,probability:legs}];
   if(key==='free-history/v1'){
     reads++;
     return [[JSON.stringify([a.sport,'next',a.playerId,'fixtureplayer']),{time:now-1000,log:{
       sport_key:a.sport,player_id:a.playerId,player_name:a.player,games:[{
         event_id:a.eventId,commence_time:a.eventStart,status:'final',season_type:'regular',stats:{points:14}
       }]}}]];
   }
   return get(key);
 };
 const snap=snapshot(now);
 await track(kv,snap,()=>assert.fail('unexpected provider read'),now,true,null,false);
 assert.equal(kv.state().entryGrades[identity(a)],'win');
 assert.equal(kv.state().entryGrades[identity(settled)],'loss');
 for(const r of [wrong,missing,other])assert.equal(kv.state().entryGrades[identity(r)],undefined);
 assert.equal(reads,1);
 assert.equal(snap.models.gradingQueue.cachedPairedRecovered,1);
 assert.equal(kv.state().lastGradeRun.cachedPairedRecovered,1);
 assert.equal(snap.models.gradingQueue.attempted,false);
});

test('isolated paired study forecasts recover from retained exact box without a D1 binding',async()=>{
 const {identity,studyKey}=await import('./entry-study.js');
 const a=fixture('paired-retained'),settled={...a,line:9.5},historical={...a,line:8.5,result:'loss'};
 const state={rows:[],entryGrades:{[identity(settled)]:'loss'}};
 assert.equal(retainFinal(state,box(a),a,now-1000),true);
 const kv=cache(state),get=kv.get;
 kv.get=async key=>key===studyKey?[{books:[a,settled,historical],probability:[a,settled,historical]}]:get(key);
 const snap=snapshot(now);
 await track(kv,snap,()=>assert.fail('unexpected provider read'),now,true,null,false);
 assert.equal(kv.state().entryGrades[identity(a)],'win');
 assert.equal(kv.state().entryGrades[identity(settled)],'loss');
 assert.equal(kv.state().entryGrades[identity(historical)],undefined);
 assert.equal(snap.models.gradingQueue.cachedPairedRecovered,1);
 assert.equal(kv.state().lastGradeRun.cachedPairedRecovered,1);
 assert.equal(snap.models.gradingQueue.attempted,false);
 const again=snapshot(now+1000);
 await track(kv,again,()=>assert.fail('unexpected provider read'),now+1000,true,null,false);
 assert.equal(again.models.gradingQueue.cachedPairedRecovered,0);
 assert.equal(kv.state().lastGradeRun.cachedPairedRecovered,0);
});

test('ambiguous same-start exact cached appearances cannot grade rolling or entry study rows',async()=>{
 const {identity,studyKey}=await import('./entry-study.js');
 const a=fixture('game-one'),b={...a,eventId:'game-two'},c=fixture('separate-game',2);
 const kv=cache({rows:[],topTenRows:[a,b,c]});
 const get=kv.get;
 const game=r=>({event_id:r.eventId,commence_time:r.eventStart,status:'final',season_type:'regular',stats:{points:14}});
 kv.get=async key=>key===studyKey?[{books:[a,b,c],probability:[a,b,c]}]:
   key==='free-history/v1'?[[JSON.stringify([a.sport,'next',a.playerId,'fixtureplayer']),
      {time:now-1000,log:{sport_key:a.sport,player_id:a.playerId,player_name:a.player,games:[a,b,c].map(game)}}]]:get(key);
 const snap=snapshot(now);await track(kv,snap,()=>assert.fail('unexpected provider read'),now,true,null,false);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['unresolved','unresolved','win']);
 assert.equal(kv.state().entryGrades[identity(a)],undefined);
 assert.equal(kv.state().entryGrades[identity(b)],undefined);
 assert.equal(kv.state().entryGrades[identity(c)],'win');
 assert.equal(snap.models.gradingQueue.cachedTrackerRecovered,1);
 assert.equal(snap.models.gradingQueue.cachedPairedRecovered,1);
});

test('conflicting duplicate exact boxes never settle rolling or paired grades; independent finals remain eligible',async()=>{
 const {identity,studyKey}=await import('./entry-study.js');
 const a=fixture('conflict'),b=fixture('independent',1);
 const state={rows:[],topTenRows:[a,b]};
 assert(retainFinal(state,box(b),b,now-2000));
 assert(retainFinal(state,box(a),a,now-1000));
 const first=state.settledHistory.find(g=>g.eventId===a.eventId);
 const disputed=structuredClone(first);disputed.observed=now-500;disputed.values[0][3]=8;
 state.settledHistory.unshift(disputed);
 const kv=cache(state),get=kv.get;
 kv.get=async key=>key===studyKey?[{books:[a,b],probability:[a,b]}]:get(key);
 await track(kv,snapshot(now),()=>assert.fail('unexpected provider read'),now,true,null,false);
 assert.deepEqual(kv.state().topTenRows.map(r=>r.result),['unresolved','win']);
 assert.equal(kv.state().entryGrades[identity(a)],undefined);
 assert.equal(kv.state().entryGrades[identity(b)],'win');
});
