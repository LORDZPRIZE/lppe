// Read-only evidence summary. Keep all names, raw IDs and box scores internal.
// A retained partial final cannot establish a zero, DNP or absence.
import {cachedFinal,eventKey,selectRetainedFinals} from "./settled-history.js";
import {hockeyIdentity} from "./nhl-identity.js";
import {normal,statFor} from "./sport-checks.js";
import {settle} from "./pick-tracker.js";

export function recoveryEvidence(rows,history,now,cutoff,sport="hockey_nhl",minAge=72*3600000,gaps=null,peerRows=[]){
  const boxes=new Map(),pending=new Map(),invalid=new Set(),startsByEvent=new Map();
  const {games,conflicts}=selectRetainedFinals(history,now);
  for(const key of conflicts)invalid.add(key);
  for(const g of history??[]){
    if(sport&&g?.sport!==sport)continue;
    const box=cachedFinal(g,now);
    if(!box){
      if(gaps&&g&&g.key===JSON.stringify([g.sport,String(g.eventId),g.start]))invalid.add(g.key);
      continue;
    }
    if(gaps){
      const id=JSON.stringify([g.sport,String(g.eventId)]);
      if(!startsByEvent.has(id))startsByEvent.set(id,new Set());
      startsByEvent.get(id).add(g.start);
    }
    if(conflicts.has(g.key)||!games.includes(g))continue;
    const players=new Map();
    for(const s of box.stats){
      const id=String(s.player_id);
      if(!players.has(id))players.set(id,[]);
      players.get(id).push(s);
    }
    boxes.set(g.key,{box,players,labels:peerRows.length?new Map(box.stats.map(s=>[String(s.player_id),normal(s.player_name)])):null,blocked:new Set([...(g.blockedPlayers??[]),...(box.legacyConflictIds??[])].map(String))});
  }
  for(const r of rows){
    if((sport&&r.sport!==sport)||r.result!=null||!(r.captured_at<Date.parse(r.event_start)&&
       Date.parse(r.event_start)<cutoff-minAge))continue;
    const row={sport:r.sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,
      playerId:r.player_id,player:r.player,market:r.market,period:"Full game",line:r.line,side:r.side,
      capturedAt:r.captured_at,result:"pending"};
    const key=eventKey(row);
    if(!pending.has(key))pending.set(key,[]);
    pending.get(key).push(row);
  }
  // The report already loaded the archived rows for its model. A conflicting
  // settled sibling in that same cohort is not ready for replay. No new
  // query or grade: the actual writer retains its all-model peer/race guard.
  const pendingIds=new Map();
  if(peerRows.length)for(const [key,group] of pending)if(boxes.has(key))
    pendingIds.set(key,new Set(group.map(r=>String(r.playerId))));
  for(const peer of pendingIds.size?peerRows:[]){
    if(peer.result==null||peer.player_id==null)continue;
    const key=eventKey({sport:peer.sport,eventId:peer.event_id,eventStart:peer.event_start}),id=String(peer.player_id);
    if(!pendingIds.get(key)?.has(id))continue;
    const cached=boxes.get(key);
    if(!cached?.players.has(id)||cached.blocked.has(id))continue;
    if(retainedFinalPeerConflict({...peer,period:"Full game"},cached.box,now,settle,cached.labels))cached.blocked.add(id);
  }
  const summary={noFinal:0,noPlayer:0,nameConflict:0,missingStat:0,otherConflict:0,ready:0};
  for(const [key,group] of pending){
    const cached=boxes.get(key);
    if(!cached){
      summary.noFinal+=group.length;
      if(gaps){
        const [{sport,eventId,eventStart}]=group;
        const starts=startsByEvent.get(JSON.stringify([sport,String(eventId)]));
        const reason=invalid.has(key)?"invalidExact":
          starts?.size?"differentStart":"notRetained";
        gaps[reason].events++;
        gaps[reason].forecasts+=group.length;
        if(reason==="differentStart"){
          const [start]=starts;
          const delta=Math.abs(Date.parse(eventStart)-start);
          const band=starts.size>1?"multipleStarts":delta<=15*60000?"within15Minutes":
            delta<=3*3600000?"within3Hours":"over3Hours";
          gaps.differentStart.byOffset[band].events++;
          gaps.differentStart.byOffset[band].forecasts+=group.length;
        }
      }
      continue;
    }
    for(const row of group){
      if(cached.blocked.has(String(row.playerId))){summary.otherConflict++;continue;}
      const stats=cached.players.get(String(row.playerId));
      if(!stats?.length){summary.noPlayer++;continue;}
      if(row.sport==="hockey_nhl"?!hockeyIdentity(row,cached.box.stats):!stats.every(s=>normal(s.player_name)===normal(row.player))){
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
import {archiveRetainedPaperSettlements,retainedFinalPeerConflict} from "./paper-history-d1.js";
export const replayHockey=(db,kv,now)=>replayCachedFinals(db,kv,now,"hockey_nhl");
export async function replayCachedFinals(db,kv,now,sport=null){
  if(!db||!kv)return 0;
  const history=(await kv.get("prop-tracker/v1","json"))?.settledHistory??[];
  if(!history.length)return 0;
  // Restrict the queue to retained games and inspect the exact pending lines.
  // An incomplete old box must not permanently starve another ready game.
  const games=new Map(),candidates=[];
  for(const g of selectRetainedFinals(history,now).games){
    if((sport&&g.sport!==sport)||g.start>=now-5*3600000||g.start<now-90*86400000)continue;
    const box=cachedFinal(g,now);
    if(!box?.stats.length)continue;
    games.set(g.key,{game:g,box});
    const playerIds=[...new Set(box.stats.map(stat=>String(stat.player_id)))];
    candidates.push([g.sport,String(g.eventId),box.commence_time,playerIds]);
    if(candidates.length===45)break;
  }
  if(!candidates.length)return 0;
  // Require a retained athlete before applying the SQL limit, so forecasts
  // for absent players cannot crowd out a later game with exact evidence.
  // Interleave exact athlete/market cohorts within the existing row limit:
  // many incomplete lines for a known athlete must not hide other markets.
  const {results=[]}=await db.prepare(`SELECT f.sport,f.league,f.event_id,f.event_start,f.player_id,f.player,
    f.market,f.side,f.line,f.captured_at FROM json_each(?) AS c
    CROSS JOIN pp_paper_forecasts f ON f.sport=json_extract(c.value,'$[0]')
      AND f.event_id=json_extract(c.value,'$[1]') AND f.event_start=json_extract(c.value,'$[2]')
    WHERE f.period='Full game'
      AND f.player_id IN (SELECT value FROM json_each(json_extract(c.value,'$[3]')))
      AND NOT EXISTS(
      SELECT 1 FROM pp_paper_settlements s WHERE s.prediction_key=f.prediction_key)
    ORDER BY ROW_NUMBER() OVER (
      PARTITION BY f.sport,f.event_id,f.event_start,f.player_id,f.player,f.market
      ORDER BY f.captured_at,f.prediction_key
    ),f.event_start,f.event_id,f.captured_at,f.prediction_key LIMIT 5000`).bind(JSON.stringify(candidates)).all();
  const groups=new Map();
  for(const r of results){
    const key=JSON.stringify([r.sport,String(r.event_id),Date.parse(r.event_start)]);
    if(!games.has(key))continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  let saved=0,attempted=0;
  for(const [key,rows] of groups){
    if(attempted>=8)break;
    const {game,box}=games.get(key);
    // Use the same settlement rules as the read-only diagnostic. The SQL
    // query already enforces the minimum age via the selected game keys.
    try{
      if(!recoveryEvidence(rows,[game],now,now,null,5*3600000).ready)continue;
      attempted++;
      saved+=await archiveRetainedPaperSettlements(db,box,now,(row,final,at)=>{
        if(!row.playerId)return;
        const stats=final.stats.filter(s=>String(s.player_id)===String(row.playerId));
        if(row.sport!=="hockey_nhl"&&(!stats.length||!stats.every(s=>normal(s.player_name)===normal(row.player))))return;
        settle(row,final,at);
      });
    }catch{console.log("Cached final replay unavailable");}
  }
  return saved;
}
