import {splits} from "./prop-insights.js";
import {normal,historyCheck,evaluate,statFor,historyValue,clubKey,latestSimultaneousFinal,historyOpponent} from "./sport-checks.js";

const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const key="free-history/v1";
const identity=c=>JSON.stringify([c.sport,String(c.line.eventId??""),String(c.line.playerId??""),normal(c.line.player)]);
const playerKey=(sport,id,name)=>id!=null&&String(id)&&normal(name)?JSON.stringify([sport,String(id),normal(name)]):null;
const lookupKey=c=>playerKey(c.sport,c.line.playerId,c.line.player);
const verifiedKey=log=>playerKey(log.sport_key,log.player_id,log.player_name);
const validLog=(log,c)=>!log?.failure&&Array.isArray(log?.games)&&log.sport_key===c.sport&&
  normal(log.player_name)===normal(c.line.player)&&(!log.player_id||!c.line.playerId||String(log.player_id)===String(c.line.playerId));
// A newer short sample may simply repeat an older still-fresh sample's
// latest finals. Keep the older original log only if every newer row is
// identical and every additional unique game is strictly earlier. Never
// merge snapshots, infer an omitted game inside the newer window, or renew
// the older sample's source clock.
function unchangedOlderTail(older,newer){
  const athlete=verifiedKey(older.log);
  if(!athlete||athlete!==verifiedKey(newer.log)||!(older.time<newer.time)||
     older.log.games.length>30||older.log.games.length<=newer.log.games.length||!newer.log.games.length)return false;
  const index=(item)=>{
    const rows=new Map();
    for(const g of item.log.games){
      const at=typeof g?.commence_time==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)?Date.parse(g.commence_time):NaN;
      if(!g?.event_id||g.status!=="final"||!["regular","postseason","play_in"].includes(g.season_type)||
         !(at<item.time)||rows.has(String(g.event_id)))return;
      rows.set(String(g.event_id),{at,signature:JSON.stringify(g)});
    }
    return rows;
  };
  const full=index(older),short=index(newer);
  if(!full||!short)return false;
  const first=Math.min(...Array.from(short.values(),v=>v.at));
  return [...short].every(([id,row])=>full.get(id)?.signature===row.signature)&&
    [...full].every(([id,row])=>short.has(id)||row.at<first);
}
// A non-improving exact retry may still contradict a retained final.
// Do not keep the older result or use a disputed correction as new evidence.
function contradictoryFinals(logs,line,sport,now) {
  const indexed=new Map(),playedStarts=[],undatedDnp=new Set();
  const start=Math.min(now,Date.parse(line.eventStart));
  const dnp=g=>g.did_not_play===true||g.played===false;
  const played=g=>!dnp(g)&&(g.played===true||Object.values(g.stats??{}).some(Number.isFinite));
  const value=g=>historyValue(g,line,sport);
  for(const {games} of logs)for(const g of games){
    if(!g||!g.event_id||g.status!=="final"||!["regular","postseason","play_in"].includes(g.season_type))continue;
    const id=String(g.event_id);
    if(id===String(line.eventId))continue;
    const at=typeof g.commence_time==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)?Date.parse(g.commence_time):NaN;
    // An exact-ID undated DNP is not a usable game. But when any exact
    // retained copy has a played, dated pregame final for that ID, it is
    // negative identity/participation evidence even without a clock.
    if(!Number.isFinite(at)){if(dnp(g))undatedDnp.add(id);continue;}
    if(!(at<start))continue;
    if(played(g))playedStarts.push([id,at]);
    for(const previous of indexed.get(id)??[]){
      const a=clubKey(line.league,previous.team_abbr),b=clubKey(line.league,g.team_abbr);
      const x=historyOpponent(line.league,previous),y=historyOpponent(line.league,g);
      if(Date.parse(previous.commence_time)!==at||a&&b&&a!==b||x&&y&&x!==y||dnp(previous)&&played(g)||dnp(g)&&played(previous)||
        typeof previous.is_home==="boolean"&&typeof g.is_home==="boolean"&&previous.is_home!==g.is_home)return true;
      if(Number.isFinite(value(previous))&&Number.isFinite(value(g))&&value(previous)!==value(g))return true;
      if(Object.entries(previous.stats??{}).some(([k,v])=>Number.isFinite(v)&&Number.isFinite(g.stats?.[k])&&v!==g.stats[k]))return true;
    }
    if(!indexed.has(id))indexed.set(id,[]);
    indexed.get(id).push(g);
  }
  // Individual exact logs can each look consistent while assigning
  // distinct final IDs to the same played start. Dispute the athlete
  // across both copies before any market can use either sample.
  return playedStarts.some(([id])=>undatedDnp.has(id))||Number.isFinite(latestSimultaneousFinal(sport,playedStarts));
}
// Keep a bounded rolling research sample in the existing cache write.
// Never extend the six-hour eligibility of a log or use old games to qualify.
function rollingResearchWindows(samples,line,sport,log,club,now,allowExtend=true) {
  if(!line.playerId || String(line.playerId)!==String(log.player_id) || !club ||
     log.sport_key!==sport || normal(log.player_name)!==normal(line.player)) return;
  const stat=statFor({...line,sport});
  const k=JSON.stringify([sport,String(line.playerId),normal(line.player),clubKey(line.league,club),line.period,stat]);
  const saved=samples.get(k)??[];
  // Persist the withdrawal of a stale segment. Merely declining to extend
  // on this scan leaves it available to a later shorter provider response
  // that omits the disputed final.
  const invalidate=()=>{samples.delete(k);};
  const hasSimultaneousFinal=rows=>Number.isFinite(latestSimultaneousFinal(sport,Array.from(rows,([id,[at]])=>[id,at])));
  const badPrior=hasSimultaneousFinal(saved);
  if(badPrior)invalidate();
  const prior=badPrior?[]:saved,priorIndex=new Map(prior);
  const fresh=new Map(),dnp=new Set(),incomplete=[],opponents=new Map();
  for(const g of log.games) {
    if(!g||typeof g!=="object")continue;
    if(String(g.event_id)===String(line.eventId)||g.status!=="final"||
       !["regular","postseason","play_in"].includes(g.season_type))continue;
    const team=clubKey(line.league,g.team_abbr);
    const t=typeof g.commence_time==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)?Date.parse(g.commence_time):NaN;
    const id=String(g.event_id??"");
    // An identified nonappearance with no usable clock cannot add a game,
    // but it also cannot create a gap in played-game coverage. Keep the
    // exact ID as a veto against fresh or retained played observations.
    // Unknown identities and undated potentially played finals still
    // invalidate the segment; never infer a missing date.
    if(g.event_id&&!Number.isFinite(t)&&(g.did_not_play===true||g.played===false)){
      if(priorIndex.has(id)||fresh.has(id))return invalidate();
      dnp.add(id);
      continue;
    }
    if(team&&team!==clubKey(line.league,club)){
      // A different-club game is normally outside this rolling sample. An
      // explicit contradiction of an already retained event is different.
      if(priorIndex.has(id)&&Number.isFinite(t)&&t<Math.min(now,Date.parse(line.eventStart)))return invalidate();
      continue;
    }
    // An explicitly incomplete current final cannot be bridged with older
    // cached statistics. Explicit DNP is not a played game.
    if(!g.event_id||!Number.isFinite(t))return invalidate();
    if(!(t<now && t<Date.parse(line.eventStart))||now-t>180*86400000)continue;
    const opponent=historyOpponent(line.league,g);
    if(opponent){
      if(opponents.has(id)&&opponents.get(id)!==opponent)return invalidate();
      opponents.set(id,opponent);
    }
    if(g.did_not_play===true||g.played===false){if(fresh.has(id))return invalidate();dnp.add(id);continue;}
    const v=team?historyValue(g,line,sport):undefined;
    if(!Number.isFinite(v)){incomplete.push([id,t]);continue;}
    if(dnp.has(id)||fresh.has(id)&&(fresh.get(id)[0]!==t||fresh.get(id)[1]!==v))return invalidate();
    fresh.set(id,[t,v]);
  }
  // Only a complete duplicate for the same event and time can fill a gap
  // in the current response. The older rolling cache cannot fill it.
  if(incomplete.some(([id,t])=>fresh.get(id)?.[0]!==t)||hasSimultaneousFinal(fresh))return invalidate();
  // A short response can replace a retained event ID without including
  // both IDs in a single log. Treat simultaneous different IDs across
  // exact samples as a dispute, including during withdrawal-only audits.
  if(hasSimultaneousFinal([...prior,...fresh]))return invalidate();
  const agrees=(pair,t,v)=>pair?.[0]===t&&pair[1]===v;
  // Even an exact log with fewer than five usable games can withdraw an
  // earlier stat, time or participation observation. It cannot seed or
  // extend a research window until the ordinary current-sample gate passes.
  if(!allowExtend||!fresh.size){
    if(prior.some(([id,[t,v]])=>dnp.has(id)||fresh.has(id)&&!agrees(fresh.get(id),t,v)))invalidate();
    return;
  }
  const times=[...fresh.values()].map(([t])=>t),oldest=Math.min(...times),newest=Math.max(...times);
  const priorTimes=prior.map(([,v])=>v[0]),priorOldest=Math.min(...priorTimes),priorNewest=Math.max(...priorTimes);
  // An older fragment cannot certify the last N games when the retained
  // exact segment contains a newer played final. Do not publish an older
  // tail or replace the segment merely because some earlier rows agree.
  // An explicit dispute still withdraws the segment, including a known
  // interior omission or DNP; an agreeing older fragment is read-only.
  if(priorNewest>newest){
    if(prior.some(([id,[t,v]])=>dnp.has(id)||
       (fresh.has(id)||t>=oldest&&t<=newest)&&!agrees(fresh.get(id),t,v))||
       [...fresh].some(([id,[t,v]])=>
         (priorIndex.has(id)||t>=priorOldest&&t<=priorNewest)&&!agrees(priorIndex.get(id),t,v)))invalidate();
    return;
  }
  // One agreeing game is not enough if either observed sample omits a
  // known played game inside their overlapping date ranges. Do not invent
  // a consecutive extended window by jumping over that known gap.
  if(prior.some(([id,[t,v]])=>agrees(fresh.get(id),t,v)) &&
     prior.every(([id,[t,v]])=>!dnp.has(id)&&
       (fresh.has(id)||t>=oldest&&t<=newest?agrees(fresh.get(id),t,v):true)) &&
     [...fresh].every(([id,[t,v]])=>
       (priorIndex.has(id)||t>=priorOldest&&t<=priorNewest?agrees(priorIndex.get(id),t,v):true)))
    for(const [id,[t,v]] of prior) if(t<oldest && now-t<=180*86400000 && !fresh.has(id) &&
      id!==String(line.eventId)) fresh.set(id,[t,v]);
  const rows=[...fresh].sort((a,b)=>b[1][0]-a[1][0]).slice(0,30);
  samples.delete(k);
  samples.set(k,rows);
  return splits(rows.map(([,pair])=>pair[1]).reverse(),line.sides[0].side.toUpperCase(),line.line);
}
// Keep the existing thirty-game helper contract; shorter research windows
// are exposed only by enrichment, never by the approval model.
export function rollingRates(samples,line,sport,log,club,now) {
  return rollingResearchWindows(samples,line,sport,log,club,now)?.find(w=>w.n===30);
}
function priority(c,now) {
  const best=c.price.score>=.60&&c.offer.books>=2,active=c.availability.until>now;
  return (best&&active?8:best?4:0)+(active?2:0)+(c.offer.books>=2?1:0)+c.price.score;
}
export async function enrich(candidates,kv,lookup,now,limit=3,{retryShort=false}={}) {
  let cache=[],cacheReadFailed=false;
  try { cache=await kv.get(key,"json")??[]; } catch {cacheReadFailed=true;}
  const entries=Array.isArray(cache)?cache.filter(e=>Array.isArray(e)&&typeof e[0]==="string"&&e[1]&&typeof e[1]==="object"):[];
  const rolling=entries.find(([id])=>id==="rolling")?.[1]?.samples;
  const samples=new Map(Array.isArray(rolling)?rolling.filter(e=>Array.isArray(e)&&typeof e[0]==="string"&&Array.isArray(e[1])&&
    e[1].every(r=>Array.isArray(r)&&typeof r[0]==="string"&&Array.isArray(r[1])&&r[1].length===2&&r[1].every(Number.isFinite))):[]);
  const initialSamples=new Map(samples);
  // Index only existing bounded segments, not each side against the whole
  // rolling cache. Exact newer logs can dispute a previous club even when
  // the current unconfirmed athlete has no single research club.
  const priorClubs=new Map();
  const segmentKey=(sport,id,name,period,stat)=>JSON.stringify([sport,String(id),name,period,stat]);
  for(const k of initialSamples.keys()){
    let p;try{p=JSON.parse(k);}catch{continue;}
    if(!Array.isArray(p)||p.length!==6||typeof p[3]!=="string"||!p[3])continue;
    const index=segmentKey(p[0],p[1],p[2],p[4],p[5]);
    if(!priorClubs.has(index))priorClubs.set(index,new Set());
    priorClubs.get(index).add(p[3]);
  }
  // An explicit provider ambiguity is not player history. Suppress only
  // the same exact athlete for one short interval; other athletes may use
  // the already-allocated lookup. Never renew the interval on a cache hit.
  const failureRows=entries.find(([id])=>id==="lookup-failures")?.[1]?.items;
  const failures=new Map((Array.isArray(failureRows)?failureRows:[]).filter(e=>
    Array.isArray(e)&&typeof e[0]==="string"&&Number.isFinite(e[1])&&e[1]<=now&&now-e[1]<1800000));
  // Short exact logs may use an otherwise unused targeted history slot.
  // Remember actual retries independently of the original sample timestamp.
  const retryRows=entries.find(([id])=>id==="short-retries")?.[1]?.items;
  const retries=new Map((Array.isArray(retryRows)?retryRows:[]).filter(e=>
    Array.isArray(e)&&typeof e[0]==="string"&&Number.isFinite(e[1])&&e[1]<=now&&now-e[1]<1800000));

  // A valid but empty response is not six hours of player evidence. Retry
  // only in an already-budgeted slot after 30 minutes; nonempty logs retain
  // their original six-hour TTL and never acquire a renewed timestamp.
  // Apply the same nonempty-first rule while canonicalizing old numeric and
  // string event/player IDs, not only when sharing logs across events.
  const preferred=(next,old,expectedId)=>{
    if(!old)return true;
    const nonempty=Number(!!next.log.games.length)-Number(!!old.log.games.length);
    if(nonempty)return nonempty>0;
    // An exact athlete log is strictly better identity evidence than a
    // name-only log. Do not let a newer name-only response shadow an exact
    // nonempty sample, including when canonicalizing numeric/string IDs.
    if(next.log.games.length && expectedId!=null && String(expectedId)) {
      const matches=log=>log.player_id!=null && String(log.player_id)===String(expectedId);
      const exact=Number(matches(next.log))-Number(matches(old.log));
      if(exact)return exact>0;
    }
    return next.time>old.time;
  };
  const saved=new Map(),expiredExact=new Set(),exactCopies=new Map(),exactItems=new Map();
  for(const [id,v] of entries) {
    if(id==="rolling" || id==="lookup-failures" || id==="short-retries" || !Number.isFinite(v.time)||v.time>now||!Array.isArray(v.log?.games))continue;
    let parts;
    try{parts=JSON.parse(id);}catch{continue;}
    if(!Array.isArray(parts)||parts.length!==4)continue;
    const canonical=JSON.stringify([parts[0],String(parts[1]??""),String(parts[2]??""),parts[3]]);
    if(!validLog(v.log,{sport:parts[0],line:{player:parts[3],playerId:parts[2]}}))continue;
    if(now-v.time>=(v.log.games.length?6*3600000:1800000)) {
      const same=playerKey(parts[0],parts[2],parts[3]);
      if(v.log.games.length&&same&&same===verifiedKey(v.log))expiredExact.add(same);
      continue;
    }
    const athlete=playerKey(parts[0],parts[2],parts[3]);
    if(athlete&&v.log.games.length&&athlete===verifiedKey(v.log)){
      if(!exactCopies.has(athlete))exactCopies.set(athlete,[]);
      exactCopies.get(athlete).push(v.log);
      if(!exactItems.has(athlete))exactItems.set(athlete,[]);
      exactItems.get(athlete).push({canonical,item:v});
    }
    if(preferred(v,saved.get(canonical),parts[2]))saved.set(canonical,v);
  }
  const players=new Map();
  // Share a fresh game log across events only when the provider confirmed the
  // exact sport, player ID and normalized name. Never renew its original TTL.
  for(const [id,item] of saved) {
    let parts;
    try{parts=JSON.parse(id);}catch{continue;}
    if(!Array.isArray(parts)||parts.length!==4)continue;
    const k=playerKey(parts[0],parts[2],parts[3]);
    if(k&&k===verifiedKey(item.log)&&preferred(item,players.get(k)))players.set(k,item);
  }
  // Each athlete may have many markets and sides. Cache the pairwise
  // comparison for this scan instead of repeatedly serializing game rows.
  const tailChecks=new WeakMap();
  const olderTail=(older,newer)=>{
    if(!(older.time<newer.time))return false;
    if(!tailChecks.has(older))tailChecks.set(older,new WeakMap());
    const checked=tailChecks.get(older);
    if(!checked.has(newer))checked.set(newer,unchangedOlderTail(older,newer));
    return checked.get(newer);
  };
  // Compare against all newer exact copies, not just one pair in map
  // iteration order. An intermediate copy may contain a genuinely newer
  // appearance that a later short response omitted. Preserve the tail only
  // when every intervening copy is itself an unchanged, shorter prefix.
  for(const [athlete,items] of exactItems){
    const newest=players.get(athlete);
    if(!newest)continue;
    const alternatives=items.filter(({item})=>olderTail(item,newest)&&
      items.every(({item:other})=>other.time<item.time||other===item||
        other.time===item.time&&JSON.stringify(other.log.games)===JSON.stringify(item.log.games)||
        olderTail(item,other)));
    alternatives.sort((a,b)=>b.item.log.games.length-a.item.log.games.length||b.item.time-a.item.time||
      a.canonical.localeCompare(b.canonical));
    const chosen=alternatives[0];
    if(chosen){
      players.set(athlete,chosen.item);
      // Canonical duplicate keys may already have discarded the original
      // longer sample. Restore the exact item, never its newer clock.
      saved.set(chosen.canonical,chosen.item);
    }
  }
  let historyWithdrawn=false;
  const withdrawHistory=athlete=>{
    for(const [key] of saved) {
      const p=JSON.parse(key);
      if(playerKey(p[0],p[2],p[3])===athlete)saved.delete(key);
    }
    players.delete(athlete);
    for(const [key] of samples) {
      let p;try{p=JSON.parse(key);}catch{continue;}
      if(Array.isArray(p)&&playerKey(p[0],p[1],p[2])===athlete)samples.delete(key);
    }
    historyWithdrawn=true;
  };
  const cached=c=>{
    const item=saved.get(identity(c));
    const shared=players.get(lookupKey(c));
    if(item&&validLog(item.log,c))return shared&&(preferred(shared,item,c.line.playerId)||olderTail(shared,item))?shared:item;
    return shared;
  };
  const pool=candidates.filter(c=>Date.parse(c.line.eventStart)>now && day.format(Date.parse(c.line.eventStart))===day.format(now) && c.price.until>now && c.price.spread<=.1 &&
    !["availability_hold","player_id_conflict","ambiguous_player"].includes(c.availability.reason));
  // A disagreement can appear only after deriving a different market
  // (e.g. direct NHL assists versus points minus goals). Compare exact
  // copies across the athlete's distinct current markets, not only the
  // first candidate in priority order. The same check covers short retries.
  const siblingLines=new Map();
  for(const c of pool) {
    const k=lookupKey(c),l=c.line;
    if(!k)continue;
    if(!siblingLines.has(k))siblingLines.set(k,new Map());
    siblingLines.get(k).set(JSON.stringify([l.market,l.period,!!l.expanded,l.sides?.[0]?.tier,String(l.eventId),l.eventStart,c.availability.club]),c);
  }
  const conflictingCopies=(logs,k,line,sport)=>[...(siblingLines.get(k)?.values()??[{line}])]
    .some(c=>contradictoryFinals(logs,c.line,sport,now));
  // An incomplete optional response may improve one market while removing
  // valid observations for another. Retain the original exact sample and
  // its age unless the replacement preserves every current sibling window.
  const siblingChange=(log,k)=>{
    let loss=false,gain=false;
    for(const c of siblingLines.get(k)?.values()??[]){
      if(!c.line.sides?.[0])continue;
      const prior=cached(c);
      if(!prior||verifiedKey(prior.log)!==k)continue;
      const old=historyCheck(c.line,prior.log,c.sport,now,c.availability.club);
      const next=historyCheck(c.line,log,c.sport,now,c.availability.club);
      if((next.games??0)<(old.games??0)||(next.consecutiveGames??0)<(old.consecutiveGames??0)||
        (old.rates??[]).some(w=>!(next.rates??[]).some(v=>v.n===w.n)))loss=true;
      // The existing player-level retry can be materially better for
      // another comparable Standard market even when the initiating
      // market's sample does not change. Do not promote incompatible or
      // conflicting research or accept a gain at another market's expense.
      if(comparable(c)&&c.line.sides[0].tier==="standard"&&
        !["conflicting_history","history_unavailable","player_id_conflict"].includes(next.reason)&&
        ((next.games??0)>(old.games??0)||(next.consecutiveGames??0)>(old.consecutiveGames??0)||
         (next.rates??[]).some(w=>!(old.rates??[]).some(v=>v.n===w.n))))gain=true;
    }
    return {loss,gain};
  };
  // Spend scarce lookups on comparable standard lines first. A single
  // player log is still applied to every eligible market for that player.
  const comparable=c=>c.offer.books>=2 && !c.line.expanded && c.line.id &&
    !c.offer.blockers?.includes("books_disagree");
  // Below the verification threshold, prefer the exact athlete whose one
  // log can help the most distinct two-book Standard research sides. The
  // primary clearance/verification-ready priority and sport rotation remain
  // unchanged; duplicate rows and already-cached players add no benefit.
  const coverage=new Map();
  for(const c of pool) {
    const k=lookupKey(c),l=c.line;
    if(!k||!l.eventId||!comparable(c)||l.sides[0].tier!=="standard"||cached(c))continue;
    if(!coverage.has(k))coverage.set(k,new Set());
    coverage.get(k).add(JSON.stringify([String(l.eventId),Date.parse(l.eventStart),l.market,l.period,l.line,l.sides[0].side]));
  }
  const breadth=c=>coverage.get(lookupKey(c))?.size??0;
  const researchOnly=c=>comparable(c)&&!(c.availability.until>now)&&c.price.score<.60;
  const eligible=pool.sort((a,b)=>Number(!!comparable(b))-Number(!!comparable(a))||
    Math.floor(priority(b,now))-Math.floor(priority(a,now))||
    (researchOnly(a)&&researchOnly(b)?breadth(b)-breadth(a):0)||priority(b,now)-priority(a,now));
  // Unfavored and push-possible sides can use exact cached player logs
  // for research but never compete for an existing provider lookup.
  const canLookup=c=>c.price.score>.5 && c.line.line%1===.5;
  const lookupEligible=eligible.filter(canLookup);
  const cacheOnly=eligible.filter(c=>!canLookup(c));
  // Give each sport one turn before a second player in any sport.
  const sports=[...new Set(lookupEligible.map(c=>c.sport))];
  const offset=Math.floor(now/1800000)%Math.max(1,sports.length);
  // Finish evidence for every verification-ready player first, not just
  // the first one. Remaining slots rotate sports as before. Cache hits
  // consume no slots, and the caller's original limit is unchanged.
  const cooling=c=>!cached(c)&&failures.has(lookupKey(c));
  const ready=lookupEligible.filter(c=>comparable(c) && c.availability.until>now && c.price.score>=.60 &&
    !cached(c)&&!cooling(c));
  const readyPlayers=new Set(ready.map(c=>lookupKey(c)??identity(c)));
  const leading=[...sports.slice(offset),...sports.slice(0,offset)].map(s=>
    lookupEligible.find(c=>c.sport===s&&!cached(c)&&!cooling(c)&&!readyPlayers.has(lookupKey(c)??identity(c)))).filter(Boolean);
  leading.sort((a,b)=>Number(!!comparable(b))-Number(!!comparable(a)));
  leading.unshift(...ready);
  const front=new Set(leading);
  const seen=new Set(),checkedCopies=new Set();
  const rejected=new Map(),processed=new Map();
  // When a provider explicitly disputes the athlete or an exact final,
  // remove the retained evidence and undo markets already assessed in
  // this scan. Blocking only the retrying market leaves its siblings
  // eligible and lets a later cache-only scan resurrect disputed history.
  const rejectAthlete=(shared,reason)=>{
    withdrawHistory(shared);
    for(const {offer:previous,original,assessed:counted} of processed.get(shared)??[]) {
      for(const k of Object.keys(previous))delete previous[k];
      Object.assign(previous,original);
      previous.blockers=[...new Set([...(previous.blockers??[]).filter(b=>b!=="history_unverified"),reason])];
      delete previous.score;delete previous.expiresAt;
      if(counted)assessed--;
    }
    processed.delete(shared);
    rejected.set(shared,reason);
  };
  const misses=new Map(),deferredHistory=new Map(),deferredSides=new Set();
  // Report aggregate same-refresh deferral reasons only. This is not a
  // historical log or player clearance, and exposes no player identities.
  const defer=(c,explicit)=>{
    const l=c.line,k=lookupKey(c);
    if(!k||!(explicit==="spread_exceeds_history_limit"?c.offer.books>=2&&!l.expanded&&l.id:comparable(c))||l.sides[0].tier!=="standard")return;
    const side=JSON.stringify([k,l.eventId,l.eventStart,l.market,l.period,l.line,l.sides[0].side]);
    if(deferredSides.has(side))return;
    deferredSides.add(side);
    const source=cacheReadFailed?"cache_read_failed":expiredExact.has(k)?"expired_log":"absent_log";
    const disposition=!canLookup(c)?"cache_only":calls>=limit?"slot_limit":"not_requested";
    const reason=explicit??source+"_"+disposition;
    deferredHistory.set(reason,(deferredHistory.get(reason)??0)+1);
  };
  let calls=0,reused=0,assessed=0;
  // A spread outside the eligibility limit may hide even available exact
  // cached history. Diagnose only an actual fresh matching log, not absence.
  for(const c of candidates) if(c.price.spread>.1&&c.price.until>now&&Date.parse(c.line.eventStart)>now &&
    day.format(Date.parse(c.line.eventStart))===day.format(now)&&
    !["availability_hold","player_id_conflict","ambiguous_player"].includes(c.availability.reason)){
    const item=cached(c),k=lookupKey(c);
    if(item&&k&&k===verifiedKey(item.log)&&item.log.games.length)defer(c,"spread_exceeds_history_limit");
  }
  const assess=(c,item)=>{
    const {offer,line,sport,price,availability}=c,shared=lookupKey(c);
    const history=historyCheck(line,item.log,sport,now,availability.club);
    // A player without lineup clearance can still have unambiguous
    // historical team evidence. Require every final to agree on one
    // matchup club. Never assign this club to availability or the model.
    let researchClub=availability.club;
    if(!researchClub && availability.reason==="availability_unverified" &&
       ["NBA","NFL"].includes(line.league) && line.team && line.opponent) {
      const clubs=new Set(item.log.games.filter(g=>g?.status==="final").map(g=>clubKey(line.league,g.team_abbr)));
      const [only]=clubs;
      if(only && clubs.size===1)
        researchClub=[line.team,line.opponent].find(team=>clubKey(line.league,team)===only);
    }
    if(!researchClub&&availability.reason==="availability_unverified"&&line.league==="NHL"){
      // The current odds parser may apply NBA aliases to team/opponent.
      // Use raw hockey matchup labels when supplied. A complete one-club
      // exact log can extend research windows only, not availability or
      // the current-sample model. A mixed/unknown club is not proof.
      const raw=Object.hasOwn(line,"homeName")||Object.hasOwn(line,"awayName");
      const pair=(raw?[line.homeName,line.awayName]:[line.team,line.opponent]).map(c=>clubKey("NHL",c));
      const clubs=new Set(item.log.games.filter(g=>g?.status==="final").map(g=>clubKey("NHL",g.team_abbr)));
      const [only]=clubs;
      if(pair.every(Boolean)&&pair[0]!==pair[1]&&clubs.size===1&&only&&pair.includes(only))
        researchClub=only;
    }
    const canExtend=!!history.rates&&history.games>=5;
    // Inspect exact newer evidence for withdrawals even when it does not
    // have enough games to extend the rolling research sample.
    // Even a mixed-club or incomplete-matchup log may carry exact
    // contradictory evidence about an existing historical segment. Audit
    // other prior clubs for withdrawal only; never seed or extend them
    // based on a guessed club or assign them to availability.
    if(shared&&shared===verifiedKey(item.log)){
      const segment=segmentKey(sport,line.playerId,normal(line.player),line.period,statFor({...line,sport}));
      for(const club of priorClubs.get(segment)??[])
        if(club!==clubKey(line.league,researchClub))
          rollingResearchWindows(samples,line,sport,item.log,club,now,false);
    }
    const extensions=rollingResearchWindows(samples,line,sport,item.log,researchClub,now,canExtend)??[];
    if(canExtend)for(const window of extensions)if(!history.rates.some(w=>w.n===window.n))history.rates.push(window);
    if(shared) {
      if(!processed.has(shared))processed.set(shared,[]);
      processed.get(shared).push({candidate:c,offer,original:{...offer},assessed:!!history.windows});
    }
    if(history.research) {
      Object.assign(offer,history.research);
      delete history.research;
    }
    offer.history=history;
    if(history.windows) assessed++;
    const evaluation=evaluate(line,price,availability,history,Date.now());
    if(evaluation.blockers.length){delete offer.score;delete offer.expiresAt;}
    Object.assign(offer,evaluation);
  };
  // A successful later retry must update earlier sibling offers before
  // publication, using the same original offer, gates and accepted log.
  // This neither schedules another lookup nor counts an offer twice.
  const reassess=(shared,item)=>{
    const previous=processed.get(shared);
    if(!previous?.length)return;
    processed.delete(shared);
    for(const {candidate,offer,original,assessed:counted} of previous){
      for(const k of Object.keys(offer))delete offer[k];
      Object.assign(offer,original);
      if(counted)assessed--;
      assess(candidate,item);
    }
  };
  // Run cache-only sides last so they can reuse logs fetched by the same
  // scheduled scan, including logs for another market on the same player.
  for(const c of [...leading,...lookupEligible.filter(c=>!front.has(c)),...cacheOnly]) {
    const {offer,line,sport,price,availability}=c;
    const id=identity(c);
    let item=cached(c);
    const shared=lookupKey(c),requestKey=id;
    // A provider can return many raw rows but very few usable finals for
    // this exact market (duplicates, DNP, missing stat, other club, etc.).
    // Evaluate the same history gate used below, rather than raw length.
    const retryCandidate=!!(retryShort&&item&&shared&&shared===verifiedKey(item.log)&&
      item.log.games.length>0&&now-item.time>=1800000&&calls<limit&&canLookup(c)&&
      comparable(c)&&line.sides[0].tier==="standard"&&Date.parse(line.eventStart)<=now+7200000&&
      (availability.until>now||price.score>=.55)&&!failures.has(shared)&&!retries.has(shared));
    const priorHistory=retryCandidate?historyCheck(line,item.log,sport,now,availability.club):null;
    const retrying=priorHistory?.reason==="insufficient_games"&&priorHistory.games<8||
      priorHistory?.reason==="incomplete_history_window";
    let retryBenefit;
    const benefit=log=>{
      if(retryBenefit)return retryBenefit;
      const next=historyCheck(line,log,sport,now,availability.club);
      const siblings=siblingChange(log,shared);
      return retryBenefit={loss:siblings.loss,gain:siblings.gain||
        (next.games??0)>priorHistory.games||
        priorHistory.reason==="incomplete_history_window"&&
        (next.consecutiveGames??0)>(priorHistory.consecutiveGames??0)};
    };
    const block=reason=>{
      offer.blockers=[...new Set([...(offer.blockers??[]).filter(b=>b!=="history_unverified"),reason])];
      delete offer.score;delete offer.expiresAt;
    };
    if(shared&&!checkedCopies.has(shared)){
      checkedCopies.add(shared);
      const copies=exactCopies.get(shared);
      if(copies?.length&&conflictingCopies(copies,shared,line,sport)){
        withdrawHistory(shared);
        rejected.set(shared,"conflicting_history");
        misses.set("conflicting_history",(misses.get("conflicting_history")??0)+1);
      }
    }
    if(rejected.has(shared??id)) {block(rejected.get(shared??id));continue;}
    if(!item&&shared&&failures.has(shared)){block("ambiguous_player");continue;}
    if((!item||retrying) && canLookup(c) && !seen.has(requestKey) && calls<limit) {
      // Game logs use the displayed name. Cross-check any returned ID rather
      // than assuming an odds-feed ID is a valid player path.
      const player=String(line.player).trim();
      if(!player || /[/\\]/.test(player)||/^\.+$/.test(player)) continue;
      seen.add(requestKey);
      calls++;
      if(retrying){retries.delete(shared);retries.set(shared,now);}
      let log;
      try{log=await lookup(sport+"/players/"+encodeURIComponent(player)+"/games?limit=30");}catch{}
      if(line.playerId && log?.player_id && String(log.player_id)!==String(line.playerId)){
        // Never cache a name lookup belonging to another player.
        misses.set("player_id_conflict",(misses.get("player_id_conflict")??0)+1);
        if(shared)rejectAthlete(shared,"player_id_conflict");
        else rejected.set(id,"player_id_conflict");
        block("player_id_conflict");
        continue;
      }
      if(!validLog(log,c)) {
        const reason=log?.failure??(log?"history_identity_mismatch":"history_unavailable");
        misses.set(reason,(misses.get(reason)??0)+1);
        // A transient optional refresh failure supplies no new evidence.
        // Re-evaluate the unexpired exact sample at its original age. Keep
        // identity conflicts, ambiguity and definitive errors fail-closed.
        const transient=log==null||/^provider_http_(408|429|5[0-9]{2})$/.test(reason);
        if(!retrying||!transient) {
          if(reason==="ambiguous_player"&&shared){failures.delete(shared);failures.set(shared,now);}
          if(shared&&["ambiguous_player","player_id_conflict","history_identity_mismatch"].includes(reason))
            rejectAthlete(shared,reason);
          else rejected.set(shared??id,reason);
          block(reason);
          continue;
        }
      } else if(shared && shared===verifiedKey(log) &&
        (conflictingCopies([log],shared,line,sport)||retrying&&
          [...saved.values()].some(v=>verifiedKey(v.log)===shared&&conflictingCopies([v.log,log],shared,line,sport)))) {
        // A single exact response can also contain conflicting final copies.
        // Withdraw the athlete and undo previously assessed sibling markets.
        rejectAthlete(shared,"conflicting_history");
        misses.set("conflicting_history",(misses.get("conflicting_history")??0)+1);
        block("conflicting_history");
        continue;
      } else if(retrying && shared===verifiedKey(log)&&
        benefit(log).gain&&benefit(log).loss) {
        misses.set("history_short_retry_sibling_loss",(misses.get("history_short_retry_sibling_loss")??0)+1);
      } else if(!retrying || shared===verifiedKey(log)&&
         benefit(log).gain) {
        item={time:now,log};
        saved.set(id,item);
        if(shared&&shared===verifiedKey(log)&&preferred(item,players.get(shared)))players.set(shared,item);
        if(retrying&&shared&&shared===verifiedKey(log))reassess(shared,item);
      } else {
        // No material improvement: preserve the previous exact sample and
        // its genuine source age. A short/anonymous result cannot renew it.
        misses.set("history_short_retry_no_gain",(misses.get("history_short_retry_no_gain")??0)+1);
      }
    }
    if(!item) {defer(c);continue;}
    // Cache-only research must use the exact provider athlete identity.
    // A name-only cached log is insufficient for adding an unfavored side.
    if(!canLookup(c) && (!shared || shared!==verifiedKey(item.log) || offer.books<2)){
      if(shared&&shared!==verifiedKey(item.log))defer(c,"cache_only_identity_unverified");
      continue;
    }
    if(!seen.has(requestKey)) reused++;
    assess(c,item);
  }
  // Cache-only reassessment can supply a rolling segment for a new market.
  // Persist it only if values changed, without renewing any log timestamp.
  const rollingChanged=samples.size!==initialSamples.size||[...samples].some(([k,v])=>
    JSON.stringify(v)!==JSON.stringify(initialSamples.get(k)));
  if(calls||rollingChanged||historyWithdrawn) {
    // Replacing an existing key does not move it to the end of a Map.
    // Evict by genuine fetch time so a just-repaired log survives overflow.
    const payload=[...saved].sort((a,b)=>a[1].time-b[1].time).slice(-72);
    if(samples.size) payload.push(["rolling",{samples:[...samples].slice(-256)}]);
    if(failures.size) payload.push(["lookup-failures",{items:[...failures].slice(-72)}]);
    if(retries.size) payload.push(["short-retries",{items:[...retries].slice(-72)}]);
    try {await kv.put(key,JSON.stringify(payload),{expirationTtl:samples.size?90*86400:21600});}
    catch {console.log("History cache unavailable");}
  }
  return {calls,reused,assessed,...(misses.size?{misses:Object.fromEntries(misses)}:{}),
    ...(deferredHistory.size?{deferredHistory:Object.fromEntries(deferredHistory)}:{})};
}
