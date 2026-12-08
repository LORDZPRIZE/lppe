import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const timestamp=value=>typeof value==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const nonnegative=value=>Number.isSafeInteger(value) && value>=0;
const string=value=>typeof value==="string" && value.trim().length>0;
const uniqueKey=values=>JSON.stringify(values);

// Score only frozen paper cards with a payout table from that exact card.
// Do not infer adjustments for voids or ties, standard multipliers, or actual spend.
export function auditPaperProps({cards,results,holdoutFrom}) {
  const cutoff=timestamp(holdoutFrom);
  if (!Number.isFinite(cutoff) || !Array.isArray(cards) || !Array.isArray(results)) throw new Error("Supply cards, results and a zoned holdoutFrom.");
  const resultByKey=new Map();
  const resultKey=r=>uniqueKey([r.eventId,r.playerId,r.market,r.period]);
  for (const row of results) {
    if (!row || ![row.eventId,row.playerId,row.market,row.period].every(string)) continue;
    const k=resultKey(row);
    if (resultByKey.has(k)) resultByKey.set(k,null);
    else resultByKey.set(k,row);
  }
  const cardIds=new Set();
  const seenCards=new Set();
  const rows=[];
  for (const card of cards) {
    if (!card || !string(card.id) || cardIds.has(card.id)) throw new Error("Paper cards must have unique nonempty IDs.");
    cardIds.add(card.id);
    const {id,policy,stakeCents,payoutCentsByHits,legs,payoutEvidence, mode}=card;
    const captured=timestamp(card.capturedAt);
    const row={id,policy:string(policy)?policy:null,status:"ineligible"};
    rows.push(row);
    if (Number.isFinite(captured) && captured<cutoff) {row.reason="before_holdout";continue;}
    if (mode!=="paper" || !row.policy || !Number.isFinite(captured) || !nonnegative(stakeCents) || !stakeCents ||
        !string(payoutEvidence) || !Array.isArray(legs) || legs.length<2 || legs.length>6 ||
        !Array.isArray(payoutCentsByHits) || payoutCentsByHits.length!==legs.length+1 ||
        !payoutCentsByHits.every(nonnegative)) {row.reason="invalid_card_or_missing_payout_terms";continue;}
    if (!legs.every(leg=>leg && [leg.eventId,leg.playerId,leg.market,leg.period,leg.offerId,leg.tier].every(string) &&
        ["MORE","LESS"].includes(leg.side) && Number.isFinite(leg.line) &&
        timestamp(leg.observedAt)<=captured && captured<timestamp(leg.startAt)) ||
        new Set(legs.map(resultKey)).size!==legs.length) {row.reason="invalid_or_late_legs";continue;}
    const signature=uniqueKey([policy,legs.map(leg=>uniqueKey([leg.eventId,leg.offerId,leg.line,leg.side,leg.tier])).sort()]);
    if (seenCards.has(signature)) {row.reason="duplicate_card";continue;}
    seenCards.add(signature);
    row.stakeCents=stakeCents;
    const actual=legs.map(leg=>resultByKey.get(resultKey(leg)));
    if (actual.some((r,i)=>!r || !string(r.evidence) || !(timestamp(r.settledAt)>timestamp(legs[i].startAt)))) {
      row.status="ungraded";row.reason="unverified_result";continue;
    }
    if (actual.some((r,i)=>r.status!=="final" || !Number.isFinite(r.value) || r.value===legs[i].line)) {
      row.status="ungraded";row.reason="adjusted_payout_needs_official_terms";continue;
    }
    const hits=actual.filter((r,i)=>legs[i].side==="MORE" ? r.value>legs[i].line : r.value<legs[i].line).length;
    Object.assign(row,{status:"graded",hits,legs:legs.length,grossCents:payoutCentsByHits[hits],
      netCents:payoutCentsByHits[hits]-stakeCents});
  }
  const protocols=new Map();
  for (const row of rows) {
    if (row.status==="ineligible") continue;
    const g=protocols.get(row.policy)??{policy:row.policy,graded:0,ungraded:0,gradedStakeCents:0,ungradedStakeCents:0,netCents:0};
    if (row.status==="graded") {g.graded++;g.gradedStakeCents+=row.stakeCents;g.netCents+=row.netCents;}
    else {g.ungraded++;g.ungradedStakeCents+=row.stakeCents;}
    protocols.set(row.policy,g);
  }
  const summary=[...protocols.values()].map(g=>({...g,roi:g.gradedStakeCents && !g.ungraded ? g.netCents/g.gradedStakeCents : null}));
  return {holdoutFrom,summary,excluded:rows.filter(x=>x.status==="ineligible").length,rows};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error("Usage: node scripts/benchmark-prop-paper.mjs <paper-trial.json>");
    console.log(JSON.stringify(auditPaperProps(JSON.parse(readFileSync(process.argv[2],"utf8"))),null,2));
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
