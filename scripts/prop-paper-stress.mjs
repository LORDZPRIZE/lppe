// Offline sensitivity audit. It cannot clear a prop, place a pick, or call a provider.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const MINUTE=60_000;
const ageLimit=30*MINUTE;
const minuteShift=2;
const lineShift=.5;
const hasText=value=>typeof value==="string" && value.trim()===value && value.length>0;
const time=value=>typeof value==="string" && /T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const finite=value=>Number.isFinite(value) && value>=0;
const compact=value=>Number(value.toFixed(4));
const marketKey=offer=>JSON.stringify([offer.eventId,offer.playerId,offer.market]);
const offerKey=offer=>JSON.stringify([offer.eventId,offer.id,offer.side]);

function evidenceIsPregame(row,asOf,start) {
  return hasText(row?.source) && time(row.observedAt)<=asOf && time(row.observedAt)<start;
}

function assess(offer,asOf) {
  const start=time(offer.startAt), observed=time(offer.observedAt);
  if (offer.sport!=="NBA" || offer.market!=="points" || offer.period!=="full_game" ||
      offer.tier!=="standard" || !["MORE","LESS"].includes(offer.side) ||
      !(offer.line>=lineShift && Number.isFinite(offer.line) && offer.line%1===.5) ||
      !hasText(offer.source) || !(observed<=asOf && asOf<start && asOf-observed<ageLimit)) {
    return {state:"unassessed",reason:"unsupported_or_unverified_current_offer",scenarios:[]};
  }
  const base=offer.base, context=offer.availability;
  if (!evidenceIsPregame(base,asOf,start) || !hasText(base.modelVersion) ||
      !(Number.isFinite(base.minutes) && base.minutes>minuteShift && base.minutes<=48-minuteShift) ||
      !finite(base.points)) return {state:"unassessed",reason:"missing_pregame_minutes_or_points",scenarios:[]};
  if (!evidenceIsPregame(context,asOf,start) ||
      !["none_identified","modeled"].includes(context.status) ||
      (context.status==="modeled" && (!hasText(context.teammateId) ||
        context.teammateId===offer.playerId || !finite(context.returnPoints)))) {
    return {state:"unassessed",reason:"teammate_return_unverified",scenarios:[]};
  }
  const direction=offer.side==="MORE" ? 1 : -1;
  const adverseLine=offer.line+direction*lineShift;
  const adverseMinutes=base.minutes-direction*minuteShift;
  const minutePoints=base.points*(adverseMinutes/base.minutes);
  const cases=[["base",base.points,offer.line],["half_point_move",base.points,adverseLine],
    ["minutes_shift",minutePoints,offer.line],["minutes_and_line",minutePoints,adverseLine]];
  if (context.status==="modeled") {
    cases.push(["teammate_returns",context.returnPoints,offer.line],
      ["return_minutes_and_line",context.returnPoints*(adverseMinutes/base.minutes),adverseLine]);
  }
  const scenarios=cases.map(([scenario,projection,line])=>{
    const margin=direction*(projection-line);
    return {scenario,projection:compact(projection),line,margin:compact(margin),holds:margin>1e-9};
  });
  return {state:scenarios.every(row=>row.holds) ? "holds_under_test" : "fragile",
    assumptions:{adverseMinutes,minutesShift:minuteShift,lineShift,teammateReturn:context.status},scenarios};
}

export function auditStress(input,now=Date.now()) {
  const asOf=time(input?.asOf);
  if (!(asOf<=now) || !Array.isArray(input?.offers) || !Array.isArray(input?.paperGroups ?? [])) {
    throw new Error("Expected a non-future timestamp and arrays of offers and paper groups.");
  }
  const offers=new Map();
  for (const offer of input.offers) {
    if (![offer?.id,offer?.eventId,offer?.playerId].every(hasText)) throw Error("Missing exact offer identity.");
    const key=offerKey(offer);
    if (offers.has(key)) throw Error("Duplicate offer side; freeze one observation.");
    offers.set(key,offer);
  }
  const assessments=[...offers].map(([key,offer])=>({key,id:offer.id,eventId:offer.eventId,
    playerId:offer.playerId,side:offer.side,line:offer.line,...assess(offer,asOf)}));
  const paperGroups=(input.paperGroups ?? []).map(group=>{
    if (!hasText(group?.name) || !Array.isArray(group.legs) || group.legs.length<2 ||
        group.legs.length>6) throw Error("Expected a named paper group with 2–6 exact offer sides.");
    const refs=group.legs.map(offerKey);
    const legs=refs.map(key=>offers.get(key));
    if (legs.some(row=>!row) || new Set(refs).size!==refs.length) throw Error("Unknown or repeated paper leg.");
    const risks=[];
    for (const [index,a] of legs.entries()) for (const [offset,b] of legs.slice(index+1).entries()) {
      const second=index+1+offset;
      const reasons=[];
      if (a.eventId===b.eventId) reasons.push("same_game");
      if (a.playerId===b.playerId) reasons.push("same_player");
      if (marketKey(a)===marketKey(b)) reasons.push("same_player_market");
      if (a.eventId===b.eventId && a.availability?.status==="modeled" && b.availability?.status==="modeled" &&
          hasText(a.availability.teammateId) && a.availability.teammateId===b.availability.teammateId)
        reasons.push("shared_teammate_return");
      if (reasons.length) risks.push({legs:[refs[index],refs[second]],reasons});
    }
    return {name:group.name,state:risks.length ? "dependency_flagged" : "no_identified_dependency",risks};
  });
  return {protocol:"nba-points-paper-stress-v1",asOf:input.asOf,
    warning:"Sensitivity only. No probabilities, correlation estimates, clears, wagers, or payout claims.",
    assessments,paperGroups};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  if (!process.argv[2]) throw Error("Usage: node scripts/prop-paper-stress.mjs frozen-pregame-input.json");
  const bytes=await readFile(process.argv[2]);
  console.log(JSON.stringify({...auditStress(JSON.parse(bytes)),sha256:createHash("sha256").update(bytes).digest("hex")},null,2));
}
