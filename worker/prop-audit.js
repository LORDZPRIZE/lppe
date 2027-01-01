// Counts refer to sides in the retained feed, including both directions.
const counts=items=>{
  const m=new Map();
  for(const s of items) m.set(s,(m.get(s)??0)+1);
  return [...m].sort((a,b)=>b[1]-a[1]);
};
// Independent gate counts: unlike the sequential funnel these cannot be
// inflated by an upstream approval or hidden behind an earlier failed gate.
// Keep public descriptive counts aligned with the scheduled exact-side receipt.
// A score or a stale legacy timestamp alone is not participation evidence.
export const measuredHistory=(o,n=4)=>Number.isInteger(o.history?.games)&&o.history.games>=n;
export const measuredClearance=(o,at)=>Number.isFinite(o.confirmedUntil)&&o.confirmedUntil>at&&
  typeof o.clearance==="string"&&o.clearance.trim().length>0&&
  !o.blockers?.some(b=>["availability_hold","availability_unverified","player_id_conflict","ambiguous_player","injury_report_unavailable","refresh_failed"].includes(b));
export function coverageDiagnostics(offers,now,currentPrice=o=>o.quoteExpiry>now) {
  const groups=new Map();
  for(const o of offers) {
    const k=o.league||"Unknown";
    if(!groups.has(k)) groups.set(k,[]);
    groups.get(k).push(o);
  }
  return [...groups].map(([league,rows])=>{
    const standard=rows.filter(o=>o.tier==="standard");
    const exact=standard.filter(o=>Number.isInteger(o.books)&&o.books>=1&&currentPrice(o));
    const matched=exact.filter(o=>o.books>=2);
    const confirmed=o=>measuredClearance(o,now);
    const probability=o=>o.consensus?.probability??o.reference;
    return {league,standard:standard.length,exact:exact.length,matched:matched.length,
      history:matched.filter(o=>measuredHistory(o)).length,
      confirmed:matched.filter(confirmed).length,
      aboveThreshold:matched.filter(o=>Number.isFinite(probability(o))&&probability(o)>=.60&&probability(o)<=1).length,
      missingConfirmation:counts(matched.filter(o=>!confirmed(o)).map(o=>
        o.blockers?.includes("availability_hold")?"availability_hold":
        Number.isFinite(o.confirmedUntil)&&o.confirmedUntil<=now?"confirmation_expired":
        o.rosterIssue??o.blockers?.find(b=>/availability|injury|conflict|ambiguous/.test(b))??"no_explicit_clearance"))};
  }).sort((a,b)=>a.league.localeCompare(b.league));
}
export function funnel(received,offers,later,ranked,unique,now,currentPrice=o=>o.quoteExpiry>now) {
  const verified=new Set(ranked);
  const standard=o=>o.tier==="standard";
  const priced=o=>o.books>=1&&currentPrice(o);
  const matched=o=>priced(o)&&o.books>=2;
  const history=o=>measuredHistory(o);
  const confirmed=o=>measuredClearance(o,now);
  const probability=o=>(o.consensus?.probability??o.reference)>=.60;
  const reason=o=>o.blockers?.includes("availability_hold")?o.rosterIssue||"availability_hold":
    o.confirmedUntil<=now?"confirmation_expired":o.rosterIssue??o.blockers?.find(s=>/availability|injury|conflict|ambiguous/.test(s))??"no_explicit_clearance";
  const modelIssue=o=>o.blockers?.find(r=>!/threshold|availability|injury/.test(r));
  const stages=[];
  const add=(name,input,passed,reasons=[])=>stages.push({name,input,passed,rejected:input-passed,reasons});
  add("Received sides",received,received);
  add("Fresh upcoming",received,offers.length+later,[["stale_or_started",received-offers.length-later]]);
  add("Today in Pacific time",offers.length+later,offers.length,[["later_date",later]]);
  let pool=offers;
  const gate=(label,test,why)=>{
    const failures=[],next=[];
    for(const o of pool) {
      if(test(o)||verified.has(o)) next.push(o);
      else failures.push(why(o));
    }
    add(label,pool.length,next.length,counts(failures));
    pool=next;
  };
  gate("Standard",standard,()=>"alternate_tier");
  gate("Exact price",priced,o=>o.quoteExpiry<=now?"expired_price":"no_fresh_pair");
  gate("Two or more books",matched,()=>"one_book");
  gate("History available",history,o=>o.history?.games?"short_sample":"no_history");
  gate("Participation confirmed",confirmed,reason);
  gate("Statistical checks",o=>!modelIssue(o)&&o.blockers?.some(s=>s.includes("threshold")),o=>modelIssue(o)??"missing_approval_evidence");
  gate("At least 60%",probability,()=>"below_threshold");
  gate("Verified sides",()=>false,o=>o.blockers?.[0]??"expired_or_unapproved");
  add("Distinct verified props",ranked.length,unique.size,[["duplicate_market",ranked.length-unique.size]]);
  const pairs=offers.filter(o=>standard(o)&&matched(o));
  const gaps=counts(pairs.filter(o=>!confirmed(o)).map(reason));
  return {stages,gaps,matched:pairs.length,cleared:pairs.filter(confirmed).length,
    above:pairs.filter(probability).length,withHistory:pairs.filter(history).length,
    byLeague:coverageDiagnostics(offers,now,currentPrice),priority:stages.slice(4,-1).filter(s=>s.rejected).sort((a,b)=>b.rejected-a.rejected)[0]?.name};
}

export function leaders(ranked,candidates,now) {
  const rows=[...ranked,...candidates].filter(o=>o.books>=2&&o.quoteExpiry>now&&
    o.consensus?.probability>.5 && (o.expiresAt===undefined||o.expiresAt>now));
  const score=o=>o.consensus.probability;
  const byPrice=(a,b)=>score(b)-score(a)||b.books-a.books;
  const byAgreement=(a,b)=>b.consensus.agree/b.books-a.consensus.agree/a.books||
    b.books-a.books||a.consensus.spread-b.consensus.spread;
  const byMove=(a,b)=>Math.abs(b.priceMove.delta)-Math.abs(a.priceMove.delta);
  const select=(filter,sort=byPrice)=>rows.filter(filter).sort(sort).slice(0,5).map(o=>{
    const {league,team,opponent,player,playerId,eventId,market,eventStart,observedAt,side,line,period,consensus,books,
      quoteExpiry,confirmedUntil,expiresAt,rosterIssue,clearance,priceMove,blockers}=o;
    return {league,team,opponent,player,playerId,eventId,market,eventStart,observedAt,side,line,period,consensus,books,
      quoteExpiry,confirmedUntil,expiresAt,rosterIssue,clearance,priceMove,blockers};
  });
  return {more:select(o=>o.side==="MORE"),less:select(o=>o.side==="LESS"),
    awaiting:select(o=>!measuredClearance(o,now)),agreement:select(o=>o.consensus.agree>0,byAgreement),
    movement:select(o=>Math.abs(o.priceMove?.delta)>=.02,byMove)};
}


// Scheduled comparison only. Join exact player, sport, event, start, market,
// period, side and line; a changed line or replacement player is not a gain.
// The existing snapshot holds the IDs; only aggregate transitions are public.
import {retainedPairs} from "./sport-views.js";
const pacificDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const historyWindows=[5,10,15,20];
const measuredWindow=(o,n)=>{
  const rates=Array.isArray(o.history?.rates)?o.history.rates.filter(r=>r?.n===n):[];
  if(rates.length!==1)return false;
  const {hits,pushes}=rates[0];
  return Number.isInteger(hits)&&Number.isInteger(pushes)&&hits>=0&&pushes>=0&&hits+pushes<=n;
};
export function exactEvidenceCohort(offers,at){
  const rows=new Map(),conflicts=new Set();
  if(!Number.isSafeInteger(at)||!Array.isArray(offers))return {at,rows};
  for(const o of offers){
    const event=Date.parse(o?.eventStart),observed=Date.parse(o?.observedAt);
    if(!o||o.tier!=="standard"||!o.sport||!o.eventId||!o.playerId||!o.player||!o.market||!o.period||
       !["MORE","LESS"].includes(o.side)||!Number.isFinite(o.line)||!(event>at&&observed<=at&&at-observed<1800000)||
       pacificDay.format(event)!==pacificDay.format(at)||retainedPairs(o,at).length<2)continue;
    const name=String(o.player).normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
    if(!name)continue;
    const key=JSON.stringify([o.sport,String(o.eventId),event,String(o.playerId),name,o.market,o.period,o.side,o.line]);
    const facts={history:measuredHistory(o),
      ...Object.fromEntries(historyWindows.map(n=>["history"+n,measuredWindow(o,n)])),
      confirmed:measuredClearance(o,at)};
    if(conflicts.has(key))continue;
    const prior=rows.get(key);
    if(prior&&Object.keys(facts).some(k=>prior[k]!==facts[k])){
      rows.delete(key);conflicts.add(key);continue;
    }
    rows.set(key,facts);
  }
  return {at,rows};
}
export function compareExactEvidence(before,after){
  const scope="scheduled_supplemental_exact_two_book_standard_sides";
  const totals=cohort=>Object.fromEntries(historyWindows.map(n=>[n,[...cohort.rows.values()].filter(r=>r["history"+n]).length]));
  // Absolute cohort counts are distinct from the paired transitions below.
  const count=(cohort,field)=>[...cohort.rows.values()].filter(r=>r[field]===true).length;
  const currentHistoryWindows=totals(after),currentHistory4Plus=count(after,"history"),currentConfirmed=count(after,"confirmed");
  if(!before||!(before.at<after.at))return {scope,status:"baseline_only",afterAt:after.at,current:after.rows.size,currentHistoryWindows,currentHistory4Plus,currentConfirmed};
  const overlap=[...before.rows.keys()].filter(k=>after.rows.has(k));
  const transitions=field=>{
    const beforeCount=overlap.filter(k=>before.rows.get(k)[field]).length;
    const afterCount=overlap.filter(k=>after.rows.get(k)[field]).length;
    return {before:beforeCount,after:afterCount,
      gained:overlap.filter(k=>!before.rows.get(k)[field]&&after.rows.get(k)[field]).length,
      lost:overlap.filter(k=>before.rows.get(k)[field]&&!after.rows.get(k)[field]).length};
  };
  return {scope,status:"compared",beforeAt:before.at,afterAt:after.at,baseline:before.rows.size,current:after.rows.size,
    same:overlap.length,departed:before.rows.size-overlap.length,entered:after.rows.size-overlap.length,
    history4Plus:transitions("history"),confirmed:transitions("confirmed"),
    baselineHistoryWindows:totals(before),currentHistoryWindows,
    baselineHistory4Plus:count(before,"history"),currentHistory4Plus,baselineConfirmed:count(before,"confirmed"),currentConfirmed,
    historyWindows:Object.fromEntries(historyWindows.map(n=>[n,transitions("history"+n)]))};
}

// A historical receipt is aggregate-only and never authorizes a live side.
// Select by measurement time, not by when a cache reader happened to run.
export function latestScheduledEvidence(snapshot,archived,now,nonempty=false){
  const current={boardCheckedAt:snapshot?.checkedAt,comparison:snapshot?.evidenceComparison};
  const valid=r=>r?.comparison?.scope==="scheduled_supplemental_exact_two_book_standard_sides"&&
    ["compared","baseline_only"].includes(r.comparison.status)&&
    Number.isSafeInteger(r.comparison.afterAt)&&
    typeof r.boardCheckedAt==="string"&&Date.parse(r.boardCheckedAt)<=r.comparison.afterAt&&r.comparison.afterAt<=now;
  // Keep an additional bounded aggregate when all exact sides leave the board.
  // Older schema receipts remain valid history; absent absolute counts stay absent.
  const hasSides=r=>[r.comparison.current,r.comparison.baseline].some(n=>Number.isSafeInteger(n)&&n>0);
  return [current,...(Array.isArray(archived)?archived:[archived])].filter(valid)
    .filter(r=>!nonempty||hasSides(r)).sort((a,b)=>b.comparison.afterAt-a.comparison.afterAt)[0]??null;
}

// Public provenance only. The aggregate board clock can come from either
// source; an archived supplemental receipt cannot certify a native update.
export function scheduledEvidenceStatus(snapshot,nativeStamp,receipt,grading,now){
  const stamp=value=>typeof value==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(value)&&
    Number.isFinite(Date.parse(value))&&Date.parse(value)<=now?value:null;
  const nativeCheckedAt=stamp(nativeStamp),supplementalCheckedAt=stamp(snapshot?.checkedAt);
  const live=supplementalCheckedAt!==null&&now-Date.parse(supplementalCheckedAt)<1800000;
  const supplementalStatus=!supplementalCheckedAt?"missing":!live?"stale":snapshot.incomplete?"checkpoint":"published";
  const supplementalSlot=Number.isSafeInteger(snapshot?.slot)&&snapshot.slot>=0&&snapshot.slot<=Date.parse(supplementalCheckedAt)?
    new Date(snapshot.slot).toISOString():null;
  const sameBoard=at=>supplementalStatus==="published"&&at!==null&&Date.parse(at)===Date.parse(supplementalCheckedAt);
  const comparisonAt=stamp(receipt?.boardCheckedAt);
  const comparisonCurrent=sameBoard(comparisonAt)&&
    (!Number.isSafeInteger(snapshot.evidenceMeasuredAt)||snapshot.evidenceMeasuredAt===receipt.comparison.afterAt);
  const gradeAt=stamp(grading?.boardCheckedAt);
  return {nativeCheckedAt,supplementalCheckedAt,supplementalSlot,supplementalStatus,
    comparison:{status:!comparisonAt?"unavailable":comparisonCurrent?"current_supplemental":"historical",
      boardCheckedAt:comparisonAt,kind:comparisonAt?receipt.comparison.status:null},
    grading:{status:!gradeAt?"unavailable":sameBoard(gradeAt)?"current_supplemental":"historical",
      boardCheckedAt:gradeAt,attempted:gradeAt&&typeof grading.attempted==="boolean"?grading.attempted:null},
    latestBoardHasSupplementalEvidence:comparisonCurrent&&(!nativeCheckedAt||Date.parse(nativeCheckedAt)<=Date.parse(supplementalCheckedAt))};
}
