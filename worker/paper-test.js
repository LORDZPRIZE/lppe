import {pregameClock,zonedTime} from "./pregame-clock.js";
import {validPropStat} from "./propline-markets.js";
import {recoveryEvidence} from "./nhl-recovery.js";
import {auditEvidence} from "./evidence-audit.js";
import {report as entryReport} from "./entry-study.js";
import {topTenPerformance} from "./top-ten-performance.js";
import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {propModelVersion} from "./prop-validation.js";

// Protocol fixed before inspecting outcomes. Only the first scheduled selection per
// game and tier enters the primary sample, including when it never settles.
export const start=Date.parse("2026-12-18T03:50:00Z");
// Freeze the observed pre-refresh backlog. A rolling 72-hour count can increase
// as other games age. First settlement distinguishes corrections from recovery.
export const recoveryCutoff=Date.parse("2026-12-21T03:26:15.320Z");
// A new, timestamped checkpoint, not a reconstruction of the older 216.
// The immutable archive provides exact keys and grade revisions as of this time.
export const gradeCheckpoint={asOf:Date.parse("2026-12-22T14:33:07.797Z"),due:1115,pending:445};
export const query=`SELECT f.prediction_key,sport,league,event_id,event_start,player,player_id,market,tier,side,line,captured_at,
 CASE WHEN f.captured_at<=${gradeCheckpoint.asOf} AND f.event_start<'${new Date(gradeCheckpoint.asOf-5*3600000).toISOString()}' THEN
   (SELECT json_object('graded_at',s.graded_at,'actual',s.actual,'result',s.result) FROM pp_paper_settlements s
    WHERE s.prediction_key=f.prediction_key AND s.graded_at<=${gradeCheckpoint.asOf}
    ORDER BY s.graded_at DESC LIMIT 1) END AS checkpoint_grade,
 observed_at,market_probability AS p,books,verified,rank,result,actual,graded_at,
 CASE WHEN sport='hockey_nhl' AND graded_at IS NOT NULL THEN
   (SELECT MIN(s.graded_at) FROM pp_paper_settlements s WHERE s.prediction_key=f.prediction_key)
 END AS first_grade,
 CASE WHEN tier='standard' AND graded_at IS NOT NULL THEN
   (SELECT json_group_array(json_object('graded_at',s.graded_at,'actual',s.actual,'result',s.result))
    FROM pp_paper_settlements s WHERE s.prediction_key=f.prediction_key) END AS settlement_history
 FROM pp_paper_latest_results f WHERE model_version=? AND period='Full game'
 ORDER BY captured_at,rank,prediction_key LIMIT 10001`;
// Frozen before the first prospective slate. Only grading timestamps strictly
// earlier than a capture can influence that forecast. All results are paper-only.
export const calibrationStart=Date.parse("2026-12-19T08:00:00Z");
const minTraining=10;
// Fixed before the Dec 28 Pacific slate. Older rows are exploratory replay,
// not evidence that this newly designed challenger passed a prospective test.
export const guardedTrialStart=Date.parse("2026-12-28T08:00:00Z");
export const guardedThresholds=Object.freeze({games:20,days:5,brierLift:.001,logLift:.002,retainedEdge:.5});
const halfEdge=p=>.5+guardedThresholds.retainedEdge*(p-.5);
const score=(p,y)=>({brier:(p-y)**2,logLoss:-Math.log(y?p:1-p)});
const pacificDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});

// Ridge regression of (outcome - .5) on (forecast - .5) through the origin.
// Pool sports toward the unchanged market, then shrink each sport toward the pool.
// Coefficients in [0,1] never increase confidence or change the selected side.
function fit(rows) {
  // The archive is immutable but outcomes may be corrected. Replay the
  // settlement revision known strictly before each capture instead of using
  // the final revision retroactively or discarding the earlier information.
  const ready=rows.flatMap((r,i)=>r.trainingGrades.map(g=>({...g,i}))).sort((a,b)=>a.graded_at-b.graded_at);
  const active=new Map(),bySport=new Map(),markets=new Map(),guarded=new Map();
  const key=r=>JSON.stringify([r.sport,r.market,r.side]);
  const clip=x=>Math.min(1,Math.max(0,x));
  let xx=0,xy=0,k=0;
  const update=(r,y,sign)=>{
    const x=r.p-.5,delta=y-.5;
    const local=bySport.get(r.sport)??{xx:0,xy:0};
    local.xx+=sign*x*x;local.xy+=sign*x*delta;bySport.set(r.sport,local);
    const group=markets.get(key(r))??{n:0,xx:0,xy:0};
    group.n+=sign;group.xx+=sign*x*x;group.xy+=sign*x*delta;markets.set(key(r),group);
    xx+=sign*x*x;xy+=sign*x*delta;
    // Same-sport paired errors on an identical historical selection,
    // with only the settlement revision known before the current capture.
    const g=guarded.get(r.sport)??{n:0,brier:0,logLoss:0,days:new Map()};
    const base=score(r.p,y),trial=score(halfEdge(r.p),y),day=pacificDay.format(r.captured_at);
    g.n+=sign;g.brier+=sign*(base.brier-trial.brier);g.logLoss+=sign*(base.logLoss-trial.logLoss);
    const count=(g.days.get(day)??0)+sign;
    if(count>0)g.days.set(day,count);else g.days.delete(day);
    guarded.set(r.sport,g);
  };
  for(const r of rows) {
    while(k<ready.length&&ready[k].graded_at<r.captured_at) {
      const g=ready[k++],prior=rows[g.i],previous=active.get(g.i);
      if(previous!=null)update(prior,previous,-1);
      active.delete(g.i);
      if(g.y!=null){active.set(g.i,g.y);update(prior,g.y,1);}
    }
    // Default to the unchanged market unless prior independent same-sport
    // samples support a predeclared half-edge shrink on both proper scores.
    // No look-ahead and no optimization of a continuous weight.
    const evidence=guarded.get(r.sport),threshold=guardedThresholds;
    r.guardApplied=!!(evidence&&evidence.n>=threshold.games&&evidence.days.size>=threshold.days&&
      evidence.brier/evidence.n>=threshold.brierLift&&evidence.logLoss/evidence.n>=threshold.logLift);
    r.guardedQ=r.guardApplied?halfEdge(r.p):r.p;
    if(active.size<minTraining)continue;
    const global=clip((xy+.25)/(xx+.25));
    const local=bySport.get(r.sport)??{xx:0,xy:0};
    const slope=clip((local.xy+.25*global)/(local.xx+.25));
    r.q=.5+slope*(r.p-.5);
    const g=markets.get(key(r));
    if(r.market&&g?.n>=20)r.marketQ=.5+clip((g.xy+.25*slope)/(g.xx+.25))*(r.p-.5);
  }
}
function trainingGrades(r,now){
  // The separate rolling tracker has only its latest observation. Do not
  // invent revisions for it; the D1 archive exposes the actual history.
  let grades=[r];
  if(r.settlement_history!=null){
    try{grades=JSON.parse(r.settlement_history);}catch{return [];}
    if(!Array.isArray(grades))return [];
  }
  const seen=new Map();
  for(const g of grades){
    if(!Number.isSafeInteger(g?.graded_at)||!(Date.parse(r.event_start)<g.graded_at&&g.graded_at<=now))continue;
    const valid=validPropStat(r.sport,r.market,g.actual)&&g.actual!==r.line&&
      g.result===((g.actual>r.line)===(r.side==="MORE")?"win":"loss");
    const y=valid?Number(g.result==="win"):null;
    const old=seen.get(g.graded_at);
    seen.set(g.graded_at,seen.has(g.graded_at)&&old!==y?null:y);
  }
  return [...seen].sort(([a],[b])=>a-b).map(([graded_at,y])=>({graded_at,y}));
}

// Paired, day-clustered uncertainty for each score improvement. Games on
// the same Pacific slate are not independent. This is a conservative review
// diagnostic, not a guarantee or a live model approval.
function improvement(rows,metric,baseline) {
  if(!rows.length)return {mean:null,lower:null,upper:null};
  const deltas=rows.map(r=>({day:pacificDay.format(r.captured_at),
    value:score(baseline(r),r.y)[metric]-score(r.q,r.y)[metric]}));
  const mean=deltas.reduce((s,d)=>s+d.value,0)/deltas.length;
  const clusters=new Map();
  for(const d of deltas)clusters.set(d.day,(clusters.get(d.day)??0)+d.value-mean);
  const n=clusters.size;
  if(n<20)return {mean,lower:null,upper:null};
  const se=Math.sqrt(n/(n-1)*[...clusters.values()].reduce((s,x)=>s+x*x,0))/deltas.length;
  // 2.5 standard errors is intentionally stricter than a normal 95% band;
  // uncertainty is descriptive and does not authorize automatic promotion.
  return {mean,lower:mean-2.5*se,upper:mean+2.5*se};
}
function guardedComparison(rows){
  const paired=compare(rows.map(r=>({...r,q:r.guardedQ})));
  return {...paired,activation:{recorded:rows.filter(r=>r.guardApplied).length,
    graded:rows.filter(r=>r.guardApplied&&r.y!=null).length}};
}
function compare(rows) {
  const trained=rows.filter(r=>Number.isFinite(r.q));
  const pairs=trained.filter(r=>r.y!=null);
  const n=pairs.length,mean=f=>n?pairs.reduce((s,r)=>s+f(r),0)/n:null;
  // Expected calibration error on identical settled pairs. Accumulate
  // signed residuals within each 5 percentage point bin before taking
  // absolute values so opposite biases in separate bins cannot cancel.
  const calibrationError=f=>{
    if(!n)return null;
    const residuals=Array(20).fill(0);
    for(const r of pairs){
      const p=f(r);
      residuals[Math.min(19,Math.floor(p*20))]+=p-r.y;
    }
    return residuals.reduce((sum,x)=>sum+Math.abs(x),0)/n;
  };
  const scores=f=>({expected:mean(f),calibrationError:calibrationError(f),brier:mean(r=>score(f(r),r.y).brier),
    logLoss:mean(r=>score(f(r),r.y).logLoss)});
  const market=scores(r=>r.p),trial=scores(r=>r.q),chance=scores(()=>.5);
  const days=new Set(pairs.map(r=>pacificDay.format(r.captured_at))).size;
  const pushes=trained.filter(r=>r.result==="push").length;
  const voids=trained.filter(r=>r.result==="void").length;
  const pending=trained.length-n-pushes-voids;
  // A push is settled but cannot support binary calibration. Keep the
  // existing conservative readiness denominator; do not pass on exclusions.
  const complete=n? n/(n+pending+pushes):0;
  const enough=n>=100&&days>=20&&complete>=.9;
  const uncertainty={
    market:{brier:improvement(pairs,"brier",r=>r.p),logLoss:improvement(pairs,"logLoss",r=>r.p)},
    chance:{brier:improvement(pairs,"brier",()=>.5),logLoss:improvement(pairs,"logLoss",()=>.5)}
  };
  const better=enough&&Object.values(uncertainty).every(b=>Object.values(b).every(x=>x.lower!=null&&x.lower>0));
  return {games:rows.length,warmup:rows.length-trained.length,n,days,pending,pushes,voids,observed:mean(r=>r.y),
    market,trial,chance,uncertainty,coverage:complete,readiness:{pairs:Math.min(n,100),pairsRequired:100,days:Math.min(days,20),daysRequired:20,coverageRequired:.9},status:!enough?"collecting":better?"review_only":"keep_market"};
}

// Apply the same outcome and timestamp rules to the current report,
// checkpoint revisions and calibration. A void cannot have a numeric
// actual, and no settlement can precede or occur at its scheduled start.
function validSettlement(row,grade,now) {
  if(!grade||!Number.isSafeInteger(grade.graded_at)||
     !(zonedTime(row.event_start)<grade.graded_at&&grade.graded_at<=now))return false;
  if(grade.result==="void")return grade.actual==null;
  if(!validPropStat(row.sport,row.market,grade.actual))return false;
  const expected=grade.actual===row.line?"push":(grade.actual>row.line)===(row.side==="MORE")?"win":"loss";
  return grade.result===expected;
}

export function calibrationStudy(rows,now) {
  const first=new Map();
  for(const r of [...rows].sort((a,b)=>a.captured_at-b.captured_at||(a.rank??100)-(b.rank??100))) {
    if(r.tier!=="standard"||!r.sport||!r.event_id||!Number.isSafeInteger(r.captured_at)||
       !(pregameClock(r.observed_at,r.event_start,r.captured_at)&&r.captured_at-zonedTime(r.observed_at)<1800000&&r.captured_at<=now)||
       !Number.isFinite(r.p)||r.p<=0||r.p>=1||!Number.isInteger(r.books)||r.books<2||
       !Number.isFinite(r.line)||Math.abs(r.line%1)!==.5||!["MORE","LESS"].includes(r.side))continue;
    const key=JSON.stringify([r.sport,String(r.event_id)]);
    if(first.has(key))continue;
    const valid=validSettlement(r,r,now);
    const final=valid&&["win","loss"].includes(r.result);
    const push=valid&&r.result==="push";
    const voided=valid&&r.result==="void";
    first.set(key,{...r,trainingGrades:trainingGrades(r,now),q:undefined,marketQ:undefined,
      result:final||push||voided?r.result:null,y:final?Number(r.result==="win"):null});
  }
  const games=[...first.values()];
  fit(games);
  const forward=games.filter(r=>r.captured_at>=calibrationStart);
  const sports=[...new Set(games.map(r=>r.sport))].sort();
  return {version:"sport-shrink-v1",start:calibrationStart,minTraining,live:false,
    replay:compare(games.filter(r=>r.captured_at<calibrationStart)),forward:compare(forward),
    marketTrial:compare(games.filter(r=>r.captured_at>=Date.parse("2026-12-21T08:00:00Z")).map(r=>({...r,q:r.marketQ}))),
    sports:sports.map(sport=>({sport,forward:compare(forward.filter(r=>r.sport===sport))})),
    guardedTrial:{version:"sport-guarded-half-edge-v1",start:guardedTrialStart,live:false,thresholds:guardedThresholds,
      replay:guardedComparison(games.filter(r=>r.captured_at<guardedTrialStart)),
      forward:guardedComparison(games.filter(r=>r.captured_at>=guardedTrialStart)),
      sports:sports.map(sport=>({sport,replay:guardedComparison(games.filter(r=>r.sport===sport&&r.captured_at<guardedTrialStart)),
        forward:guardedComparison(games.filter(r=>r.sport===sport&&r.captured_at>=guardedTrialStart))}))}};
}

function summarize(rows){
 const wins=rows.filter(r=>r.result==="win").length;
 const graded=rows.filter(r=>["win","loss"].includes(r.result));
 const n=graded.length;
 const mean=fn=>n?graded.reduce((s,r)=>s+fn(r),0)/n:null;
 return {total:rows.length,wins,losses:n-wins,graded:n,pending:rows.filter(r=>!r.result).length,
   pushes:rows.filter(r=>r.result==="push").length,voids:rows.filter(r=>r.result==="void").length,
   rate:n?wins/n:null,expected:mean(r=>r.p),brier:mean(r=>(r.p-Number(r.result==="win"))**2),
   logLoss:mean(r=>-Math.log(r.result==="win"?r.p:1-r.p))};
}
function breakdown(rows,key){
 const groups=new Map();
 for(const r of rows){const k=key(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([label,list])=>({label,...summarize(list)}));
}
function sample(rows,now){
 const games=new Map();
 for(const r of rows)if(!games.has(r.game))games.set(r.game,r);
 const primary=[...games.values()],s=summarize(primary);
 return {primary:{...s,interval:wilsonInterval(s.wins,s.graded)},all:summarize(rows),
   overdue:rows.filter(r=>!r.result&&now-Date.parse(r.event_start)>86400000).length,
   calibration:breakdown(primary,r=>r.p<.5?"<50%":r.p<.55?"50–<55%":r.p<.6?"55–<60%":r.p<.65?"60–<65%":r.p<.7?"65–<70%":"70%+"),
   directions:breakdown(primary,r=>r.side),
   marketDirections:breakdown(primary,r=>r.sport+" · "+r.market+" · "+r.side),
   sports:breakdown(rows,r=>r.sport),markets:breakdown(rows,r=>r.sport+" · "+r.market),
   books:breakdown(rows,r=>r.books>=3?"3+ books":r.books===2?"2 books":"1 book"),
   verification:breakdown(rows,r=>r.verified?"Verified":"Unverified")};
}
// Reconcile one frozen observation by exact archive key, never by aggregate
// subtraction. A baseline count mismatch, missing key or malformed revision
// is reported rather than manufacturing an improvement. Only counts leave D1.
export function checkpointCohort(due,now,baseline=gradeCheckpoint) {
 if(now<baseline.asOf)return null;
 const unavailable=reason=>({asOf:baseline.asOf,status:"unavailable",reason,expectedDue:baseline.due,expectedPending:baseline.pending});
 if(due.some(r=>typeof r.prediction_key!=="string"||!r.prediction_key)||
    new Set(due.map(r=>r.prediction_key)).size!==due.length)return unavailable("missing_or_duplicate_keys");
 const original=due.filter(r=>r.captured_at<=baseline.asOf&&Date.parse(r.event_start)<baseline.asOf-5*3600000);
 const pending=new Set();
 for(const r of original){
   if(r.checkpoint_grade===undefined)return unavailable("missing_revision");
   let grade;
   try{grade=r.checkpoint_grade===null?null:JSON.parse(r.checkpoint_grade);}catch{return unavailable("invalid_revision");}
   if(r.checkpoint_grade!==null&&(!grade||typeof grade!=="object"||!["win","loss","push","void"].includes(grade.result)||
      !Number.isSafeInteger(grade.graded_at)||grade.graded_at>baseline.asOf))return unavailable("invalid_revision");
   const settled=validSettlement(r,grade,baseline.asOf);
   if(!settled)pending.add(r.prediction_key);
 }
 if(original.length!==baseline.due||pending.size!==baseline.pending)return {...unavailable("baseline_count_mismatch"),
   reconstructedDue:original.length,reconstructedPending:pending.size};
 const originalKeys=new Set(original.map(r=>r.prediction_key));
 const newlyDue=due.filter(r=>!originalKeys.has(r.prediction_key));
 const settledNow=r=>validSettlement(r,r,now);
 const resolved=original.filter(r=>pending.has(r.prediction_key)&&settledNow(r)).length;
 const reopened=original.filter(r=>!pending.has(r.prediction_key)&&!settledNow(r)).length;
 const newlyDueSettled=newlyDue.filter(settledNow).length;
 return {asOf:baseline.asOf,status:"reconstructed_from_timestamped_archive",baselineDue:original.length,
   baselinePending:pending.size,resolved,stillPending:pending.size-resolved,reopened,
   newlyDue:newlyDue.length,newlyDueSettled,newlyDuePending:newlyDue.length-newlyDueSettled};
}
export function report(rows,now,settledHistory=null){
 if(!Array.isArray(rows)||rows.length>10000)throw Error("Archive outside reporting bounds");
 const prior=new Set(),validPrior=new Set(),valid=[];
 let rejected=0,disputed=0;
 for(const r of rows){
   const game=JSON.stringify([r.sport,r.event_id]);
   if(r.captured_at<start)prior.add(game);
   if(!r.sport||!r.event_id||!Number.isSafeInteger(r.captured_at)||!(pregameClock(r.observed_at,r.event_start,r.captured_at)&&r.captured_at<=now)||
      !(Number.isFinite(r.p)&&r.p>0&&r.p<1)||!Number.isFinite(r.line)||!["MORE","LESS"].includes(r.side)){rejected++;continue;}
   let result=r.result;
   if(result!=null&&!validSettlement(r,r,now)){
     disputed++;result=null;
   }
   if(r.captured_at<start)validPrior.add(game);
   valid.push({...r,game,result});
 }
 valid.sort((a,b)=>a.captured_at-b.captured_at||a.rank-b.rank);
 const tiers={};
 for(const tier of ["standard","goblin","demon"]){
   const subset=valid.filter(r=>r.tier===tier);
   const historical=subset.filter(r=>r.captured_at<start);
   const later=subset.filter(r=>r.captured_at>=start);
   const forward=later.filter(r=>!prior.has(r.game));
   // Keep the original conservative any-prior-record holdout. Rejected
   // pre-cutoff rows are quarantined, not counted as valid prior exposure
   // and never silently reintroduced by a later favorable result.
   const overlapValidPrior=later.filter(r=>validPrior.has(r.game)).length;
   const overlapRejectedPrior=later.filter(r=>prior.has(r.game)&&!validPrior.has(r.game)).length;
   tiers[tier]={historical:sample(historical,now),forward:sample(forward,now),
     overlap:overlapValidPrior+overlapRejectedPrior,overlapValidPrior,overlapRejectedPrior};
 }
 const due=valid.filter(r=>now-Date.parse(r.event_start)>5*3600000);
 const pending=due.filter(r=>!r.result);
 const original=now>=recoveryCutoff?valid.filter(r=>r.sport==="hockey_nhl"&&
   Date.parse(r.event_start)<recoveryCutoff-72*3600000&&
   (r.graded_at==null||r.first_grade>recoveryCutoff)):[];
 const settled=original.filter(r=>r.result);
 const lastRecovered=settled.reduce((at,r)=>Math.max(at,r.first_grade),0);
 const recovery=now>=recoveryCutoff?{
   asOf:recoveryCutoff,total:original.length,settled:settled.length,
   lastRecovered:lastRecovered||null,lastCount:settled.filter(r=>r.first_grade===lastRecovered).length,
   pendingGames:new Set(original.filter(r=>!r.result).map(r=>r.game)).size,
   markets:[...new Set(original.map(r=>r.market))].sort().map(m=>{
     const sample=original.filter(r=>r.market===m);
     return {market:m,total:sample.length,settled:sample.filter(r=>r.result).length};
   })
 }:null;
 const backlog=new Map();
 for(const r of pending){
   const key=r.sport+" · "+r.market;
   const item=backlog.get(key)??{key,n:0,old:0};
   item.n++;
   if(now-Date.parse(r.event_start)>72*3600000)item.old++;
   backlog.set(key,item);
 }
 const bySport=new Map();
 for(const r of due){
   const entry=bySport.get(r.sport)??{sport:r.sport,due:0,settled:0,pending:0,overdue:0};
   entry.due++;
   if(r.result)entry.settled++;
   else{entry.pending++;if(now-Date.parse(r.event_start)>72*3600000)entry.overdue++;}
   bySport.set(r.sport,entry);
 }
 const grading={recovery,checkpoint:checkpointCohort(due,now),bySport:[...bySport.values()].sort((a,b)=>b.pending-a.pending||a.sport.localeCompare(b.sport)),backlog:[...backlog.values()].sort((a,b)=>b.old-a.old||b.n-a.n).slice(0,15),due:due.length,graded:due.length-pending.length,pending:pending.length,
   overdue:pending.filter(r=>now-Date.parse(r.event_start)>72*3600000).length,
   coverage:due.length?1-pending.length/due.length:null};
 if(Array.isArray(settledHistory)){
   grading.cachedFinals=recoveryEvidence(pending,settledHistory,now,now,null,5*3600000,null,rows);
   grading.overdueFinalGaps=Object.fromEntries(["invalidExact","differentStart","notRetained"]
     .map(reason=>[reason,{events:0,forecasts:0}]));
   grading.overdueFinalGaps.differentStart.byOffset=Object.fromEntries(
     ["within15Minutes","within3Hours","over3Hours","multipleStarts"].map(band=>[band,{events:0,forecasts:0}]));
   grading.overdueCachedFinals=recoveryEvidence(pending,settledHistory,now,now,null,undefined,grading.overdueFinalGaps,rows);
 }
 return {grading,calibrationStudy:calibrationStudy(valid,now),model:propModelVersion,start,asOf:now,lastCapture:valid.at(-1)?.captured_at??null,rejected,disputed,tiers};
}
let cache;
export async function paperReport(db,now=Date.now(),kv=null){
 if(!db)throw Error("Missing archive");
 if(cache?.db===db&&cache.kv===kv&&now>=cache.time&&now-cache.time<60000)return cache.value;
 const {results}=await db.prepare(query).bind(propModelVersion).all();
 let state;
 if(kv)try{state=await kv.get("prop-tracker/v1","json");}
 catch{console.log("Tracker cache unavailable");}
 const value=report(results,now,state?.settledHistory);
 if(state)try{
   if(value.grading.recovery&&Array.isArray(state?.settledHistory)){
     try{value.grading.recovery.evidence=recoveryEvidence(results,state.settledHistory,now,recoveryCutoff);}
     catch{console.log("NHL cache audit unavailable");}
   }
   if(state?.lastGradeRun)value.lastGradeRun=state.lastGradeRun;
   if(state?.lastBackfill)value.lastBackfill=state.lastBackfill;
   const summary=topTenPerformance(state?.topTenRows??[],now)[0];
   if(summary)value.rollingStandard=summary;
   // Older rolling records are a separate diagnostic, never merged into D1.
   const rolling=(state?.topTenRows??[]).filter(r=>r.period==="Full game"&&now-r.capturedAt<30*86400000);
   value.rollingCalibration=calibrationStudy(rolling.map(r=>({
     ...r,event_id:r.eventId,event_start:r.eventStart,observed_at:r.observedAt,
     captured_at:r.capturedAt,graded_at:r.gradedAt,p:r.consensus})),now);
   value.entryStudy=await entryReport({PRIZEPICKS_BOARD:kv,PRIZEPICKS_HISTORY_DB:db},state);
   value.evidence=auditEvidence(state?.rows??[],now);
 }catch{ /* D1 reports stay available if the rolling cache is down. */ }
 cache={db,kv,time:now,value};
 return value;
}

