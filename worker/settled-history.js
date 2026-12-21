// A bounded partial archive from final boxes the tracker already requested.
// Box observations lack complete schedule/team/season context: never use them
// as a consecutive game log, approval input or a pregame probability.
import {propLineMarkets,mappedStat,signedStat} from "./propline-markets.js";
import {normal} from "./sport-checks.js";
const day=86400000, maxEvents=45, maxStats=600;
const safeSport=s=>typeof s==="string"&&/^[a-z0-9_]+$/.test(s);
const safeEvent=s=>s!=null&&/^[a-z0-9_-]+$/i.test(String(s));
// Provider athlete IDs use league prefixes (nba:123, nhl:456). They are
// data keys, never URL paths.
const safePlayer=s=>s!=null&&/^[a-z0-9_:-]+$/i.test(String(s));
const stamp=s=>typeof s==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
export const eventKey=r=>JSON.stringify([r.sport,String(r.eventId),stamp(r.eventStart)]);
export function validTrackedEvent(r,now) {
  const start=stamp(r.eventStart);
  return safeSport(r.sport)&&safeEvent(r.eventId)&&Number.isFinite(r.capturedAt)&&r.capturedAt<start&&start<now;
}
export function exactFinal(box,row,now) {
  return validTrackedEvent(row,now)&&box?.status==="final"&&box.sport_key===row.sport&&
    String(box.id)===String(row.eventId)&&stamp(box.commence_time)===stamp(row.eventStart)&&Array.isArray(box.stats);
}
export function retainFinal(state,box,row,now) {
  if(!exactFinal(box,row,now))return false;
  const family=row.sport.split("_")[0],markets=Object.values(Object.hasOwn(propLineMarkets,family)?propLineMarkets[family]:{});
  const allowed=new Map(markets.map(m=>[m.stat,signedStat(row.sport,m.label)]));
  const players=new Map();
  for(const s of box.stats) {
    if(!s||!safePlayer(s.player_id)||!normal(s.player_name))continue;
    const id=String(s.player_id),p=players.get(id)??{names:new Set(),stats:new Map(),invalid:false};
    p.names.add(normal(s.player_name));
    if(s.did_not_play===true||s.played===false)p.invalid=true;
    if(allowed.has(s.stat_type)) {
      const list=p.stats.get(s.stat_type)??[];
      list.push(s.stat_value);
      p.stats.set(s.stat_type,list);
    }
    players.set(id,p);
  }
  const values=[];
  for(const [id,p] of players) {
    if(p.invalid||p.names.size!==1)continue;
    for(const [stat,list] of p.stats) {
      if(list.length!==1||!Number.isFinite(list[0])||list[0]<0&&!allowed.get(stat))continue;
      values.push([id,[...p.names][0],stat,list[0]]);
    }
  }
  // Do not partially truncate a malformed or unexpectedly huge box.
  const key=eventKey(row),events=(state.settledHistory??[]).filter(g=>g.key!==key);
  if(!values.length||values.length>maxStats){state.settledHistory=events;return false;}
  events.push({key,sport:row.sport,eventId:String(row.eventId),start:stamp(row.eventStart),observed:now,values});
  state.settledHistory=events.filter(g=>g.start<now&&now-g.start<=90*day)
    .sort((a,b)=>b.start-a.start).slice(0,maxEvents);
  return true;
}
export function attachSettledHistory(state,offers,now) {
  const events=(state.settledHistory??[]).filter(g=>g.start<g.observed&&g.observed<=now&&now-g.start<=90*day);
  const index=new Map();
  for(const game of events) for(const [id,name,stat,value] of game.values) {
    const key=JSON.stringify([game.sport,id,name,stat]);
    if(!index.has(key))index.set(key,[]);
    index.get(key).push({game,value});
  }
  let matchingSides=0;
  for(const o of offers) {
    delete o.settledHistory;
    const observed=stamp(o.observedAt),start=stamp(o.eventStart),stat=mappedStat(o.sport,o.market);
    if(!stat||!o.playerId||!normal(o.player)||o.period!=="Full game"||o.tier!=="standard"||
       !Number.isFinite(o.line)||!["MORE","LESS"].includes(o.side)||!(observed<=now&&now<start))continue;
    const rows=index.get(JSON.stringify([o.sport,String(o.playerId),normal(o.player),stat]))??[];
    const games=rows.filter(({game})=>game.eventId!==String(o.eventId)&&game.start<observed&&game.observed<=observed);
    if(!games.length)continue;
    const v=games.map(g=>g.value),hits=v.filter(x=>o.side==="MORE"?x>o.line:x<o.line).length;
    o.settledHistory={scope:"partial_final_box_research",games:v.length,hits,pushes:v.filter(x=>x===o.line).length,
      mean:v.reduce((s,x)=>s+x,0)/v.length,latestEvent:new Date(Math.max(...games.map(g=>g.game.start))).toISOString()};
    matchingSides++;
  }
  // Prune old research observations on normal tracker writes.
  state.settledHistory=events.slice(0,maxEvents);
  return {scope:"partial_final_box_research",events:events.length,stats:events.reduce((n,g)=>n+g.values.length,0),matchingSides};
}

// Replay only the validated, unambiguous participation stats retained by retainFinal.
// Missing stats cannot establish non-participation. Never fabricate DNP or cancellation.
export function cachedFinal(g,now){
  if(!g||!safeSport(g.sport)||!safeEvent(g.eventId)||!(g.start<g.observed&&g.observed<=now)||
    !Number.isSafeInteger(g.start)||!Array.isArray(g.values)||!g.values.length||g.values.length>maxStats||
    g.key!==JSON.stringify([g.sport,String(g.eventId),g.start]))return;
  const stats=[];
  for(const [player_id,player_name,stat_type,stat_value] of g.values){
    if(!safePlayer(player_id)||!normal(player_name)||!stat_type||!Number.isFinite(stat_value))return;
    stats.push({player_id,player_name,stat_type,stat_value});
  }
  return {sport_key:g.sport,id:g.eventId,commence_time:new Date(g.start).toISOString(),status:"final",stats};
}
