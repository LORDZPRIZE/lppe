// Cache-only D1 archive. It does not fetch providers, change approval/ranking,
// or access private paid-entry tables. First exact observation wins.
import {zonedTime} from "./pregame-clock.js";
import {mappedStat} from "./propline-markets.js";
import {cachedFinal,validTrackedEvent,selectRetainedFinals} from "./settled-history.js";
import {normal,historyValue,statFor,clubKey,historyOpponent} from "./sport-checks.js";
import {propModelVersion} from "./prop-validation.js";
import {hockeyIdentity} from "./nhl-identity.js";
// Bound recovery to the same 30-day rolling forecast horizon; the D1 archive remains permanent.
export const paperRecoveryHorizon=30*86400000;
const probability=p=>Number.isFinite(p)&&p>0&&p<1;
const timestamp=x=>Number.isFinite(zonedTime(x));
const key=(o,model)=>JSON.stringify([o.sport,String(o.eventId),Date.parse(o.eventStart),String(o.playerId),o.market,o.period,o.tier,o.side,o.line,model]);
export function paperForecastRows(board,now){
  const events=new Set(), results=[],names=new Map(),conflicts=new Set();
  if(!Number.isSafeInteger(now))return results;
  for(const tier of ["standard","goblin","demon"]){
    const rows=board?.topTenByTier?.[tier]??(tier==="standard"?board?.topTen:[])??[];
    if(!Array.isArray(rows))continue;
    for(const [index,o] of rows.slice(0,10).entries()){
      if(!o||o.tier!==tier||!o.player||!o.playerId||!o.eventId||!o.league||!o.market||
        !/^[a-z0-9_]+$/.test(o.sport??"")||!/^[a-z0-9_-]+$/i.test(o.eventId)||
        o.period!=="Full game"||!mappedStat(o.sport,o.market)||!Number.isFinite(o.line)||
        !["MORE","LESS"].includes(o.side)||!timestamp(o.observedAt)||!timestamp(o.eventStart)||
        !(Date.parse(o.observedAt)<=now&&now-Date.parse(o.observedAt)<1800000&&now<Math.floor(Date.parse(o.eventStart)/1000)*1000&&o.quoteExpiry>now)||
        !probability(o.consensus?.probability)||!Number.isInteger(o.consensus?.n)||o.consensus.n<1)continue;
      const athlete=JSON.stringify([o.sport,String(o.eventId),Date.parse(o.eventStart),String(o.playerId)]);
      const name=normal(o.player);
      if(!name)continue;
      if(names.has(athlete)&&names.get(athlete)!==name)conflicts.add(athlete);
      names.set(athlete,name);
      const id=key(o,propModelVersion);if(events.has(id))continue;events.add(id);
      const quotes=(Array.isArray(o.quotes)?o.quotes:[]).filter(q=>q&&typeof q.book==="string"&&probability(q.more)&&
        timestamp(q.at)&&Date.parse(q.at)<=now&&now-Date.parse(q.at)<1800000).map(q=>({book:q.book,more:q.more,over:q.over??null,under:q.under??null,at:q.at}));
      results.push({athlete,values:[id,o.sport,o.league,String(o.eventId),new Date(o.eventStart).toISOString(),String(o.playerId),o.player,o.market,o.period,tier,
        o.side,o.line,new Date(o.observedAt).toISOString(),now,propModelVersion,o.consensus.probability,o.consensus.n,Number(o.verified===true&&!o.blockers?.length&&[o.expiresAt,o.confirmedUntil].every(t=>t==null||t>now)),index+1,
        JSON.stringify(quotes)]});
    }
  }
  return results.filter(r=>!conflicts.has(r.athlete)).map(r=>r.values);
}
const forecastColumns="prediction_key,sport,league,event_id,event_start,player_id,player,market,period,tier,side,line,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json";
// D1 limits SQL to 100 bound parameters. Use four 20-column rows per
// statement and twenty five-column settlement rows per statement.
function chunks(values,size){return Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));}
const values=(rows,width)=>rows.map(()=>`(${Array(width).fill("?").join(",")})`).join(",");
export async function archivePaperForecasts(db,board,now,receipt=null){
  if(!db&&!receipt)return 0;
  const rows=paperForecastRows(board,now);
  const cohorts=new Map(), byForecast=new Map();
  if(receipt){
    receipt.supported=rows.length;
    for(const [id,sport,,,,,,market,period,tier] of rows){
      const groupKey=JSON.stringify([sport,market,period,tier]);
      if(!cohorts.has(groupKey))cohorts.set(groupKey,{sport,market,period,tier,eligible:0,retained:null,inserted:null});
      const cohort=cohorts.get(groupKey);
      cohort.eligible++;
      byForecast.set(id,cohort);
    }
    receipt.cohorts=[...cohorts.values()];
  }
  if(!db||!rows.length)return 0;
  const groups=chunks(rows,4);
  // The original batch remains atomic. RETURNING identifies new rows in the
  // existing writes, while each exact-key conflict confirms an immutable repeat.
  const returning=receipt?" RETURNING prediction_key":"";
  const results=await db.batch(groups.map(group=>db.prepare("INSERT INTO pp_paper_forecasts("+forecastColumns+") VALUES "+values(group,20)+" ON CONFLICT(prediction_key) DO NOTHING"+returning).bind(...group.flat())));
  if(!Array.isArray(results)||results.length!==groups.length)throw new Error("Incomplete paper forecast archive receipt");
  const insertedIds=new Set();
  let inserted=0;
  for(const [index,result] of results.entries()){
    const changes=result?.meta?.changes;
    if(result?.success===false||!Number.isSafeInteger(changes)||changes<0||changes>groups[index].length)
      throw new Error("Invalid paper forecast archive receipt");
    inserted+=changes;
    if(!receipt)continue;
    if(!Array.isArray(result.results)||result.results.length!==changes)
      throw new Error("Missing inserted paper forecast keys");
    const eligible=new Set(groups[index].map(row=>row[0]));
    for(const row of result.results){
      const id=row?.prediction_key;
      if(!eligible.has(id)||insertedIds.has(id))throw new Error("Unexpected inserted paper forecast key");
      insertedIds.add(id);
    }
  }
  if(receipt){
    for(const cohort of cohorts.values()){
      cohort.retained=cohort.eligible;
      cohort.inserted=0;
    }
    for(const id of insertedIds)byForecast.get(id).inserted++;
  }
  return inserted;
}
export const archiveRetainedPaperSettlements=(db,box,now,settle)=>archivePaperSettlements(db,box,now,settle,true,null,true);
export async function archivePaperSettlements(db,box,now,settle,pendingOnly=false,diagnostic=null,retained=false){
  if(!db||!box||!["final","cancelled","canceled"].includes(box.status)||!box.sport_key||!box.id||
     !timestamp(box.commence_time)||!(Date.parse(box.commence_time)<now))return 0;
  if(retained&&(box.status!=="final"||!Array.isArray(box.stats)))return 0;
  // This only reuses the exact already-returned box, never calls a provider.
  const event=[box.sport_key,String(box.id),new Date(box.commence_time).toISOString()];
  // Retained final replays can skip athletes absent from the final and scan
  // past incomplete markets. Interleave athlete/market cohorts on retained
  // scans only; keep the existing row and write limits per event.
  const playerIds=Array.isArray(box.stats)?[...new Set(box.stats.filter(s=>s?.player_id!=null).map(s=>String(s.player_id)))]:[];
  // Live finals must also reach later usable stats and corrections.
  // Skip bulky quote payloads and bound the scan independently of writes.
  const base="SELECT prediction_key,sport,league,event_id,event_start,player_id,player,market,period,side,line,captured_at,result,actual,reason,graded_at FROM pp_paper_latest_results WHERE sport=? AND event_id=? AND event_start=?";
  const {results=[]}=pendingOnly&&box.status==="final"
    ?await db.prepare(base+" AND result IS NULL AND player_id IN (SELECT value FROM json_each(?))"+
      (retained?" AND period='Full game' ORDER BY ROW_NUMBER() OVER (PARTITION BY player_id,player,market ORDER BY captured_at,prediction_key),captured_at,prediction_key LIMIT 5000":
        " ORDER BY captured_at,prediction_key LIMIT 5000"))
      .bind(...event,JSON.stringify(playerIds)).all()
    :box.status==="final"&&playerIds.length
      // A final can contain only some athletes. Missing-athlete forecasts
      // cannot settle from it and must not fill the bounded scan ahead of
      // exact pending forecasts or corrections for athletes it does contain.
      ?await db.prepare(base+" ORDER BY (player_id IN (SELECT value FROM json_each(?))) DESC,(result IS NULL) DESC,captured_at,prediction_key LIMIT 1024")
        .bind(...event,JSON.stringify(playerIds)).all()
      :await db.prepare(base+" ORDER BY (result IS NULL) DESC,captured_at,prediction_key LIMIT 1024").bind(...event).all();
  const blocked=new Set();
  let revision;
  if(retained&&results.length){
    const ids=[...new Set(results.map(r=>r.player_id))];
    const peerQuery=base+" AND result IS NOT NULL AND period='Full game' AND player_id IN (SELECT value FROM json_each(?)) LIMIT 5001";
    const {results:peers=[]}=await db.prepare(`WITH peers AS (${peerQuery}),
      snapshot AS (SELECT COALESCE(MAX(rowid),0) AS revision FROM pp_paper_settlements)
      SELECT peers.*,snapshot.revision FROM snapshot LEFT JOIN peers ON TRUE`)
      .bind(...event,JSON.stringify(ids)).all();
    revision=peers[0]?.revision;
    if(peers.length>5000||!Number.isSafeInteger(revision))return 0;
    const labels=new Map(box.stats.filter(s=>s?.player_id!=null).map(s=>[String(s.player_id),normal(s.player_name)]));
    for(const peer of peers){
      if(peer.player_id==null)continue;
      if(retainedFinalPeerConflict(peer,box,now,settle,labels))blocked.add(peer.player_id);
    }
  }
  const writes=[];
  if(diagnostic)Object.assign(diagnostic,{pending:0,missingPlayer:0,incomplete:0});
  for(const r of results){
    if(pendingOnly&&r.result!=null||retained&&(r.period!=="Full game"||blocked.has(r.player_id)))continue;
    const row=settlementCandidate(r);
    settle(row,box,now);
    if(diagnostic&&r.result==null){
      diagnostic.pending++;
      if(row.result==="pending"){
        const found=Array.isArray(box.stats)&&box.stats.some(s=>s?.player_id!=null&&String(s.player_id)===String(row.playerId));
        if(found)diagnostic.incomplete++;
        else diagnostic.missingPlayer++;
      }
    }
    if(!["win","loss","push","void"].includes(row.result)||row.gradedAt!==now)continue;
    const actual=Number.isFinite(row.actual)?row.actual:null,reason=row.reason??null;
    if(r.result===row.result&&r.actual===actual&&r.reason===reason)continue;
    if(r.graded_at!=null&&r.graded_at>=now)continue;
    writes.push([r.prediction_key,now,actual,row.result,reason]);
    if(writes.length>=120)break;
  }
  // Bound each batch, and avoid starving the production tracker if a game has many editions.
  if(!writes.length)return 0;
  return retained?writePendingPeerSettlements(db,writes,revision):writeSettlements(db,writes,pendingOnly);
}
function settlementCandidate(r){
  return {sport:r.sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,playerId:r.player_id,player:r.player,
    market:r.market,period:r.period,side:r.side,line:r.line,capturedAt:r.captured_at,result:"pending"};
}
// Compare an immutable settled sibling with the exact retained final. The
// reporting path uses this same veto within its existing model cohort;
// the writer independently checks all archived peers and the revision cursor.
export function retainedFinalPeerConflict(peer,box,now,settle,labels){
  const row=settlementCandidate(peer);
  const identity=row.sport==="hockey_nhl"?hockeyIdentity(row,box.stats):labels.get(String(row.playerId))===normal(row.player);
  if(!identity||peer.result==="void")return true;
  settle(row,box,now);
  return row.gradedAt===now&&row.result!=="pending"&&
    (row.result!==peer.result||(row.actual??null)!==peer.actual);
}
// A zero-change receipt may be a legitimate conflict or concurrent grade,
// but an absent, failed or impossible receipt is not evidence of a write.
function settlementReceipt(results,limits){
  if(!Array.isArray(results)||results.length!==limits.length)
    throw new Error("Incomplete paper settlement receipt");
  return results.reduce((sum,result,index)=>{
    const changes=result?.meta?.changes;
    if(result?.success===false||!Number.isSafeInteger(changes)||changes<0||changes>limits[index])
      throw new Error("Invalid paper settlement receipt");
    return sum+changes;
  },0);
}
async function writeSettlements(db,writes,pendingOnly=false){
  if(!writes.length)return 0;
  const columns="prediction_key,graded_at,actual,result,reason";
  const target="INSERT INTO pp_paper_settlements("+columns+") ";
  const conflict=" ON CONFLICT(prediction_key,graded_at) DO NOTHING";
  const groups=chunks(writes,20);
  const batches=groups.map(group=>{
    const placeholders=values(group,5);
    // A second live poll may commit between the read and this batch.
    // Compare only the latest revision so a later correction can revert
    // to an older value. IS also compares NULL actuals and reasons safely.
    const guard=pendingOnly
      ? "NOT EXISTS (SELECT 1 FROM pp_paper_settlements s WHERE s.prediction_key=incoming.prediction_key)"
      : `(SELECT s.graded_at>=incoming.graded_at OR
          (s.result=incoming.result AND s.actual IS incoming.actual AND s.reason IS incoming.reason)
          FROM pp_paper_settlements s WHERE s.prediction_key=incoming.prediction_key
          ORDER BY s.graded_at DESC LIMIT 1) IS NOT TRUE`;
    const sql="WITH incoming("+columns+") AS (VALUES "+placeholders+") "+target+
      "SELECT "+columns+" FROM incoming WHERE "+guard+conflict;
    return db.prepare(sql).bind(...group.flat());
  });
  return settlementReceipt(await db.batch(batches),groups.map(group=>group.length));
}

// Reuse the existing six-hour player-game cache, not an additional API call.
// A final log can fill an absent player in a partial event box. Never replace
// an earlier grade, infer a DNP, combine different snapshots, or resolve an
// existing player's contradictory box with a less detailed source.
const eventKey=(sport,id,start)=>JSON.stringify([sport,String(id),start]);
const playerKey=(event,id)=>JSON.stringify([event,String(id)]);
async function checkCachedLogPeers(db,keys,logs){
  // Read the revision cursor in the same SQL snapshot as peer grades, even
  // when none of these athletes already have a grade. Settlements append.
  const {results=[]}=await db.prepare(`WITH peers AS (
    SELECT DISTINCT f.sport,f.league,f.event_id,f.event_start,f.player_id,
      f.player,f.market,f.period,f.actual,f.result FROM json_each(?) AS c
    CROSS JOIN pp_paper_latest_results f
      ON f.sport=json_extract(c.value,'$[0]') AND f.event_id=json_extract(c.value,'$[1]')
      AND f.event_start=json_extract(c.value,'$[2]') AND f.player_id=json_extract(c.value,'$[3]')
    WHERE f.period='Full game' AND f.result IS NOT NULL LIMIT 5001
  ), snapshot AS (
    SELECT COALESCE(MAX(rowid),0) AS revision FROM pp_paper_settlements
  ) SELECT peers.*,snapshot.revision FROM snapshot LEFT JOIN peers ON TRUE`).bind(JSON.stringify(keys)).all();
  if(results.length>5000||!Number.isSafeInteger(results[0]?.revision))return;
  for(const r of results){
    const k=playerKey(eventKey(r.sport,r.event_id,Date.parse(r.event_start)),r.player_id),item=logs.get(k);
    if(!item)continue;
    const current=historyValue(item.g,{sport:r.sport,league:r.league,market:r.market,period:r.period,
      playerId:r.player_id,expanded:true},r.sport);
    if(normal(r.player)!==normal(item.log.player_name)||r.result==="void"||
      Number.isFinite(current)&&(!Number.isFinite(r.actual)||current!==r.actual))logs.set(k,null);
  }
  return results[0].revision;
}
async function writePendingPeerSettlements(db,writes,revision){
  if(!writes.length)return 0;
  // Materialize decisions before inserting any row from this replay. Reject
  // an athlete whose archive changed between the peer read and this write.
  const sql=`WITH approved AS MATERIALIZED (
    SELECT f.prediction_key,json_extract(c.value,'$[1]') AS graded_at,
      json_extract(c.value,'$[2]') AS actual,json_extract(c.value,'$[3]') AS result,
      json_extract(c.value,'$[4]') AS reason
    FROM json_each(?) c CROSS JOIN pp_paper_forecasts f ON f.prediction_key=json_extract(c.value,'$[0]')
    WHERE NOT EXISTS (SELECT 1 FROM pp_paper_settlements s WHERE s.prediction_key=f.prediction_key)
      AND NOT EXISTS (
        SELECT 1 FROM pp_paper_forecasts peer JOIN pp_paper_settlements s ON s.prediction_key=peer.prediction_key
        WHERE peer.sport=f.sport AND peer.event_id=f.event_id AND peer.event_start=f.event_start
          AND peer.player_id=f.player_id AND peer.period=f.period AND s.rowid>?
      )
  ) INSERT INTO pp_paper_settlements(prediction_key,graded_at,actual,result,reason)
    SELECT prediction_key,graded_at,actual,result,reason FROM approved
    WHERE TRUE ON CONFLICT(prediction_key,graded_at) DO NOTHING`;
  return settlementReceipt(await db.batch([db.prepare(sql).bind(JSON.stringify(writes),revision)]),[writes.length]);
}
async function confirmedCachedLogWrites(db,writes){
  const {results=[]}=await db.prepare(`SELECT r.prediction_key
    FROM json_each(?) c CROSS JOIN pp_paper_latest_results r
      ON r.prediction_key=json_extract(c.value,'$[0]')
    WHERE r.graded_at=json_extract(c.value,'$[1]') AND r.actual=json_extract(c.value,'$[2]')
      AND r.result=json_extract(c.value,'$[3]') AND r.reason='cached_final_game_log'`).bind(JSON.stringify(writes)).all();
  return new Set(results.map(r=>r.prediction_key));
}
// Every market credited from an already-retrieved game log must pass both
// the original log arithmetic and exact box settlement. A synthetic box
// omits malformed stats; it must not turn a disputed direct value into an
// apparently absent value for a different rolling or paired market.
export function settleCachedLog(row,box,now,game,retained,settle){
  if(row.result!=="pending"||!row.playerId||row.period!=="Full game"||!game?.stats)return false;
  const stat=statFor(row);
  if(retained?.has(stat))return false;
  const split=row.sport==="basketball_nba"&&row.league==="NBA"&&
    ["Offensive rebounds","Defensive rebounds"].includes(row.market);
  if(split&&Object.hasOwn(game.stats,stat)&&!Number.isFinite(game.stats[stat]))return false;
  const value=historyValue(game,split?{...row,expanded:true}:row,row.sport);
  if(!Number.isFinite(value))return false;
  const next={...row};
  delete next.actual;delete next.reason;delete next.gradedAt;
  settle(next,box,now);
  if(!["win","loss","push"].includes(next.result)||next.actual!==value||next.gradedAt!==now)return false;
  row.actual=next.actual;row.result=next.result;row.gradedAt=next.gradedAt;
  delete row.reason;
  return true;
}
export async function recoverFromGameLogs(db,kv,retained,now,settle,trackerRows=[]){
  const empty={saved:0,updates:[]};
  if((!db&&!trackerRows.length)||!kv||!Number.isSafeInteger(now))return empty;
  const cache=await kv.get("free-history/v1","json");
  if(!Array.isArray(cache))return empty;
  const logs=new Map(),events=new Set(),byEvent=new Map(),byStart=new Map(),metadataByPlayer=new Map();
  const record=(index,identity,key)=>{
    if(!index.has(identity))index.set(identity,new Set());
    index.get(identity).add(key);
  };
  const singleGame=new Set(["basketball_nba","hockey_nhl","football_nfl"]);
  // history-cache appends up to three metadata rows after 72 logs.
  // Keep the read bounded but count only athlete entries against the cap.
  const metadata=new Set(["rolling","lookup-failures","short-retries"]);
  const entries=cache.slice(-(72+metadata.size)).filter(e=>!metadata.has(e?.[0])).slice(-72);
  for(const entry of entries){
    if(!Array.isArray(entry)||typeof entry[0]!=="string")continue;
    let id;
    try{id=JSON.parse(entry[0]);}catch{continue;}
    const item=entry[1],log=item?.log;
    if(log?.failure||!Array.isArray(id)||id.length!==4||!id[2]||!normal(id[3])||
       !Number.isFinite(item?.time)||item.time>now||now-item.time>=6*3600000||
       !Array.isArray(log?.games)||log.games.length>30||log.sport_key!==id[0]||
       String(log.player_id)!==String(id[2])||normal(log.player_name)!==id[3])continue;
    for(const g of log.games){
      if(!g||!g.event_id||!timestamp(g.commence_time)||!/(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)||g.status!=="final"||
         !["regular","postseason","play_in"].includes(g.season_type))continue;
      const start=Date.parse(g.commence_time);
      if(!(start<item.time&&now-start>5*3600000&&now-start<=paperRecoveryHorizon))continue;
      const event=eventKey(log.sport_key,g.event_id,start),k=playerKey(event,log.player_id);
      // One exact athlete cannot establish two final appearances for the
      // same provider event ID at different times; in these team sports
      // two different played event IDs at one start are also ambiguous.
      // Index the source declarations before filtering usable statistics.
      const athlete=[log.sport_key,String(log.player_id)];
      record(byEvent,JSON.stringify([...athlete,String(g.event_id)]),k);
      if(singleGame.has(log.sport_key)&&g.did_not_play!==true&&g.played!==false&&
         (g.played===true||Object.values(g.stats??{}).some(Number.isFinite)))
        record(byStart,JSON.stringify([...athlete,start]),k);
      // An exact athlete/event with incompatible club or venue declarations
      // is not an independently verified final, even when its numeric stat
      // happens to agree. Compare explicit metadata before filtering stats.
      const league=({basketball_nba:"NBA",hockey_nhl:"NHL",football_nfl:"NFL"})[log.sport_key]??log.sport_key;
      const prior=metadataByPlayer.get(k)??{},club=clubKey(league,g.team_abbr);
      const home=typeof g.is_home==="boolean"?g.is_home:undefined,opponent=historyOpponent(league,g);
      if(prior.club&&club&&prior.club!==club||prior.opponent&&opponent&&prior.opponent!==opponent||prior.home!==undefined&&home!==undefined&&prior.home!==home)logs.set(k,null);
      metadataByPlayer.set(k,{club:prior.club||club,home:prior.home??home,opponent:prior.opponent||opponent});
      // Do not let an otherwise usable line override conflicting participation
      // in another copy of the same final, even if the DNP has no stats.
      if(g.did_not_play===true||g.played===false){logs.set(k,null);continue;}
      if(!g.stats||typeof g.stats!=="object"||Array.isArray(g.stats))continue;
      const signature=JSON.stringify([normal(log.player_name),Object.entries(g.stats).sort(([a],[b])=>a.localeCompare(b))]);
      const old=logs.get(k);
      if(old===null||old&&old.signature!==signature){logs.set(k,null);continue;}
      if(!old||old.time<item.time)logs.set(k,{event,start,log,g,signature,time:item.time});
      events.add(event);
    }
  }
  // This is an observation-level veto, not a new grade or a correction.
  // Keep other appearances and teammates eligible for the same recovery.
  for(const index of [byEvent,byStart])for(const keys of index.values())
    if(keys.size>1)for(const k of keys)logs.set(k,null);
  if(!logs.size)return empty;
  // A retained box can have the right player but lack this market. Only a
  // newer single log that agrees with every retained stat is eligible.
  // Use the partial box as a veto only, never as a source of extra values.
  const selected=selectRetainedFinals(retained,now);
  for(const [k,item] of logs)if(item&&selected.conflicts.has(item.event))logs.set(k,null);
  // Preserve the prior athlete-level veto from malformed legacy tuples.
  for(const box of [...selected.games,...(retained??[]).filter(g=>!selected.recognized.has(g))]){
    if(!events.has(box?.key)||!Array.isArray(box.values))continue;
    let valid=false;
    try {valid=!!cachedFinal(box,now);} catch { /* malformed retained tuple */ }
    // Explicit conflict evidence remains a veto even if an unrelated tuple
    // makes the retained result unusable. Require the exact event envelope.
    if(box.key===eventKey(box.sport,box.eventId,box.start)&&Number.isSafeInteger(box.start)&&
       box.start<box.observed&&box.observed<=now&&Array.isArray(box.blockedPlayers))
      for(const id of box.blockedPlayers)logs.set(playerKey(box.key,id),null);
    for(const tuple of box.values){
      if(!Array.isArray(tuple))continue;
      const [id,name,stat,value]=tuple,k=playerKey(box.key,id),item=logs.get(k);
      if(!item)continue;
      if(!valid||!(item.time>box.observed)||normal(name)!==normal(item.log.player_name)||
         item.g.stats[stat]!==value||item.retained?.has(stat)){
        logs.set(k,null);
        continue;
      }
      (item.retained??=new Set()).add(stat);
    }
  }
  // Restrict the bounded query to exact player/event tuples we can actually
  // attempt. An arbitrarily large older backlog cannot hide a usable cache
  // entry. JSON binding avoids interpolating IDs or exceeding D1's parameter
  // limit; the event index keeps the query scoped to candidate games.
  const candidates=[...logs.values()].filter(item=>item&&Object.entries(item.g.stats)
    .some(([stat,v])=>Number.isFinite(v)&&!item.retained?.has(stat))).map(item=>[
    item.log.sport_key,String(item.g.event_id),new Date(item.start).toISOString(),String(item.log.player_id)]);
  if(!candidates.length)return empty;
  const {results=[]}=db?await db.prepare(`SELECT f.prediction_key,f.sport,f.league,f.event_id,f.event_start,
      f.player_id,f.player,f.market,f.period,f.side,f.line,f.captured_at FROM json_each(?) AS c
    CROSS JOIN pp_paper_latest_results f
    ON f.sport=json_extract(c.value,'$[0]') AND f.event_id=json_extract(c.value,'$[1]')
      AND f.event_start=json_extract(c.value,'$[2]') AND f.player_id=json_extract(c.value,'$[3]')
    WHERE f.result IS NULL AND f.period='Full game'
    ORDER BY f.event_start,f.captured_at,f.prediction_key LIMIT 1024`)
    .bind(JSON.stringify(candidates)).all():{};
  // Apply the same archive veto before writing pending D1 grades or returning
  // rolling updates. A prior live correction can contradict the cached stat
  // for an athlete even when the prediction being recovered has no grade.
  let peerKeys,revision;
  if(db){
    const pending=new Set(results.map(r=>
      playerKey(eventKey(r.sport,r.event_id,Date.parse(r.event_start)),r.player_id)));
    for(const r of trackerRows){
      if(!r?.playerId||r.period!=="Full game"||!["pending","unresolved"].includes(r.result)||!validTrackedEvent(r,now))continue;
      pending.add(playerKey(eventKey(r.sport,r.eventId,Date.parse(r.eventStart)),r.playerId));
    }
    peerKeys=candidates.filter(([sport,id,start,player])=>pending.has(playerKey(eventKey(sport,id,Date.parse(start)),player)));
    if(!peerKeys.length)return empty;
    revision=await checkCachedLogPeers(db,peerKeys,logs);
    if(revision==null)return empty;
  }
  const writes=[],updates=[],used=new Set();
  const match=(row,item)=>{
    const stats=Object.entries(item.g.stats).filter(([,v])=>Number.isFinite(v)).map(([stat_type,stat_value])=>({
      player_id:item.log.player_id,player_name:item.log.player_name,stat_type,stat_value}));
    const box={sport_key:row.sport,id:row.eventId,commence_time:row.eventStart,status:"final",stats};
    if(!settleCachedLog(row,box,now,item.g,item.retained,settle))return;
    return {row,box,game:item.g,retained:item.retained};
  };
  for(const r of results){
    const event=eventKey(r.sport,r.event_id,Date.parse(r.event_start)),k=playerKey(event,r.player_id),item=logs.get(k);
    if(!events.has(event)||!item||normal(r.player)!==normal(item.log.player_name))continue;
    if(!used.has(event)&&used.size>=2)continue;
    const row={sport:r.sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,playerId:r.player_id,player:r.player,
      market:r.market,period:r.period,side:r.side,line:r.line,capturedAt:r.captured_at,result:"pending"};
    const update=match(row,item);if(!update)continue;
    writes.push([r.prediction_key,now,row.actual,row.result,"cached_final_game_log"]);
    updates.push(update);
    used.add(event);
    if(writes.length>=120)break;
  }
  const saved=await writePendingPeerSettlements(db,writes,revision);
  let usable=updates;
  if(saved!==writes.length)try{
    const confirmed=saved?await confirmedCachedLogWrites(db,writes):new Set();
    if(await checkCachedLogPeers(db,peerKeys,logs)==null)return {saved,updates:[]};
    usable=updates.filter(({row},i)=>confirmed.has(writes[i][0])&&
      logs.get(playerKey(eventKey(row.sport,row.eventId,Date.parse(row.eventStart)),row.playerId)));
  }catch{return {saved,updates:[]};}
  // Rolling/KV-only paper forecasts may predate D1 capture, or the D1
  // sibling may already be settled. Independently validate their exact
  // cached player final; D1 write success is not participation evidence.
  // Keep the existing two-event bound shared with D1 and do not repeat
  // one synthetic player box for multiple sides or markets.
  const seen=new Set(usable.map(({row})=>playerKey(eventKey(row.sport,row.eventId,Date.parse(row.eventStart)),row.playerId)));
  const independent=[];
  for(const r of trackerRows){
    if(usable.length+independent.length>=120)break;
    if(!r?.playerId||r.period!=="Full game"||!["pending","unresolved"].includes(r.result)||!validTrackedEvent(r,now))continue;
    const event=eventKey(r.sport,r.eventId,Date.parse(r.eventStart)),k=playerKey(event,r.playerId),item=logs.get(k);
    if(seen.has(k)||!item||normal(r.player)!==normal(item.log.player_name)||!used.has(event)&&used.size>=2)continue;
    const row={...r,result:"pending"};
    const update=match(row,item);if(!update)continue;
    independent.push(update);seen.add(k);used.add(event);
  }
  // The write guarded its own athlete tuples. A rolling-only athlete can
  // acquire a conflicting archive correction during an unrelated write.
  if(saved&&saved===writes.length&&independent.length)try{
    const keys=independent.map(({row})=>[row.sport,String(row.eventId),new Date(row.eventStart).toISOString(),String(row.playerId)]);
    if(await checkCachedLogPeers(db,keys,logs)==null)return {saved,updates:usable};
    return {saved,updates:[...usable,...independent.filter(({row})=>
      logs.get(playerKey(eventKey(row.sport,row.eventId,Date.parse(row.eventStart)),row.playerId)))]};
  }catch{return {saved,updates:usable};}
  return {saved,updates:[...usable,...independent]};
}
