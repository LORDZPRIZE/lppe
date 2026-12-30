// A bounded partial archive from final boxes the tracker already requested.
// Box observations lack complete schedule/team/season context: never use them
// as a consecutive game log, approval input or a pregame probability.
import {propLineMarkets,mappedStat,validPropStat} from "./propline-markets.js";
import {normal,nhlScoringStats,validNhlScoring,nbaRelatedStats,validNbaComponents} from "./sport-checks.js";
const day=86400000, maxEvents=45, maxStats=600;
const safeSport=s=>typeof s==="string"&&/^[a-z0-9_]+$/.test(s);
const safeEvent=s=>s!=null&&/^[a-z0-9_-]+$/i.test(String(s));
// Provider athlete IDs use league prefixes (nba:123, nhl:456). They are
// data keys, never URL paths.
const safePlayer=s=>s!=null&&/^[a-z0-9_:-]+$/i.test(String(s));
const marketLabels=sport=>{
  const family=sport.split("_")[0];
  return new Map(Object.values(Object.hasOwn(propLineMarkets,family)?propLineMarkets[family]:{}).map(m=>[m.stat,m.label]));
};
const stamp=s=>typeof s==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
export const eventKey=r=>JSON.stringify([r.sport,String(r.eventId),stamp(r.eventStart)]);
export function validTrackedEvent(r,now) {
  const start=stamp(r.eventStart);
  return safeSport(r.sport)&&safeEvent(r.eventId)&&Number.isFinite(r.capturedAt)&&r.capturedAt<start&&start<now;
}
export function matchesFinalEvent(box,row) {
  const start=stamp(row.eventStart);
  return !!box&&box.sport_key===row.sport&&String(box.id)===String(row.eventId)&&
    stamp(box.commence_time)===start&&row.capturedAt<start;
}
export function exactFinal(box,row,now) {
  return validTrackedEvent(row,now)&&matchesFinalEvent(box,row)&&box.status==="final"&&Array.isArray(box.stats);
}
export function retainFinal(state,box,row,now) {
  if(!exactFinal(box,row,now))return false;
  const allowed=marketLabels(row.sport);
  const players=new Map();
  for(const s of box.stats) {
    if(!s||!safePlayer(s.player_id))continue;
    const id=String(s.player_id),p=players.get(id)??{names:new Set(),stats:new Map(),invalid:false};
    const name=normal(s.player_name);
    // An exact ID with a missing name is still evidence about this athlete.
    // Dropping it can hide a contradictory stat or DNP and turn a live
    // identity veto into a cached win/loss. Preserve the veto for replay.
    if(name)p.names.add(name);else p.invalid=true;
    if(s.did_not_play===true||s.played===false)p.invalid=true;
    if(allowed.has(s.stat_type)) {
      const list=p.stats.get(s.stat_type)??[];
      list.push(s.stat_value);
      p.stats.set(s.stat_type,list);
    }
    players.set(id,p);
  }
  const values=[],blockedPlayers=[];
  for(const [id,p] of players) {
    // Omitting a contradictory direct total while retaining its components
    // would let replay derive a grade that the original box vetoed.
    if(p.invalid||p.names.size!==1||[...p.stats].some(([stat,list])=>
      list.length!==1||!validPropStat(row.sport,allowed.get(stat),list[0]))){
      blockedPlayers.push(id);
      continue;
    }
    for(const [stat,[value]] of p.stats) values.push([id,[...p.names][0],stat,value]);
  }
  // Do not partially truncate a malformed or unexpectedly huge box.
  const key=eventKey(row),events=(state.settledHistory??[]).filter(g=>g.key!==key);
  if((!values.length&&!blockedPlayers.length)||values.length+blockedPlayers.length>maxStats){
    state.settledHistory=events;
    return false;
  }
  events.push({key,sport:row.sport,eventId:String(row.eventId),start:stamp(row.eventStart),observed:now,values,
    ...(blockedPlayers.length?{blockedPlayers}:{})});
  state.settledHistory=events.filter(g=>g.start<now&&now-g.start<=90*day)
    .sort((a,b)=>b.start-a.start).slice(0,maxEvents);
  return values.length>0;
}
// Compare complete cached payloads, including explicit participation vetoes.
const retainedSignature=(game,box)=>box?JSON.stringify([
  game.values.map(v=>JSON.stringify(v)).sort(),
  (game.blockedPlayers??[]).map(String).sort()
]):null;

// The normal writer stores one copy for each exact event. Legacy duplicate
// copies can agree or conflict. Keep the latest observation of identical
// copies; hold contradictory ones until a genuine final replaces them.
export function selectRetainedFinals(history,now){
  const byKey=new Map(),conflicts=new Set(),recognized=new Set();
  for(const g of Array.isArray(history)?history:[]){
    if(!g||!Number.isSafeInteger(g.start)||!Number.isFinite(g.observed)||
       !(g.start<g.observed&&g.observed<=now)||
       g.key!==JSON.stringify([g.sport,String(g.eventId),g.start]))continue;
    recognized.add(g);
    let signature=null;
    try{signature=retainedSignature(g,cachedFinal(g,now));}catch{/* malformed legacy box stays unusable */}
    const prior=byKey.get(g.key);
    if(prior&&prior.signature!==signature){conflicts.add(g.key);continue;}
    if(!prior||g.observed>prior.game.observed)byKey.set(g.key,{game:g,signature});
  }
  return {games:[...byKey].filter(([key])=>!conflicts.has(key)).map(([,v])=>v.game),conflicts,recognized};
}
function unambiguousAppearances(sport,rows,versions,observed){
  const singleGame=["basketball_nba","hockey_nhl","football_nfl"].includes(sport);
  const startById=new Map(),idByStart=new Map(),reusedIds=new Set(),simultaneousStarts=new Set();
  for(const {game:{eventId,start}} of rows){
    const id=String(eventId);
    if(startById.has(id)&&startById.get(id)!==start)reusedIds.add(id);
    startById.set(id,start);
    if(singleGame){
      if(idByStart.has(start)&&idByStart.get(start)!==id)simultaneousStarts.add(start);
      idByStart.set(start,id);
    }
  }
  const seen=new Set();
  return rows.filter(({game})=>{
    if(reusedIds.has(String(game.eventId))||simultaneousStarts.has(game.start)||seen.has(game.key))return false;
    // The final writer retains one version per exact game. Legacy duplicate
    // copies must not inflate the sample; conflicting copies are not a
    // reliable final. Respect the offer's original observation cutoff.
    const known=versions.get(game.key).filter(v=>v.observed<=observed);
    if(new Set(known.map(v=>v.signature)).size!==1)return false;
    seen.add(game.key);
    return true;
  });
}
export function attachSettledHistory(state,offers,now) {
  const events=(state.settledHistory??[]).filter(g=>g.start<g.observed&&g.observed<=now&&now-g.start<=90*day);
  const index=new Map(),versions=new Map();
  let validatedStats=0;
  for(const game of events) {
    // Legacy cache values predate the numeric-unit guard. Revalidate them
    // through the same replay path; never display a withdrawn stat in research.
    const box=cachedFinal(game,now);
    // Compare the complete retained payload (including explicit vetoes)
    // rather than only the stat selected by this offer. Ignore tuple order.
    const signature=retainedSignature(game,box);
    if(!versions.has(game.key))versions.set(game.key,[]);
    versions.get(game.key).push({observed:game.observed,signature});
    // Keep contradictory tuples retained as a veto for any future replay,
    // but never display the disputed scoring bundle as a research result.
    const scoring=new Map();
    if(game.sport==="hockey_nhl")for(const s of box?.stats??[])if(nhlScoringStats.includes(s.stat_type)){
      if(!scoring.has(String(s.player_id)))scoring.set(String(s.player_id),Object.create(null));
      scoring.get(String(s.player_id))[s.stat_type]=s.stat_value;
    }
    const disputed=new Set([...scoring].filter(([,values])=>!validNhlScoring(values)).map(([id])=>id));
    const nbaComponents=new Map();
    const nbaBundleStats=new Set([...nbaRelatedStats("points_rebounds_assists"),...nbaRelatedStats("blocks_steals")]);
    if(game.sport==="basketball_nba")for(const s of box?.stats??[])if(nbaBundleStats.has(s.stat_type)){
      if(!nbaComponents.has(String(s.player_id)))nbaComponents.set(String(s.player_id),Object.create(null));
      nbaComponents.get(String(s.player_id))[s.stat_type]=s.stat_value;
    }
    const observations=new Map();
    for(const {player_id:id,player_name:name,stat_type:stat,stat_value:value} of box?.stats??[]) {
      const key=JSON.stringify([game.sport,String(id),normal(name)]);
      if(!observations.has(key))observations.set(key,new Map());
      if(nbaComponents.has(String(id))&&!validNbaComponents(nbaComponents.get(String(id)),stat))continue;
      if(disputed.has(String(id))&&nhlScoringStats.includes(stat))continue;
      observations.get(key).set(stat,value);
      validatedStats++;
    }
    for(const [key,stats] of observations){
      if(!index.has(key))index.set(key,[]);
      index.get(key).push({game,stats});
    }
  }
  let matchingSides=0;
  for(const o of offers) {
    delete o.settledHistory;
    const observed=stamp(o.observedAt),start=stamp(o.eventStart),stat=mappedStat(o.sport,o.market);
    if(!stat||!o.playerId||!normal(o.player)||o.period!=="Full game"||o.tier!=="standard"||
       !Number.isFinite(o.line)||!["MORE","LESS"].includes(o.side)||!(observed<=now&&now<start))continue;
    const rows=index.get(JSON.stringify([o.sport,String(o.playerId),normal(o.player)]))??[];
    const past=rows.filter(({game})=>String(game.eventId)!==String(o.eventId)&&game.start<observed&&game.observed<=observed);
    // Conflicts apply to the appearance before choosing the market. A
    // box recorded after this offer cannot invalidate earlier evidence.
    const games=unambiguousAppearances(o.sport,past,versions,observed).filter(({stats})=>stats.has(stat));
    if(!games.length)continue;
    const v=games.map(({stats})=>stats.get(stat)),hits=v.filter(x=>o.side==="MORE"?x>o.line:x<o.line).length;
    o.settledHistory={scope:"partial_final_box_research",games:v.length,hits,pushes:v.filter(x=>x===o.line).length,
      mean:v.reduce((s,x)=>s+x,0)/v.length,latestEvent:new Date(Math.max(...games.map(g=>g.game.start))).toISOString()};
    matchingSides++;
  }
  // Prune old research observations on normal tracker writes.
  state.settledHistory=events.slice(0,maxEvents);
  return {scope:"partial_final_box_research",events:events.length,stats:validatedStats,matchingSides};
}

// Replay only the validated, unambiguous participation stats retained by retainFinal.
// Missing stats cannot establish non-participation. Never fabricate DNP or cancellation.
export function cachedFinal(g,now){
  if(!g||!safeSport(g.sport)||!safeEvent(g.eventId)||!(g.start<g.observed&&g.observed<=now)||
    !Number.isSafeInteger(g.start)||!Array.isArray(g.values)||g.values.length>maxStats||
    g.key!==JSON.stringify([g.sport,String(g.eventId),g.start]))return;
  const blocked=g.blockedPlayers??[];
  if(!Array.isArray(blocked)||blocked.some(id=>!safePlayer(id))||
     g.values.length+blocked.length>maxStats||(!g.values.length&&!blocked.length))return;
  const stats=[],invalidIds=new Set(),seenPlayers=new Map();
  const labels=marketLabels(g.sport),blockedIds=new Set(blocked.map(String));
  for(const tuple of g.values){
    if(!Array.isArray(tuple)||tuple.length!==4)return;
    const [player_id,player_name,stat_type,stat_value]=tuple;
    if(!safePlayer(player_id)||blockedIds.has(String(player_id))||!normal(player_name)||!stat_type||!Number.isFinite(stat_value))return;
    // Apply the same athlete-level uniqueness and identity veto as
    // retainFinal, even when an old retained box was not validated by the
    // current writer. A duplicate can otherwise inflate research counts
    // or leave contradictory components available for a derived grade.
    const id=String(player_id),name=normal(player_name);
    const prior=seenPlayers.get(id)??{name,stats:new Set()};
    if(prior.name!==name||prior.stats.has(stat_type)||
       labels.has(stat_type)&&!validPropStat(g.sport,labels.get(stat_type),stat_value))
      invalidIds.add(id);
    prior.stats.add(stat_type);
    seenPlayers.set(id,prior);
    // A valid unrelated teammate remains available for exact replay.
    stats.push({player_id,player_name,stat_type,stat_value});
  }
  return {sport_key:g.sport,id:g.eventId,commence_time:new Date(g.start).toISOString(),status:"final",stats:stats.filter(s=>!invalidIds.has(String(s.player_id))),
    // Internal diagnostic only: do not describe a player rejected for a
    // legacy conflict as missing from the final. Never restore their stats.
    ...(invalidIds.size?{legacyConflictIds:[...invalidIds]}:{})};
}
