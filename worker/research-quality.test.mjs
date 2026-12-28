import test from "node:test";
import assert from "node:assert/strict";
import {researchQuality,sourceCoverage} from "./research-quality.js";
import {publishPicks} from "./prop-research-feed.js";
const now=Date.parse("2026-12-15T20:00:00Z"),day=86400000,iso=t=>new Date(t).toISOString();
const chance=(a,b)=>{const f=x=>x>0?100/(100+x):-x/(100-x);return f(a)/(f(a)+f(b));};
const price=(book,a,b,t)=>[book,chance(a,b),a,b,iso(t)];
const sample=(id,ago=1)=>{const capturedAt=now-ago*day;return {
  league:"NBA",sport:"basketball_nba",market:"Points",period:"Full game",modelVersion:"v1",eventId:id,playerId:"p",
  side:"MORE",line:10.5,tier:"standard",kind:"lean",result:"win",actual:11,capturedAt,observedAt:iso(capturedAt-1000),
  eventStart:iso(capturedAt+3600000),gradedAt:capturedAt+7200000,
  consensus:.6,simChance:.8,prices:[price("fanduel",-150,120,capturedAt-1000),price("draftkings",-110,-110,capturedAt-1000),
  price("pinnacle",-110,-110,capturedAt-1000)]};};
test("same-game paired scores compare one independent book against other books, never itself",()=>{
  const r=sample("game"),q=researchQuality([r,{...r,playerId:"different",capturedAt:r.capturedAt+100}],now);
  const book=q.bookScores.find(x=>x.book==="fanduel");
  assert.equal(book.individual.n,1);assert.equal(book.otherBooks.n,1);
  assert.equal(book.otherBooks.brier,.25);
  assert.ok(Math.abs(book.individual.brier-(1-r.prices[0][1])**2)<1e-9);
  assert.equal(book.status,"collecting");
});
test("future, stale, synthetic, inconsistent, conflicting aliases and inadequate prices cannot inflate paired samples",()=>{
  const r=sample("g");
  for(const extra of [
    price("pinnacle",-110,-110,r.capturedAt+1),
    price("pinnacle",-110,-110,r.capturedAt-1800001),
    price("prizepicks",-110,-110,r.capturedAt),
    ["pinnacle",.99,-110,-110,iso(r.capturedAt)],
  ]) assert.equal(researchQuality([{...r,prices:[...r.prices.slice(0,2),extra]}],now).bookScores.length,0);
  const alias=price("fanduelus",-110,-110,r.capturedAt);
  assert.equal(researchQuality([{...r,prices:[...r.prices,alias]}],now).bookScores.length,0);
  for(const patch of [{line:10},{result:"push"},{gradedAt:now+1},{playerId:null},{observedAt:iso(r.capturedAt+1)}])
    assert.equal(researchQuality([{...r,...patch}],now).bookScores.length,0);
});
test("fixed model trials score identical observations in distinct chronological windows",()=>{
  const r=sample("earlier",20),s=sample("recent",1);
  const [trial]=researchQuality([r,s,s],now).modelTrials;
  for(const period of trial.periods) {
    assert.equal(period.market.n,1);assert.equal(period.blend50.n,1);
    assert.ok(Math.abs(period.blend50.brier-.09)<1e-9);
    assert.ok(Math.abs(period.blend25.brier-.1225)<1e-9);
  }
  assert.equal(trial.status,"collecting");
});
test("coverage deduplicates opposite directions and counts only fresh reproducible retained prices",()=>{
  const r=sample("current"),quote=price("fanduel",-150,120,now-10);
  const o={...r,eventStart:iso(now+3600000),observedAt:iso(now-100),player:"A",quoteExpiry:now+1800000,
    reference:.6,books:1,quotes:[{book:quote[0],more:quote[1],over:quote[2],under:quote[3],at:quote[4]}]};
  const [g]=sourceCoverage([o,{...o,side:"LESS"},{...o,playerId:"q",quoteExpiry:now-1}],now);
  assert.equal(g.lines,2);assert.equal(g.withRetainedPrices,1);assert.deepEqual(g.books,[{book:"fanduel",lines:1}]);
  const b=publishPicks({status:"current",offers:[o]},now);
  assert.equal(b.picks.length,0);assert.equal(b.bookCoverage[0].withRetainedPrices,1);
});
import {combinedFeed} from "./free-board.js";
test("older saved board obtains research scorecard from retained tracker without provider calls",async()=>{
  const r=sample("historical");
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>k==="prop-tracker/v1"?{rows:[r]}:
    {checkedAt:iso(now),offers:[],results:{},models:{study:[]},version:4}}};
  const feed=await combinedFeed(env,()=>assert.fail("provider call"),now);
  assert.equal(feed.models.quality.bookScores.length,3);
});
test("paired research reserves the first qualifying forecast even when its outcome is missing or contradictory",()=>{
 const r={...sample("first"),actual:11},later={...r,capturedAt:r.capturedAt+100,playerId:"p2"};
 assert.equal(researchQuality([r],now).modelTrials[0].periods[1].market.n,1);
 for(const first of [{...r,result:"pending",actual:undefined},{...r,result:"win",actual:10},{...r,actual:10.5},{...r,actual:11.5}]){
   const q=researchQuality([later,first],now);
   assert.equal(q.bookScores.length,0);assert.equal(q.modelTrials.length,0);
 }
});
test("paired source scores do not treat shared-price platforms as independent books",()=>{
 const r={...sample("shared"),actual:11};
 const qs=[price("fanduel",-150,120,r.capturedAt),price("ballybet",-110,-110,r.capturedAt),price("betparx",-110,-110,r.capturedAt-1000)];
 assert.equal(researchQuality([{...r,prices:qs}],now).bookScores.length,0);
});
