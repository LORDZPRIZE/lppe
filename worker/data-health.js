import {explorationPlan} from "./propline-markets.js";
// Read-only operations telemetry: no network, refresh, or historical row export.
const minute=60000;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const timestamp=(v,now)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=now?v:null;
const safeKey=v=>typeof v==="string"&&/^[a-z0-9_]{1,80}$/i.test(v);
const success=new Set(["current","no events","no fresh matching lines","no matching PrizePicks lines","prizepicks_markets_reported","no_prizepicks_props_reported","no_events_reported"]);
const freshness=(at,now)=>!at?"unknown":now-Date.parse(at)<45*minute?"recent":"stale";
// Attempt state is independent of last successful evidence and never
// asserts that fresh matching book quotes actually exist.
const evidenceState=(at,ok,now)=>!at?"not_observed":freshness(at,now)==="stale"?"stale":ok?"checked":"failed";
// The collector stores fixed status phrases. Surface only allowlisted
// categories and an exact HTTP code, never arbitrary provider/error text.
const oddsFailureStatuses=new Set(["cooldown","unexpected odds format","evidence unavailable","collector failed","unavailable",
  "request timeout","request failed","response timeout","response failed","parse timeout","parse failed",
  "evidence timeout","evidence failed","assemble timeout","assemble failed"]);
function oddsFailure(status){
  const http=typeof status==="string"?/^HTTP ([345]\d{2})$/.exec(status):null;
  if(http)return {failureReason:"provider_http_error",httpStatus:Number(http[1])};
  return {failureReason:oddsFailureStatuses.has(status)?status.replaceAll(" ","_"):"other"};
}
export const fullFailureKind=value=>["resource_limit","storage_limit","timeout","other"].includes(value)?value:"other";
export function classifyScanError(error){
  const message=typeof error?.message==="string"?error.message.slice(0,256):"";
  if(/exceeded (?:cpu|memory|resource)|too many subrequests|memory limit exceeded/i.test(message))return "resource_limit";
  if(/KV PUT failed: (?:413|429)|value too large|storage limit exceeded/i.test(message))return "storage_limit";
  if(error?.name==="TimeoutError")return "timeout";
  return "other";
}
export const fullFailureStage=value=>["coordinator","collection","history","assembly","publish","tracking","summary"].includes(value)?value:null;
export async function dataHealth(env,expectedSports,now=Date.now()){
  let board=null,archive=null,target=null,failure=null,cacheStatus=env.PRIZEPICKS_BOARD?"available":"not_configured";
  if(env.PRIZEPICKS_BOARD){
    const reads=await Promise.allSettled(["free-board/v1","prop-tracker/v1","target-checks/v1","free-board/last-failure-v1"].map(async key=>env.PRIZEPICKS_BOARD.get(key,"json")));
    [board,archive,target,failure]=reads.map(r=>r.status==="fulfilled"?r.value:null);
    if(reads.some(r=>r.status==="rejected"))cacheStatus="degraded";
  }
  const stage=fullFailureStage(failure?.stage),slot=timestamp(failure?.slot,now);
  const lastFullFailure=stage&&slot&&Date.parse(slot)%900000===0&&now-Date.parse(slot)<86400000?
    {stage,slot:new Date(slot).toISOString(),kind:fullFailureKind(failure.kind)}:null;
  const ledger=new Map();
  // Merge observations by sport AND check kind. Preserve a valid earlier
  // success even when the source carrying it has an older latest attempt.
  const kinds=new Set(["odds","provider_inventory"]);
  const merge=(key,entry)=>{
    const row=entry?.latest;
    if(!safeKey(row?.sport)||!kinds.has(row.kind)||key!==row.sport+":"+row.kind||!timestamp(row.checkedAt,now))return;
    const prior=ledger.get(key);
    const latest=prior&&Date.parse(prior.latest.checkedAt)>=Date.parse(row.checkedAt)?prior.latest:row;
    const lastSuccessful=[prior?.lastSuccessful,entry.lastSuccessful,row]
      .filter(x=>x?.sport===row.sport&&x.kind===row.kind&&success.has(x.status)&&timestamp(x.checkedAt,Date.parse(latest.checkedAt)))
      .sort((a,b)=>Date.parse(b.checkedAt)-Date.parse(a.checkedAt))[0];
    ledger.set(key,{latest,lastSuccessful});
  };
  for(const [key,entry] of Object.entries(object(archive?.coverageLedger)?archive.coverageLedger:{}))merge(key,entry);
  for(const [key,entry] of Object.entries(object(target?.ledger)?target.ledger:{}))merge(key,entry);
  // A board may have arrived before the historical archive is updated.
  for(const row of Array.isArray(board?.coverageChecks)?board.coverageChecks:[])
    merge(row?.sport+":"+row?.kind,{latest:row});
  const latest=new Map();
  for(const {latest:row,lastSuccessful:last} of ledger.values()){
    const {sport,kind,checkedAt}=row;
    const lastSuccessfulAt=last?.checkedAt??null;
    const byKind=latest.get(sport)??{};
    byKind[kind]={sport,kind,checkedAt,lastSuccessfulAt,providerResult:success.has(row.status)?row.status:"failed",
      status:success.has(row.status)?"checked":"failed",freshness:freshness(lastSuccessfulAt,now),
      evidenceState:evidenceState(checkedAt,success.has(row.status),now)};
    // Only expose fixed categories from the latest failed odds attempt.
    // Never forward cached exception text or arbitrary object fields.
    if(kind==="odds"&&!success.has(row.status))Object.assign(byKind[kind],oddsFailure(row.status));
    const failure=row.collectorFailure;
    if(kind==="odds" && row.status==="collector failed" &&
       ["readCooldown","local","remote","writeCooldown","merge"].includes(failure?.stage) &&
       ["type","range","syntax","timeout","other","resource_limit","storage_limit"].includes(failure?.kind))
      byKind[kind].collectorFailure={stage:failure.stage,kind:failure.kind};
    latest.set(sport,byKind);
  }
  const sports=[...new Set([...expectedSports.filter(safeKey),...latest.keys()])].sort().map(sport=>{
    const byKind=latest.get(sport)??{};
    const odds=byKind.odds??null,inventory=byKind.provider_inventory??null;
    // Continue exposing the original summary fields, but prefer odds when
    // observed: an inventory check cannot make actual odds coverage recent.
    const row=odds??inventory??{sport,checkedAt:null,lastSuccessfulAt:null,status:"not_observed",freshness:"unknown"};
    return {...row,mode:explorationPlan.includes(sport)?"rotating":"core",odds,inventory};
  });
  const captured=timestamp(board?.checkedAt,now);
  // A fresh snapshot can be published before tracking finishes. A later
  // archive timestamp alone cannot tie it to this specific publication.
  const asIso=at=>Number.isSafeInteger(at)&&at>0&&at<=now?new Date(at).toISOString():null;
  const trackerAt=asIso(archive?.gradingSummary?.archive?.at),gradeAt=asIso(archive?.lastGradeRun?.at);
  const boardKind=!captured||board?.version!==4||board?.incomplete?"unknown":board.focus?"targeted":"full";
  const matchesBoard=(at,source)=>{
    if(!at||boardKind==="unknown")return null;
    if(Date.parse(at)<Date.parse(captured))return false;
    const linked=timestamp(source?.boardCheckedAt,Date.parse(at));
    return linked?linked===captured:null;
  };
  const lookup=archive?.lastGradeRun?.lookup;
  const tracking={boardKind,trackerAt,gradeAt,
    trackerForBoard:matchesBoard(trackerAt,archive?.gradingSummary),
    gradeForBoard:boardKind==="full"?matchesBoard(gradeAt,archive?.lastGradeRun):null,
    lookup:gradeAt&&["idle","unavailable","event_mismatch","final","cancelled","not_final"].includes(lookup)?lookup:null};
  // Provider check recency is independent of the board delivery lifetime.
  const boardFreshness=!captured?"unknown":now-Date.parse(captured)<30*minute?"recent":"stale";
  const quota=board?.quota?.freeHeadroom;
  // Only expose categorical feedback, never account identifiers or keys.
  const freeQuota=typeof quota==="boolean"&&boardFreshness==="recent"?
    (quota?"headroom_confirmed":"not_confirmed"):"unknown";
  let history=env.PRIZEPICKS_HISTORY_DB?"unavailable":"not_configured";
  if(env.PRIZEPICKS_HISTORY_DB){
    try{
      // LIMIT 1 / EXISTS avoids full table scans and provides no raw history.
      const row=await env.PRIZEPICKS_HISTORY_DB.prepare("SELECT EXISTS(SELECT 1 FROM pp_paper_forecasts LIMIT 1) AS forecasts, EXISTS(SELECT 1 FROM pp_paper_settlements LIMIT 1) AS settlements").first();
      if(row&&[0,1].includes(row.forecasts)&&[0,1].includes(row.settlements))history=row.settlements&&!row.forecasts?"inconsistent":row.forecasts?"populated":"empty";
    }catch{}
  }
  const rotationCheck=[...explorationPlan,"reserved","reservation_failed","targeted","slot_unavailable","collector_failure","cooldown","quota_unconfirmed"].includes(board?.rotationCheck)?board.rotationCheck:null;
  const sgoStatuses=new Set(["matched","no_new_pairs","no_unique_event","free_quota_unconfirmed_or_low","unavailable"]);
  const validSGO=r=>timestamp(r?.checkedAt,now)&&(sgoStatuses.has(r.status)||/^http_[1-5]\d{2}$/.test(r.status??""));
  // An explicitly timed receipt outranks the legacy board-derived timestamp.
  // A later board publication must not make an old attempt appear new.
  const receipts=[board?.lastSportsGameOdds,target?.lastSportsGameOdds].filter(validSGO);
  const legacy=board?.historyStats?.sportsGameOdds&&{...board.historyStats.sportsGameOdds,checkedAt:captured};
  if(!receipts.length&&validSGO(legacy))receipts.push(legacy);
  receipts.sort((a,b)=>Date.parse(b.checkedAt)-Date.parse(a.checkedAt));
  const lastSGO=receipts[0];
  const sgoSuccess=r=>["matched","no_new_pairs","no_unique_event"].includes(r?.status);
  const lastSuccessfulAt=receipts.find(sgoSuccess)?.checkedAt??null;
  const provider={configured:Boolean(env.SPORTSGAMEODDS_API_KEY),status:lastSGO?.status??"not_observed",
    checkedAt:lastSGO?.checkedAt??null,freshness:freshness(lastSGO?.checkedAt,now),
    lastSuccessfulAt,successFreshness:freshness(lastSuccessfulAt,now),
    evidenceState:evidenceState(lastSGO?.checkedAt,sgoSuccess(lastSGO),now),
    ...(lastSGO&&safeKey(lastSGO.league)?{league:lastSGO.league}:{}),
    ...(Number.isSafeInteger(lastSGO?.exactPairs)&&lastSGO.exactPairs>=0?{exactPairs:lastSGO.exactPairs}:{})};
  const lastOddsAttemptAt=sports.map(r=>r.odds?.checkedAt).filter(Boolean).sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1)??null;
  const oddsEvidence={checked:0,failed:0,stale:0,not_observed:0};
  for(const sport of sports)oddsEvidence[sport.odds?.evidenceState??"not_observed"]++;
  const freshestOdds=sports.map(r=>r.odds?.lastSuccessfulAt).filter(Boolean).sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1)??null;
  // "Recent check" does not imply current quotes for every sport.
  return {lastFullFailure,providers:{propLine:{configured:Boolean(env.PROPLINE_API_KEY),lastSuccessfulOddsCheckAt:freshestOdds,
      freshness:freshness(freshestOdds,now),lastOddsAttemptAt,oddsEvidence},sportsGameOdds:provider},source:"cache_only",targetCheckedAt:timestamp(target?.checkedAt,now),targetFeed:explorationPlan.includes(target?.rotationCheck)?target.rotationCheck:null,rotationCheck,checkedAt:new Date(now).toISOString(),cache:{status:cacheStatus,boardCheckedAt:captured,freshness:boardFreshness},sports,tracking,quota:{freeHeadroom:freeQuota},history:{status:history}};
}

