import test from "node:test";
import assert from "node:assert/strict";
import {roleScenarios,marketStrength,validateHistory,attachValidation,propModelVersion,calibrationEvidenceVersion} from "./prop-validation.js";
import {publishPicks} from "./prop-research-feed.js";
import {combinedFeed} from "./free-board.js";
import {eveningDue,PrizePicksRefresh} from "./lppe-api.js";
import {renderVerified,readBoard} from "../verified-picks.js";
const now=Date.parse("2026-12-14T03:15Z"),iso=t=>new Date(now+t).toISOString();
const offer={sport:"basketball_nba",league:"NBA",player:"Player",playerId:"player",period:"Full game",modelVersion:propModelVersion,market:"Points",side:"MORE",tier:"standard",eventId:"ev",line:15.5,
  eventStart:iso(3600000),observedAt:iso(-2000),reference:.62,score:.62,confirmedUntil:now+2000,quoteExpiry:now+5000,books:2};
test("evening polls share recovery allowance and never repeat a slot",async t=>{
  const storage=new Map();storage.put=storage.set;storage.transaction=fn=>fn(storage);
  let tick=now;
  t.mock.method(Date,"now",()=>tick);
  const calls=t.mock.method(globalThis,"fetch",async url=>{
    assert.ok(url.startsWith("https://api.prop-line.com/v1/sports/"));
    return Response.json({events:[]});
  });
  const kv=new Map();
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
  const c=new PrizePicksRefresh({storage},env);
  const run=()=>c.fetch(new Request("https://refresh.internal/research",{method:"POST",body:String(tick)}));
  storage.set("boardRecovery",{day:"2026-12-14",count:1,slot:now-3600000});
  assert.ok(eveningDue(now));
  await run();await run();tick+=1800000;await run();
  assert.equal(storage.get("boardRecovery").count,2);
  assert.equal(calls.mock.callCount(),9);
  assert.equal(kv.get("free-board/v1").slot,now);
});
test("native error cannot hide a good free snapshot, stale offers never reappear",async()=>{
  const env={PRIZEPICKS_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async()=>({offers:[offer],checkedAt:iso(0),results:{}})}};
  const feed=await combinedFeed(env,async()=>{throw Error()},now);
  assert.equal(publishPicks(feed,now).picks.length,1);
  assert.equal(publishPicks(feed,now+2000).picks.length,0);
  assert.equal(publishPicks(feed,now+1800000).picks.length,0);
});
test("upcoming sides are counted separately, current inactive and split decisions excluded",()=>{
  const data=publishPicks({status:"current",offers:[{...offer,eventStart:iso(86400000)},...["availability_hold","books_disagree"].map(b=>({...offer,blockers:[b]}))]},now);
  assert.equal(data.later,1);assert.equal(data.nextEvent,iso(86400000));
  assert.deepEqual(data.picks,[]);assert.deepEqual(data.research,[]);
});
test("board fallback is cache only",async t=>{
  const calls=t.mock.method(globalThis,"fetch",async url=>url.startsWith("/")?new Response("",{status:503}):Response.json({status:"empty",picks:[]}));
  await readBoard();
  assert.match(calls.mock.calls[1].arguments[0],/picks\?cached=1$/);
});
test("price agreement is directional and opponent pace changes scenario ranges",()=>{
  const stats=marketStrength({prices:[.42,.44,.52].map(more=>({more})),score:.56});
  assert.equal(stats.agree,2);
  const games=Array.from({length:6},()=>({minutes:32,values:[20]}));
  const base=roleScenarios(games,[0],offer);
  const adj=roleScenarios(games,[0],{...offer,environment:{n:4,pace:100},opposingEnvironment:{n:4,pace:120}});
  assert.equal(base.scenarios,81);assert.equal(base.wins,81);assert.ok(adj.mean>base.mean);
  assert.equal(roleScenarios(games.slice(0,4),[0],offer),undefined);
  const nodes={},make=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=make(),createElement:make};
  const quotes=[{book:"fanduel",over:130,under:-145,more:.42,at:iso(0)},
    {book:"draftkings",over:120,under:-135,more:.44,at:iso(0)},{book:"fanatics",over:-115,under:105,more:.52,at:iso(0)}];
  renderVerified(doc,publishPicks({status:"current",checkedAt:iso(0),offers:[{...offer,quotes,simulation:base,consensus:stats,opening:{at:iso(-4000),line:12.5}}]},now),now);
  const labels=nodes.verifiedList.children[0].children.at(-1).children.map(x=>x.textContent).join(" ");
  assert.match(labels,/81 combinations/);assert.match(labels,/3 harder/);assert.match(labels,/2 of 3/);
});
test("walk-forward learning ignores delayed grades, repeated events, pushes and post-lock captures",()=>{
  const rows=Array.from({length:80},(_,i)=>{
    const t=now-100000+i*1000;
    return {...offer,eventId:String(i),observedAt:new Date(t-10).toISOString(),kind:"lean",
      capturedAt:t,eventStart:new Date(t+100).toISOString(),gradedAt:t+500,result:"win",actual:16,consensus:.60};
  });
  const [g]=validateHistory([...rows,...rows,{...rows[0],eventId:"late",capturedAt:now},{...rows[0],eventId:"push",result:"push"}],now);
  assert.equal(g.size,80);assert.equal(g.n,60);assert.equal(g.eligible,true);
  assert.equal(validateHistory(rows.map(r=>({...r,gradedAt:now})),now)[0].n,0);
  assert.equal(validateHistory(rows.slice(0,40),now)[0].eligible,false);
  const trial={...offer,score:undefined};
  attachValidation([trial],[g]);assert.ok(trial.calibrated.estimate>trial.reference);assert.equal(trial.score,undefined);
});

test("calibration isolates period and model version and excludes unverified historical identity and push lines",()=>{
  const rows=Array.from({length:80},(_,i)=>{
    const t=now-100000+i*1000;
    return {...offer,eventId:String(i),observedAt:new Date(t-10).toISOString(),kind:"lean",
      capturedAt:t,eventStart:new Date(t+100).toISOString(),gradedAt:t+500,result:"win",actual:16,consensus:.60};
  });
  const mixed=[...rows,...rows.map(r=>({...r,modelVersion:"pregame-v3"})),
    ...rows.map(r=>({...r,period:"First half"})),...rows.map(r=>({...r,playerId:null})),
    ...rows.map(r=>({...r,line:15})),...rows.map(r=>({...r,tier:"demon"}))];
  const groups=validateHistory(mixed,now);
  assert.equal(groups.length,3);
  assert.ok(groups.every(r=>r.size===80));
  assert.equal(groups.find(r=>r.modelVersion==="pregame-v3").eligible,false);
  const current={...offer,score:undefined},alternate={...current,tier:"demon"};
  attachValidation([current,alternate],groups.filter(g=>g.period==="Full game"));
  assert.ok(current.calibrated);assert.equal(alternate.calibrated,undefined);
});

test("role scenarios ignore malformed workload baselines and reject empty or repeated stat components",()=>{
 const games=Array.from({length:5},()=>({minutes:30,values:[20]}));
 const base=roleScenarios(games,[0],offer);
 for(const workload of [{minutes:0,forecast:20},{minutes:-30,forecast:20},{minutes:30,forecast:-500},
   {minutes:100,forecast:20},{minutes:"30",forecast:20},{minutes:30,forecast:"20"}])
   assert.deepEqual(roleScenarios(games,[0],{...offer,workload}),base);
 assert.equal(roleScenarios(games,[],offer),undefined);
 assert.equal(roleScenarios(games,[0,0],offer),undefined);
 assert.ok(roleScenarios(games,[0],{...offer,workload:{minutes:30,forecast:30}}).mean>base.mean);
});

test("walk-forward calibration rejects malformed capture and grade clocks and invalid cached deltas",()=>{
 const t=now-10000;
 const row={...offer,eventId:"clock",observedAt:iso(-11000),kind:"lean",capturedAt:t,
  eventStart:iso(-9000),gradedAt:t+2000,result:"win",actual:16,consensus:.60};
 assert.equal(validateHistory([row],now)[0].size,1);
 assert.deepEqual(validateHistory([{...row,capturedAt:String(t)}],now),[]);
 assert.deepEqual(validateHistory([{...row,gradedAt:String(t+2000)}],now),[]);
 const trial={...offer,score:undefined};
 const summary={...offer,kind:"lean",eligible:true,n:50,size:70,recorded:70,evidenceVersion:calibrationEvidenceVersion,bookBrier:.20,trialBrier:.19,bookLogLoss:.6,trialLogLoss:.58,delta:0.5};
 attachValidation([trial],[summary]);assert.equal(trial.calibrated,undefined);
 attachValidation([trial],[{...summary,delta:-.03}]);assert.ok(trial.calibrated);
 const invalid={...trial,reference:1.5};
 attachValidation([invalid],[{...summary,delta:-.03}]);assert.equal(invalid.calibrated,undefined);
});
test("calibration cannot train on contradictory, missing, or fractional final statistics",()=>{
 const at=now-20000,r={...offer,sport:"basketball_nba",capturedAt:at,observedAt:iso(-21000),eventStart:iso(-15000),
   gradedAt:now-1000,kind:"lean",result:"win",actual:16,consensus:.6};
 assert.equal(validateHistory([r],now)[0].size,1);
 for(const actual of [15,15.5,NaN,undefined,16.5,-1])
   assert.deepEqual(validateHistory([{...r,actual}],now),[]);
 assert.deepEqual(validateHistory([{...r,actual:15},{...r,capturedAt:at+1}],now),[]);
});

test("a calibration improvement over a weak market must also beat chance and retain first-forecast coverage",()=>{
 const rows=Array.from({length:80},(_,i)=>{
   const t=now-100000+i*1000;
   return {...offer,eventId:String(i),kind:"lean",capturedAt:t,observedAt:new Date(t-1).toISOString(),
     eventStart:new Date(t+100).toISOString(),gradedAt:t+500,actual:16,result:"win",consensus:.6};
 });
 const [positive]=validateHistory(rows,now);
 assert.equal(positive.eligible,true);
 const [weak]=validateHistory(rows.map(r=>({...r,result:"loss",actual:15})),now);
 assert.ok(weak.trialBrier<weak.bookBrier);
 assert.ok(weak.trialBrier>.25);
 assert.equal(weak.eligible,false);
 const [sparse]=validateHistory([...rows,...rows.slice(0,20).map(r=>({...r,eventId:"unsettled-"+r.eventId,result:"pending",actual:undefined}))],now);
 assert.equal(sparse.coverage,.8);assert.equal(sparse.eligible,false);
 for(const patch of [{evidenceVersion:undefined},{recorded:100},{trialBrier:.26}]){
   const trial={...offer,score:undefined};
   attachValidation([trial],[{...positive,...patch}]);assert.equal(trial.calibrated,undefined);
 }
});
