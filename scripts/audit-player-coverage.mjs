// Offline only. Input must be an authorized, already-normalized saved LPPE
// board, not a downloaded raw provider export or a bounded public sample.
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {publishPicks} from "../worker/prop-research-feed.js";

const clock=value=>typeof value==="string"&&/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
export function auditPlayerCoverage(board,captureTime,{now=Date.now()}={}) {
  const at=clock(captureTime),checked=clock(board?.checkedAt);
  if(!Number.isFinite(at)||!Number.isFinite(now)||at>now||!(at>=checked&&at-checked<30*60_000)||
      board?.status!=="current"||!Array.isArray(board.offers)||
      board.offers.some(o=>!o||typeof o!=="object"))throw new Error("Current normalized board and original capture clock required");
  // Explicit adverse offer state stays out even if a malformed saved board
  // contains it. The production publisher also applies its normal time,
  // day, exact quote and availability gates; this never grants clearance.
  const offers=board.offers.filter(o=>!o.suspended&&!o.started&&o.available!==false&&
    (o.status==null||["active","eligible"].includes(o.status)));
  const result=publishPicks({...board,offers},at,{includePlayerCoverage:true});
  return {scope:"paper_only_observed_board_not_provider_universe",captureTime:new Date(at).toISOString(),
    boardCheckedAt:new Date(checked).toISOString(),inputSides:board.offers.length,currentSameDaySides:result.offerCount,
    excludedExplicitOfferState:board.offers.length-offers.length,
    leagues:result.coverageInventory.map(({league,status,sides,more,less,priced,twoBooks,history,confirmed,verified,markets,playerCoverage})=>
      ({league,status,sides,more,less,priced,twoBooks,history,confirmed,verified,markets,playerCoverage}))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  if(process.argv.length!==4)throw new Error("Usage: node scripts/audit-player-coverage.mjs <private-normalized-board.json> <original-capture-ISO>");
  const board=JSON.parse(await readFile(process.argv[2],"utf8"));
  console.log(JSON.stringify(auditPlayerCoverage(board,process.argv[3]),null,2));
}
