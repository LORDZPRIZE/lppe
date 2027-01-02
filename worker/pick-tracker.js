import {pregameClock} from "./pregame-clock.js";
import {hockeyIdentity} from "./nhl-identity.js";
import {entryPool} from "./sport-views.js";
import {daily,studyKey,legs,gradeStudy,identity as entryId} from "./entry-study.js";
import {historicalCoverage,walkForwardResearch} from "./historical-prop-study.js";
import {mergeCoverage} from "./provider-coverage.js";
import {signedStat,validPropStat} from "./propline-markets.js";
import {eventKey,validTrackedEvent,cachedFinal,selectRetainedFinals,retainFinal,attachSettledHistory,matchesFinalEvent} from "./settled-history.js";
import {captureTopTen,topTenPerformance} from "./top-ten-performance.js";
import {captureConfidence,settleConfidence,ageConfidence,confidenceSummary} from "./confidence-study.js";
import {measurements,firstPublications,pairedScores,scoreForecasts,scoreEventKey,scoreEvidenceVersion} from "./prop-performance.js";
import {researchQuality} from "./research-quality.js";
import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {validateHistory,attachValidation,propModelVersion,validCalibrationFinal} from "./prop-validation.js";
// Keep pregame observations distinct from final box scores. Only track a
// selection's first publication. Never reconstruct past lines from results.
import {lastLines,compareModels} from "./board-review.js";
import {audit,assists} from "./prop-insights.js";
import {normal,statFor,historyValue,nhlScoringStats,validNhlScoring,nbaRelatedStats,validNbaComponents,footballYardageParts} from "./sport-checks.js";
import {latestScheduledEvidence} from "./prop-audit.js";
import {publishPicks} from "./prop-research-feed.js";
import {paperRecoveryHorizon,archivePaperForecasts,archivePaperSettlements,archiveRetainedPaperSettlements,recoverFromGameLogs,settleCachedLog} from "./paper-history-d1.js";
const key="prop-tracker/v1",hour=3600000;
// Diagnose an already fetched mismatched final without exposing athlete or
// provider-event identities, raw payloads, or adding another lookup.
function eventMismatch(box,row) {
  const returnedStatus=["final","cancelled","canceled","in_progress","scheduled"].includes(box.status)?box.status:"unknown";
  const base={sport:row.sport,returnedStatus};
  if(box.sport_key!==row.sport)return {...base,reason:"sport_mismatch"};
  if(box.id==null||String(box.id)!==String(row.eventId))return {...base,reason:"event_id_mismatch"};
  const stamp=v=>typeof v==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
  const requested=stamp(row.eventStart),returned=stamp(box.commence_time);
  if(!Number.isFinite(returned))return {...base,reason:"invalid_returned_start"};
  if(!Number.isFinite(requested))return {...base,reason:"invalid_requested_start"};
  if(requested!==returned)return {...base,reason:"start_mismatch",
    requestedStart:new Date(requested).toISOString(),returnedStart:new Date(returned).toISOString(),
    deltaMinutes:(returned-requested)/60000};
  return {...base,reason:"capture_clock_mismatch"};
}
// Preserve each published start time, even when the provider keeps its
// event ID after moving a game. Keep legacy name-only rows separate.
const id=o=>JSON.stringify([o.sport,String(o.eventId),Date.parse(o.eventStart),
  o.period,o.playerId?["id",String(o.playerId)]:["name",normal(o.player)],o.market]);
export function capture(state,snapshot,now) {
  const board=publishPicks({status:"current",...snapshot},now);

  captureTopTen(state,board,now);
  try {captureConfidence(state,snapshot.offers,board.topTen??[],now);}
  catch {console.log("Confidence paper capture unavailable");}
  const byKey=new Map(state.rows.map(row=>[id(row),row]));
  const keyFor=o=>JSON.stringify([o.league,o.eventId,o.playerId,o.player,o.market,o.period,o.side,o.line,o.eventStart,o.observedAt]);
  const sections=new Set(Object.values(board.leaders??{}).flat().map(keyFor));
  for(const o of [...board.picks,...board.research]) sections.delete(keyFor(o));
  const extra=snapshot.offers.filter(o=>sections.has(keyFor(o))
    && o.quoteExpiry>now && o.tier==="standard" && o.reference>.5 && !o.blockers?.includes("availability_hold"));
  for(const [kind,list] of [["verified",board.picks],["lean",board.research],["research",extra]]) for(const o of list) {
    if(!o.sport||!o.eventId||!o.player||!Number.isFinite(o.line)||!["MORE","LESS"].includes(o.side)||!pregameClock(o.observedAt,o.eventStart,now)||
       !/^[a-z0-9_]+$/.test(o.sport)||!/^[a-z0-9_-]+$/i.test(o.eventId)) continue;
    const {sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market}=o;
    const parent=byKey.get(id(o));
    const chance=o.consensus?.probability??o.reference??snapshot.offers.find(x=>id(x)===id(o)&&x.line===line&&x.side===side&&x.observedAt===observedAt)?.reference;
    const scenarios=o.simulation??o.empirical;
    const meta={modelVersion:propModelVersion,tier:o.tier,books:o.books,confirmedUntil:o.confirmedUntil,
      availability:o.confirmedUntil>now?o.clearance??"confirmed":"unconfirmed",
      issues:o.blockers??[],quoteExpiry:o.quoteExpiry,modelGap:o.modelGap,disagreement:o.consensus?.spread,
      trial:o.trial,neutralChance:o.simulation?.neutralChance,projection:o.context?.estimate??o.history?.forecast??scenarios?.mean,
      simChance:side==="MORE"?scenarios?.more:scenarios?.less,
      prices:o.quotes?.map(q=>[q.book,side==="MORE"?q.more:1-q.more,q.over,q.under,q.at])};
    const version={kind,side,line,observedAt,capturedAt:now,probability:chance,...meta};
    if(parent) {
      
      if([parent,...(parent.editions??[])].some(r=>r.kind===kind&&r.side===side&&r.line===line&&r.observedAt===observedAt)) continue;
      (parent.editions??=[]).push(version);
      continue;
    }
    state.rows.push({sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,
      ...meta,firstPrice:o.firstPrice,
      simulation:o.simulation?.mean,unadjusted:o.simulation?.baseline,opening:o.opening,base:o.context?.base,adjusted:o.context?.estimate,minutesForecast:o.workload?.forecast,roleForecast:o.roleWorkload?.forecast,
      kind,consensus:chance,
      capturedAt:now,result:"pending"});
    byKey.set(id(o),state.rows.at(-1));
  }
  return board;
}
export function settle(row,box,now) {
  const same=matchesFinalEvent(box,row);
  if(row.result==="pending"&&same&&["cancelled","canceled"].includes(box.status)) {
    delete row.actual;row.result="void";row.gradedAt=now;row.reason="cancelled";return;
  }
  if(row.result!=="pending"||!same||Date.parse(row.eventStart)>=now||
     box.status!=="final"||!Array.isArray(box.stats))return;
  // Fighter odds often omit stable athlete IDs. Do not settle name-only MMA records.
  if(row.sport==="mma_ufc"&&!row.playerId) return;
  const hockey=row.sport==="hockey_nhl"&&row.league==="NHL"&&row.playerId;
  if(hockey&&!hockeyIdentity(row,box.stats))return;
  // Resolve identity across the whole box before selecting a stat or a DNP.
  // Filtering by both name and ID first would hide competing labels.
  const name=normal(row.player);
  if(!name)return;
  const playerStats=box.stats.filter(s=>s&&(row.playerId
    ?String(s.player_id)===String(row.playerId):normal(s.player_name)===name));
  if(row.playerId&&!hockey&&playerStats.some(s=>normal(s.player_name)!==name))return;
  if(!row.playerId&&new Set(playerStats.map(s=>String(s.player_id??""))).size>1)return;
  const matches=playerStats.filter(s=>s.stat_type===statFor(row));
  // DNP can be itemized on another stat. Conflicting participation data
  // is unresolved, not a win, loss or automatic void.
  if(row.playerId&&playerStats.some(s=>s.did_not_play===true||s.played===false)) {
    if(playerStats.some(s=>s.did_not_play===false||s.played===true||Number.isFinite(s.stat_value)&&s.stat_value!==0)) return;
    delete row.actual;row.result="void";row.gradedAt=now;row.reason="did_not_play";return;
  }
  if(row.sport==="hockey_nhl"&&row.period==="Full game"&&nhlScoringStats.includes(statFor(row))) {
    const scoring=Object.create(null);
    for(const s of playerStats)if(nhlScoringStats.includes(s.stat_type)){
      if(Object.hasOwn(scoring,s.stat_type))return;
      scoring[s.stat_type]=s.stat_value;
    }
    if(!validNhlScoring(scoring))return;
  }
  if(row.sport==="basketball_nba"&&row.period==="Full game"){
    const stat=statFor(row),related=nbaRelatedStats(stat);
    if(related.length){
      const components=Object.create(null);
      for(const s of playerStats)if(related.includes(s.stat_type)){
        if(Object.hasOwn(components,s.stat_type))return;
        components[s.stat_type]=s.stat_value;
      }
      if(!validNbaComponents(components,stat))return;
    }
  }
  if(row.league==="NBA" && row.period==="Full game" && row.playerId && row.market==="Steals + Blocks" && !matches.length) {
    const components=["steals","blocks"].map(stat=>playerStats.filter(s=>s.stat_type===stat));
    if(components.every(a=>a.length===1 && Number.isSafeInteger(a[0].stat_value) && a[0].stat_value>=0))
      matches.push({stat_value:components[0][0].stat_value+components[1][0].stat_value});
  }
  if(row.period==="Full game"&&["NFL","CFB"].includes(row.league)&&row.sport.startsWith("football_")){
    const parts=footballYardageParts(statFor(row));
    if(parts.length){
      const components=parts.map(stat=>playerStats.filter(s=>s.stat_type===stat));
      // Duplicates or malformed values must not disappear before the
      // generic direct-total/derived-total comparison below.
      if(components.some(a=>a.length>1||a.some(s=>!Number.isSafeInteger(s.stat_value))))return;
      if(components.every(a=>a.length===1)){
        const total=components.reduce((n,a)=>n+a[0].stat_value,0);
        if(!Number.isSafeInteger(total)||matches.length===1&&matches[0].stat_value!==total)return;
        if(!matches.length&&row.playerId)matches.push({stat_value:total});
      }
    }
  }
  let actual=matches.length===1?matches[0].stat_value:undefined;
  if(!matches.length && row.league==="NHL" && row.market==="Assists" && row.playerId) {
    const stat=type=>playerStats.filter(s=>s.stat_type===type);
    const pts=stat("points_nhl"),goals=stat("goals");
    if(pts.length===1 && goals.length===1) actual=assists(pts[0].stat_value,goals[0].stat_value);
  }
  if(!matches.length&&row.league==="NHL"&&row.sport==="hockey_nhl"&&row.market==="Points"&&
     row.period==="Full game"&&row.playerId){
    const parts=["goals","assists"].map(type=>playerStats.filter(s=>s.stat_type===type));
    if(parts.every(a=>a.length===1&&Number.isSafeInteger(a[0].stat_value)&&a[0].stat_value>=0))
      actual=parts[0][0].stat_value+parts[1][0].stat_value;
  }
  // Use the same complete component checks for historical windows and
  // NBA settlement. Duplicate rebound totals cannot become missing totals.
  const pra=row.league==="NBA"&&row.market==="Points + Rebounds + Assists";
  const splitRebounds=row.sport==="basketball_nba"&&row.league==="NBA"&&row.market==="Rebounds";
  const reboundComponent=row.sport==="basketball_nba"&&row.league==="NBA"&&
    ["Offensive rebounds","Defensive rebounds"].includes(row.market);
  if(row.playerId&&row.period==="Full game"&&(matches.length===1||(!matches.length&&(splitRebounds||pra||reboundComponent)))) {
    const stat=statFor(row),values=Object.create(null),duplicates=new Set();
    for(const s of playerStats) {
      if(s.stat_type===stat||!s.stat_type)continue;
      if(Object.hasOwn(values,s.stat_type))duplicates.add(s.stat_type);
      values[s.stat_type]=s.stat_value;
    }
    for(const type of duplicates)delete values[type];
    if(reboundComponent){
      // Archive rows retain the market but may omit the research-only flag.
      // Reuse the exact same arithmetic as history without changing the row.
      const other=stat==="offensive_rebounds"?"defensive_rebounds":"offensive_rebounds";
      if(duplicates.has("rebounds")||duplicates.has(other))return;
      if(matches.length){
        if(!Number.isSafeInteger(actual)||actual<0)return;
        if(Object.hasOwn(values,"rebounds")&&(!Number.isSafeInteger(values.rebounds)||values.rebounds<actual))return;
        values[stat]=actual;
      }
      actual=historyValue({stats:values},{...row,expanded:true},row.sport);
    } else if(pra&&row.sport==="basketball_nba"){
      if(matches.length&&!Number.isFinite(actual))return;
      if(duplicates.has("rebounds")&&!matches.length)return;
      if(matches.length)values[stat]=actual;
      actual=historyValue({stats:values},row,row.sport);
    } else {
      const derived=historyValue({stats:values},row,row.sport);
      if(!matches.length)actual=derived;
      else if(Number.isFinite(derived)&&derived!==actual)return;
    }
  }
  if(!validPropStat(row.sport,row.market,actual)||actual<0&&!signedStat(row.sport,row.market)) return;
  delete row.reason;
  row.actual=actual;
  row.result=actual===row.line?"push":(actual>row.line)===(row.side==="MORE")?"win":"loss";
  row.gradedAt=now;
}
// Evaluate later exact boxes using a clean settlement, not the previous
// outcome. Preserve the immutable prediction and retain prior grades as
// corrections. Missing or conflicting evidence never overwrites a result.
function applySettlement(row,box,now,grade=settle) {
  const next={...row,result:"pending"};
  delete next.actual;delete next.reason;delete next.gradedAt;
  grade(next,box,now);
  if(next.result==="pending"||next.gradedAt!==now) return;
  if(row.result===next.result&&row.actual===next.actual&&row.reason===next.reason) return;
  if(["win","loss","push","void"].includes(row.result))
    (row.corrections??=[]).push({actual:row.actual,result:row.result,reason:row.reason,gradedAt:row.gradedAt});
  row.result=next.result;row.gradedAt=next.gradedAt;
  if(Number.isFinite(next.actual))row.actual=next.actual;else delete row.actual;
  if(next.reason)row.reason=next.reason;else delete row.reason;
}
// Retained boxes are partial observations, not new corrections. Reconcile only
// outstanding full-game forecasts with stable identities, including the frozen
// confidence study. Existing grades remain authoritative.
const cachedTrackerCandidates=(state,now)=>[...state.rows,...(state.topTenRows??[]),
  ...(state.confidenceStudy?.events??[]).flatMap(e=>[e.baseline,e.challenger])]
  .filter(row=>row?.playerId&&row.period==="Full game"&&["pending","unresolved"].includes(row.result)&&validTrackedEvent(row,now));
// Keep one retained-box replay per slot. Prefer a box that can resolve an
// exact outstanding tracker forecast, not just an event with some pending
// rows. Reserve every fourth replay for the original archive rotation when
// D1 is bound, since archive-only forecasts are not in the KV tracker.
export function chooseRetainedReplay(state,games,now,archiveBound){
  if(!games.length)return;
  const cursor=Number.isSafeInteger(state.replayIndex)&&state.replayIndex>=0?state.replayIndex%games.length:0;
  const turn=Number.isSafeInteger(state.replayPriorityTurn)&&state.replayPriorityTurn>=0?state.replayPriorityTurn%4:0;
  if(archiveBound){
    state.replayPriorityTurn=(turn+1)%4;
    // Independent cursor prevents repeated KV-priority selections from
    // starving an earlier archive-only game during reserved replay slots.
    const archiveIndex=Number.isSafeInteger(state.archiveReplayIndex)&&state.archiveReplayIndex>=0
      ?state.archiveReplayIndex%games.length:cursor;
    state.archiveReplayIndex=archiveIndex;
    if(turn===3){
      state.archiveReplayIndex=(archiveIndex+1)%games.length;
      return cachedFinal(games[archiveIndex],now);
    }
  }
  let index=cursor,box;
  const pending=new Map();
  for(const row of cachedTrackerCandidates(state,now)){
    const key=eventKey(row);
    if(!pending.has(key))pending.set(key,[]);
    pending.get(key).push(row);
  }
  for(let offset=0;offset<games.length;offset++){
    const next=(cursor+offset)%games.length,game=games[next],rows=pending.get(game.key);
    if(!rows?.length)continue;
    const candidate=cachedFinal(game,now);
    if(!candidate)continue;
    const recoverable=rows.some(row=>{
      // Probe a copy using the exact settlement policy; never alter the
      // tracker or count a grade until the actual single replay.
      const probe={...row,result:"pending"};
      delete probe.gradedAt;delete probe.actual;delete probe.reason;
      try{settle(probe,candidate,now);}catch{return false;}
      return ["win","loss","push","void"].includes(probe.result)&&probe.gradedAt===now;
    });
    if(recoverable){index=next;box=candidate;break;}
  }
  state.replayIndex=(index+1)%games.length;
  return box??cachedFinal(games[index],now);
}
function recoverCachedTrackers(state,box,now,grade=settle) {
  let count=0;
  for(const row of cachedTrackerCandidates(state,now)) {
    if(row.sport!==box?.sport_key||String(row.eventId)!==String(box.id)||
       Date.parse(row.eventStart)!==Date.parse(box.commence_time))continue;
    applySettlement(row,box,now,grade);
    if(["win","loss","push","void"].includes(row.result))count++;
  }
  return count;
}
export function summarize(rows) {
  const result={};
  for(const row of rows) {
    const group=result[row.kind]??={win:0,loss:0,push:0,pending:0,unresolved:0};
    group[row.result]=(group[row.result]??0)+1;
  }
  return result;
}
// Descriptive replay of published sides, never an approval rule. Take
// the first qualifying observation per game at each cutoff.
export function replayThresholds(rows,now) {
  const forecasts=scoreForecasts(rows,now);
  const summary=[];
  for(const cutoff of [.52,.55,.60,.65]) {
    const seen=new Set();
    let n=0,wins=0,error=0;
    for(const r of forecasts) {
      const key=scoreEventKey(r);
      if(r.consensus<cutoff||seen.has(key)) continue;
      seen.add(key);
      if(!validCalibrationFinal(r,now)) continue;
      n++;
      const y=Number(r.result==="win");
      wins+=y;
      error+=(r.consensus-y)**2;
    }
    summary.push({cutoff,n,recorded:seen.size,wins,interval:wilsonInterval(wins,n),brier:n?error/n:null});
  }
  return summary;
}
export async function track(kv,snapshot,lookup,now,grade=true,historyDb=null,allowTopTenOnly=false) {
  const state=await kv.get(key,"json")??{rows:[]};
  // Preserve old segments separately before rolling the current sample.
  const archived=state.rows.filter(r=>now-r.capturedAt>=30*24*hour);
  const archivedTop=(state.topTenRows??[]).filter(r=>now-r.capturedAt>=30*24*hour);
  if(archived.length||archivedTop.length) {
    state.archivedTotals??={};
    for(const r of archived) state.archivedTotals[r.result]=(state.archivedTotals[r.result]??0)+1;
    await kv.put(key+"/archive/"+(archived[0]??archivedTop[0]).capturedAt,JSON.stringify([...archived,...archivedTop]));
    state.topTenRows=(state.topTenRows??[]).filter(r=>now-r.capturedAt<30*24*hour);
    state.rows=state.rows.filter(r=>now-r.capturedAt<30*24*hour);
  }
  // Archive expired challenger comparisons separately, without altering the
  // existing tracker or adding a provider lookup. Keep old data if KV fails.
  if(grade&&Array.isArray(state.confidenceStudy?.events)) {
    const expired=state.confidenceStudy.events.filter(r=>now-r.capturedAt>=30*24*hour);
    if(expired.length) try {
      await kv.put(key+"/confidence-archive/"+expired[0].capturedAt,JSON.stringify({version:state.confidenceStudy.version,events:expired}));
      state.confidenceStudy.events=state.confidenceStudy.events.filter(r=>now-r.capturedAt<30*24*hour);
    } catch {console.log("Confidence paper archive unavailable");}
  }
  const receipt=latestScheduledEvidence(snapshot,state.lastScheduledEvidenceComparison,now);
  const nonemptyReceipt=latestScheduledEvidence(snapshot,[state.lastNonemptyScheduledEvidenceComparison,state.lastScheduledEvidenceComparison],now,true);
  // The full board already carries the tracker summaries. Carry this bounded
  // historical aggregate too, so an empty current receipt never hides it or
  // causes an additional large archive read.
  if(nonemptyReceipt)state.lastNonemptyScheduledEvidenceComparison=snapshot.lastNonemptyScheduledEvidenceComparison=nonemptyReceipt;
  if(receipt)state.lastScheduledEvidenceComparison=receipt;
  state.coverageLedger=snapshot.coverageLedger=mergeCoverage(state.coverageLedger,snapshot.coverageChecks);
  const board=capture(state,snapshot,now);
  if(historyDb && snapshot.offers?.length)try{
    await daily(kv,async()=>({...board,entryPool:entryPool({status:"current",...snapshot},now)}),now);
  }catch{console.log("Paired entry capture unavailable");}
  const archive={at:now,listed:Object.values(board.topTenByTier??{}).reduce((n,a)=>n+a.length,0),
    status:historyDb?"pending":"unbound"};
  try {
    archive.inserted=await archivePaperForecasts(historyDb,board,now,archive);
    if(historyDb)archive.status="ok";
  } catch {archive.status="error";console.log("Paper forecast archive unavailable; KV tracking continues");}
  lastLines(state.rows,snapshot.offers,now);
  // One shared event queue under the existing single grading slot. A newly
  // captured side cannot bypass an earlier attempt's six-hour cooldown.
  const due=new Map(),last=new Map();
  const fullRows=state.rows.filter(r=>validTrackedEvent(r,now));
  const topRows=(state.topTenRows??[]).filter(r=>validTrackedEvent(r,now));
  // Include games unique to the immutable archive in the same one-box budget.
  const paperChecks=Object.fromEntries(Object.entries(state.paperChecks??{}).filter(([,at])=>
    Number.isFinite(at)&&at<=now&&now-at<6*hour));
  state.paperChecks=paperChecks;
  // Entry studies live in KV, independent of the optional D1 archive.
  // Load once before cache replay so isolated study legs can nominate
  // already-retained player logs under the same two-event recovery bound.
  let paired=[];
  if(grade)try{
    paired=legs(await kv.get(studyKey,"json")??[]);
  }catch{console.log("Entry grade queue unavailable");}
  const retainedGames=grade?selectRetainedFinals(state.settledHistory,now).games:[];
  const missingPaired=paired.filter(r=>["pending","unresolved"].includes(r.result)&&!state.entryGrades?.[entryId(r)]);
  // Rotate through old unresolved games without adding any provider calls.
  // Only one cached D1 settlement batch per grading slot, independent of live lookups.
  let recovered=0,logRecovered=0,cachedTrackerRecovered=0,cacheError=false,logUpdates=[];
  // Alternate cache-log recovery with the existing retained-box replay.
  // The same full grading slot is used; no new provider lookup or cooldown.
  if(grade)try{
    const turn=state.logReplayTurn??0;
    state.logReplayTurn=(turn+1)%2;
    if(turn===0){
      const trackerRows=[...fullRows,...topRows,...(state.confidenceStudy?.events??[]).flatMap(e=>[e.baseline,e.challenger]),...missingPaired]
        .filter(r=>r?.playerId&&["pending","unresolved"].includes(r.result)&&r.period==="Full game")
        .sort((a,b)=>Date.parse(a.eventStart)-Date.parse(b.eventStart)||a.capturedAt-b.capturedAt);
      const result=await recoverFromGameLogs(historyDb,kv,state.settledHistory,now,settle,trackerRows);
      logRecovered=result.saved;logUpdates=result.updates;recovered+=logRecovered;
      for(const {box,game,retained} of logUpdates)cachedTrackerRecovered+=recoverCachedTrackers(state,box,now,
        (row,box,at)=>settleCachedLog(row,box,at,game,retained,settle));
    }
  }catch{cacheError=true;console.log("Cached game-log grading unavailable");}
  // Retained KV tracker recovery does not depend on an optional D1 binding.
  // Keep the existing one-box replay and only archive to D1 when bound.
  if(grade&&!logRecovered&&!logUpdates.length&&retainedGames.length)try{
    const box=chooseRetainedReplay(state,retainedGames,now,!!historyDb);
    if(box){
      cachedTrackerRecovered+=recoverCachedTrackers(state,box,now);
      if(historyDb)recovered=await archiveRetainedPaperSettlements(historyDb,box,now,settle);
    }
  }catch{cacheError=true;console.log("Cached grade recovery unavailable");}
  if(grade&&allowTopTenOnly&&historyDb){
    try{
      const {results}=await historyDb.prepare(`SELECT sport,event_id AS eventId,event_start AS eventStart,
        MIN(captured_at) AS capturedAt FROM pp_paper_latest_results
        WHERE result IS NULL AND event_start>=? AND event_start<?
        GROUP BY sport,event_id,event_start ORDER BY event_start LIMIT 256`)
        .bind(new Date(now-72*hour).toISOString(),new Date(now-5*hour).toISOString()).all();
      for(const r of results)if(validTrackedEvent(r,now))topRows.push({...r,result:"pending",lastCheck:paperChecks[eventKey(r)]});
    }catch{console.log("Paper queue unavailable; retaining existing grading queue");}
  }
  for(const r of [...fullRows,...topRows]) {
    const k=eventKey(r);
    if(Number.isFinite(r.lastCheck)&&r.lastCheck<=now)last.set(k,Math.max(last.get(k)??0,r.lastCheck));
  }
  for(const [rows,primary] of [[fullRows,true],[topRows,false]]) for(const r of rows) {
    const k=eventKey(r),age=now-Date.parse(r.eventStart),checked=Math.max(last.get(k)??0,paperChecks[k]??0);
    if(r.result!=="pending"||age<=5*hour||checked&&now-checked<6*hour||
       !primary&&(age>72*hour||!allowTopTenOnly))continue;
    if(!due.has(k))due.set(k,{row:r,checked,primary});
  }
  // Share one existing lookup and its cooldown. Never start an idle lookup.
  if(grade&&(due.size||state.settledHistory?.length||logUpdates.length))try{
    const missing=new Map();
    for(const r of missingPaired)if(validTrackedEvent(r,now)){
      const k=eventKey(r);
      if(!missing.has(k))missing.set(k,[]);
      missing.get(k).push(r);
    }
    for(const {row,box,game,retained} of logUpdates){
      const rows=missing.get(eventKey(row))??[];
      gradeStudy(rows.filter(r=>String(r.playerId)===String(row.playerId)&&normal(r.player)===normal(row.player)&&!state.entryGrades?.[entryId(r)]),
        state.entryGrades??={},box,now,(leg,box,at)=>settleCachedLog(leg,box,at,game,retained,settle));
    }
    for(const g of retainedGames){
      const rows=missing.get(g.key);
      if(!rows)continue;
      const box=cachedFinal(g,now);
      if(box)gradeStudy(rows,state.entryGrades??={},box,now,settle);
    }
    // A previously settled frozen study leg does not need a new event
    // lookup, even if its outcome lives on the leg rather than in the
    // separate result map. Recheck the map after cached recovery below.
    if(historyDb&&due.size&&allowTopTenOnly)for(const r of missingPaired){
      const k=eventKey(r),age=now-Date.parse(r.eventStart);
      const checked=Math.max(last.get(k)??0,paperChecks[k]??0);
      if(!validTrackedEvent(r,now)||!r.playerId||r.period!=="Full game"||state.entryGrades?.[entryId(r)]||
        due.has(k)||age<=5*hour||age>72*hour||now-checked<6*hour)continue;
      due.set(k,{row:r,checked,primary:false});
    }
  }catch{console.log("Entry grade queue unavailable");}
  // Count distinct newly graded entry legs before the live lookup.
  // The same forecast shared by entry methods counts only once.
  const cachedPairedRecovered=missingPaired.filter(r=>["win","loss","push","void"].includes(state.entryGrades?.[entryId(r)])).length;
  const queued=[...due.values()].sort((a,b)=>a.checked-b.checked||
    Date.parse(a.row.eventStart)-Date.parse(b.row.eventStart)||Number(b.primary)-Number(a.primary));
  // Reallocate one in four already scheduled, free-headroom grading reads.
  // Never increase the number of requests or turn an idle slot into a lookup.
  let backfill=false;
  let retryStatus=!historyDb?"archive unavailable":!allowTopTenOnly?"free quota or complete scan unconfirmed":
    !queued.length?"no occupied lookup":"regular rotation";
  if(grade&&allowTopTenOnly&&historyDb&&queued.length){
    const turn=state.gradeTurn??0;
    state.gradeTurn=(turn+1)%4;
    if(turn===0)try{
      retryStatus="no eligible overdue game";
      const {results=[]}=await historyDb.prepare(`SELECT sport,event_id AS eventId,event_start AS eventStart,
        MIN(captured_at) AS capturedAt,COUNT(*) AS pendingCount FROM pp_paper_latest_results
        WHERE result IS NULL AND event_start>=? AND event_start<?
        GROUP BY sport,event_id,event_start ORDER BY pendingCount DESC,event_start,sport,event_id LIMIT 256`)
        .bind(new Date(now-paperRecoveryHorizon).toISOString(),new Date(now-72*hour).toISOString()).all();
      const retries=Object.fromEntries(Object.entries(state.backfillChecks??{}).filter(([,at])=>
        Number.isSafeInteger(at)&&at<=now&&now-at<paperRecoveryHorizon));
      // With equal retry history, prefer recovering a missing exact final.
      // Keep least-recently checked first so partial boxes still get a turn.
      const retainedFinalKeys=new Set(retainedGames.filter(game=>cachedFinal(game,now)?.stats.length).map(game=>game.key));
      const eligible=results.filter(r=>validTrackedEvent(r,now)&&now-Date.parse(r.eventStart)>72*hour&&
        now-Date.parse(r.eventStart)<=paperRecoveryHorizon).map(row=>{
          const k=eventKey(row);
          return {row,primary:false,hasFinal:retainedFinalKeys.has(k),
            checked:Math.max(last.get(k)??0,paperChecks[k]??0,retries[k]??0)};
        }).filter(x=>now-x.checked>=24*hour)
          .sort((a,b)=>a.checked-b.checked||Number(a.hasFinal)-Number(b.hasFinal));
      if(eligible.length){
        const next=eligible[0];
        queued[0]=next;
        retries[eventKey(next.row)]=now;
        backfill=true;
        retryStatus="overdue lookup";
      }
      state.backfillChecks=retries;
    }catch{retryStatus="queue unavailable";console.log("Overdue queue unavailable, keeping regular grade slot");}
  }
  const first=queued[0]?.row;
  const boardCheckedAt=typeof snapshot.checkedAt==="string"&&Date.parse(snapshot.checkedAt)<=now
    ?new Date(snapshot.checkedAt).toISOString():undefined;
  const grading={boardCheckedAt,archive,recovered,logRecovered,cachedTrackerRecovered,cachedPairedRecovered,livePairedRecovered:0,cacheError,dueEvents:queued.length,attempted:false,topTenOnly:false};
  if(grade && first) {
    grading.attempted=true;grading.topTenOnly=!queued[0].primary;
    paperChecks[eventKey(first)]=now;
    // A failed read must not abort cached recoveries, lose this scan's
    // pregame records or erase the shared event cooldown.
    let box;
    try {box=await lookup(first.sport+"/events/"+first.eventId+"/stats");}
    catch {box=null;}
    if(box?.failure)box=null;
    const exact=matchesFinalEvent(box,first);
    grading.lookup=!box?"unavailable":!exact?"event_mismatch":
      box.status==="final"?"final":["cancelled","canceled"].includes(box.status)?"cancelled":"not_final";
    if(box&&!exact)grading.eventMismatch=eventMismatch(box,first);
    const diagnostic={};
    // A provider can return a final for a different archived start of the
    // same event ID. Never grade the requested wrong-time tuple with it.
    // Reuse only against its own immutable exact event/start/player rows,
    // pending-only (no corrections), within the existing lookup budget.
    const exactSibling=!exact&&box?.status==="final"&&Array.isArray(box.stats)&&
      box.sport_key===first.sport&&String(box.id)===String(first.eventId)&&
      typeof box.commence_time==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(box.commence_time)&&
      Date.parse(box.commence_time)<now&&Date.parse(box.commence_time)!==Date.parse(first.eventStart);
    try {
      grading.settlements=exact||exactSibling?await archivePaperSettlements(historyDb,box,now,settle,!exact,diagnostic):0;
      if(exactSibling)grading.exactSiblingSettlements=grading.settlements;
    }
    catch {grading.settlementError=true;console.log("Paper settlement archive unavailable; KV grading continues");}
    if(exactSibling){
      // The same qualified returned final can recover outstanding rolling
      // and entry-study siblings at its own exact start. Never correct an
      // existing sibling grade or cache it under the requested start.
      try{grading.exactSiblingTrackerRecovered=recoverCachedTrackers(state,box,now);}
      catch{grading.exactSiblingTrackerError=true;console.log("Exact sibling tracker recovery unavailable");}
      if(paired.length)try {
        const missing=paired.filter(r=>validTrackedEvent(r,now)&&matchesFinalEvent(box,r)&&
          ["pending","unresolved"].includes(r.result)&&!state.entryGrades?.[entryId(r)]);
        gradeStudy(missing,state.entryGrades??={},box,now,settle);
        grading.exactSiblingPairedRecovered=missing.filter(r=>state.entryGrades?.[entryId(r)]).length;
      }catch{console.log("Exact sibling paired grading unavailable");}
      // Only record the sibling cooldown if we actually recovered a grade.
      // Avoid another paid lookup of that final without treating the
      // requested wrong-time row as settled.
      if(grading.exactSiblingSettlements||grading.exactSiblingTrackerRecovered||grading.exactSiblingPairedRecovered){
        const sibling={...first,eventStart:box.commence_time};
        const key=eventKey(sibling);
        paperChecks[key]=now;
        // A successful exact sibling grade establishes that the returned
        // game belongs to the archive. Save its final under its own clock,
        // without replacing a previously retained observation.
        if(!(state.settledHistory??[]).some(game=>game.key===key))try{
          grading.exactSiblingRetained=retainFinal(state,box,sibling,now);
        }catch{console.log("Exact sibling final cache unavailable");}
      }
    }
    if(backfill){
      const status=grading.settlementError?"write failed":!box?"lookup unavailable":
        !exact?(grading.exactSiblingSettlements?"requested start mismatch; exact sibling grades saved":
          grading.exactSiblingTrackerRecovered||grading.exactSiblingPairedRecovered?"requested start mismatch; exact sibling tracker grades saved":"event mismatch"):
        grading.settlements?"grades saved":box.status==="final"?"no new exact grades":"no final";
      state.lastBackfill={at:now,sport:first.sport,status,diagnostic,settled:grading.settlements??0};
    }
    if(exact&&paired.length){
      // Count only new distinct grades from this exact live final. Cached
      // recoveries and already-settled frozen legs cannot enter this count.
      const liveMissing=missingPaired.filter(r=>!state.entryGrades?.[entryId(r)]);
      try {gradeStudy(historyDb?paired:missingPaired,state.entryGrades??={},box,now,settle);}
      catch {console.log("Paired grading unavailable");}
      grading.livePairedRecovered=liveMissing.filter(r=>["win","loss","push","void"].includes(state.entryGrades?.[entryId(r)])).length;
    }
    try {if(exact)settleConfidence(state.confidenceStudy,box,now,settle);}
    catch {console.log("Confidence paper settlement unavailable");}
    try {retainFinal(state,box,first,now);}
    catch {console.log("Final-box research cache unavailable");}
    // Reuse the exact final already requested for the shared tracker.
    for(const row of state.topTenRows??[]) {
      if(eventKey(row)!==eventKey(first)) continue;
      row.lastCheck=now;
      applySettlement(row,box,now);
    }
    // A single final can settle or correct multiple rows, including ones on cooldown.
    for(const row of state.rows) if(eventKey(row)===eventKey(first)) {
      row.lastCheck=now;
      applySettlement(row,box,now);
      if(row.result==="pending" && now-Date.parse(row.eventStart)>72*hour) row.result="unresolved";
    }
  }
  for(const row of state.topTenRows??[]) if(row.result==="pending"&&now-Date.parse(row.eventStart)>72*hour) row.result="unresolved";
  const lifetime={...state.archivedTotals};
  for(const row of state.rows) {
    lifetime[row.result]=(lifetime[row.result]??0)+1;
    for(const e of row.editions??[]) {
      e.result=["win","loss","push"].includes(row.result)&&Number.isFinite(row.actual)?row.actual===e.line?"push":
        (row.actual>e.line)===(e.side==="MORE")?"win":"loss":row.result;
    }
  }
  const versions=firstPublications(state.rows);
  const published=versions.filter(r=>r.kind!=="research");
  snapshot.validation=state.validation=validateHistory(published,now);
  attachValidation(snapshot.offers,snapshot.validation);
  try {ageConfidence(state.confidenceStudy,now);state.confidenceStudySummary=confidenceSummary(state.confidenceStudy,now);}
  catch {console.log("Confidence paper summary unavailable");}
  const retained=attachSettledHistory(state,snapshot.offers,now);
  if(grade)state.lastGradeRun={at:now,boardCheckedAt,status:retryStatus,lookup:grading.lookup??"idle",cacheError,settlementError:!!grading.settlementError,recovered,logRecovered,cachedTrackerRecovered,cachedPairedRecovered,livePairedRecovered:grading.livePairedRecovered,saved:grading.settlements??0,
    exactSiblingSettlements:grading.exactSiblingSettlements??0,exactSiblingTrackerRecovered:grading.exactSiblingTrackerRecovered??0,
    exactSiblingPairedRecovered:grading.exactSiblingPairedRecovered??0,exactSiblingRetained:grading.exactSiblingRetained===true,
    ...(grading.eventMismatch?{eventMismatch:grading.eventMismatch}:{})};
  state.gradingSummary=grading;
  state.settledHistorySummary=retained;
  state.summary=summarize(state.rows);
  state.audit=audit(state.rows);
  await kv.put(key,JSON.stringify(state));
  snapshot.models=compareModels(state.rows,now);
  snapshot.models.lifetime=lifetime;
  snapshot.models.gradingQueue=grading;
  snapshot.models.settledHistory=retained;
  snapshot.models.topTenPerformance=topTenPerformance(state.topTenRows??[],now);
  if(state.confidenceStudySummary)snapshot.models.confidenceChallenger=state.confidenceStudySummary;
  snapshot.models.byPublication=summarize(versions);
  snapshot.models.scoreEvidenceVersion=scoreEvidenceVersion;
  snapshot.models.probabilityScores=pairedScores(published,now);
  snapshot.models.study=measurements(published,now);
  snapshot.models.quality=researchQuality(published,now);
  snapshot.models.walkForward=walkForwardResearch(published,now);
  snapshot.historicalCoverage=historicalCoverage([...versions,...(state.topTenRows??[])],now);
  snapshot.models.cutoffs=replayThresholds(published,now);
  const matched=state.rows.filter(r=>["win","loss","push"].includes(r.result) &&
    [r.actual,r.unadjusted,r.simulation].every(Number.isFinite));
  if(matched.length) {
    const mae=k=>matched.reduce((n,r)=>n+Math.abs(r.actual-r[k]),0)/matched.length;
    snapshot.models.scenarios={n:matched.length,base:mae("unadjusted"),adjusted:mae("simulation")};
  }
  snapshot.audit=state.audit;
  return summarize(state.rows);
}

