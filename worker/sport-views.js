// Additional evidence views only. Neither view changes the overall Top 10,
// verified tier, probabilities, provider schedule or paper grading policy.
import {canonicalPropBook,independentBookPairs} from "./prop-evidence.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";
const age=1800000;
const stamp=t=>typeof t==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(t)?Date.parse(t):NaN;
const validP=p=>Number.isFinite(p)&&p>0&&p<1;
const validOdds=n=>Number.isFinite(n)&&Math.abs(n)>=100;
const freshQuote=(q,now)=>q&&typeof q.book==="string"&&q.book&&q.book!=="prizepicks"&&
  validOdds(q.over)&&validOdds(q.under)&&validP(q.more)&&stamp(q.at)<=now&&now-stamp(q.at)<age;
export function retainedPairs(o,now) {
  if(!Array.isArray(o.quotes)||!(o.quoteExpiry>now))return [];
  const rows=o.quotes.filter(q=>freshQuote(q,now)).map(q=>({...q,book:canonicalPropBook({bookmakerKey:q.book})}))
    .filter(q=>q.book&&q.book!=="prizepicks");
  // If the same independent source has contradictory simultaneous prices,
  // do not pick an arbitrary version. Real merged snapshots retain one pair.
  const identities=new Map();
  for(const q of rows){
    const key=JSON.stringify([q.book,stamp(q.at)]);
    const old=identities.get(key);
    if(old&&(old.over!==q.over||old.under!==q.under||old.more!==q.more))return [];
    identities.set(key,q);
  }
  const pairs=independentBookPairs(rows);
  return pairs.length===o.consensus?.n?pairs:[];
}
const key=o=>JSON.stringify([prizePicksLeague(o.league),stamp(o.eventStart),o.playerId??o.player,o.market,o.period,o.line]);
export function compactSportRow(o,pairs,now,verified=false) {
  const {league,sport,playerId,player,eventId,eventStart,observedAt,period,market,line,side,tier,team,opponent,
    quoteExpiry,confirmedUntil,clearance,rosterIssue,expiresAt,consensus,modelGap,blockers,history}=o;
  const family=b=>["unibet","ballybet","betparx"].includes(b)?"kambi":b;
  const exact=new Set(pairs.map(q=>family(q.book)));
  const otherLines=independentBookPairs((Array.isArray(o.otherLines)?o.otherLines:[]).filter(q=>q&&typeof q.book==="string"&&
    Number.isFinite(q.line)&&q.line!==line&&validOdds(q.over)&&validOdds(q.under)&&
    stamp(q.at)<=now&&now-stamp(q.at)<age).map(q=>({...q,book:canonicalPropBook({bookmakerKey:q.book})}))
    .filter(q=>q.book&&q.book!=="prizepicks"&&!exact.has(family(q.book)))).slice(0,10);
  return {league:prizePicksLeague(league),sport,playerId,player,eventId,eventStart,observedAt,period,market,line,side,tier,team,opponent,
    quoteExpiry:Math.min(quoteExpiry,...pairs.map(q=>stamp(q.at)+age)),confirmedUntil,clearance,rosterIssue,expiresAt,
    consensus:{...consensus,n:pairs.length},books:pairs.length,quotes:pairs,
    ...(otherLines.length?{otherLines}:{}),verified,modelGap,blockers:verified?[]:blockers?.length?blockers:["evidence_unavailable"],
    ...(history?{history:{games:history.games,hits:history.hits,rates:(Array.isArray(history.rates)?history.rates:[]).slice(0,6),
      forecast:history.forecast,reason:history.reason}}:{})};
}
// The input is the same safe, market-sorted candidate stream used by the
// overall tier boards. Select independently within each available sport.
export function marketBySport(ordered,sports,now,eligible) {
  const bySport=new Map([...new Set(sports.map(prizePicksLeague).filter(Boolean))].map(l=>[l,[]]));
  const seen=new Set();
  for(const o of ordered) {
    if(o.tier!=="standard")continue;
    const group=bySport.get(prizePicksLeague(o.league));
    if(!group||group.length>=10||seen.has(key(o)))continue;
    const pairs=retainedPairs(o,now);
    if(!pairs.length)continue;
    seen.add(key(o));
    group.push(compactSportRow(o,pairs,now,eligible(o)));
  }
  return [...bySport].map(([league,rows])=>({league,rows}));
}
