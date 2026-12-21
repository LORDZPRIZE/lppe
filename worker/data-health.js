import {explorationPlan} from "./propline-markets.js";
// Read-only operations telemetry: no network, refresh, or historical row export.
const minute=60000;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const timestamp=(v,now)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=now?v:null;
const safeKey=v=>typeof v==="string"&&/^[a-z0-9_]{1,80}$/i.test(v);
const success=new Set(["current","no events","no fresh matching lines","no matching PrizePicks lines","prizepicks_markets_reported","no_prizepicks_props_reported","no_events_reported"]);
const freshness=(at,now)=>!at?"unknown":now-Date.parse(at)<45*minute?"recent":"stale";
export async function dataHealth(env,expectedSports,now=Date.now()){
  let board=null,archive=null,target=null,cacheStatus=env.PRIZEPICKS_BOARD?"available":"not_configured";
  if(env.PRIZEPICKS_BOARD){
    const reads=await Promise.allSettled(["free-board/v1","prop-tracker/v1","target-checks/v1"].map(async key=>env.PRIZEPICKS_BOARD.get(key,"json")));
    [board,archive,target]=reads.map(r=>r.status==="fulfilled"?r.value:null);
    if(reads.some(r=>r.status==="rejected"))cacheStatus="degraded";
  }
  const ledger={...(object(archive?.coverageLedger)?archive.coverageLedger:{})};
  for(const [key,entry] of Object.entries(object(target?.ledger)?target.ledger:{})){
    const row=entry?.latest;
    if(!safeKey(row?.sport)||key!==row.sport+":"+row.kind||!["odds","provider_inventory"].includes(row.kind)||!timestamp(row.checkedAt,now))continue;
    const prior=ledger[key];
    if(timestamp(prior?.latest?.checkedAt,now)&&Date.parse(prior.latest.checkedAt)>=Date.parse(row.checkedAt))continue;
    const lastSuccessful=[prior?.lastSuccessful,entry.lastSuccessful].filter(x=>x?.sport===row.sport&&x.kind===row.kind&&success.has(x.status)&&timestamp(x.checkedAt,Date.parse(row.checkedAt)))
      .sort((a,b)=>Date.parse(b.checkedAt)-Date.parse(a.checkedAt))[0];
    ledger[key]={latest:row,lastSuccessful};
  }
  // A board may have arrived before the historical archive is updated.
  for(const row of Array.isArray(board?.coverageChecks)?board.coverageChecks:[]){
    if(!safeKey(row?.sport)||!["odds","provider_inventory"].includes(row.kind)||!timestamp(row.checkedAt,now))continue;
    const key=row.sport+":"+row.kind,prior=ledger[key];
    if(!(Date.parse(row.checkedAt)>Date.parse(prior?.latest?.checkedAt))&&timestamp(prior?.latest?.checkedAt,now))continue;
    ledger[key]={latest:row,lastSuccessful:success.has(row.status)?row:prior?.lastSuccessful};
  }
  const latest=new Map();
  for(const [key,entry] of Object.entries(ledger)){
    if(!object(entry))continue;
    const row=entry.latest,kind=row?.kind,sport=row?.sport;
    if(!safeKey(sport)||!["odds","provider_inventory"].includes(kind)||key!==sport+":"+kind)continue;
    const checkedAt=timestamp(row.checkedAt,now);
    if(!checkedAt)continue;
    const last=entry.lastSuccessful;
    const lastSuccessfulAt=last?.sport===sport&&last?.kind===kind&&success.has(last.status)?
      timestamp(last.checkedAt,Math.min(now,Date.parse(checkedAt))):null;
    const prior=latest.get(sport);
    if(!prior||Date.parse(checkedAt)>Date.parse(prior.checkedAt))
      latest.set(sport,{sport,checkedAt,lastSuccessfulAt,kind,providerResult:success.has(row.status)?row.status:"failed",
        status:success.has(row.status)?"checked":"failed"});
  }
  const sports=[...new Set([...expectedSports.filter(safeKey),...latest.keys()])].sort().map(sport=>{
    const row=latest.get(sport)??{sport,checkedAt:null,lastSuccessfulAt:null,status:"not_observed"};
    return {...row,mode:explorationPlan.includes(sport)?"rotating":"core",freshness:freshness(row.lastSuccessfulAt,now)};
  });
  const captured=timestamp(board?.checkedAt,now);
  const quota=board?.quota?.freeHeadroom;
  // Only expose categorical feedback, never account identifiers or keys.
  const freeQuota=typeof quota==="boolean"&&freshness(captured,now)==="recent"?
    (quota?"headroom_confirmed":"not_confirmed"):"unknown";
  let history=env.PRIZEPICKS_HISTORY_DB?"unavailable":"not_configured";
  if(env.PRIZEPICKS_HISTORY_DB){
    try{
      // LIMIT 1 / EXISTS avoids full table scans and provides no raw history.
      const row=await env.PRIZEPICKS_HISTORY_DB.prepare("SELECT EXISTS(SELECT 1 FROM pp_paper_forecasts LIMIT 1) AS forecasts, EXISTS(SELECT 1 FROM pp_paper_settlements LIMIT 1) AS settlements").first();
      if(row&&[0,1].includes(row.forecasts)&&[0,1].includes(row.settlements))history=row.settlements&&!row.forecasts?"inconsistent":row.forecasts?"populated":"empty";
    }catch{}
  }
  const rotationCheck=[...explorationPlan,"reserved","targeted","slot_unavailable","collector_failure","cooldown","quota_unconfirmed"].includes(board?.rotationCheck)?board.rotationCheck:null;
  const sgoStatuses=new Set(["matched","no_new_pairs","no_unique_event","free_quota_unconfirmed_or_low","unavailable"]);
  const lastSGO=[board?.lastSportsGameOdds,target?.lastSportsGameOdds,
    board?.historyStats?.sportsGameOdds&&{...board.historyStats.sportsGameOdds,checkedAt:captured}]
    .filter(r=>timestamp(r?.checkedAt,now)&&(sgoStatuses.has(r.status)||/^http_[1-5]\d{2}$/.test(r.status??"")))
    .sort((a,b)=>Date.parse(b.checkedAt)-Date.parse(a.checkedAt))[0];
  const provider={configured:Boolean(env.SPORTSGAMEODDS_API_KEY),status:lastSGO?.status??"not_observed",
    checkedAt:lastSGO?.checkedAt??null,freshness:freshness(lastSGO?.checkedAt,now),
    ...(lastSGO&&safeKey(lastSGO.league)?{league:lastSGO.league}:{}),
    ...(Number.isSafeInteger(lastSGO?.exactPairs)&&lastSGO.exactPairs>=0?{exactPairs:lastSGO.exactPairs}:{})};
  const freshestOdds=Object.values(ledger).map(e=>e?.lastSuccessful).filter(r=>r?.kind==="odds"&&success.has(r.status)&&timestamp(r.checkedAt,now)).map(r=>r.checkedAt).sort().at(-1)??null;
  // "Recent check" does not imply current quotes for every sport.
  return {providers:{propLine:{configured:Boolean(env.PROPLINE_API_KEY),lastSuccessfulOddsCheckAt:freshestOdds,
      freshness:freshness(freshestOdds,now)},sportsGameOdds:provider},source:"cache_only",targetCheckedAt:timestamp(target?.checkedAt,now),targetFeed:explorationPlan.includes(target?.rotationCheck)?target.rotationCheck:null,rotationCheck,checkedAt:new Date(now).toISOString(),cache:{status:cacheStatus,boardCheckedAt:captured,freshness:freshness(captured,now)},sports,quota:{freeHeadroom:freeQuota},history:{status:history}};
}
