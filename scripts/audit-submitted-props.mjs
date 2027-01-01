import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const str = x => typeof x === "string" && !!x.trim() && x === x.trim();
const time = x => typeof x === "string" && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(x) ? Date.parse(x) : NaN;
const probability = x => Number.isFinite(x) && x >= 0 && x <= 1;
const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
const key = xs => JSON.stringify(xs);
const identity = r => r && [r.sport,r.eventId,r.playerId,r.market,r.period].every(str) && Number.isFinite(time(r.startAt))
  ? key([r.sport,r.eventId,r.playerId,r.market,r.period,time(r.startAt)]) : null;
const offerKey = r => identity(r) && str(r.offerId) && str(r.tier) && ["MORE","LESS"].includes(r.side) && Number.isFinite(r.line)
  ? key([identity(r),r.offerId,r.tier,r.side,r.line]) : null;
const grades = new Set(["win","loss","push","void","dnp","pending"]);
const grade = (r,line,side) => r.status==="final" ? r.value===line ? "push" : (r.value>line)===(side==="MORE") ? "win":"loss" : r.status;
const bins = [0,.5,.55,.6,.65,.7,.8,.9,1];
function scores(rows,field) {
  const hits = rows.map(r=>Number(r.grade==="win")), ps = rows.map(r=>r[field]);
  return {n:rows.length,events:new Set(rows.map(r=>r.event)).size,observed:mean(hits),expected:mean(ps),
    brier:mean(ps.map((p,i)=>(p-hits[i])**2)),
    logLoss:mean(ps.map((p,i)=>-Math.log(Math.max(1e-12,hits[i]?p:1-p)))),
    calibration:bins.slice(1).map((hi,i)=>{
      const samples=rows.filter(r=>r[field]>=bins[i]&&(r[field]<hi||(hi===1&&r[field]===1)));
      return {lower:bins[i],upper:hi,n:samples.length,expected:mean(samples.map(r=>r[field])),observed:mean(samples.map(r=>Number(r.grade==="win")))};
    })};
}
function signature(r) {
  // Stable equality independent of property order; differing source records are
  // intentionally not considered equal until reviewed.
  return JSON.stringify(Object.keys(r).sort().map(k=>[k,r[k]]));
}
function group(rows,makeKey) {
  const m=new Map();
  for(const r of rows) {const k=makeKey(r);if(k) (m.get(k)??m.set(k,[]).get(k)).push(r);}
  return m;
}
function one(rows=[]) {
  return rows.length && new Set(rows.map(signature)).size===1 ? rows[0] : null;
}

// Offline, descriptive, never an eligibility decision. Input is a private,
// reviewed export; evidence references must refer to actual retained documents.
export function auditSubmittedProps({submissions,forecasts,finals,benchmarks,modelVersion,asOf}) {
  const now=time(asOf);
  if(!Number.isFinite(now)||!str(modelVersion)||![submissions,forecasts,finals,benchmarks].every(Array.isArray))
    throw new Error("Require four arrays, modelVersion and explicit zoned asOf");
  const rows=[], paired=[], eligible=[], projectionPairs=[];
  const f=group(forecasts.filter(r=>r?.modelVersion===modelVersion),offerKey);
  const b=group(benchmarks,offerKey), z=group(finals,identity);
  const entries=group(submissions,r=>str(r?.observationId)?r.observationId:null);
  const counts={input:submissions.length,missingObservationId:submissions.filter(r=>!str(r?.observationId)).length,
    duplicateObservations:0,conflictingObservations:0,repeatExactOffers:0};
  const unique=[];
  for(const [observationId,list] of entries) {
    // Exact retransmissions of the same canonical row are idempotent. Different
    // screenshots need a privately reviewed stable observation ID.
    const r=one(list);
    if(!r){counts.conflictingObservations++;rows.push({observationId,reason:"conflicting_observation"});continue;}
    counts.duplicateObservations+=list.length-1;
    unique.push(r);
  }
  const submittedGrades=Object.fromEntries([...grades].map(g=>[g,0]));
  let unknownGrade=0;
  for(const r of unique) {
    if(grades.has(r.grade)) submittedGrades[r.grade]++; else unknownGrade++;
  }
  // Select the first verified submission of each exact offer without looking at
  // outcome, forecast quality or later availability; keep repeated legs in the
  // submitted summary, not the statistical sample.
  unique.sort((a,b)=>(time(a.submittedAt)||Infinity)-(time(b.submittedAt)||Infinity)||a.observationId.localeCompare(b.observationId));
  const seen=new Set();
  for(const s of unique) {
    const row={observationId:s.observationId,reason:null,submittedGrade:s.grade??null};
    rows.push(row);
    const k=offerKey(s), start=time(s.startAt), submitted=time(s.submittedAt);
    if(!k||!str(s.entryId)||!str(s.evidence)||!(submitted<start&&start<=now)) {row.reason="missing_exact_submission_evidence";continue;}
    const sampleKey=key([identity(s),s.side,s.line]);
    if(seen.has(sampleKey)){counts.repeatExactOffers++;row.reason="repeat_exact_offer";continue;}
    seen.add(sampleKey);
    if(!grades.has(s.grade)||s.grade==="pending"){row.reason="unresolved_submission";continue;}
    const final=one(z.get(identity(s)));
    if(!final||!str(final.evidence)||final.sourceType!=="official"||!(start<time(final.settledAt)&&time(final.settledAt)<=now)||
       !["final","void","dnp"].includes(final.status)||(final.status==="final"&&!Number.isFinite(final.value))) {
      row.reason="missing_or_conflicting_official_final";continue;
    }
    row.officialGrade=grade(final,s.line,s.side);
    if(s.grade!==row.officialGrade){row.reason="submitted_official_grade_conflict";continue;}
    // A DNP/void is a participation/settlement outcome, never a failed
    // numerical prediction. A push is outside this half-line comparison.
    const nonBinary=!["win","loss"].includes(row.officialGrade);
    const candidates=(f.get(k)??[]).filter(r=>str(r.evidence)&&str(r.source)&&
      time(r.observedAt)<=time(r.capturedAt)&&time(r.capturedAt)<=submitted&&submitted<time(r.quoteExpiresAt)&&time(r.capturedAt)<start)
      .sort((a,b)=>time(a.capturedAt)-time(b.capturedAt));
    const first=candidates[0];
    const forecast=first&&one(candidates.filter(r=>time(r.capturedAt)===time(first.capturedAt)));
    if(row.officialGrade==="dnp") {
      row.availabilityFinding=forecast ? "official_dnp_with_pregame_record" : "official_dnp_missing_pregame_record";
      row.availability=forecast?.availability??"unknown";
    }
    if(nonBinary){row.reason="non_binary_final";continue;}
    if(!forecast||!probability(forecast.probability)){row.reason="missing_or_conflicting_pregame_forecast";continue;}
    row.availability=forecast.availability??"unknown";
    row.forecastCapturedAt=forecast.capturedAt;
    row.forecastProbability=forecast.probability;
    // Integer lines can have push mass; do not compare them as binary
    // probabilities unless reconstructed in the existing three-class benchmark.
    if(Math.abs(s.line%1)!==.5){row.reason="non_half_line";continue;}
    const sample={event:key([s.sport,s.eventId,start]),grade:row.officialGrade,model:forecast.probability};
    eligible.push(sample); row.reason="model_only";
    const bench=one((b.get(k)??[]).filter(r=>str(r.evidence)&&str(r.source)&&r.source!==forecast.source&&
      time(r.observedAt)===time(forecast.observedAt)&&time(r.observedAt)<=time(r.capturedAt)&&time(r.capturedAt)<=submitted&&submitted<time(r.quoteExpiresAt)&&
      Number.isFinite(r.moreDecimal)&&r.moreDecimal>1&&Number.isFinite(r.lessDecimal)&&r.lessDecimal>1));
    if(!bench)continue;
    const more=(1/bench.moreDecimal)/(1/bench.moreDecimal+1/bench.lessDecimal);
    sample.benchmark=s.side==="MORE"?more:1-more;
    paired.push(sample);row.reason="paired";
    if(Number.isFinite(forecast.projection)&&Number.isFinite(bench.projection)){
      projectionPairs.push({event:sample.event,market:key([s.sport,s.market,s.period]),
        modelError:forecast.projection-final.value,benchmarkError:bench.projection-final.value});
    }
  }
  const projection=Array.from(group(projectionPairs,r=>r.market),([market,items])=>({
    market:JSON.parse(market),n:items.length,events:new Set(items.map(r=>r.event)).size,
    modelMAE:mean(items.map(r=>Math.abs(r.modelError))),benchmarkMAE:mean(items.map(r=>Math.abs(r.benchmarkError))),
    modelBias:mean(items.map(r=>r.modelError)),benchmarkBias:mean(items.map(r=>r.benchmarkError))
  }));
  const reasons={},availabilityFindings={};for(const r of rows) {
    reasons[r.reason]=(reasons[r.reason]??0)+1;
    if(r.availabilityFinding) availabilityFindings[r.availabilityFinding]=(availabilityFindings[r.availabilityFinding]??0)+1;
  }
  return {asOf,modelVersion,counts,submitted:{uniqueObservations:unique.length,grades:submittedGrades,unknownGrade},
    reasons,availabilityFindings,modelOnlyAndPaired:scores(eligible,"model"),paired:{model:scores(paired,"model"),benchmark:scores(paired,"benchmark")},
    projection,rows,interpretation:"Descriptive submitted-selection sample; correlated selections, not a prospective holdout or ranking approval."};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try {if(!process.argv[2])throw new Error("Usage: node scripts/audit-submitted-props.mjs private-input.json");
    console.log(JSON.stringify(auditSubmittedProps(JSON.parse(readFileSync(process.argv[2],"utf8"))),null,2));
  } catch(e){console.error(e.message);process.exitCode=1;}
}
