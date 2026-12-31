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
// Current directional evidence always requires actual retained pairs,
// including alternate tiers. Preserve legacy unmarked-summary behavior.
export const requiresRetainedPairs=o=>o.consensus?.directional===true||o.tier==="standard"&&Array.isArray(o.quotes);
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
  if(pairs.length!==o.consensus?.n)return [];
  // Current internal snapshots declare directional consensus. Re-derive
  // their arithmetic from retained two-sided quotes before exposing the
  // probabilities. Legacy feed rows without this marker keep their
  // existing compatibility path; this does not promote them to verified.
  if(o.consensus?.directional===true){
    if(!pairs.length||!["MORE","LESS"].includes(o.side)||o.books!==pairs.length)return [];
    const implied=n=>n>0?100/(100+n):-n/(100-n);
    const close=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=1e-9;
    const values=[];
    for(const q of pairs){
      const over=implied(q.over),under=implied(q.under),total=over+under;
      if(total<.98||total>1.25||!close(q.more,over/total)||o.quoteExpiry>stamp(q.at)+age)return [];
      values.push(over/total);
    }
    values.sort((a,b)=>a-b);
    const mid=Math.floor(values.length/2),more=(values[mid]+values[values.length-1-mid])/2;
    const probability=o.side==="MORE"?more:1-more;
    const agree=values.filter(p=>o.side==="MORE"?p>.5:p<.5).length;
    if(!close(o.consensus.probability,probability)||!close(o.consensus.spread,values.at(-1)-values[0])||
       o.consensus.agree!==agree||(o.reference!==undefined&&!close(o.reference,probability)))return [];
  }
  return pairs;
}
// Directional approvals are only valid while the original evidence is intact.
export function verifiedDirectionalEvidence(o,pairs,now) {
  return o.tier==="standard"&&pairs.length>=2&&o.consensus.probability>=.60&&
    Number.isFinite(o.score)&&Math.abs(o.score-o.consensus.probability)<=1e-9&&
    typeof o.clearance==="string"&&o.clearance.trim().length>0&&
    Number.isFinite(o.confirmedUntil)&&o.confirmedUntil>now&&
    Number.isFinite(o.expiresAt)&&o.expiresAt>now;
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
    ...(o.trial?{trial:o.trial}:{}),...(history?{history:{games:history.games,hits:history.hits,rates:(Array.isArray(history.rates)?history.rates:[]).slice(0,6),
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

// Separate from today's rankings. Scan every still-priced future game, including
// other Pacific dates, before limiting the response to distinct player choices.
export function entryPool(feed,now) {
  if(feed?.status!=="current"||!Array.isArray(feed.offers))return [];
  const identity=o=>JSON.stringify([prizePicksLeague(o.league),stamp(o.eventStart),
    String(o.player).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g,"")]);
  const playerKey=o=>JSON.stringify([prizePicksLeague(o.league),stamp(o.eventStart),String(o.playerId)]);
  const holds=new Set(),ids=new Set(),choices=new Map(),widest=new Map();
  const probability=(a,b)=>b.o.consensus.probability-a.o.consensus.probability||b.pairs.length-a.pairs.length;
  const breadth=(a,b)=>b.pairs.length-a.pairs.length||probability(a,b);
  for(const o of feed.offers) {
    if(!o?.blockers?.some(x=>["availability_hold","player_id_conflict","ambiguous_player"].includes(x)))continue;
    holds.add(identity(o));if(o.playerId)ids.add(playerKey(o));
  }
  for(const o of feed.offers) {
    const c=o?.consensus;
    if(o?.tier!=="standard"||!o.player||!o.league||!o.eventId||!o.market||!["MORE","LESS"].includes(o.side)||
      !Number.isFinite(o.line)||Math.abs(o.line%1)!==.5||!validP(c?.probability)||c.probability<=.5||
      !(stamp(o.eventStart)>now&&stamp(o.observedAt)<=now&&stamp(o.observedAt)+age>now&&o.quoteExpiry>now)||
      (o.confirmedUntil!=null&&!(o.confirmedUntil>now))||(o.expiresAt!=null&&!(o.expiresAt>now))||
      o.suspended||o.started||o.available===false||holds.has(identity(o))||o.playerId&&ids.has(playerKey(o))||
      o.blockers?.some(b=>["books_disagree","ambiguous_matchup","history_opposes","stats_opposes","models_disagree","evidence_expired"].includes(b))||
      !(c.agree>c.n/2&&c.spread>=0&&c.spread<=.10))continue;
    const pairs=retainedPairs(o,now);
    if(!pairs.length)continue;
    const verified=!o.blockers?.length&&!!o.team&&(c.directional===true?
      verifiedDirectionalEvidence(o,pairs,now):
      Number.isFinite(o.score)&&o.confirmedUntil>now&&o.expiresAt>now&&pairs.length>=2);
    const k=JSON.stringify([o.league,String(o.eventId),identity(o),verified]);
    const candidate={o,pairs,verified};
    if(!choices.has(k)||probability(candidate,choices.get(k))<0)choices.set(k,candidate);
    if(!widest.has(k)||breadth(candidate,widest.get(k))<0)widest.set(k,candidate);
  }
  // Preserve both frontiers, including a deeper market on the same athlete.
  const out=[],sent=new Set();
  for(const [pool,order] of [[choices,probability],[widest,breadth]]) {
    const counts=new Map();
    for(const {o,pairs,verified} of [...pool.values()].sort(order)) {
      const k=JSON.stringify([o.league,String(o.eventId),verified]);
      if((counts.get(k)??0)>=6)continue;
      counts.set(k,(counts.get(k)??0)+1);
      if(sent.has(o))continue;
      sent.add(o);
      out.push(compactSportRow(o,pairs,now,verified));
    }
  }
  return out;
}
