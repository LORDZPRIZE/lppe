import test from "node:test";
import assert from "node:assert/strict";
import {pairedQuotes,reserveEvent,supplement,extraTarget} from "./sports-game-odds.js";
import {rotateTargets,nearbyBooks} from "./free-board.js";
import {priceIndex,consensus} from "./sport-checks.js";
import {PrizePicksRefresh,coverageDue,coverageLimit,freeBoardDue,injuryDue} from "./lppe-api.js";
const t=Date.parse("2026-12-17T20:00Z"),iso=x=>new Date(t+x).toISOString();
const line={eventId:"pp",league:"NBA",homeName:"City One",awayName:"City Two",eventStart:iso(7200000),
  player:"Sample Player",playerId:"p",line:15.5,period:"Full game",market:"Points",sides:[{side:"more",tier:"standard"}]};
const event=()=>({eventID:"e",leagueID:"NBA",status:{startsAt:line.eventStart,started:false},
  teams:{home:{names:{long:line.homeName}},away:{names:{long:line.awayName}}},players:{a:{name:line.player}},
  odds:Object.fromEntries(["over","under"].map(sideID=>[sideID,{sideID,statEntityID:"a",betTypeID:"ou",periodID:"game",statID:"points",
  byBookmaker:Object.fromEntries(["caesars","draftkings","williamhill","betmgm","prizepicks"].map(b=>[b,{lastUpdatedAt:iso(sideID==="over"?-5000:-1000),
    odds:sideID==="over"?"-125":"+105",available:true,overUnder:b==="betmgm"?"14.5":"15.5"}]))}]))});
test("pair both sides conservatively and isolate nearby lines and shared brands",()=>{
 const rows=pairedQuotes(event(),"nba",[line],[],t),idx=priceIndex(rows,t),exact=consensus(line,idx,t);
 assert.equal(rows.length,6);assert.equal(exact.prices.length,2);assert.equal(exact.until,t+1795000);
 assert.deepEqual(nearbyBooks(rows,idx)(line,exact.prices,t).map(x=>x.book),["betmgm"]);
 assert.equal(pairedQuotes(event(),"nba",[line],rows,t).length,0);
 assert.equal(pairedQuotes(event(),"nba",[line],rows.slice(0,1),t).length,4);
});
test("reject stale, unavailable, wrong event, wrong player and cross-line pairs",()=>{
 for(const mutate of [e=>e.status.started=true,e=>e.status.startsAt=iso(900000),e=>e.teams.away.names.long="Wrong",
 e=>e.players.b={name:line.player},e=>e.odds.under.periodID="1h",e=>e.odds.over.statID="assists",
 e=>Object.values(e.odds.over.byBookmaker).forEach(x=>x.lastUpdatedAt=iso(-1800000)),
 e=>Object.values(e.odds.over.byBookmaker).forEach(x=>x.available=false),
 e=>Object.values(e.odds.under.byBookmaker).forEach(x=>x.overUnder="12.5")]){
  const e=event();mutate(e);assert.deepEqual(pairedQuotes(e,"nba",[line],[],t),[]);
 }
});
const env={SPORTSGAMEODDS_API_KEY:"offline-fixture"};
const ledger=()=>{const m=new Map();m.put=m.set;m.transaction=f=>f(m);return m};
test("missing secret, repeated slots, cooldowns and exhausted budgets fail closed",async()=>{
 const db=ledger();assert.equal(await reserveEvent({},db,t,t),false);
 assert.equal(await reserveEvent(env,db,t,t),true);assert.equal(await reserveEvent(env,db,t,t),false);
 db.set("sgo:pause",t+2000000);assert.equal(await reserveEvent(env,db,t+900000,t+900000),false);
 db.delete("sgo:pause");db.get("sgo:v1").monthly=1200;
 assert.equal(await reserveEvent(env,db,t+900000,t+900000),false);
});
const usage=(limit=2500,used=0,tier="amateur",requests=1)=>({
  isActive:true,tier,rateLimits:{"per-month":{"max-entities":limit,"current-entities":used},
    "per-minute":{"max-requests":10,"current-requests":requests}}
});
test("documented usage schema rejects paid, unknown or low quotas before a single event request",async ctx=>{
 let account=usage(100000,0,"rookie");const urls=[];
 ctx.mock.method(globalThis,"fetch",async(url,opts)=>{
  urls.push(url);assert.equal(opts.headers["x-api-key"],env.SPORTSGAMEODDS_API_KEY);
  assert.ok(!url.includes("offline-fixture"));assert.equal(opts.redirect,"manual");
  return Response.json({success:true,data:url.endsWith("usage")?account:[event()]});
 });
 const quotes=[],read=()=>supplement(env,"nba",[line],quotes,t,t);
 assert.match((await read()).status,/quota/);
 for(const invalid of [usage(2500,2499),usage(2500,0,"rookie"),usage(2500,0,"amateur",9),
   {isActive:true,tier:"amateur",rateLimits:{"per-month":{maxEntitiesPerInterval:2500,currentIntervalEntities:0}}},
   usage(2500,-1)]){account=invalid;assert.match((await read()).status,/quota/);}
 account=usage();
 const result=await read();assert.equal(result.pairs,3);assert.equal(result.exactPairs,2);assert.equal(result.otherLinePairs,1);
 assert.equal(urls.filter(x=>x.includes("/events?")).length,1);
 assert.equal(new URL(urls.at(-1)).searchParams.get("limit"),"1");
});
test("redirects are rejected without following or leaking credentials; stages distinguish usage and event failures",async ctx=>{
 let mode="redirect",calls=0;
 ctx.mock.method(globalThis,"fetch",async(url,opts)=>{
  calls++;assert.equal(opts.redirect,"manual");
  if(mode==="redirect")return new Response(null,{status:302,headers:{Location:"https://example.invalid/"}});
  if(mode==="network")throw new TypeError("sensitive vendor error");
  if(mode==="json")return new Response("not JSON");
  if(url.endsWith("usage"))return Response.json({success:true,data:usage()});
  return new Response(null,{status:429,headers:{"Retry-After":"7200"}});
 });
 const quotes=[],read=()=>supplement(env,"nba",[line],quotes,t,t);
 let out=await read();assert.equal(out.status,"http_302");assert.equal(out.stage,"usage");assert.equal(calls,1);
 mode="network";out=await read();assert.equal(out.reason,"network_error");assert.equal(out.stage,"usage");
 assert.ok(!JSON.stringify(out).includes("sensitive"));
 mode="json";out=await read();assert.equal(out.reason,"invalid_json");
 mode="events";out=await read();assert.equal(out.status,"http_429");assert.equal(out.stage,"events");
 assert.equal(out.resumeAt,t+7200000);assert.equal(quotes.length,0);assert.equal(calls,5);
});
test("multiple targets rotate and preserve sidelined sports through expiry",()=>{
 const rotation=["basketball_nba","hockey_nhl","football_nfl"];
 const first=rotateTargets({rotation,offers:[]},t,2);
 assert.deepEqual(first.targets,rotation.slice(0,2));
 assert.deepEqual(rotateTargets({rotation:first.rotation,offers:[]},t+900000,1).targets,["football_nfl"]);
});
test("multiple reads remain inside the UTC ceiling across spring and fall transitions",async()=>{
 for(const date of ["2026-12-17","2027-03-14","2027-11-07"]){
  const db=ledger(),worker=new PrizePicksRefresh({storage:db},{PROPLINE_API_KEY:"fixture"});
  let n=0,base=32;worker.refreshFreeBoard=async(...args)=>{n++;if(await extraTarget(db,args[1],3))n++;};
  for(let i=0;i<96;i++){const x=Date.parse(date)+900000*i;
    if(injuryDue(x))base+=8;if(freeBoardDue(x))base+=16;
    if(coverageDue(x))await worker.refreshCoverage(x,x);
  }
  assert.ok(n<=coverageLimit(Date.parse(date)));assert.ok(n+base<=1000);
  if(date==="2026-12-17")assert.ok(n>35);
 }
});

test("failed or empty NBA attempts do not starve the other eligible sports",async ctx=>{
  const {collectFreeBoard}=await import("./free-board.js");
  const sports=["basketball_nba","hockey_nhl","football_nfl"],db=ledger(),kv=new Map();
  kv.put=kv.set;const baseline={slot:t-900000,rotation:sports,offers:sports.map(sport=>({
    sport,eventId:sport,tier:"standard",player:"Example",period:"Full game",market:"Points",
    line:15.5,consensus:{n:3},eventStart:iso(7200000)}))};
  kv.set("free-board/v1",baseline);
  const calls=[],collectSport=async ({league})=>{
    calls.push(league);return {offers:[],candidates:[],report:"HTTP 503",headroom:false};
  };
  ctx.mock.method(Date,"now",()=>t+5000);
  ctx.mock.method(globalThis,"fetch",()=>{throw Error("unexpected network");});
  const env={PRIZEPICKS_BOARD:kv};
  for(let i=0;i<3;i++) {
    const slot=t+900000*i;
    ctx.mock.method(Date,"now",()=>slot+5000);
    await collectFreeBoard(env,slot,async()=>({}),db,"coverage",{collectSport});
  }
  assert.deepEqual(calls,["nba","nhl","nfl"]);
  assert.equal(kv.get("free-board/v1"),baseline);
});
test("a second sport is only requested after fresh free headroom is confirmed",async ctx=>{
  const {collectFreeBoard}=await import("./free-board.js");
  const sports=["basketball_nba","hockey_nhl","football_nfl"];
  ctx.mock.method(Date,"now",()=>t+5000);
  ctx.mock.method(globalThis,"fetch",()=>{throw Error("unexpected network");});
  for(const entitlement of [false,true]) {
    const db=ledger(),kv=new Map(),calls=[];
    kv.put=kv.set;kv.set("free-board/v1",{slot:t-900000,offers:[],rotation:sports});
    db.set("coverageReads",{day:iso(0).slice(0,10),slot:t,count:1});
    await collectFreeBoard({PRIZEPICKS_BOARD:kv},t,async()=>({}),db,"coverage",{
      collectSport:async({league})=>{calls.push(league);return {offers:[],candidates:[],report:"no events",headroom:entitlement};}
    });
    assert.deepEqual(calls,entitlement?["nba","nhl"]:["nba"]);
  }
});

test("failed sports rejoin existing rotation without retrying tomorrow-only feeds or cooldowns",()=>{
 const previous={reports:{nba:"collector failed",nfl:"current",cfb:"cooldown"},rotation:["hockey_nhl"],offers:[{sport:"football_nfl",observedAt:iso(-60000),eventStart:iso(86400000)}]};
 assert.deepEqual(rotateTargets(previous,t,2).targets,["basketball_nba","hockey_nhl"]);
 assert.deepEqual(rotateTargets(previous,t,1,{basketball_nba:t-900000}).targets,["hockey_nhl"]);
});

test("expired current feed gets another turn without extra slots",()=>{
 const previous={reports:{nba:"current",nfl:"current"},rotation:["hockey_nhl"],offers:[
   {sport:"basketball_nba",observedAt:iso(-1800000),eventStart:iso(3600000)},
   {sport:"football_nfl",observedAt:iso(-60000),eventStart:iso(86400000)}]};
 const {targets,rotation}=rotateTargets(previous,t,1);
 assert.deepEqual(targets,["basketball_nba"]);
 assert.deepEqual(rotation,["hockey_nhl","basketball_nba"]);
});

test("today's stale sports take precedence over expired tomorrow-only NFL quotes",()=>{
 const now=Date.parse("2026-12-18T20:15:00Z");
 const quote=(sport,start,observedAt)=>({sport,eventStart:start,observedAt,tier:"standard",consensus:{n:2}});
 const previous={reports:{nfl:"current",nba:"current",nhl:"current"},rotation:["football_nfl","basketball_nba","hockey_nhl"],offers:[
   quote("football_nfl","2026-12-19T22:00:00Z","2026-12-18T19:35:00Z"),
   quote("basketball_nba","2026-12-19T00:30:00Z","2026-12-18T19:44:00Z"),
   quote("hockey_nhl","2026-12-19T01:00:00Z","2026-12-18T20:00:00Z")]};
 const last={basketball_nba:now-1800000,hockey_nhl:now-900000};
 assert.deepEqual(rotateTargets(previous,now,1,last).targets,["basketball_nba"]);
 assert.deepEqual(rotateTargets(previous,now,2,last).targets,["basketball_nba","hockey_nhl"]);
 // Preserve fairness among today's sports even if one does not return fresh odds.
 assert.deepEqual(rotateTargets(previous,now,1,{...last,basketball_nba:now}).targets,["hockey_nhl"]);
});

test("same-day event metadata survives expired quotes but not the event or local midnight",async()=>{
 const {todaySportEnds}=await import("./free-board.js");
 const now=Date.parse("2026-12-18T20:15:00Z"),start=Date.parse("2026-12-19T00:30:00Z");
 const todaySportEndsValue=todaySportEnds({offers:[
   {sport:"basketball_nba",eventStart:new Date(start).toISOString()},
   {sport:"football_nfl",eventStart:"2026-12-19T22:00:00Z"}]},now);
 assert.deepEqual(todaySportEndsValue,{basketball_nba:start});
 const prior={todaySportEnds:todaySportEndsValue,offers:[],rotation:["football_nfl"],reports:{nfl:"current"}};
 assert.deepEqual(rotateTargets(prior,now+900000,1).targets,["basketball_nba"]);
 assert.deepEqual(todaySportEnds(prior,start),{});
 assert.deepEqual(todaySportEnds(prior,Date.parse("2026-12-19T08:01:00Z")),{});
});

test("free response uses additional complete sportsbook pairs and suppresses BetOnline aliases, copies and DFS",()=>{
 const e=event();
 for(const odd of Object.values(e.odds)){
   const price=odd.byBookmaker.draftkings;
   odd.byBookmaker={betonline:price,betonlineag:price,betus:price,betfred:price,
     ballybet:price,unibet:price,betparx:price,betway:{...price,same_prices_as:"betfred"},
     sleeper:price,prizepicks:price};
 }
 const rows=pairedQuotes(e,"nba",[line],[],t);
 const books=consensus(line,priceIndex(rows,t),t).prices.map(q=>q.book);
 assert.equal(books.length,4);
 assert(books.includes("betonlineag")&&books.includes("betfred")&&books.includes("betus"));
 assert.equal(pairedQuotes(e,"nba",[line],rows,t).length,0);
});
