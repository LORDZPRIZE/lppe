// Cache-only research diagnostics, never an approval or ranking input.
import {canonicalPropBook,independentBookPairs} from "./prop-evidence.js";
import {pregameClock,zonedTime} from "./pregame-clock.js";
import {validCalibrationFinal} from "./prop-validation.js";
const minute=60000, day=86400000;
const validP=p=>Number.isFinite(p)&&p>0&&p<1;
const odds=n=>Number.isFinite(n)&&Math.abs(n)>=100?(n>0?100/(100+n):-n/(100-n)):NaN;
const median=xs=>{const a=[...xs].sort((a,b)=>a-b);return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;};
const logloss=(p,y)=>-Math.log(y?p:1-p);
const clamp=p=>Math.min(.99,Math.max(.01,p));

// Require both original prices, a pre-capture timestamp and a reproducible
// no-margin probability. Ambiguous aliases are excluded, not averaged.
export function researchBookPairs(prices,side,at) {
  const map=new Map(),ambiguous=new Set();
  if(!["MORE","LESS"].includes(side)) return map;
  for(const quote of prices??[]) {
    if(!Array.isArray(quote)) continue;
    const [key,p,over,under,date]=quote;
    const book=canonicalPropBook({bookmakerKey:key}), t=zonedTime(date);
    const a=odds(over),b=odds(under),total=a+b;
    if(!book||book==="prizepicks"||!validP(p)||!(t<=at&&at-t<30*minute)||!(total>=.98&&total<=1.25)) continue;
    const expected=side==="MORE"?a/total:b/total;
    if(Math.abs(p-expected)>1e-6) continue;
    if(map.has(book)) {
      if(Math.abs(map.get(book).p-p)>1e-6) ambiguous.add(book);
      else if(t>map.get(book).time)map.set(book,{book,p,time:t});
      continue;
    }
    map.set(book,{book,p,time:t});
  }
  for(const book of ambiguous) map.delete(book);
  return new Map(independentBookPairs([...map.values()],r=>r.book,r=>r.time).map(r=>[r.book,r.p]));
}

// Denominator is distinct currently retained standard exact lines, not a
// claim of complete provider coverage. Some snapshots retain prices only
// for the favored side, so combine the two directions by exact identity.
export function sourceCoverage(offers,now) {
  const groups=new Map();
  for(const o of offers) {
    if(o.tier!=="standard"||!o.eventId||!o.playerId||!o.league||!o.market||!Number.isFinite(o.line)) continue;
    const g=groups.get(o.league)??{league:o.league,lines:new Map()};
    const key=JSON.stringify([o.eventId,o.playerId,o.market,o.period,o.line,o.eventStart]);
    const set=g.lines.get(key)??new Set();
    if(o.quoteExpiry>now) {
      const qs=o.quotes?.map(q=>[q.book,o.side==="MORE"?q.more:1-q.more,q.over,q.under,q.at]);
      for(const book of researchBookPairs(qs,o.side,now).keys()) set.add(book);
    }
    g.lines.set(key,set);groups.set(o.league,g);
  }
  return [...groups.values()].map(({league,lines})=>{
    const counts=new Map();
    for(const set of lines.values()) for(const b of set) counts.set(b,(counts.get(b)??0)+1);
    return {league,lines:lines.size,withRetainedPrices:[...lines.values()].filter(s=>s.size).length,
      books:[...counts].map(([book,lines])=>({book,lines})).sort((a,b)=>b.lines-a.lines||a.book.localeCompare(b.book))};
  }).sort((a,b)=>a.league.localeCompare(b.league));
}

const newScore=()=>({n:0,brier:0,logLoss:0,expected:0,observed:0});
function score(acc,p,y){acc.n++;acc.brier+=(p-y)**2;acc.logLoss+=logloss(p,y);acc.expected+=p;acc.observed+=y;}
function finish(a){return {n:a.n,brier:a.n?a.brier/a.n:null,logLoss:a.n?a.logLoss/a.n:null,
  expected:a.n?a.expected/a.n:null,observed:a.n?a.observed/a.n:null};}
const chronological=(a,b)=>a.capturedAt-b.capturedAt||JSON.stringify([a.eventId,a.playerId,a.market,a.side,a.line]).localeCompare(JSON.stringify([b.eventId,b.playerId,b.market,b.side,b.line]));
function eligible(r,now){
  return r.league&&r.market&&r.eventId&&r.playerId&&r.kind&&r.tier==="standard"&&r.line%1===.5&&
    ["MORE","LESS"].includes(r.side)&&
    Number.isSafeInteger(r.capturedAt)&&r.capturedAt<=now&&
    pregameClock(r.observedAt,r.eventStart,r.capturedAt)&&
    now-r.capturedAt<30*day;
}
export function researchQuality(rows,now) {
  const bookGroups=new Map(),modelGroups=new Map();
  for(const r of rows.filter(r=>eligible(r,now)).sort(chronological)) {
    const y=Number(r.result==="win"),final=validCalibrationFinal(r,now),event=JSON.stringify([r.sport,String(r.eventId)]);
    const quotes=researchBookPairs(r.prices,r.side,r.capturedAt);
    for(const [book,p] of quotes){
      // Compare against other providers on the identical observation.
      const others=[...quotes].filter(([b])=>b!==book).map(([,q])=>q);
      if(others.length<2) continue;
      const k=JSON.stringify([r.league,r.market,book]);
      const g=bookGroups.get(k)??{league:r.league,market:r.market,book,seen:new Set(),individual:newScore(),otherBooks:newScore()};
      if(g.seen.has(event)) continue;
      g.seen.add(event);bookGroups.set(k,g);
      if(final){score(g.individual,p,y);score(g.otherBooks,median(others),y);}
    }
    if(!r.modelVersion||!validP(r.consensus)||!Number.isFinite(r.simChance)||r.simChance<0||r.simChance>1) continue;
    // Predeclared fixed blends and two non-overlapping observation windows.
    // No fitting or selection of weights from these observations.
    const k=JSON.stringify([r.league,r.market,r.modelVersion]);
    const g=modelGroups.get(k)??{league:r.league,market:r.market,version:r.modelVersion,seen:new Set(),
      periods:[{market:newScore(),blend25:newScore(),blend50:newScore()},{market:newScore(),blend25:newScore(),blend50:newScore()}]};
    if(g.seen.has(event)||now-r.capturedAt>=28*day) continue;
    g.seen.add(event);modelGroups.set(k,g);
    if(!final)continue;
    const a=g.periods[now-r.capturedAt<14*day?1:0];
    score(a.market,r.consensus,y);
    score(a.blend25,clamp(.75*r.consensus+.25*r.simChance),y);
    score(a.blend50,clamp(.5*r.consensus+.5*r.simChance),y);
    modelGroups.set(k,g);
  }
  return {version:"paired-research-v2",asOf:new Date(now).toISOString(),
    bookScores:[...bookGroups.values()].filter(g=>g.individual.n).map(({seen,individual,otherBooks,...g})=>({...g,
      individual:finish(individual),otherBooks:finish(otherBooks),recorded:seen.size,status:individual.n<50||individual.n/seen.size<.9?"collecting":"review_only"}))
      .sort((a,b)=>b.individual.n-a.individual.n),
    modelTrials:[...modelGroups.values()].filter(g=>g.periods.some(p=>p.market.n)).map(({seen,periods,...g})=>({...g,
      periods:periods.map(a=>Object.fromEntries(Object.entries(a).map(([k,v])=>[k,finish(v)]))),
      recorded:seen.size,status:periods.every(a=>a.market.n>=50)&&periods.reduce((n,a)=>n+a.market.n,0)/seen.size>=.9?"review_only":"collecting"})).sort((a,b)=>b.periods.reduce((n,p)=>n+p.market.n,0)-a.periods.reduce((n,p)=>n+p.market.n,0))};
}
