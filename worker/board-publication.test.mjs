import test from "node:test";
import assert from "node:assert/strict";
import worker,{PrizePicksRefresh,nextBoardCheck} from "./lppe-api.js";
import {parseSport} from "./free-board.js";
import {priceIndex,consensus} from "./sport-checks.js";
import {propLineBooks,propLineBooksFor} from "./propline-markets.js";
import {diagnose} from "./board-review.js";

const start=Date.parse("2026-12-16T21:15:00Z"),iso=dt=>new Date(start+dt).toISOString();
const row={player:"Example Player",playerId:"p",league:"NBA",eventId:"g",market:"Points",period:"Full game",
  eventStart:iso(3600000),observedAt:iso(-60000),line:15.5,tier:"standard",side:"MORE",books:2,
  quoteExpiry:start+20000,consensus:{n:2,probability:.55,agree:2,spread:.02},reference:.55,
  quotes:[{book:"unibet",over:-120,under:105,more:.528,at:iso(-60000)},{book:"fanduel",over:-125,under:110,more:.538,at:iso(-60000)}],
  blockers:["history_unverified"]};

test("large cached board is isolated from collection, cache reads never fetch a provider",async t=>{
  let now=start,reads=0;
  t.mock.method(Date,"now",()=>now);
  const network=t.mock.method(globalThis,"fetch",async()=>{throw Error("no live provider calls")});
  const offers=[row,...Array.from({length:12000},(_,i)=>({...row,player:"Other "+i,playerId:String(i),tier:"goblin",consensus:{n:1,probability:.51}}))];
  let snapshot={checkedAt:iso(0),offers};
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>{
    if(key==="free-board/v1"){reads++;return snapshot;}return null;
  }}};
  const coordinator=new PrizePicksRefresh({storage:new Map()},env);
  const writer=new PrizePicksRefresh({storage:new Map()},env);
  const routes=[];
  env.PRIZEPICKS_REFRESH={getByName:name=>({fetch:(url,init)=>{
    routes.push([name,new URL(url).pathname]);
    const target=name==="board-publication-v1"?coordinator:writer;
    return target.fetch(new Request(url,init));
  }})};
  const read=()=>worker.fetch(new Request("https://api.test/api/prizepicks/picks?cached=1"),env);
  const responses=await Promise.all([read(),read(),read()]);
  const bodies=await Promise.all(responses.map(r=>r.json()));
  assert.equal(reads,1); assert.ok(bodies.every(b=>b.topTen[0].player===row.player));
  assert.equal(bodies[0].nextScheduledCheckAt,iso(1800000));
  assert.equal(bodies[0].topTen[0].quotes.length,2);
  const lookup=await worker.fetch(new Request("https://api.test/api/prizepicks/check?player=Example"),env);
  assert.equal((await lookup.json()).rows[0].quotes.length,2);
  assert.equal(reads,1);
  now+=20000;
  assert.deepEqual((await (await read()).json()).topTen,[]);
  snapshot={checkedAt:new Date(now).toISOString(),offers:[{...row,quoteExpiry:now+60000}]};
  assert.equal(writer.feedCache,null);
  assert.ok(routes.every(([name])=>name==="board-publication-v1"));
  await writer.invalidatePublication();
  assert.deepEqual(routes.at(-1),["board-publication-v1","/invalidate"]);
  assert.equal(coordinator.feedCache,null);
  assert.equal((await (await read()).json()).topTen.length,1);
  assert.equal(reads,2); assert.equal(network.mock.callCount(),0);
});

test("documented free book expansion is sport-specific and shared platforms count only once",()=>{
  assert.equal(propLineBooks.length,17);
  assert.ok(propLineBooksFor("basketball_nba").includes("unibet"));
  assert.ok(propLineBooksFor("football_nfl").includes("thescorebet"));
  assert.ok(propLineBooksFor("baseball_mlb").includes("betus"));
  assert.ok(!propLineBooksFor("esports").includes("unibet"));
  assert.ok(!propLineBooks.includes("caesars"));
  const mk=(book,side,odds,dt=-60000)=>({...row,bookmakerKey:book,side,americanOdds:odds,updatedAt:iso(dt)});
  const quotes=["unibet","ballybet","betparx","fanduel"].flatMap(b=>[mk(b,"MORE",-120),mk(b,"LESS",105)]);
  quotes.push(mk("betparx","MORE",-125,-30000)); // incomplete newer pair must not be combined
  const c=consensus({...row,sides:[{side:"more"}]},priceIndex(quotes,start),start);
  assert.equal(c.prices.length,2);
  assert.deepEqual(c.prices.map(p=>p.book).sort(),["ballybet","fanduel"]);
  const markets=[{key:"player_points",last_update:iso(-60000),outcomes:[
    {description:"Example Player",point:15.5,name:"Over",price:-120},
    {description:"Example Player",point:15.5,name:"Under",price:105}]}];
  const game={id:"g",sport_key:"basketball_nba",commence_time:iso(3600000),bookmakers:[
    {key:"unibet",markets},{key:"lottomatica",markets},{key:"eplay24",markets,same_prices_as:"unibet"},{key:"caesars",markets}]};
  assert.deepEqual(parseSport([game],"nba",start).quotes.map(q=>q.bookmakerKey),["unibet","unibet","lottomatica","lottomatica"]);
});

test("lookup does not reveal expired exact prices and next existing check is Pacific-time safe",()=>{
  const feed={status:"current",offers:[row]};
  assert.equal(diagnose(feed,"Example Player",start)[0].quotes.length,2);
  assert.equal(diagnose(feed,"Example Player",start+20000)[0].quotes,undefined);
  assert.equal(nextBoardCheck(Date.parse("2026-12-16T16:50Z")),"2026-12-16T17:45:00.000Z");
});

test("an expiring sport-only comparison invalidates the serialized board at the exact clock",async t=>{
  let now=start,reads=0;
  t.mock.method(Date,"now",()=>now);
  const network=t.mock.method(globalThis,"fetch",()=>assert.fail("no provider read"));
  const nba=Array.from({length:10},(_,i)=>({...row,player:"NBA "+i,playerId:"nba"+i,quoteExpiry:start+90000,
    consensus:{...row.consensus,probability:.65},reference:.65}));
  const nhl={...row,league:"NHL",eventId:"nhl-event",player:"NHL Player",playerId:"nhl-player",
    market:"Shots on goal",line:3,quoteExpiry:start+90000,
    quotes:row.quotes.map(q=>({...q,at:iso(-1795000)}))};
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>{
    if(key==="free-board/v1"){reads++;return {checkedAt:iso(0),offers:[...nba,nhl]};}
    return null;
  }}};
  const coordinator=new PrizePicksRefresh({storage:new Map()},env);
  const publish=async()=>JSON.parse(await coordinator.publishedBoard());
  const hockey=data=>data.topTenBySport.find(group=>group.league==="NHL").rows;
  const before=await publish();
  assert.equal(hockey(before)[0].quoteExpiry,start+5000);
  assert.ok(before.topTen.every(o=>o.league==="NBA"));
  assert.ok(before.research.every(o=>o.league==="NBA"));
  assert.ok(before.entryPool.every(o=>o.league==="NBA"));
  now+=4999;
  assert.equal(hockey(await publish()).length,1);
  now++;
  assert.deepEqual(hockey(await publish()),[]);
  assert.equal(reads,1);
  assert.equal(network.mock.callCount(),0);
});

test("a cached feed does not keep the last scheduled board current past its timestamp",async t=>{
  let now=start,reads=0;
  t.mock.method(Date,"now",()=>now);
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>{
    if(key==="free-board/v1"){reads++;return {checkedAt:iso(-1795000),offers:[row]};}
    return null;
  }}};
  const coordinator=new PrizePicksRefresh({storage:new Map()},env);
  const publish=async()=>JSON.parse(await coordinator.publishedBoard());
  assert.equal((await publish()).status,"current");
  now+=5000;
  const after=await publish();
  assert.equal(after.status,"stale");
  assert.deepEqual(after.topTen,[]);
  assert.equal(reads,2);
});

test("in-flight player lookups share a fresh read after board invalidation",async t=>{
  t.mock.method(Date,"now",()=>start);
  const network=t.mock.method(globalThis,"fetch",()=>assert.fail("no provider read"));
  const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {resolve,promise};};
  const entered=gate(),release=gate();
  const prior={...row,confirmedUntil:start+15000,expiresAt:start+15000,clearance:"Confirmed starter",blockers:[],score:.64};
  const held={...row,observedAt:iso(-30000),blockers:["availability_hold"]};
  let reads=0;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>{
    if(key!=="free-board/v1")return null;
    if(++reads===1){
      entered.resolve();
      await release.promise;
      return {checkedAt:iso(-1000),offers:[prior]};
    }
    return {checkedAt:iso(0),offers:[held]};
  }}};
  const coordinator=new PrizePicksRefresh({storage:new Map()},env);
  const lookup=async()=>await (await coordinator.fetch(new Request("https://refresh.internal/lookup?player=Example"))).json();
  const first=lookup();
  await entered.promise;
  const second=lookup();
  try {
    const invalidated=await coordinator.fetch(new Request("https://refresh.internal/invalidate",{method:"POST"}));
    assert.equal(invalidated.status,204);
  } finally {
    release.resolve();
  }
  for(const data of await Promise.all([first,second])){
    assert.equal(data.status,"current");
    const [result]=data.rows;
    assert.ok(result.reasons.includes("availability_hold"));
    assert.equal(result.clearance,undefined);
    assert.equal(result.confirmedUntil,undefined);
  }
  assert.deepEqual(await lookup(),await second);
  assert.equal(reads,2);
  assert.equal(network.mock.callCount(),0);
});
