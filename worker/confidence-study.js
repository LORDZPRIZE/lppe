// Prospective challenger only. No provider calls, probability changes or
// changes to the displayed Top 10. One frozen comparison per independent game.
import {mappedStat} from "./propline-markets.js";
import {normal} from "./sport-checks.js";
import {canonicalPropBook,independentBookPairs} from "./prop-evidence.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";

export const confidenceVersion="confidence-ranking-v1";
export const minimumDistinctPairs=50;
const age=1800000,day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const hard=new Set(["availability_hold","player_id_conflict","ambiguous_player"]);
const opposing=new Set(["history_opposes","stats_opposes","models_disagree","books_disagree"]);
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const validP=p=>Number.isFinite(p)&&p>0&&p<1;
const stamp=t=>typeof t==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(t)?Date.parse(t):NaN;
const game=o=>JSON.stringify([o.sport,String(o.eventId)]);
const identity=o=>JSON.stringify([game(o),String(o.playerId),o.market,o.period,o.line]);
const selection=o=>JSON.stringify([identity(o),o.side]);
const people=o=>[JSON.stringify([prizePicksLeague(o.league),stamp(o.eventStart),normal(o.player)]),
  ...(o.playerId==null?[]:[JSON.stringify([prizePicksLeague(o.league),stamp(o.eventStart),"id:"+String(o.playerId)])])];

function evidence(o,now,sameDay) {
  const observed=stamp(o.observedAt),start=stamp(o.eventStart),p=o.consensus?.probability;
  if(!o.playerId||!normal(o.player)||!o.eventId||!o.league||
    !/^[a-z0-9_]+$/.test(o.sport??"")||!/^[a-z0-9_-]+$/i.test(o.eventId)||
    o.sport==="esports"||!mappedStat(o.sport,o.market)||o.period!=="Full game"||
    o.tier!=="standard"||!Number.isFinite(o.line)||o.line%1!==.5||
    !["MORE","LESS"].includes(o.side)||!validP(p)||!(observed<=now&&now-observed<age&&
      start>now&&sameDay(start))||!(o.quoteExpiry>now)||
    o.blockers?.some(x=>hard.has(x)))return;
  const quotes=Array.isArray(o.quotes)?o.quotes:[];
  const pairs=independentBookPairs(quotes.filter(q=>typeof q.book==="string"&&q.book&&q.book!=="prizepicks"&&
    validP(q.more)&&Number.isFinite(q.over)&&Number.isFinite(q.under)&&Math.abs(q.over)>=100&&
    Math.abs(q.under)>=100&&stamp(q.at)<=now&&now-stamp(q.at)<age).map(q=>({...q,book:canonicalPropBook({bookmakerKey:q.book})})).filter(q=>q.book&&q.book!=="prizepicks"));
  const n=pairs.length;
  // Require the actual fresh distinct two-sided prices, not a claimed count.
  if(!n||n!==o.consensus.n)return;
  const prices=pairs.map(q=>q.more),spread=Math.max(...prices)-Math.min(...prices);
  const agree=prices.filter(p=>o.side==="MORE"?p>.5:p<.5).length/n;
  const oldest=Math.min(observed,...pairs.map(q=>stamp(q.at)));
  const freshness=1-.4*clamp((now-oldest)/age,0,1);
  const availability=o.confirmedUntil>now?1:.7;
  const history=o.history?.games>=10?1:o.history?.games>=4 ? .9 : .75;
  const conflict=(o.blockers?.some(x=>opposing.has(x))||Number.isFinite(o.modelGap)&&o.modelGap>.15) ? .5 : 1;
  // Fixed heuristic ordering score, NOT a calibrated probability.
  const confidence=(p-.5)*(n/(n+2))*(.5+.5*agree)*(1-Math.min(.6,spread*3))*
    freshness*availability*history*conflict;
  return {o,p,n,confidence,agree,spread,freshness,availabilityConfirmed:availability===1,
    historyGames:Number.isFinite(o.history?.games)?o.history.games:0};
}

export function shadowSelections(offers,baseline,now) {
  const held=new Set(offers.filter(o=>o.blockers?.some(b=>hard.has(b))).flatMap(people));
  const safe=o=>!people(o).some(k=>held.has(k));
  const today=day.format(now),days=new Map();
  const sameDay=start=>{
    if(!days.has(start))days.set(start,day.format(start)===today);
    return days.get(start);
  };
  const current=baseline.filter(safe).map(o=>evidence(o,now,sameDay)).filter(Boolean).slice(0,10);
  const challenger=[];
  const compare=(a,b)=>Math.min(3,b.n)-Math.min(3,a.n)||b.confidence-a.confidence||
    b.n-a.n||stamp(b.o.observedAt)-stamp(a.o.observedAt)||selection(a.o).localeCompare(selection(b.o));
  // Bound memory to the current study's Top 10. Do not allocate or sort a
  // second complete live board inside the shared Cloudflare isolate.
  if(current.length)for(const o of offers) {
    if(o.tier!=="standard"||!(o.consensus?.probability>.5)||!safe(o))continue;
    const c=evidence(o,now,sameDay);if(!c)continue;
    const existing=challenger.findIndex(x=>identity(x.o)===identity(c.o));
    if(existing>=0) {
      if(compare(c,challenger[existing])>=0)continue;
      challenger.splice(existing,1);
    }
    challenger.push(c);
    challenger.sort(compare);
    if(challenger.length>current.length)challenger.pop();
  }
  return {baseline:current,challenger};
}

const freeze=(c,rank,now)=>{
  const {sport,eventId,eventStart,observedAt,playerId,player,league,market,period,side,line,tier}=c.o;
  return {sport,eventId,eventStart,observedAt,playerId,player,league,market,period,side,line,tier,
    rank,capturedAt:now,consensus:c.p,books:c.n,confidence:c.confidence,
    evidence:{agree:c.agree,spread:c.spread,freshness:c.freshness,availabilityConfirmed:c.availabilityConfirmed,
      historyGames:c.historyGames},result:"pending"};
};

// Freeze the first selected row per strategy per game at the same snapshot.
// If either strategy did not select that game, retain that absence. Do not
// replace it with a later, more convenient observation.
export function captureConfidence(state,offers,baseline,now) {
  const study=state.confidenceStudy??={version:confidenceVersion,events:[]};
  if(study.version!==confidenceVersion||!Array.isArray(study.events))return;
  const {baseline:current,challenger}=shadowSelections(offers,baseline,now);
  const rows=new Map();
  for(const [arm,list] of [["baseline",current],["challenger",challenger]]) {
    for(const [i,c] of list.entries()){
      const key=game(c.o),row=rows.get(key)??{key,capturedAt:now,sport:c.o.sport,league:c.o.league,
        eventId:c.o.eventId,eventStart:c.o.eventStart};
      if(!row[arm])row[arm]=freeze(c,i+1,now);
      rows.set(key,row);
    }
  }
  const seen=new Set(study.events.map(r=>r.key));
  for(const [key,row] of rows)if(!seen.has(key)&&study.events.length<1000)study.events.push(row);
  study.lastCapture={at:new Date(now).toISOString(),baseline:current.length,challenger:challenger.length,
    overlapping:challenger.filter(c=>current.some(b=>selection(c.o)===selection(b.o))).length};
}

// Called only when the original tracker has already obtained the exact box.
// Reuse the existing settlement implementation, including DNP/cancel/identity
// rules. No lookup, and no change to which game the original tracker requests.
export function settleConfidence(study,box,now,settle) {
  for(const event of study?.events??[]) {
    if(event.sport!==box?.sport_key||String(event.eventId)!==String(box?.id)||
      stamp(event.eventStart)!==stamp(box?.commence_time))continue;
    for(const arm of ["baseline","challenger"]) {
      const row=event[arm];if(!row)continue;
      const result={...row,result:"pending"};settle(result,box,now);
      if(result.result==="pending")continue;
      if(row.result==="pending"||row.result==="unresolved"||
        (Number.isFinite(result.actual)&&Number.isFinite(row.actual)&&result.actual!==row.actual)) {
        if(Number.isFinite(row.actual)&&row.actual!==result.actual)
          (row.corrections??=[]).push({actual:row.actual,result:row.result,gradedAt:row.gradedAt});
        Object.assign(row,result);
      }
    }
  }
}
export function ageConfidence(study,now) {
  for(const event of study?.events??[])for(const arm of ["baseline","challenger"]){
    const r=event[arm];if(r?.result==="pending"&&now-stamp(r.eventStart)>72*3600000)r.result="unresolved";
  }
}
const final=(r,now)=>r&&["win","loss"].includes(r.result)&&Number.isFinite(r.actual)&&
  validP(r.consensus)&&stamp(r.observedAt)<=r.capturedAt&&r.capturedAt<stamp(r.eventStart)&&
  stamp(r.eventStart)<r.gradedAt&&r.gradedAt<=now;
const emptyArm=()=>({recorded:0,wins:0,losses:0,pending:0,unresolved:0,void:0,push:0});
const error=(r)=> (r.consensus-Number(r.result==="win"))**2;
const log=r=>-Math.log(r.result==="win"?r.consensus:1-r.consensus);
export function confidenceSummary(study,now) {
  const baseline=emptyArm(),challenger=emptyArm();
  let pairedEvents=0,distinctPairs=0,gradedPairs=0,baselineWins=0,challengerWins=0,
    baseError=0,challengeError=0,baseLog=0,challengeLog=0,maturedDistinct=0;
  const events=(study?.events??[]).filter(r=>r.capturedAt<=now&&now-r.capturedAt<30*86400000);
  for(const e of events) {
    for(const [row,totals] of [[e.baseline,baseline],[e.challenger,challenger]]) {
      if(!row)continue;
      totals.recorded++;
      if(final(row,now))totals[row.result==="win"?"wins":"losses"]++;
      else if(["push","void","unresolved"].includes(row.result))totals[row.result]++;
      else totals.pending++;
    }
    const a=e.baseline,b=e.challenger;
    if(!a||!b||a.capturedAt!==b.capturedAt)continue;
    pairedEvents++;
    if(selection(a)===selection(b))continue; // same exact selection cannot prove a ranking improvement
    distinctPairs++;
    const complete=final(a,now)&&final(b,now);
    if(complete||now-stamp(e.eventStart)>72*3600000)maturedDistinct++;
    if(!complete)continue;
    gradedPairs++;baselineWins+=Number(a.result==="win");challengerWins+=Number(b.result==="win");
    baseError+=error(a);challengeError+=error(b);baseLog+=log(a);challengeLog+=log(b);
  }
  const enough=gradedPairs>=minimumDistinctPairs&&gradedPairs>=.8*maturedDistinct;
  const improvement=enough&&challengerWins>baselineWins&&challengeError<baseError&&challengeLog<baseLog;
  return {version:confidenceVersion,mode:"paper_only",baseline,challenger,pairedEvents,distinctPairs,gradedPairs,maturedDistinct,
    minimumDistinctPairs,status:improvement?"eligible_for_review":enough?"no_demonstrated_improvement":"collecting_evidence",
    ...(gradedPairs?{paired:{baselineWins,challengerWins,baselineBrier:baseError/gradedPairs,
      challengerBrier:challengeError/gradedPairs,baselineLogLoss:baseLog/gradedPairs,challengerLogLoss:challengeLog/gradedPairs}}:{}),
    lastCapture:study?.lastCapture??null,storageFull:(study?.events?.length??0)>=1000};
}
