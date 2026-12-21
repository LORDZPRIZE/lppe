// Read-only evidence summary. Keep all names, raw IDs and box scores internal.
// A retained partial final cannot establish a zero, DNP or absence.
import {cachedFinal,eventKey} from "./settled-history.js";
import {hockeyIdentity} from "./nhl-identity.js";
import {statFor} from "./sport-checks.js";
import {settle} from "./pick-tracker.js";

export function recoveryEvidence(rows,history,now,cutoff){
  const boxes=new Map(),pending=new Map();
  for(const g of history??[]){
    if(g?.sport!=="hockey_nhl")continue;
    const box=cachedFinal(g,now);
    if(!box)continue;
    const players=new Map();
    for(const s of box.stats){
      const id=String(s.player_id);
      if(!players.has(id))players.set(id,[]);
      players.get(id).push(s);
    }
    boxes.set(g.key,{box,players});
  }
  for(const r of rows){
    if(r.sport!=="hockey_nhl"||r.result!=null||!(r.captured_at<Date.parse(r.event_start)&&
       Date.parse(r.event_start)<cutoff-72*3600000))continue;
    const row={sport:r.sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,
      playerId:r.player_id,player:r.player,market:r.market,period:"Full game",line:r.line,side:r.side,
      capturedAt:r.captured_at,result:"pending"};
    const key=eventKey(row);
    if(!pending.has(key))pending.set(key,[]);
    pending.get(key).push(row);
  }
  const summary={noFinal:0,noPlayer:0,nameConflict:0,missingStat:0,otherConflict:0,ready:0};
  for(const [key,group] of pending){
    const cached=boxes.get(key);
    if(!cached){summary.noFinal+=group.length;continue;}
    for(const row of group){
      const stats=cached.players.get(String(row.playerId));
      if(!stats?.length){summary.noPlayer++;continue;}
      if(!hockeyIdentity(row,cached.box.stats)){
        summary.nameConflict++;continue;
      }
      settle(row,cached.box,now);
      if(row.result!=="pending")summary.ready++;
      else if(!stats.some(s=>s.stat_type===statFor(row)))summary.missingStat++;
      else summary.otherConflict++;
    }
  }
  return summary;
}

// Nightly pass over already retained finals only. No network, no new KV write,
// no corrections and no inference from missing records. Bound D1 work per run.
import {archivePaperSettlements} from "./paper-history-d1.js";
export async function replayHockey(db,kv,now){
  if(!db||!kv)return 0;
  const history=(await kv.get("prop-tracker/v1","json"))?.settledHistory??[];
  if(!history.length)return 0;
  const {results=[]}=await db.prepare(`SELECT DISTINCT event_id,event_start FROM pp_paper_forecasts f
    WHERE sport='hockey_nhl' AND event_start<? AND event_start>=? AND period='Full game'
    AND NOT EXISTS(SELECT 1 FROM pp_paper_settlements s WHERE s.prediction_key=f.prediction_key)
    ORDER BY event_start,event_id LIMIT 256`)
    .bind(new Date(now-5*3600000).toISOString(),new Date(now-90*86400000).toISOString()).all();
  const pending=new Set(results.map(r=>JSON.stringify(["hockey_nhl",String(r.event_id),Date.parse(r.event_start)])));
  const selected=history.filter(g=>g?.sport==="hockey_nhl"&&pending.has(g.key)).sort((a,b)=>a.start-b.start);
  const offset=((Math.floor(now/86400000)*2+new Date(now).getUTCHours())*8)%Math.max(1,selected.length);
  let saved=0;
  for(const g of selected.slice(offset).concat(selected.slice(0,offset)).slice(0,8)){
    try{
      const box=cachedFinal(g,now);
      if(box)saved+=await archivePaperSettlements(db,box,now,settle,true);
    }catch{console.log("NHL cached final replay unavailable");}
  }
  return saved;
}
