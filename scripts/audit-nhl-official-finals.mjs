// Offline, read-only recovery of exact LPPE paper forecasts from independently
// authorized saved official NHL schedule and final-box receipts. No fetch,
// provider request, D1 write, forecast reconstruction or model adjustment.
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";
import {hockeyIdentity} from "../worker/nhl-identity.js";
import {normal} from "../worker/sport-checks.js";
import {settle} from "../worker/pick-tracker.js";

const host="https://api-web.nhle.com/v1/";
const clock=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const jsonHash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const count=x=>Number.isSafeInteger(x)&&x>=0;
const team=t=>Number.isSafeInteger(t?.id)&&t.id>0&&/^[A-Z]{2,3}$/.test(t.abbrev??"");
const idPattern=/^nhl:[1-9]\d*$/;
const sport="hockey_nhl";
const fields={"Shots on goal":"sog",Points:"points",Assists:"assists",Goals:"goals",Saves:"saves"};
const types={"Shots on goal":"shots_on_goal",Points:"points_nhl",Assists:"assists",Goals:"goals",Saves:"saves"};
const age=5*3600000;
const evidence=(r,now)=>typeof r?.source==="string"&&Number.isSafeInteger(clock(r.capturedAt))&&clock(r.capturedAt)<=now&&r.payload&&typeof r.payload==="object";
const ref=r=>({source:r.source,capturedAt:r.capturedAt,payloadSha256:jsonHash(r.payload)});
function envelope(g,date=g?.gameDate){
  const start=clock(g?.startTimeUTC);
  if(!Number.isSafeInteger(g?.id)||g.id<=0||!Number.isSafeInteger(start)||!team(g.homeTeam)||!team(g.awayTeam)||
    g.homeTeam.id===g.awayTeam.id||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date??"")||(g.gameDate!=null&&g.gameDate!==date))return null;
  return {id:g.id,start,date,home:[g.homeTeam.id,g.homeTeam.abbrev],away:[g.awayTeam.id,g.awayTeam.abbrev]};
}
function participation(p){
  if(!/^\d{1,3}:[0-5]\d$/.test(p?.toi??""))return false;
  const [m,s]=p.toi.split(":").map(Number);return 60*m+s>0;
}
function roster(box){
  const players=new Map(),identities=[];
  for(const team of ["homeTeam","awayTeam"])for(const position of ["forwards","defense","goalies"]){
    const rows=box.playerByGameStats?.[team]?.[position];
    if(!Array.isArray(rows))return null;
    for(const p of rows){
      if(!Number.isSafeInteger(p?.playerId)||p.playerId<=0||typeof p.name?.default!=="string"||!normal(p.name.default))return null;
      const id="nhl:"+p.playerId;
      if(players.has(id))return null;
      players.set(id,{...p,position,team});
      identities.push({player_id:id,player_name:p.name.default,stat_type:"official_identity"});
    }
  }
  return players.size?{players,identities}:null;
}
function finalCatalog(manifest,now){
  if(!Array.isArray(manifest?.schedules)||!manifest.schedules.length||!Array.isArray(manifest.boxes))throw new Error("Missing saved schedule or box receipts");
  const schedule=new Map(),finals=new Map(),conflicts=new Set(),conflictedStarts=new Set();
  for(const r of manifest.schedules){
    if(!evidence(r,now)||!/^https:\/\/api-web\.nhle\.com\/v1\/schedule\/\d{4}-\d{2}-\d{2}$/.test(r.source)||!Array.isArray(r.payload.gameWeek))throw new Error("Invalid official schedule receipt");
    for(const day of r.payload.gameWeek){
      if(!Array.isArray(day?.games)||day.numberOfGames!==day.games.length||!/^\d{4}-\d{2}-\d{2}$/.test(day.date??""))throw new Error("Incomplete official schedule receipt");
      for(const g of day.games){
        const e=envelope(g,day.date);
        if(!e)throw new Error("Invalid official schedule event");
        const old=schedule.get(e.id);
        if(old&&JSON.stringify(old.event)!==JSON.stringify(e)){conflicts.add(e.id);conflictedStarts.add(old.event.start);conflictedStarts.add(e.start);continue;}
        // The final box must separately prove OFF. A non-OFF schedule
        // entry remains in the same-time candidate set; never omit it.
        if(!old)schedule.set(e.id,{event:e,receipt:ref(r)});
      }
    }
  }
  for(const r of manifest.boxes){
    if(!evidence(r,now))throw new Error("Invalid official final receipt");
    const b=r.payload,e=envelope(b);
    if(!e||r.source!==host+"gamecenter/"+e.id+"/boxscore")throw new Error("Invalid official box identity");
    const s=schedule.get(e.id);
    if(!s||JSON.stringify(e)!==JSON.stringify(s.event)||b.gameState!=="OFF"||b.gameScheduleState!=="OK"||
      b.limitedScoring!==false||clock(r.capturedAt)<=e.start||!roster(b)){conflicts.add(e.id);continue;}
    const fingerprint=jsonHash(b),old=finals.get(e.id);
    if(old&&old.receipt.payloadSha256!==fingerprint){conflicts.add(e.id);continue;}
    if(!old)finals.set(e.id,{...roster(b),event:e,receipt:ref(r),schedule:s.receipt});
  }
  for(const id of conflicts)finals.delete(id);
  return {schedule,finals,conflictedStarts};
}
function forecast(r,now){
  const start=clock(r.event_start),observed=clock(r.observed_at);
  return r.sport===sport&&r.league==="NHL"&&r.period==="Full game"&&typeof r.event_id==="string"&&/^[a-z0-9_-]+$/i.test(r.event_id)&&
    typeof r.player_id==="string"&&idPattern.test(r.player_id)&&typeof r.player==="string"&&!!normal(r.player)&&
    typeof r.market==="string"&&typeof r.model_version==="string"&&r.model_version&&
    ["standard","goblin","demon"].includes(r.tier)&&["MORE","LESS"].includes(r.side)&&Number.isFinite(r.line)&&r.line>=0&&
    Number.isSafeInteger(r.captured_at)&&Number.isSafeInteger(start)&&observed<=r.captured_at&&r.captured_at<start&&start<now-age&&
    r.prediction_key===JSON.stringify([sport,r.event_id,start,r.player_id,r.market,r.period,r.tier,r.side,r.line,r.model_version]);
}
function rowFor(r){return {sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,playerId:r.player_id,player:r.player,
  market:r.market,period:r.period,line:r.line,side:r.side,capturedAt:r.captured_at,result:"pending"};}
function actualFor(p,market){
  if(!participation(p))return undefined;
  const field=Object.hasOwn(fields,market)?fields[market]:undefined;
  if(!field||!Object.hasOwn(p,field)||!count(p[field]))return undefined;
  if(market==="Saves"){
    if(p.position!=="goalies")return undefined;
    if(Object.hasOwn(p,"shotsAgainst")&&Object.hasOwn(p,"goalsAgainst")&&
      (!count(p.shotsAgainst)||!count(p.goalsAgainst)||p.saves+p.goalsAgainst!==p.shotsAgainst))return undefined;
  }else{
    if(p.position==="goalies")return undefined;
    if(["Points","Assists","Goals"].includes(market)){
      for(const component of ["points","goals","assists"])if(Object.hasOwn(p,component)&&!count(p[component]))return undefined;
      if([p.points,p.goals,p.assists].every(count)&&p.points!==p.goals+p.assists)return undefined;
      if(count(p.points)&&((count(p.goals)&&p.goals>p.points)||(count(p.assists)&&p.assists>p.points)))return undefined;
    }
  }
  return p[field];
}
export function auditOfficialNhlFinals(rows,manifest,now){
  if(!Number.isSafeInteger(now)||!Array.isArray(rows)||rows.length>10000)throw new Error("Invalid or incomplete archive input");
  const {schedule,finals,conflictedStarts}=finalCatalog(manifest,now),groups=new Map(),seen=new Set();
  const candidates=[],counts={pending:0,invalidForecast:0,noExactFinal:0,ambiguousEvent:0,missingPlayer:0,identityConflict:0,missingStatistic:0,ready:0};
  for(const r of rows){
    if(r?.sport!==sport||r.period!=="Full game")continue;
    if(seen.has(r.prediction_key))throw new Error("Duplicate immutable forecast key");
    seen.add(r.prediction_key);
    if(r.result===null)counts.pending++;
    if(!forecast(r,now)){if(r.result===null)counts.invalidForecast++;continue;}
    const key=JSON.stringify([r.event_id,clock(r.event_start)]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  const mapped=[],used=new Map();
  const pendingCount=group=>group.filter(r=>r.result===null).length;
  for(const group of groups.values()){
    const start=clock(group[0].event_start),possible=[...schedule.values()].filter(s=>s.event.start===start);
    // Same-start schedule completeness is necessary to prove uniqueness.
    if(conflictedStarts.has(start)||!possible.length||possible.some(s=>!finals.has(s.event.id))){counts.noExactFinal+=pendingCount(group);continue;}
    const boxes=possible.map(s=>finals.get(s.event.id)),anchors=new Map(),ids=new Set(),namesById=new Map();
    let conflict=false,nameConflict=false;
    for(const r of group){
      // Two distinct full forecast labels can both match the same official
      // abbreviation. Check archive identity across markets/editions first.
      const name=normal(r.player),previous=namesById.get(r.player_id);
      if(previous&&previous!==name){nameConflict=true;break;}
      namesById.set(r.player_id,name);
      const row=rowFor(r),matches=boxes.filter(b=>b.players.has(r.player_id));
      if(matches.length>1){conflict=true;break;}
      if(matches.some(b=>!hockeyIdentity(row,b.identities))){nameConflict=true;break;}
      if(matches.length){ids.add(matches[0].event.id);anchors.set(r.player_id,matches[0].event.id);}
    }
    // No match by a lone athlete or timing alone; require two independent
    // namespaced athlete IDs from the immutable event and no conflicting row.
    if(nameConflict){counts.identityConflict+=pendingCount(group);continue;}
    if(conflict||ids.size!==1||anchors.size<2){counts.ambiguousEvent+=pendingCount(group);continue;}
    const [id]=ids;
    used.set(id,(used.get(id)??0)+1);
    mapped.push({group,id,anchors:[...anchors.keys()].sort(),box:finals.get(id)});
  }
  for(const {group,id,anchors,box} of mapped){
    // Two provider event tuples cannot both claim the same official game.
    if(used.get(id)!==1){counts.ambiguousEvent+=pendingCount(group);continue;}
    for(const r of group){
      if(r.result!==null)continue; // never replace an existing result or correction
      const p=box.players.get(r.player_id);
      if(!p){counts.missingPlayer++;continue;}
      const row=rowFor(r);
      if(!hockeyIdentity(row,box.identities)){counts.identityConflict++;continue;}
      const actual=actualFor(p,r.market);
      if(!count(actual)){counts.missingStatistic++;continue;}
      // Explicit official stat only. Do not infer a zero, DNP or a total
      // from other fields. Use the production settlement arithmetic.
      const stat={player_id:r.player_id,player_name:p.name.default,stat_type:types[r.market],stat_value:actual};
      settle(row,{sport_key:sport,id:r.event_id,commence_time:r.event_start,status:"final",stats:[...box.identities,stat]},now);
      if(row.actual!==actual||!["win","loss","push"].includes(row.result)||row.gradedAt!==now){counts.missingStatistic++;continue;}
      candidates.push({prediction_key:r.prediction_key,event_id:r.event_id,event_start:r.event_start,player_id:r.player_id,
        market:r.market,line:r.line,side:r.side,captured_at:r.captured_at,model_version:r.model_version,
        grade:{actual,result:row.result,graded_at:now},evidence:{officialGameId:id,officialStat:fields[r.market],
          officialPlayerLabel:p.name.default,officialTeam:box.event[p.team==="homeTeam"?"home":"away"],anchors,schedule:box.schedule,final:box.receipt}});
      counts.ready++;
    }
  }
  return {scope:"private_pending_only_review_candidates_not_committed",auditedAt:new Date(now).toISOString(),counts,candidates};
}
function main(){
  const [archivePath,evidencePath,outPath,asOf,...extra]=process.argv.slice(2);
  const now=clock(asOf);
  if(extra.length||!archivePath||!evidencePath||!outPath||!Number.isSafeInteger(now))throw new Error("Usage: node scripts/audit-nhl-official-finals.mjs PRIVATE_ARCHIVE.sqlite PRIVATE_EVIDENCE.json NEW_PRIVATE_REPORT.json AUDIT_UTC");
  const db=new DatabaseSync(archivePath,{readOnly:true});
  let rows;
  try {
    rows=db.prepare(`SELECT prediction_key,sport,league,event_id,event_start,player_id,player,market,period,tier,side,line,
      observed_at,captured_at,model_version,result FROM pp_paper_latest_results
      WHERE sport='hockey_nhl' AND period='Full game' AND event_start<?
        AND EXISTS (SELECT 1 FROM pp_paper_latest_results pending
          WHERE pending.sport=pp_paper_latest_results.sport AND pending.event_id=pp_paper_latest_results.event_id
            AND pending.event_start=pp_paper_latest_results.event_start AND pending.period='Full game' AND pending.result IS NULL)
      ORDER BY prediction_key LIMIT 10001`)
      .all(new Date(now-age).toISOString());
  }finally{db.close();}
  const manifest=JSON.parse(readFileSync(evidencePath,"utf8"));
  const report=auditOfficialNhlFinals(rows,manifest,now);
  writeFileSync(outPath,JSON.stringify({...report,manifestSha256:jsonHash(manifest)},null,2)+"\n",{mode:0o600,flag:"wx"});
  console.log("Private review report written; no archive rows modified.",JSON.stringify(report.counts));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
