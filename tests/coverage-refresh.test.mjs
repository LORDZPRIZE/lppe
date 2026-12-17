import test from 'node:test';
import assert from 'node:assert/strict';
import {coverageLimit,coverageDue,freeBoardDue,eveningDue,injuryDue,nextBoardCheck,PrizePicksRefresh} from '../worker/lppe-api.js';
import {coverageTarget,combinedFeed} from '../worker/free-board.js';
import {publishPicks} from '../worker/prop-research-feed.js';
const slot=Date.parse('2026-12-17T20:00:00Z'),q=900000;
const iso=t=>new Date(t).toISOString();
test('Pacific quarter hours cover the daytime gaps while retaining all original full scans',()=>{
 const first=Date.parse('2026-12-17T13:45:00Z');
 for(let t=first;t<=first+57*q;t+=q){
   assert.equal([freeBoardDue(t),eveningDue(t),coverageDue(t)].filter(Boolean).length,1);
   assert.equal(nextBoardCheck(t-1000,true),iso(t));
 }
 assert.equal(coverageDue(first+58*q),false);
});
test('free request envelope includes 576 injury reads and reserves retries even across DST',()=>{
 for(const day of ['2026-12-17','2027-03-14','2027-11-07']){
  const start=Date.parse(day),slots=Array.from({length:96},(_,i)=>start+i*q);
  const base=slots.filter(injuryDue).length*8+(slots.filter(freeBoardDue).length+2)*16;
  assert.equal(slots.filter(injuryDue).length,72);
  assert.ok(base+coverageLimit(start)<=1000);
  if(day==='2026-12-17') assert.equal(base+slots.filter(coverageDue).length,979);
 }
});
const a={sport:'hockey_nhl',eventId:'game',eventStart:iso(slot+6*q),tier:'standard',line:1.5,market:'Shots on goal',player:'Test',consensus:{n:2}};
test('selection ignores started games, tomorrow, held players and extra sides',()=>{
 const bad={...a,sport:'basketball_nba'};
 const offers=[a,{...a,player:'Second'},bad,bad,{...bad,player:'Held',blockers:['availability_hold']},{...bad,player:'Gone',eventStart:iso(slot)},{...bad,player:'Later',eventStart:iso(slot+86400000)}];
 assert.equal(coverageTarget({offers},slot),a.sport);
});
function fixture(){
 const storage=new Map(),kv=new Map();
 storage.put=storage.set;storage.transaction=fn=>fn(storage);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 kv.set('free-board/v1',{offers:[a],slot:slot-q,reports:{}});
 const env={PRIZEPICKS_BOARD:kv,PROPLINE_API_KEY:'offline-test'};
 const coordinator=new PrizePicksRefresh({storage},env);
 env.PRIZEPICKS_REFRESH={getByName(name){return {fetch:(url,opts)=>new PrizePicksRefresh({storage:new Map()},env).fetch(new Request(url,opts))}}};
 return {storage,kv,env,coordinator};
}
test('cooldown, exhausted budget, old and duplicate runs cannot spend requests',async()=>{
 const {storage,coordinator}=fixture();
 let calls=0;
 coordinator.refreshFreeBoard=async()=>calls++;
 storage.set('propLineResume',slot+5000);
 await coordinator.refreshCoverage(slot,slot);
 storage.clear();
 storage.set('coverageReads',{day:iso(slot).slice(0,10),count:coverageLimit(slot),slot:slot-q});
 await coordinator.refreshCoverage(slot,slot);
 storage.clear();
 await coordinator.refreshCoverage(slot,slot+q);
 assert.equal(calls,0);
 await coordinator.refreshCoverage(slot,slot);
 await coordinator.refreshCoverage(slot,slot);
 assert.equal(calls,1);
});
test('one mocked odds request publishes ten rows, keeps exact and nearby prices separate and expires them',async t=>{
 const {env,coordinator,kv}=fixture();
 const old=globalThis.fetch,clock=Date.now;
 t.after(()=>{globalThis.fetch=old;Date.now=clock});
 Date.now=()=>slot+5000;
 const calls=[];
 globalThis.fetch=async url=>{
   calls.push(String(url));
   const bookmakers=['prizepicks','fanduel','betmgm','draftkings'].map(key=>({key,markets:[{key:'player_shots_on_goal',last_update:iso(slot),dfs_odds_type:'standard',outcomes:Array.from({length:12},(_,i)=>['Over','Under'].map(name=>({name,description:'Player '+i,point:key==='betmgm'?2.5:1.5,price:name==='Over'?-125:105}))).flat()}]}));
   return Response.json([{sport_key:'hockey_nhl',id:'game',commence_time:a.eventStart,bookmakers}]);
 };
 await coordinator.fetch(new Request('https://refresh.internal/close-review',{method:'POST',body:String(slot)}));
 assert.equal(calls.length,1);
 assert.match(calls[0],/hockey_nhl\/odds/);
 const read=async time=>publishPicks(await combinedFeed(env,async()=>null,time),time);
 const board=await read(slot+10000);
 assert.equal(board.topTen.length,10);
 assert.ok(board.topTen.every(o=>o.quotes.length===2 && o.otherLines[0].book==='betmgm'));
 assert.equal((await read(slot+1800001)).topTen.length,0);
 assert.equal(calls.length,1);
});
