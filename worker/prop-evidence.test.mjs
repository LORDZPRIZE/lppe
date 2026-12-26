import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import {assessOffers,captureOffers,thresholdReview,mergePropHistory,updateScorecard} from "./prop-evidence.js";
import worker from "./lppe-api.js";

const now=Date.parse("2026-11-27T23:45:00Z");
const start="2026-11-28T00:00:00Z";
const stamp=new Date(now-60000).toISOString();
const offer={id:"pp_21",player:"José Example",team:"BOS",opponent:"NY",market:"Points",period:"Full Game",
  eventStart:start,observedAt:stamp,line:20.5,sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}]};
function context() {
  const players=[{player:"Jose Example",id:"101",team:"BOS",games:[27,26,24,30,18,22].map((points,i)=>({
    date:new Date(now-(i+1)*86400000).toISOString(),minutes:30,starter:true,values:[points,2,3,1]
  }))}];
  const quotes=["Book A","Book B"].flatMap(bookmaker=>["MORE","LESS"].map(side=>({
    player:"Jose Example",market:"Points",line:20.5,eventStart:start,eventId:"odds-2",bookmaker,side,
    americanOdds:side==="MORE" ? -175 : 175,updatedAt:stamp,homeTeam:"Boston Celtics",awayTeam:"New York Knicks"
  })));
  return {schedule:[{id:"59",start,teams:["BOS","NYK"]}],players,quotes,
    availability:{checkedAt:stamp,reports:[]},starters:[{team:"BOS",eventId:"59",start,checkedAt:stamp,starters:["Jose Example","Player Two","Player Three","Player Four","Player Five"],starterIds:["Jose Example","Player Two","Player Three","Player Four","Player Five"].map((player,i)=>({player,id:String(101+i)}))}]};
}

test("NBA board uses fresh game clearance only for the matched athlete and respects holds",()=>{
  const c=context();
  c.starters=[];
  const active={player:offer.player,team:"BOS",id:"101",eventStart:start,updatedAt:stamp,status:"Active"};
  const check=(...gameReports)=>assessOffers([offer],{...c,gameReports},now)[0].decisions[0];
  assert.equal(check(active).status,"eligible");
  // An active row with a competing identity is contradictory evidence,
  // not merely an absent positive report. The hold must survive even
  // when a second exact row would otherwise make the prop eligible.
  for (const change of [{id:"102"},{team:"LAL"},{player:"Other Player"}]) {
    for (const rows of [[{...active,...change}],[active,{...active,...change}]]) {
      const decision=check(...rows);
      assert.equal(decision.reason,"availability_hold");
      assert.equal(decision.status,"pass");
      assert.equal(decision.expiresAt,null);
    }
  }
  for (const change of [{eventStart:stamp},{updatedAt:start},
    {updatedAt:new Date(now-1800000).toISOString()},{status:"Expected"}]) {
    assert.equal(check({...active,...change}).reason,"availability_unverified");
  }
  for (const status of ["Out","Inactive","Suspended","Questionable"]) {
    assert.equal(check(active,{...active,status}).reason,"availability_hold");
  }
  c.availability.reports.push({...active,status:"Out",updatedAt:new Date(now-120000).toISOString()});
  assert.equal(check(active).reason,"availability_hold");
});

test("eligibility requires exact matchup, fresh prices, stable role and agreement",()=>{
  const c=context();
  const [row]=assessOffers([offer],c,now);
  assert.equal(row.playerId,"101");
  assert.equal(row.eventId,"59");
  assert.equal(row.forecasts.market.books,2);
  assert.equal(row.forecasts.market.estimates[0].moreOdds,-175);
  assert.equal(row.decisions[0].status,"eligible");
  assert.equal(row.decisions[1].reason,"market_below_threshold");
  for (const [change,reason] of [
    [x=>x.schedule[0].teams[1]="LAL","ambiguous_matchup"],
    [x=>{x.players[0].team="LAL";},"player_history_missing"],
    [x=>x.players.push({...x.players[0],id:"102"}),"ambiguous_player"],
    [x=>x.players[0].games[0].minutes=4,"role_uncertain"],
    [x=>{x.availability=null;x.starters=[];},"availability_unverified"],
    [x=>{x.starters=[];},"availability_unverified"],
    [x=>{x.starters[0].checkedAt="2026-11-26T23:00:00Z";},"availability_unverified"],
    [x=>{x.starters=[];x.availability.reports.push({player:"Someone Else",team:"LAL",status:"Available",updatedAt:stamp,eventStart:start});},"availability_unverified"],
    [x=>{x.starters=[];x.availability.reports.push({player:"José Example",team:"BOS",status:"Available",updatedAt:stamp,eventStart:"2026-11-29T00:00:00Z"});},"availability_unverified"],
    [x=>{x.quotes[0].period="First Half";},"too_few_two_sided_books"],
    [x=>x.availability.reports.push({player:"José Example",team:"BOS",status:"Questionable",updatedAt:stamp}),"availability_hold"],
    ...["Questionable (ankle)","Out — injury","Doubtful: knee","Day-to-day (wrist)","GTD"].map(status=>[
      x=>x.availability.reports.push({player:"José Example",team:"BOS",status,updatedAt:stamp}),"availability_hold"]),
    [x=>x.quotes[0].awayTeam="Los Angeles Lakers","too_few_two_sided_books"],
    [x=>x.quotes=[],"no_fresh_exact_quote"],
    [x=>x.quotes[0].eventId="different-event","ambiguous_sportsbook_event"]
  ]) {
    const changed=context();
    change(changed);
    assert.equal(assessOffers([offer],changed,now)[0].decisions[0].reason,reason);
  }
  assert.equal(assessOffers([{...offer,market:"Dunks"}],c,now)[0].decisions[0].reason,"unsupported_market");
  assert.equal(assessOffers([offer],c,Date.parse(start))[0].decisions[0].reason,"stale_or_started");
});

test("missing availability does not hide independent exact-line failures",()=>{
  const c = context();
  c.starters=[];
  c.quotes=[];
  const [row]=assessOffers([offer],c,now);
  assert.equal(row.decisions[0].status,"pass");
  assert.equal(row.decisions[0].reason,"availability_unverified");
  assert.deepEqual(row.decisions[0].blockers,["availability_unverified","no_fresh_exact_quote"]);
  assert.equal(row.decisions[0].expiresAt,null);
  assert.equal(assessOffers([offer],context(),now)[0].decisions[0].status,"eligible");
});

test("late pregame cron can verify a starter from saved offers and prices without a paid request",async t=>{
  const checked = Date.parse(start)-5*60000;
  t.mock.method(Date,"now",()=>checked);
  const slot = new Date(now).toISOString();
  const placedOffer = {...offer,league:"NBA"};
  const c = context();
  c.starters[0].checkedAt = new Date(checked).toISOString();
  const initial = assessOffers([placedOffer],{...c,players:[],starters:[]},now)[0];
  assert.equal(initial.decisions[0].reason,"player_history_missing");
  const raw = {connected:true,lines:[placedOffer],observedAt:stamp};
  const state = new Map([
    ["boardEvidence",{scheduledAt:slot,rows:[initial]}],
    ["prop-evidence/odds-v2",{connected:true,lines:c.quotes,observedAt:now}]
  ]);
  const kv = {
    getWithMetadata:async key=>{
      assert.equal(key,"board");
      return {value:raw,metadata:{scheduledAt:slot}};
    },
    get:async key=>state.get(key)??null,
    put:async (key,value)=>{
      assert.match(key,/^(boardLateEvidence\/|prop-evidence\/capture\/)/);
      state.set(key,JSON.parse(value));
    }
  };
  const allowed = new Map([
    ["?part=0",{schedule:c.schedule,players:[]}],
    ["?part=1",{schedule:[],players:[]}],
    ["?availability=1",c.availability],
    ["?starters=1",{teams:c.starters}],
    ["?matchup=BOS-NYK",{schedule:c.schedule,players:c.players}]
  ]);
  const requests = [];
  t.mock.method(globalThis,"fetch",async url=>{
    const parsed = new URL(url);
    requests.push(parsed.href);
    return Response.json(allowed.get(parsed.search)??{});
  });
  const env = {PRIZEPICKS_BOARD:kv,PRIZEPICKS_API_KEY:"fixture",THE_ODDS_API_KEY:"fixture"};
  const tick = {cron:"10,25,40,55 * * * *",scheduledTime:checked};
  await worker.scheduled(tick,env);
  await worker.scheduled(tick,env);
  assert.deepEqual(requests,[...allowed.keys()].map(query=>"https://lppe.pages.dev/api/nba/model"+query));
  const req = new Request("https://worker.example/api/prizepicks");
  const live = await (await worker.fetch(req,env)).json();
  assert.equal(live.evidence[0].decisions[0].status,"eligible");
  assert.equal(live.lines[0].observedAt,stamp);
  assert.equal(live.lastSuccessfulCheckAt,slot);
  const saved = state.get("prop-evidence/capture/"+new Date(checked).toISOString());
  assert.equal(saved.rows[0].playerId,"101");
  assert.equal(saved.rows[0].decisions[0].expiresAt,Date.parse(start));
});

test("archive settles only verified final stat rows and handles ties, deduplication and passes",async t=>{
  t.mock.method(Date,"now",()=>now);
  const state=new Map();
  const kv={get:async key=>JSON.parse(state.get(key) ?? "null"),put:async(key,value)=>state.set(key,value),
    list:async({prefix})=>({keys:[...state.keys()].filter(key=>key.startsWith(prefix)).sort().map(name=>({name})),list_complete:true})};
  const whole={...offer,id:"pp_tie",line:21};
  const board={lines:[offer,whole],partial:true};
  const slot=new Date(now).toISOString();
  await captureOffers(kv,board,slot,async()=>context(),now);
  await captureOffers(kv,board,slot,async()=>assert.fail("repeated capture for the same slot"),now);
  await captureOffers(kv,board,new Date(now+60000).toISOString(),async()=>context(),now+60000);
  const asOf=Date.parse(start)+5*3600000;
  const game={id:"59",start,players:[{id:"101",team:"BOS",values:[21,2,3,1]}]};
  const partial=await updateScorecard(kv,async()=>({partial:true,results:[game]}),asOf);
  assert.equal(partial.ungraded,4);
  const missingStats={...game,final:true,players:[{...game.players[0],values:[null,2,3,1]}]};
  const missing=await updateScorecard(kv,async()=>({partial:true,results:[missingStats]}),asOf);
  assert.equal(missing.ungraded,4);
  const conflicting=await updateScorecard(kv,async()=>({partial:true,results:[{...game,final:true},game]}),asOf);
  assert.equal(conflicting.ungraded,4);
  const result=await updateScorecard(kv,async()=>({partial:true,results:[{...game,final:true}]}),asOf);
  assert.equal(result.archived,4);
  assert.equal(result.ungraded,0);
  const more=result.groups.find(group=>group.side==="MORE");
  assert.equal(more.seen,2);
  assert.equal(more.eligible,1);
  assert.deepEqual(more.passReasons,{line_not_half_point:1});
  assert.deepEqual(result.passReasons,{line_not_half_point:2,market_below_threshold:1});
  assert.equal(more.wins,1);
  assert.equal(more.paired,1);
  assert.equal(more.challengerPaired,2);
  assert.equal((await kv.get("prop-evidence/capture/"+slot)).rows[1].outcome.result,"push");
  const response=await worker.fetch(new Request("https://example.test/api/prizepicks/evidence"),{PRIZEPICKS_BOARD:kv});
  assert.equal((await response.json()).groups.length,2);
});

test("the dashboard drops approvals after line moves, recalls or evidence expiry",async()=>{
  const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
  const code=html.slice(html.indexOf("function automaticEvidence("),html.indexOf("function renderTodayPicks("));
  const {match,diagnose,label}=vm.runInNewContext(code+"\n({match:automaticEvidence,diagnose:offerEvidenceDecision,label:passReasonLabel})");
  const {id,line,observedAt}=offer;
  const assessment=assessOffers([offer],context(),now)[0];
  const board={evidence:[{id,line,observedAt,decisions:assessment.decisions}]};
  const prop={...offer,side:"MORE",tier:"standard"};
  assert(match(prop,board,now));
  assert.equal(match({...prop,line:21},board,now),null);
  assert.equal(match({...prop,side:"LESS"},board,now),null);
  assert.equal(match(prop,{...board,savedBoard:true},now),null);
  assert.equal(match(prop,board,Date.parse(start)),null);
  assert.equal(diagnose(prop,board,Date.parse(start)).reason,"assessment_expired");
  assert.equal(diagnose({...prop,line:21},board,now).reason,"assessment_unavailable");
  assert.equal(label(diagnose({...prop,side:"LESS"},board,now).reason),"Sportsbook estimate is below 60%");
});

test("fresh explicit availability is valid only for the matching game",()=>{
 const c=context();
 c.starters=[];
 c.availability.reports=[{player:"José Example",team:"BOS",status:"Available",updatedAt:stamp,eventStart:start}];
 c.availability.reports[0].updatedAt=new Date(now-29*60000).toISOString();
 const decision=assessOffers([offer],c,now)[0].decisions[0];
 assert.equal(decision.status,"eligible");
 assert.equal(decision.expiresAt,now+60000);
 c.availability.reports[0].eventStart="2026-11-29T00:00:00Z";
 assert.equal(assessOffers([offer],c,now)[0].decisions[0].reason,"availability_unverified");
});

test("only a fresh, complete, exact-game lineup can establish a starter",()=>{
  for (const change of [
    c=>c.starters[0].starters.pop(),
    c=>c.starters[0].starters[4]="José Example",
    c=>c.starters[0].start=new Date(Date.parse(start)+60000).toISOString(),
    c=>c.starters[0].checkedAt=new Date(now+1000).toISOString(),
    c=>c.starters[0].checkedAt=new Date(now-30*60000).toISOString(),
    c=>c.starters.push({...c.starters[0]})
  ]) {
    const c=context();
    change(c);
    const [row]=assessOffers([offer],c,now);
    assert.equal(row.starter,null);
    assert.equal(row.decisions[0].reason,"availability_unverified");
  }
});

test("combines split box scores without counting identical or disputed games",()=>{
  const c=context();
  const [player]=c.players;
  const [a,b,d,e,f,g]=player.games;
  const left={players:[{...player,games:[a,b,d,e]}]};
  const right={players:[{...player,games:[{...b},{...d,values:[3,2,3,1]},f,g]}]};
  for (const parts of [[left,right],[right,left]]) {
    const [row]=assessOffers([offer],{...c,players:mergePropHistory(parts)},now);
    assert.deepEqual(row.history.map(game=>game.date),[a,b,e,f,g].map(game=>game.date));
    assert(row.forecasts.stats);
    assert(row.forecasts.roleChallenger);
  }
  assert.equal(mergePropHistory([left,{players:[{...player,player:"Different Person"}]}]).length,0);
  assert.equal(left.players[0].games.length,4);
  assert.equal(right.players[0].games.length,4);
});

test("lower cutoffs count only extra pregame sides and freeze before grading",()=>{
  const review=thresholdReview();
  const capture={version:"nba-history-v1",capturedAt:now-1000,assessedAt:now};
  const reason="market_below_threshold";
  const side=(playerId,more,result)=>({sport:"NBA",eventId:"game",playerId,stat:"points",line:10.5,
    start:now+60000,forecasts:{market:{books:2,more},stats:{more:.6}},outcome:{result},
    decisions:[{tier:"standard",side:"more",status:more>=.6?"eligible":"pass",reason:more>=.6?null:reason}]});
  review.record(capture,side("1",.6,"more"));
  review.record({...capture,assessedAt:now+1000},side("2",.62,"less"));
  review.record(capture,side("2",.575,"less"));
  review.record(capture,side("3",.55,"more"));
  review.record(capture,side("4",.56,null));
  review.record(capture,side("5",.549,"more"));
  const blocked=side("6",.58,"more");
  blocked.decisions[0].blockers=[reason,"availability_unverified"];
  review.record(capture,blocked);
  review.record({...capture,assessedAt:now+60000},side("7",.59,"more"));
  assert.deepEqual(review.summary().map(r=>[r.cutoff,r.sides,r.wins,r.losses,r.ungraded,r.hitRate]),
    [[.6,1,1,0,0,1],[.575,1,0,1,0,0],[.55,3,1,1,1,.5]]);
  assert.equal(thresholdReview().summary()[0].hitRate,null);
});

test("NBA research joins only consecutive overlapping segments with matching minutes and values",()=>{
  const rows=Array.from({length:20},(_,i)=>({date:new Date(now-(i+1)*86400000).toISOString(),minutes:31,values:[i,4,5,1]}));
  const part=researchGames=>({players:[{id:"9",player:"Test Player",team:"BOS",researchGames,games:[]}]});
  const join=(a,b)=>mergePropHistory([part(a),part(b)])[0].researchGames;
  const recent=rows.slice(0,6),older=rows.slice(4);
  assert.deepEqual(join(recent,older),rows);
  assert.deepEqual(join(older,recent),rows);
  assert.deepEqual(join(recent,rows.slice(6)),recent);
  assert.deepEqual(join(recent,[{...rows[4],minutes:20},...rows.slice(5)]),rows.slice(0,4));
  assert.deepEqual(join(recent,[rows[4],...rows.slice(6)]),rows.slice(0,5));
});
