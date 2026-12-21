// Read-only evidence summary. Keep all names, raw IDs and box scores internal.
// A retained partial final cannot establish a zero, DNP or absence.
import {cachedFinal,eventKey} from "./settled-history.js";
import {normal,statFor} from "./sport-checks.js";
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
      if(!normal(row.player)||stats.some(s=>normal(s.player_name)!==normal(row.player))){
        summary.nameConflict++;continue;
      }
      const exact={...cached.box,stats};
      settle(row,exact,now);
      if(row.result!=="pending")summary.ready++;
      else if(!stats.some(s=>s.stat_type===statFor(row)))summary.missingStat++;
      else summary.otherConflict++;
    }
  }
  return summary;
}
