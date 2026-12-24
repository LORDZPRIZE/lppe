import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";
import {cachedFinal} from "../worker/settled-history.js";

export function auditFinalStarts(db, history, now=Date.now()){
  const retained=new Map();
  for(const game of history){
    if(!cachedFinal(game,now))continue;
    const key=JSON.stringify([game.sport,String(game.eventId)]);
    if(!retained.has(key))retained.set(key,new Set());
    retained.get(key).add(game.start);
  }
  const cutoff=new Date(now-72*3600000).toISOString();
  const pending=db.prepare(`SELECT sport,event_id,event_start,COUNT(*) AS forecasts
    FROM pp_paper_latest_results WHERE result IS NULL AND period='Full game' AND event_start<?
    GROUP BY sport,event_id,event_start ORDER BY sport,event_start,event_id`).all(cutoff);
  return pending.flatMap(({sport,event_id,event_start,forecasts})=>{
    const original=Date.parse(event_start);
    if(!Number.isFinite(original)||!/(?:Z|[+-]\d\d:\d\d)$/.test(event_start))return [];
    const candidates=retained.get(JSON.stringify([sport,event_id]));
    if(!candidates?.size||candidates.has(original))return [];
    return [{sport,eventId:event_id,forecastStart:new Date(original).toISOString(),forecasts,
      retainedStarts:[...candidates].sort((a,b)=>a-b).map(start=>({
        at:new Date(start).toISOString(),deltaSeconds:(start-original)/1000
      }))}];
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [database,archive]=process.argv.slice(2);
  if(!database||!archive)throw Error("Usage: node scripts/audit-final-starts.mjs <private-paper.sqlite> <private-tracker.json>");
  const {settledHistory}=JSON.parse(readFileSync(archive,"utf8"));
  if(!Array.isArray(settledHistory))throw Error("Expected prop-tracker/v1 with settledHistory");
  const db=new DatabaseSync(database,{readOnly:true});
  try{
    console.log(JSON.stringify({scope:"private_schedule_audit",events:auditFinalStarts(db,settledHistory)},null,2));
  }finally{db.close();}
}
