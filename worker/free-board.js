import {officialGameReports} from "./nba-official-report.js";
import {classifyScanError} from "./data-health.js";
import {claimFeed} from "./feed-rotation.js";
import {supplement,leagueIDs,reserveEvent,extraTarget} from "./sports-game-odds.js";
import {historicalCoverage,walkForwardResearch} from "./historical-prop-study.js";
import {oddsObservation,providerObservation,mergeCoverage} from "./provider-coverage.js";
import {propLineMarkets as markets,propLineBooksFor,explorationRotation,discoverySports,freeHeadroom} from "./propline-markets.js";
import {topTenPerformance} from "./top-ten-performance.js";
import {marketStrength,roleScenarios} from "./prop-validation.js";
import {openingLines,target,comparisons,environment,workload,roleWorkload} from "./board-review.js";
import {distribution,roleSplits,splits,movement,contextEstimate,rollingNBA} from "./prop-insights.js";
import {researchQuality} from "./research-quality.js";
import {measurements,firstPublications,pairedScores,scoreEvidenceVersion} from "./prop-performance.js";
import {track,replayThresholds} from "./pick-tracker.js";
import {enrich} from "./history-cache.js";
import {normal,priceIndex,consensus,confirmed,evaluate,availabilityReportHold,reportAthleteIds,clubKey,reportIdConflict,reportClubConflict,eventApplies,rosterPayloadIssue,rosterPlayerHold,officialTipMatches,validRosterDate,rosterScheduleConflict,inMatchup} from "./sport-checks.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";
import {slotHasFreeQuota,latestLiveAvailability,latestLiveAvailabilitySnapshot,PROPLINE_SPORTS} from "./player-availability.js";
import {assessOffers,team,canonicalPropBook,independentBookPairs,matchingNBAEvent,nbaExplicitGameClearance,currentNBAGameReport,riskyAvailabilityStatus} from "./prop-evidence.js";
import {readPropResearchFeed} from "./prop-research-feed.js";
import {exactEvidenceCohort,compareExactEvidence,latestScheduledEvidence,scheduledEvidenceStatus} from "./prop-audit.js";
import {retainedPairs} from "./sport-views.js";
import {propLinePlayerAliases} from "./prop-player-aliases.js";

const key="free-board/v1",checkpointKey="free-board/partial-v1";
const feeds={...PROPLINE_SPORTS,esports:"esports"};
const fresh=(at,now)=>typeof at==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(at) && Date.parse(at)<=now && now-Date.parse(at)<1800000;
// This is a collector receipt, not a source publication or participation
// timestamp. Older cached Pages responses do not have this field. Keep only
// bounded aggregate counters; reject inconsistent or expired diagnostics.
function nbaSummaryCoverage(raw,now){
  if(raw==null)return {summaryCoverageStatus:"not_reported"};
  const fields=["attempted","requested","matched","failed","eventMismatch","notPregame"];
  if(!fresh(raw.checkedAt,now)||!fields.every(k=>Number.isSafeInteger(raw[k])&&raw[k]>=0&&raw[k]<=30)||
    raw.attempted!==raw.matched+raw.failed+raw.eventMismatch+raw.notPregame||raw.requested>raw.attempted||
    raw.attempted-raw.requested>raw.eventMismatch)return {summaryCoverageStatus:"invalid"};
  return {summaryCoverageStatus:raw.attempted===0?"empty_schedule":raw.matched===0?"unavailable":raw.matched<raw.attempted?"partial":"matched",
    summaryCoverage:{checkedAt:raw.checkedAt,...Object.fromEntries(fields.map(k=>[k,raw[k]]))}};
}
const active=o=>o && !o.suspended_at && !o.suspended && !o.is_suspended && !o.restricted && !o.is_restricted &&
  o.available!==false && !o.is_live && !o.started && (!o.status || ["active","scheduled","open","upcoming","pre"].includes(o.status));

function contextHold(line,holds,now) {
  const athlete={athleteId:line.nbaIdentity?.athleteId,player:line.player,club:line.team};
  const oddsTime={...athlete,start:Date.parse(line.eventStart)};
  const officialTime={...athlete,start:Date.parse(line.canonicalStart)};
  const clubs=[line.homeName,line.awayName].map(team);
  return holds.some(r=>{
    // The independent exact athlete ID still relates a current adverse
    // declaration when its display name or club is contradictory. Do not
    // allow a direct roster confirmation to hide that conflict on expanded
    // markets, which do not run the supported NBA assessment.
    const exactId=!!athlete.athleteId&&String(r.id??"")===String(athlete.athleteId);
    return (exactId||normal(r.player)===normal(line.player))&&
      (currentNBAGameReport(r,oddsTime,now)||(exactId||clubs.includes(team(r.team)))&&currentNBAGameReport(r,officialTime,now));
  });
}

// A fresh explicit inactive lineup is also negative evidence. The same
// cached roster may already have been replaced independently of the odds
// envelope; do not keep a still-unexpired positive clearance after that.
// This path only revokes, never grants, and requires exact athlete/game/club
// identity and source clocks at least as recent as the existing evidence.
function newerCachedRosterHold(o,roster,now) {
  if(rosterPayloadIssue(roster)||roster?.failure||!Array.isArray(roster?.games)||
    !o.eventId||!o.playerId||!normal(o.player)||!o.team||!(Date.parse(o.eventStart)>now))return false;
  const evidenceAt=Number.isFinite(o.clearanceEvidenceAt)?o.clearanceEvidenceAt:o.confirmedUntil-1800000;
  if(!Number.isFinite(evidenceAt)||evidenceAt>now)return false;
  const match={...o,...o.availabilityContext};
  for(const game of roster.games){
    if(String(game.event_id)!==String(o.eventId)||rosterScheduleConflict(game,o.eventStart))continue;
    for(const club of game.teams??[]){
      if(!club.team_abbr||!inMatchup(match,club.team_abbr)||
        clubKey(o.league,club.team_abbr)!==clubKey(o.league,o.team)||!fresh(club.updated_at,now))continue;
      for(const p of club.players){
        if(String(p.player_id)!==String(o.playerId)||normal(p.player_name)!==normal(o.player)||
          !rosterPlayerHold(p,{definiteOnly:true}))continue;
        if(Object.hasOwn(p,"updated_at")&&!fresh(p.updated_at,now))continue;
        const at=Math.min(Date.parse(club.updated_at),Object.hasOwn(p,"updated_at")?Date.parse(p.updated_at):Infinity);
        if(at>=evidenceAt)return true;
      }
    }
  }
  return false;
}

// Retained odds can survive a single-sport refresh, while an independent
// scheduled injury poll covers all eight leagues. Apply fresh adverse
// evidence before publication or archival, even if the odds were not fetched
// again. This is one shared KV snapshot read (up to four existing slot keys),
// not a provider request. Only the scheduled writer may reassess retained
// rows using a cached exact-game roster; read paths only revoke clearance.
export async function recheckRetainedAvailability(env,offers,now=Date.now(),retained=null) {
  const rosters=new Map();
  const readRoster=async sport=>{
    if(!rosters.has(sport)){
      let roster=null;
      try{roster=await env.PRIZEPICKS_BOARD.get("free-roster/v1/"+sport,"json");}
      catch{roster={failure:"cache unavailable"};}
      rosters.set(sport,roster);
    }
    return rosters.get(sport);
  };
  const sports=new Map(Object.entries(PROPLINE_SPORTS).map(([league,sport])=>[sport,league]));
  if(!offers.some(o=>sports.has(o.sport)))return offers;
  // These contradictions already exist in the retained envelope. They
  // cannot be renewed or kept just because a newer injury poll is absent.
  for(let i=0;i<offers.length;i++){
    const o=offers[i],match=o.availabilityContext;
    if(["NBA","NFL","NHL","CFB","CBB","WCBB"].includes(o.league)&&match&&
       (Object.hasOwn(match,"homeName")||Object.hasOwn(match,"awayName"))&&
       (o.confirmedUntil>now||Number.isFinite(o.score))&&
       !inMatchup({...o,...match},o.team))
      offers[i]=revokeClearance(o,"player_id_conflict","wrong_matchup");
  }
  // Check a shared existing roster only when a positive clearance is live.
  // A missing injury snapshot cannot hide a newer explicitly inactive lineup
  // or a scheduled malformed envelope that the admission gate must reject.
  for(let i=0;i<offers.length;i++){
    const o=offers[i];
    if(!sports.has(o.sport)||!["NBA","NFL","NHL"].includes(o.league)||!(o.confirmedUntil>now))continue;
    const roster=await readRoster(o.sport);
    if(newerCachedRosterHold(o,roster,now)){
      offers[i]=revokeClearance(o,"availability_hold","roster_hold");
      continue;
    }
    const evidenceAt=Number.isFinite(o.clearanceEvidenceAt)?o.clearanceEvidenceAt:o.confirmedUntil-1800000;
    // This is the scheduled collector's receipt clock, NOT a provider
    // publication clock. Never turn a cache read into a new failure clock.
    if(roster?.failure==="lineup_malformed"&&fresh(roster.observedAt,now)&&
       Number.isFinite(evidenceAt)&&evidenceAt<=now&&Date.parse(roster.observedAt)>evidenceAt)
      offers[i]=revokeClearance(o,"availability_unverified","lineup_malformed");
  }
  const snapshot=await latestLiveAvailabilitySnapshot(env,now);
  if(!fresh(snapshot?.observedAt,now))return offers;
  const indexes=new Map();
  for(const [sport,league] of sports) {
    // The shared poll is expected to include every supported league.
    // Match latestLiveAvailability(): a missing league receipt is a
    // failed observation, not permission to retain prior clearance.
    const report=snapshot.reports?.[league]??{status:"error",records:[]};
    const names=new Map(),ids=new Map(),allIds=new Map(),eventNames=new Map(),officialNames=new Map();
    const malformed=Array.isArray(report.records)&&report.records.some(r=>!r||typeof r!=="object");
    if(report.status==="ok"&&Array.isArray(report.records))for(const r of report.records) {
      if(!r||typeof r!=="object")continue;
      const reason=availabilityReportHold(r);
      const keys=reportAthleteIds(r,({cfb:"CFB",ncaam:"CBB",ncaaw:"WCBB"})[league]);
      for(const k of keys){if(!allIds.has(k))allIds.set(k,[]);allIds.get(k).push(r);}
      if(r.eventId!=null && String(r.eventId) && keys.length && normal(r.athlete)){
        const key=JSON.stringify([String(r.eventId),normal(r.athlete)]);
        if(!eventNames.has(key))eventNames.set(key,[]);
        eventNames.get(key).push(keys);
      }
      if(league==="nba"&&r.official&&keys.length&&normal(r.athlete)){
        const name=normal(r.athlete);
        if(!officialNames.has(name))officialNames.set(name,[]);
        officialNames.get(name).push(r);
      }
      if(!reason && !(league==="nba"&&r.official&& !/^available$/i.test(r.official.status)))continue;
      const add=(index,k)=>{if(k){if(!index.has(k))index.set(k,[]);index.get(k).push({r,reason});}};
      add(names,normal(r.athlete));for(const k of keys)add(ids,k);
    }
    indexes.set(sport,{report,names,ids,allIds,eventNames,officialNames,malformed});
  }
  for(let i=0;i<offers.length;i++) {
    const o=offers[i],index=indexes.get(o.sport);
    if(!index)continue;
    const evidence=[...(index.names.get(normal(o.player))??[]),
      ...(o.playerId==null?[]:index.ids.get(String(o.playerId))??[])];
    const hold=evidence.find(({r,reason})=>
      eventApplies(r,o) &&
      (reason || (r.official && officialTipMatches(o,r.official.game,o.availabilityContext?.officialGameStart,now))));
    // Apply the same exact-event identity veto as confirmed() on cached
    // and previously cleared offers. General reports may use other IDs.
    const sameEvent=index.eventNames.get(JSON.stringify([String(o.eventId),normal(o.player)]));
    const conflict=!!(o.eventId && o.playerId && sameEvent?.some(keys=>!keys.includes(String(o.playerId)))) ||
      (index.officialNames.get(normal(o.player))??[]).some(r=>reportIdConflict(r,{...o,...o.availabilityContext},o.availabilityContext?.officialGameStart,now)) ||
      o.playerId!=null&&(index.allIds.get(String(o.playerId))??[]).some(r=>
        (eventApplies(r,o)&&normal(r.athlete)&&normal(r.athlete)!==normal(o.player)) ||
        (o.confirmedUntil>now && reportClubConflict(r,o,o.team,o.availabilityContext?.officialGameStart,now)));
    const newerFailure=(index.report.status!=="ok" || !Array.isArray(index.report.records)||index.malformed) && Number.isFinite(o.confirmedUntil) &&
      Date.parse(snapshot.observedAt)>o.confirmedUntil-1800000;
    if(!hold && !conflict && !newerFailure){
      // A fresh independent lineup may arrive before this sport's next odds
      // turn. Reuse it only on the scheduled writer and re-run the existing
      // exact-game confirmation rule, not the prediction model.
      const match=o.availabilityContext;
      const rosterLeague=["NBA","NFL","NHL"].includes(o.league);
      const conferenceLeague=["CFB","CBB","WCBB"].includes(o.league);
      if(retained?.has(o)&&(rosterLeague||conferenceLeague)&&
        o.tier==="standard"&&o.books>=2&&o.quoteExpiry>now&&fresh(o.observedAt,now)&&
        Date.parse(o.eventStart)>now&&!(o.confirmedUntil>now)&&o.playerId&&o.eventId&&
        match?.homeName&&match?.awayName&&index.report.status==="ok"&&!index.malformed&&
        Array.isArray(index.report.records)&&!o.blockers?.some(b=>
          ["availability_hold","player_id_conflict","ambiguous_player","refresh_failed"].includes(b))) {

        // College sports have no lineup request here. The same existing
        // exact-event report gate may independently confirm participation.
        const roster=rosterLeague?await readRoster(o.sport):null;
        // An explicit fresh game report is sufficient under the existing gate
        // even if no lineup was cached. A failed read or malformed lineup
        // stays blocked; an empty injury report cannot grant clearance.
        if(roster==null||Array.isArray(roster.games)){
          const result=confirmed({...o,...match},roster,{...index.report,observedAt:snapshot.observedAt},now,
            {officialGameStart:match.officialGameStart});
          if(result.until>now && (result.source.startsWith("Confirmed ")||["Game report available","NBA official available"].includes(result.source))){
            if(o.team && clubKey(o.league,o.team)!==clubKey(o.league,result.club)){
              offers[i]=revokeClearance(o,"player_id_conflict");
              continue;
            }
            const refreshed={...o,team:o.team||result.club,confirmedUntil:result.until,clearance:result.source,
              blockers:[...new Set([...(o.blockers??[]).filter(b=>!["availability_unverified","injury_report_unavailable"].includes(b)),
                "full_reassessment_required"])]};
            delete refreshed.rosterIssue;delete refreshed.score;delete refreshed.expiresAt;
            offers[i]=refreshed;
          }
        }
      }
      continue;
    }
    const blocker=hold?"availability_hold":conflict?"player_id_conflict":"injury_report_unavailable";
    offers[i]=revokeClearance(o,blocker,hold?(hold.reason??"nba_official_"+String(hold.r.official.status).toLowerCase()):blocker);
  }
  return offers;
}

function revokeClearance(o,blocker,rosterIssue=blocker) {
  const blocked={...o,blockers:[...new Set([...(o.blockers??[]),blocker])],rosterIssue};
  delete blocked.score;delete blocked.expiresAt;delete blocked.confirmedUntil;delete blocked.clearance;delete blocked.clearanceEvidenceAt;
  return blocked;
}

export function parseSport(rows,leagueKey,now,relevantOnly=false) {
  const sport=explorationRotation.includes(leagueKey)?leagueKey:feeds[leagueKey];
  if(!sport)return {lines:[],quotes:[]};
  const sportCode=({ncaam:"CBB",ncaaw:"WCBB"})[leagueKey]??leagueKey.toUpperCase();
  const map=markets[sport.split("_")[0]];
  const lines=[],quotes=[],books=new Set(propLineBooksFor(sport));
  const uniqueEvents=new Set(rows.map(g=>String(g?.id))).size===rows.length;
  if(relevantOnly&&!uniqueEvents) relevantOnly=false;
  for(const game of rows) {
    if(!active(game) || game.sport_key!==sport || !game.id || !(Date.parse(game.commence_time)>now)) continue;
    const league=sport==="esports"?prizePicksLeague(game.tour):sport.startsWith("soccer_")?"SOCCER":sport==="mma_ufc"?"MMA":sportCode;
    if(!league) continue;
    // In live collection, only retain quotes that can contribute to a PP
    // exact-line comparison or same-market standard line comparison.
    const relevant=new Set(),standardMarkets=new Set(),gameQuotes=[];
    const aliases=uniqueEvents?propLinePlayerAliases(game.home_team,game.away_team):null;
    const booksForGame=game.bookmakers??[];
    // Index PrizePicks identities first, even for the unfiltered offline view.
    const ordered=[...booksForGame.filter(b=>b.key==="prizepicks"),...booksForGame.filter(b=>b.key!=="prizepicks")];
    for(const book of ordered) {
      if(!active(book) || book.same_prices_as || (book.key!=="prizepicks" && !books.has(book.key))) continue;
      for(const m of book.markets??[]) {
        if(!active(m) || !Object.hasOwn(map,m.key) || !fresh(m.last_update,now) ||
          (sport==="esports"?m.period!=null&&m.period!=="map1":m.period!=null)) continue;
        for(const o of m.outcomes??[]) {
          if(!active(o) || !["Over","Under"].includes(o.name) || !Number.isFinite(o.point) ||
            typeof o.description!=="string" || !o.description.trim()) continue;
          if(o.last_seen_at!=null && (!fresh(o.last_seen_at,now)||Date.parse(o.last_seen_at)<Date.parse(m.last_update)))continue;
          if(sport==="mma_ufc"){
            const fighters=[normal(game.home_team),normal(game.away_team)];
            if(fighters.some(x=>!x)||fighters[0]===fighters[1]||!fighters.includes(normal(o.description)))continue;
          }
          const side=o.name==="Over"?"more":"less";
          const row={league,eventId:game.id,playerId:o.player_id,player:o.description.trim(),market:map[m.key].label,line:o.point,
            eventStart:game.commence_time,period:sport==="esports"?"Map 1":"Full game"};
          const marketKey=normal(row.player)+"|"+row.market+"|"+row.period;
          const exactKey=marketKey+"|"+row.line;
          if(book.key==="prizepicks") {
            const tier=o.dfs_odds_type??m.dfs_odds_type;
            if(!["standard","goblin","demon"].includes(tier) || (tier!=="standard" && side==="less" && o.dfs_odds_type!==tier)) continue;
            relevant.add(exactKey);
            if(tier==="standard") standardMarkets.add(marketKey);
            aliases?.offer(row,o.player_team);
            lines.push({...row,...(map[m.key].expanded?{expanded:true}:{}),homeName:game.home_team,awayName:game.away_team,team:team(game.home_team),opponent:team(game.away_team),id:o.book_outcome_id,observedAt:m.last_update,sides:[{side,tier}]});
          } else if(Number.isFinite(o.price) && Math.abs(o.price)>=100) {
            // Keep identity conflicts across fresh mapped markets even when
            // compacting away the unrelated raw prices.
            aliases?.quote(row,o.player_team);
            if(!relevantOnly||relevant.has(exactKey)||standardMarkets.has(marketKey)||aliases?.candidate(row))
              gameQuotes.push({...row,eventId:game.id,homeTeam:game.home_team,awayTeam:game.away_team,
                bookmakerKey:book.key==="hardrock"?"hardrockbet":book.key,bookmaker:book.title,americanOdds:o.price,updatedAt:m.last_update,side:side.toUpperCase()});
          }
        }
      }
    }
    for(const q of aliases?aliases.reconcile(gameQuotes):gameQuotes){
      const marketKey=normal(q.player)+"|"+q.market+"|"+q.period;
      if(!relevantOnly||relevant.has(marketKey+"|"+q.line)||standardMarkets.has(marketKey))quotes.push(q);
    }
  }
  return {lines,quotes};
}

// Join cached NBA prices only when both sources uniquely identify the
// same home/away game. Never pool one-sided quotes across providers.
export function supplementNBA(lines,quotes,cached,now) {
  const startTime=start=>typeof start==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(start)?Date.parse(start):NaN;
  const key=(home,away,start)=>{
    const clubs=[team(home),team(away)],at=startTime(start);
    return clubs.every(Boolean)&&clubs[0]!==clubs[1]&&at>now?JSON.stringify([...clubs,at]):null;
  };
  const games=new Map(),providers=new Map();
  for(const l of lines) {
    if(!l.eventId||l.league!=="NBA") continue;
    const k=key(l.team,l.opponent,l.eventStart);
    if(!k)continue;
    if(!games.has(k)) games.set(k,new Map());
    games.get(k).set(String(l.eventId),l);
  }
  // A stale price or an exact market at a different tip cannot suppress
  // current cached evidence. A fresh partial primary pair still owns its
  // exact book/market/event; never fill its other half from another feed.
  const exact=q=>JSON.stringify([String(q.eventId),startTime(q.eventStart),canonicalPropBook(q),normal(q.player),q.market,q.line,q.period??"Full game"]);
  const seen=new Set(quotes.filter(q=>q.player&&q.market&&Number.isFinite(q.line)&&startTime(q.eventStart)>now&&fresh(q.updatedAt,now)).map(exact));
  // Incomplete primary rows may own a current market, but only within
  // their possible event scope. An explicit expired clock or different tip
  // cannot veto a fresh cached pair. Unknown clocks remain conservative.
  const unknown=new Map();
  const bookEvent=q=>JSON.stringify([String(q.eventId),canonicalPropBook(q)]);
  for(const q of quotes) {
    if(q.player&&q.market&&Number.isFinite(q.line))continue;
    const observed=startTime(q.updatedAt),tip=startTime(q.eventStart);
    if(Number.isFinite(observed)&&now-observed>=1800000)continue;
    const k=bookEvent(q);
    if(!unknown.has(k))unknown.set(k,new Set());
    unknown.get(k).add(Number.isFinite(tip)?tip:null);
  }
  const extra=[];
  for(const q of cached??[]) {
    if(q.source!=="sportsbook"||!q.eventId||!q.homeTeam||!q.awayTeam||!fresh(q.updatedAt,now)||
       !(Date.parse(q.eventStart)>now)||q.period && q.period!=="Full game"||
       !["draftkings","fanduel","betmgm","betrivers","betonlineag","bovada","hardrockbet","espnbet","ballybet","betparx"].includes(q.bookmakerKey)) continue;
    const k=key(q.homeTeam,q.awayTeam,q.eventStart);
    if(!k||games.get(k)?.size!==1) continue;
    if(!providers.has(k)) providers.set(k,new Set());
    providers.get(k).add(String(q.eventId));
    const [l]=games.get(k).values(),book=canonicalPropBook(q);
    const joined={...q,league:"NBA",period:"Full game",bookmakerKey:book,eventId:l.eventId,eventStart:l.eventStart};
    const uncertain=unknown.get(bookEvent(joined));
    if(uncertain?.has(null)||uncertain?.has(startTime(l.eventStart))||seen.has(exact(joined)))continue;
    extra.push([k,joined]);
  }
  return extra.filter(([k])=>providers.get(k).size===1).map(([,q])=>q);
}

// Other points are display-only. Never pool them with exact-line probabilities.
export function nearbyBooks(quotes,index) {
  const key=q=>JSON.stringify([q.league,String(q.eventId),q.eventStart,normal(q.player),q.period,q.market]);
  const markets=new Map();
  for(const q of quotes) {
    if(!Number.isFinite(q.line)) continue;
    const k=key(q);
    if(!markets.has(k)) markets.set(k,{points:new Set(),ids:new Set()});
    const m=markets.get(k);
    m.points.add(q.line);
    if(q.playerId) m.ids.add(String(q.playerId));
  }
  return (line,exact,now)=>{
    const m=markets.get(key(line));
    if(!m || !exact.length || (!line.playerId && m.ids.size>1)) return;
    const other=new Map();
    for(const point of m.points) {
      if(point===line.line) continue;
      for(const p of consensus({...line,line:point},index,now).prices) {
        const prev=other.get(p.book);
        if(!prev || Math.abs(point-line.line)<Math.abs(prev.line-line.line))
          other.set(p.book,{book:p.book,line:point,over:p.over,under:p.under,at:p.at});
      }
    }
    // Keep exact prices ahead of related brands on the same pricing platform.
    const rows=independentBookPairs([...exact,...other.values()],p=>p.book,
      p=>p.line===undefined?Infinity:Date.parse(p.at)).filter(p=>p.line!==undefined);
    if(rows.length) return rows.sort((a,b)=>a.line-b.line||a.book.localeCompare(b.book));
  };
}

export function flatten(lines,assessments,now) {
  const offers=[];
  for(const [i,line] of lines.entries()) {
    if(!fresh(line.observedAt,now) || !(Date.parse(line.eventStart)>now)) continue;
    const evidence=assessments[i];
    for(const {side,tier} of line.sides) {
      const offer={league:line.league,player:line.player,market:line.market,line:line.line,
        eventStart:line.eventStart,period:line.period,observedAt:line.observedAt,side:side.toUpperCase(),tier};
      const decision=evidence?.decisions?.find(d=>d.side===side && d.tier===tier);
      if(line.league==="NBA" && tier==="standard" && line.id && evidence?.id===line.id && evidence.line===line.line &&
        evidence.observedAt===line.observedAt && decision?.status==="eligible" && decision.expiresAt>now &&
        Number.isFinite(evidence.forecasts?.market?.[side]??evidence.marketScore?.[side])) {
        offer.score=evidence.forecasts?.market?.[side]??evidence.marketScore[side];
        offer.expiresAt=decision.expiresAt;
      }
      if(!Number.isFinite(offer.score)) offer.blockers=decision?.blockers??[decision?.reason??"evidence_unavailable"];
      offers.push(offer);
    }
  }
  return offers;
}

// Choose a refresh target from previous coverage only. None of these
// observations is re-dated or used as a replacement for a fresh price.
export function coverageOrder(previous,slot) {
  const calendar=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
  const today=calendar.format(slot),days=new Map(),counts=new Map();
  for(const o of previous?.offers??[]) {
    const start=Date.parse(o.eventStart);
    if(!(start>slot)||o.tier!=="standard"||!Object.values(feeds).includes(o.sport)||
       o.blockers?.some(b=>["availability_hold","player_id_conflict","ambiguous_player"].includes(b))) continue;
    if(!days.has(start)) days.set(start,calendar.format(start));
    if(days.get(start)!==today) continue;
    if(!counts.has(o.sport)) counts.set(o.sport,new Map());
    const group=counts.get(o.sport),id=JSON.stringify([o.eventId,o.player,o.market,o.period,o.line]);
    group.set(id,Math.max(group.get(id)??0,o.consensus?.n??0));
  }
  const score=group=>{
    const values=[...group.values()],n=values.filter(v=>v>0).length;
    return Math.min(10,n)*100000+values.filter(v=>v>=2).length*10+n;
  };
  return [...counts].sort((a,b)=>score(b[1])-score(a[1])).map(([sport])=>sport);
}
export function coverageTarget(previous,slot) {
  return coverageOrder(previous,slot)[0];
}
// Scheduling metadata only: retain the last known same-day event horizon
// across focused polls, even when the actual offers have expired. Never use
// these timestamps as prices or to extend row freshness.
const rotationDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
export function todaySportEnds(previous,slot) {
  const day=rotationDay.format(slot),ends={},days=new Map(),sports=new Set(Object.values(feeds));
  const add=(sport,start)=>{
    if(!sports.has(sport)||!Number.isFinite(start)||start<=slot)return;
    if(!days.has(start))days.set(start,rotationDay.format(start));
    if(days.get(start)===day)ends[sport]=Math.max(ends[sport]??0,start);
  };
  for(const [sport,start] of Object.entries(previous?.todaySportEnds??{})) add(sport,start);
  for(const o of previous?.offers??[]) add(o.sport,Date.parse(o.eventStart));
  return ends;
}

export function rotateTargets(previous,slot,width,last={}) {
  const recent=coverageOrder(previous,slot);
  // A failed collector has no rows to seed the usual rotation. Retry
  // transient failures in a reserved slot, never bypass provider backoff.
  // A carried-forward "current" report can outlive its prices. Keep
  // genuinely fresh future boards out of today's recovery queue.
  const freshSports=new Set();
  for(const o of previous.offers??[]){
    if(Date.parse(o.eventStart)>slot && fresh(o.observedAt,slot))freshSports.add(o.sport);
  }
  const retry=Object.entries(previous.reports??{}).filter(([league,status])=>
    Object.hasOwn(feeds,league) && ((status==="current" && !freshSports.has(feeds[league])) ||
      /failed|timeout|unavailable|no fresh matching lines|unexpected odds format|^HTTP 5/.test(status)))
    .map(([league])=>feeds[league]);
  const today=todaySportEnds(previous,slot);
  const laterOnly=new Set((previous.offers??[]).filter(o=>Date.parse(o.eventStart)>slot&&!today[o.sport]).map(o=>o.sport));
  const order=[...new Set([...retry,...(previous.rotation??[]),...recent,...Object.keys(today)])].filter(s=>Object.values(feeds).includes(s));
  // An expired quote for a game today is more urgent than a future-only
  // slate. Fair rotation within each priority still honors the slot ledger.
  const priority=s=>today[s]?0:laterOnly.has(s)?2:1;
  order.sort((a,b)=>priority(a)-priority(b)||(last[a]??0)-(last[b]??0));
  return {targets:order.slice(0,width),rotation:order.slice(width).concat(order.slice(0,width))};
}

// Aggregate scheduling hint only: no prior-date roster confers clearance.
function priorDayNhlRoster(previous,slot){
  const receipt=previous?.historyStats?.rosterCoverage?.nhl, labels=receipt?.providerDateLabels;
  const observed=Date.parse(receipt?.evaluatedAt);
  return receipt?.status==="listed"&&
    Number.isFinite(observed)&&observed<=slot&&slot-observed<=7200000&&
    rotationDay.format(observed)===rotationDay.format(slot)&&
    Number.isSafeInteger(receipt.oddsGames)&&receipt.oddsGames>0&&
    receipt.matchedEvents===0&&receipt.missingEvents+(receipt.dateConflicts??0)===receipt.oddsGames&&
    receipt.timeConflicts===(receipt.dateConflicts??0)&&receipt.sameStartOtherId===0&&
    Number.isSafeInteger(receipt.providerGames)&&receipt.providerGames>0&&
    labels?.beforeToday===receipt.providerGames&&labels.today===0&&
    labels.afterToday===0&&labels.unknownOrConflicting===0;
}

// A targeted refresh may exchange its already-reserved optional second
// odds read for evidence on the SAME sport. Prior rows are scheduling hints
// only: confirmation and history are rebuilt from current exact evidence.
export function targetedEvidence(previous,sport,slot,attempts={}) {
  const league=Object.keys(feeds).find(k=>feeds[k]===sport);
  const candidates=(previous?.offers??[]).filter(o=>o.sport===sport && o.tier==="standard" &&
    !o.marketResearch && o.line%1===.5 && o.playerId && o.eventId && (o.consensus?.n??o.books)>=2 &&
    Date.parse(o.eventStart)>slot && Date.parse(o.eventStart)<=slot+2*3600000 &&
    !o.blockers?.some(b=>["availability_hold","player_id_conflict","ambiguous_player"].includes(b)));
  const rosterReady=["nba","nhl","nfl"].includes(league)&&candidates.some(o=>
    o.history?.games>=(league==="nba"?4:8) && !(o.confirmedUntil>slot) &&
    ["lineup_expected","lineup_timestamp_stale","lineup_request_failed","lineup_malformed","no_lineup_feed","game_not_listed",
      "player_not_listed","starting_goalie_unconfirmed","event_time_conflict","event_date_conflict"].includes(o.rosterIssue));
  const historyReady=league!=="nba"&&league!=="esports"&&candidates.some(o=>(!(o.history?.games>=8)||o.blockers?.includes("incomplete_history_window")) &&
    (o.confirmedUntil>slot || (o.consensus?.probability??o.reference)>=.55));
  // A single NHL roster request can address multiple exact athletes in a
  // missing game; looking up one player's history cannot resolve that shared
  // gap. Same-player sides/markets do not count twice. These are only
  // near-start scheduling hints; no status is changed without actual proof.
  const missingGames=new Map(),priorDayGames=new Map();
  // A successful transport can still return exclusively prior-day NHL
  // game labels, with zero exact matches to today's odds events. Once a
  // current game approaches, the same reserved lineup read can recover
  // evidence for multiple priced athletes even if their market consensus
  // is below the research-priority threshold. This diagnoses missing
  // coverage, not an outage or player clearance. Never reuse the old rows.
  const priorDayOnly=league==="nhl"&&priorDayNhlRoster(previous,slot);
  const addAthlete=(games,o)=>{
    const game=JSON.stringify([String(o.eventId),Date.parse(o.eventStart)]);
    if(!games.has(game))games.set(game,new Set());
    games.get(game).add(String(o.playerId));
  };
  if(league==="nhl")for(const o of candidates){
    if(o.confirmedUntil>slot)continue;
    if((o.consensus?.probability??o.reference)>=.55&&
       ["game_not_listed","no_lineup_feed","lineup_request_failed","lineup_malformed","event_time_conflict","event_date_conflict"].includes(o.rosterIssue))
      addAthlete(missingGames,o);
    if(priorDayOnly&&rotationDay.format(Date.parse(o.eventStart))===rotationDay.format(slot)&&
       ["game_not_listed","starting_goalie_unconfirmed","event_date_conflict"].includes(o.rosterIssue))
      addAthlete(priorDayGames,o);
  }
  const sharedRoster=[...missingGames.values()].some(players=>players.size>=2);
  const priorDayRoster=[...priorDayGames.values()].some(players=>players.size>=2);
  // A different sport's intervening publication must not erase the last
  // actual optional NFL or NHL evidence attempt. Both sports can have a
  // shared unresolved roster gap alongside athletes needing history. Use
  // the bounded per-sport ledger; the previous board is a legacy fallback.
  // A planned but unspent slot is not an attempt and confers no evidence.
  const attempt=attempts?.[sport];
  const recent=Number.isSafeInteger(attempt?.slot)&&attempt.slot<=slot&&
    slot-attempt.slot<=7200000&&["roster","history"].includes(attempt.kind);
  const justTriedRoster=["nfl","nhl"].includes(league)&&(recent?attempt.kind==="roster":
    previous?.focus===sport&&previous.historyStats?.evidenceRefresh==="roster"&&
    previous.historyStats?.evidenceAttempted===true);
  // Do not repeatedly spend the special prior-day recovery opportunity
  // on the same roster before a new filing has had time to arrive.
  const recentPriorDayRetry=recent&&attempt.kind==="roster"&&slot-attempt.slot<1800000;
  if((rosterReady||sharedRoster||priorDayRoster&&!recentPriorDayRetry)&&
     !(justTriedRoster&&historyReady))return "roster";
  if(historyReady)return "history";
  // NBA history arrives from the existing cached-box-score context, not
  // the optional history path. A strong near-start side should not lose
  // its already-reserved roster opportunity just because that cache is
  // currently short. It still must independently pass both gates.
  if(league==="nba"&&candidates.some(o=>!(o.confirmedUntil>slot)&&
    (o.consensus?.probability??o.reference)>=.55&&
    ["lineup_expected","lineup_timestamp_stale","lineup_request_failed","lineup_malformed","no_lineup_feed","game_not_listed","player_not_listed","event_time_conflict","event_date_conflict"].includes(o.rosterIssue)))return "roster";
  return null;
}

// Aggregate observations of the already-read lineup payload. In particular,
// a same-start alternate ID is only a diagnostic hint, never a match or
// positive participation evidence. No raw game/player IDs leave this scope.
export function rosterObservation(lines,roster,scheduled,now) {
  const source=scheduled?"scheduled":"cache",today=rotationDay.format(now);
  const odds=new Map();
  for(const l of lines) {
    const start=Date.parse(l.eventStart);
    if(l.eventId==null||!String(l.eventId)||!(start>now)||rotationDay.format(start)!==today||
      !l.sides?.some(s=>s.tier==="standard"))continue;
    odds.set(JSON.stringify([String(l.eventId),start]),[String(l.eventId),start]);
  }
  const base={source,evaluatedAt:new Date(now).toISOString(),oddsGames:odds.size};
  const malformedField=rosterPayloadIssue(roster);
  if(malformedField)return {...base,status:"malformed",malformedField,
    ...(roster?.failure==="lineup_malformed"&&typeof roster.observedAt==="string"&&
      /(?:Z|[+-]\d\d:\d\d)$/.test(roster.observedAt)&&Date.parse(roster.observedAt)<=now?
      {malformedObservedAt:roster.observedAt}:{})};
  if(roster?.failure)return {...base,status:"failed"};
  if(roster==null)return {...base,status:"unavailable"};
  const games=new Map(),starts=new Set(),dated=new Map(),dateLabels=new Map(),readClocks=new Map();
  const trackReadClocks=lines.some(l=>l.league==="NBA")||roster.games.some(g=>g.checked_at!=null);
  const hasDateLabels=roster.games.some(g=>Object.hasOwn(g,"game_date"));
  for(const g of roster.games) {
    const id=String(g.event_id),t=Date.parse(g.commence_time);
    if(!games.has(id))games.set(id,[]);
    games.get(id).push(g);
    if(typeof g.commence_time==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)&&Number.isFinite(t))starts.add(t);
    if(!dated.has(id))dated.set(id,new Set());
    if(trackReadClocks){
      if(!readClocks.has(id))readClocks.set(id,new Set());
      const checked=typeof g.checked_at==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(g.checked_at)?Date.parse(g.checked_at):NaN;
      readClocks.get(id).add(Number.isFinite(checked)&&checked<=now?checked:null);
    }
    if(hasDateLabels){
      if(!dateLabels.has(id))dateLabels.set(id,new Set());
      dateLabels.get(id).add(validRosterDate(g.game_date)?g.game_date:null);
    }
    // Zone-less timestamps cannot reliably establish a Pacific slate date.
    dated.get(id).add(typeof g.commence_time==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(g.commence_time)&&Number.isFinite(t)?t:null);
  }
  const providerTiming={past:0,upcomingToday:0,futureOtherDay:0,unknownOrConflicting:0};
  for(const times of dated.values()){
    const t=[...times][0];
    if(times.size!==1||t===null)providerTiming.unknownOrConflicting++;
    else if(t<=now)providerTiming.past++;
    else if(rotationDay.format(t)===today)providerTiming.upcomingToday++;
    else providerTiming.futureOtherDay++;
  }
  const counts={providerGames:games.size,matchedEvents:0,timeConflicts:0,missingEvents:0,sameStartOtherId:0};
  for(const [id,start] of odds.values()) {
    const listed=games.get(id);
    if(!listed){counts.missingEvents++;if(starts.has(start))counts.sameStartOtherId++;}
    else {
      const conflicts=listed.map(g=>rosterScheduleConflict(g,start)).filter(Boolean);
      if(conflicts.length){
        counts.timeConflicts++;
        if(conflicts.every(c=>c==="event_date_conflict"))counts.dateConflicts=(counts.dateConflicts??0)+1;
      }else counts.matchedEvents++;
    }
  }
  // NHL lineup responses can give only a source calendar label (game_date),
  // not a time or timezone. Count those labels separately; neither an
  // equal date nor a matching team/person can establish exact-game proof.
  const providerDateLabels={beforeToday:0,today:0,afterToday:0,unknownOrConflicting:0};
  for(const labels of dateLabels.values()){
    const d=[...labels][0];
    if(labels.size!==1||d===null)providerDateLabels.unknownOrConflicting++;
    else if(d<today)providerDateLabels.beforeToday++;
    else if(d===today)providerDateLabels.today++;
    else providerDateLabels.afterToday++;
  }
  // Documented NBA file-reread times are separate evidence from the
  // last lineup change. These aggregate counts are not player confirmations.
  const providerCheckClocks={fresh:0,stale:0,unknownOrConflicting:0};
  for(const times of readClocks.values()){
    const t=[...times][0];
    if(times.size!==1||t===null)providerCheckClocks.unknownOrConflicting++;
    else if(now-t<1800000)providerCheckClocks.fresh++;
    else providerCheckClocks.stale++;
  }
  return {...base,status:games.size?"listed":"empty",...counts,providerTiming,...(hasDateLabels?{providerDateLabels}:{}),
    ...(trackReadClocks?{providerCheckClocks}:{})};
}

// One coordinated poll per selected slot. Never use the synthetic DFS price
// as independent evidence. Store only the selections, not the book payload.
// A failed poll may preserve an unexpired research observation, never a
// recommendation. Keep the original quote clock and all negative evidence.
function failedObservation(o) {
  const {score,confirmedUntil,clearance,clearanceEvidenceAt,expiresAt,...rest}=o;
  return {...rest,blockers:[...new Set([...(o.blockers??[]),"refresh_failed"])]};
}

export async function collectFreeBoard(env,slot,loadContext,storage,focus=null,{only=null,collectSport=null,writer=null,progress={},initialHeadroom=false,oddsOnly=false,width=1,useSGO=false,rosterRefresh=false,dateScopedRoster=false}={}) {
  progress.stage="collection";
  const reports={},offers=[],holds={},rosterCoverage={};
  const checkedAt=new Date(Date.now()).toISOString();
  const candidates=[],coverageChecks=[],collectorFailures=new Map();
  let headroom=initialHeadroom,shardFailure=false;
  let targets,rotation,sgo,nbaAvailability,attempted=[],last={};
  let evidenceAttempts={};
  let idle=false,evidencePlan=null,rosterSport=only&&oddsOnly&&rosterRefresh?feeds[only]:null,evidenceRead=false;
  // Only an NHL isolated collector inheriting the reserved roster turn
  // may use the date filter. The coordinating writer sets the same flag
  // on an actual prior-day-only retry. No fallback is scheduled.
  dateScopedRoster=only==="nhl"&&oddsOnly&&rosterRefresh&&dateScopedRoster===true;
  const rosterPath=(sport,fullDateScoped=false)=>sport+"/lineups"+(sport==="hockey_nhl"&&(fullDateScoped||dateScopedRoster&&rosterSport===sport)?
    "?date="+rotationDay.format(slot):"");
  const retained=new Set();
  let saveRosterHolds=true;
  let previous=focus&&!only?await env.PRIZEPICKS_BOARD.get(key,"json"):null;
  const priorToday=todaySportEnds(previous,slot);
  if(focus==="coverage") {
    if(!previous||previous.slot>=slot||!(previous.slot>=slot-7200000)) return;
    // Track attempts independently of publication: an empty/failed sport
    // cannot monopolize the next quarter hour when its snapshot is unchanged.
    try {last=await storage.get("coverage:last")??{};} catch {}
    // This scheduler metadata survives unrelated sport publications and a
    // failed board publication. Keep only known sports with recent attempts.
    try {
      const stored=await storage.get("coverage:evidence");
      evidenceAttempts=Object.fromEntries(Object.values(feeds).flatMap(s=>{
        const a=stored?.[s];
        return Number.isSafeInteger(a?.slot)&&a.slot<=slot&&slot-a.slot<=7200000&&
          ["roster","history"].includes(a.kind)?[[s,a]]:[];
      }));
    } catch {}
    const available=rotateTargets(previous,slot,9,last).targets;
    const plan=available.length?targetedEvidence(previous,available[0],slot,evidenceAttempts):null;
    if(await extraTarget(storage,slot,available.length,{evidence:!!plan}).catch(()=>false)) {
      evidencePlan=plan;
      if(evidencePlan==="roster"){
        rosterSport=available[0];
        // PropLine documents the free date-filtered lineup route. Ask
        // for the current Pacific date instead of repeating the default
        // query that returned prior-day labels; never add another read.
        dateScopedRoster=rosterSport==="hockey_nhl"&&priorDayNhlRoster(previous,slot);
      }
      if(!evidencePlan)width=2;
      else width=1; // Never also take the second odds read.
    }
    ({targets,rotation}=rotateTargets(previous,slot,width,last));
    focus=targets[0];
    if(!focus) {
      const reservation=await storage.get("coverageReads");
      if(reservation?.slot!==slot||!storage.transaction||!env.PROPLINE_API_KEY||
         !await slotHasFreeQuota(env.PRIZEPICKS_BOARD,slot,Date.now()))return;
      idle=true;
      focus="idle";
      headroom=true;
    }
    oddsOnly=true;
  }
  if(focus && !only && !oddsOnly && (!previous||previous.slot!==slot-900000||!Object.values(feeds).includes(focus))) return;
  // The coordinating Durable Object is the sole writer. Read durable
  // state once per scan, never across scans. Interleaved polls share
  // only a monotonic lower bound, including while a write is pending.
  // Standalone collectors and isolated shards keep their own storage.
  let verified=false;
  async function cooldown() {
    if(writer&&verified)return writer.resumeAt;
    const at=Number(await storage.get("propLineResume")??0);
    if(!Number.isSafeInteger(at)||at<0)throw new TypeError("Invalid cooldown");
    if(!writer)return at;
    writer.resumeAt=Math.max(writer.resumeAt,at);
    verified=true;
    return writer.resumeAt;
  }
  async function pauseUntil(at) {
    if(!Number.isSafeInteger(at)||at<0)throw new TypeError("Invalid cooldown");
    if(writer)at=writer.resumeAt=Math.max(writer.resumeAt,at);
    await storage.put("propLineResume",at);
  }
  let idleRead=false;
  async function extra(path,root=false) {
    if(idleRead||Date.now()<await cooldown()) return null;
    if(oddsOnly&&!idle) {
      const reservedPath=!root && (rosterSport && path===rosterPath(rosterSport) ||
        evidencePlan==="history" && path.startsWith(targets[0]+"/players/"));
      if(!reservedPath||evidenceRead||!headroom)return null;
      evidenceRead=true; // Count attempts even on a failed request.
    }
    try {
      if(idle)idleRead=true;
      const r=await fetch("https://api.prop-line.com/v1/"+(root?"":"sports/")+path,{headers:{Accept:"application/json","X-API-Key":env.PROPLINE_API_KEY},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(6000)});
      headroom=freeHeadroom(r.headers);
      if([429,503].includes(r.status)) {
        const wait=r.headers.get("Retry-After");
        await pauseUntil(Math.max(Date.now()+3600000,(/^\d+$/.test(wait)?Date.now()+Number(wait)*1000:Date.parse(wait))||0));
      }
      if(!r.ok) return {failure:r.status===409?"ambiguous_player":"provider_http_"+r.status};
      const payload=await r.json();
      return payload.data??payload;
    } catch {return null;}
  }
  // Only the scheduled writer can reserve an event. Read only the selected
  // sport locally, leaving all other collectors in their isolated shards.
  let chosen;
  if(!idle&&collectSport&&!only&&env.SPORTSGAMEODDS_API_KEY)try {
    const selected=targets?.map(s=>Object.keys(feeds).find(k=>feeds[k]===s)).find(k=>leagueIDs[k])
      ??(focus?Object.keys(feeds).find(k=>feeds[k]===focus):await storage.get("sgo:next")??"nba");
    if(leagueIDs[selected]&&await reserveEvent(env,storage,slot,Date.now()))chosen=selected;
  } catch { /* A ledger failure must leave the primary feed available. */ }
  const order=targets?targets.map(s=>[Object.keys(feeds).find(k=>feeds[k]===s),s]):Object.entries(feeds);
  for(const [league,sport] of order) {
    if((only&&league!==only)||(targets?!targets.includes(sport):focus&&sport!==focus)) continue;
    if(targets) {
      // Optional second read requires a fresh confirmation from the first
      // response; reserve capacity without assuming remaining entitlement.
      if(attempted.length&&(!headroom||shardFailure||Date.now()<await cooldown()))break;
      attempted.push(sport);
      last[sport]=slot;
      try {await storage.put("coverage:last",last);} catch {}
    }
    if(collectSport) {
      const offerStart=offers.length,candidateStart=candidates.length;
      let stage="readCooldown";
      try {
        const resumeAt=await cooldown();
        stage=chosen===league?"local":"remote";
        let result;
        if(chosen===league) {
          const local=new Map([["propLineResume",resumeAt]]);local.put=local.set;
          const restricted={PRIZEPICKS_BOARD:env.PRIZEPICKS_BOARD,AVAILABILITY_DB:env.AVAILABILITY_DB,
            PROPLINE_API_KEY:env.PROPLINE_API_KEY,SPORTSGAMEODDS_API_KEY:env.SPORTSGAMEODDS_API_KEY};
          result=await collectFreeBoard(restricted,slot,board=>loadContext(board,{cachedQuotesOnly:true,rotate:true}),
            local,null,{only:league,initialHeadroom:headroom,oddsOnly,useSGO:true,rosterRefresh:rosterSport===sport,dateScopedRoster:dateScopedRoster&&rosterSport===sport});
          if(result.sgo) {
            console.log("SportsGameOdds",JSON.stringify(result.sgo));
            if(result.sgo.status.startsWith("http_")||result.sgo.status==="free_quota_unconfirmed_or_low")
              try {await storage.put("sgo:pause",Math.max(Date.now()+3600000,result.sgo.resumeAt??0));} catch {}
          }
        } else result=await collectSport({league,slot,resumeAt,headroom,oddsOnly,rosterRefresh:rosterSport===sport,dateScopedRoster:dateScopedRoster&&rosterSport===sport});
        stage="writeCooldown";
        if(result.resumeAt>resumeAt) await pauseUntil(result.resumeAt);
        stage="merge";
        if(!Array.isArray(result.offers)||!Array.isArray(result.candidates))
          throw new TypeError("Invalid collector lists");
        // Validate before publishing any metadata or sharing candidates with history.
        for(const offer of result.offers) {
          if(!offer||typeof offer!=="object"||Array.isArray(offer)||offer.sport!==sport)
            throw new TypeError("Invalid sport offer");
          offers.push(offer);
        }
        for(const c of result.candidates) {
          if(!Number.isInteger(c?.index)||!result.offers[c.index]||!c.line||!c.price||!c.availability)
            throw new TypeError("Invalid collector candidate");
          const offer=result.offers[c.index],line=c.line,side=line.sides?.[0];
          // Validate the exact index association before enrichment. Missing
          // sides otherwise throw outside this shard's rollback boundary.
          if(!Array.isArray(line.sides)||line.sides.length!==1||!["more","less"].includes(side?.side)||
            side.side.toUpperCase()!==offer.side||side.tier!=="standard"||offer.tier!==side.tier||
            !Number.isFinite(line.line)||!["eventId","eventStart","playerId","player","market","period","league","line","observedAt"]
              .every(k=>line[k]===offer[k])||!Array.isArray(offer.quotes??[])||!Array.isArray(offer.blockers??[]))
            throw new TypeError("Mismatched collector candidate");
          candidates.push({offer,line:c.line,sport,price:{...c.price,prices:offer.quotes??[]},availability:c.availability});
        }
        headroom=result.headroom;
        if(result.evidenceRead)evidenceRead=true;
        if(result.sgo)sgo=result.sgo;
        reports[league]=result.report;
        if(result.holds) holds[league]=result.holds;
        if(result.rosterCoverage) rosterCoverage[league]=result.rosterCoverage;
        if(league==="nba") nbaAvailability=result.nbaAvailability;
      } catch(error) {
        offers.length=offerStart;
        candidates.length=candidateStart;
        // Never log exception text, provider payloads, URLs or arbitrary error names.
        const classified=classifyScanError(error);
        const kind=classified!=="other"?classified:error instanceof TypeError?"type":error instanceof RangeError?"range":
          error instanceof SyntaxError?"syntax":error instanceof DOMException&&error.name==="TimeoutError"?"timeout":"other";
        console.log("Free board collector failure",JSON.stringify({league,slot,stage,kind}));
        collectorFailures.set(sport,{stage,kind});
        reports[league]="collector failed";
        // Unknown headroom after a crashed shard: suppress speculative exploration.
        headroom=false;shardFailure=true;
      }
      console.log("Free board sport",JSON.stringify({league,report:reports[league],sides:offers.length}));
      // Keep a partial same-slot recovery snapshot once the first major
      // sports have published. Do not replace the previous full board or
      // its movement history until the entire collection completes.
      if(!focus&&league==="nba"&&offers.length) {
        try {
          const checks=Object.entries(feeds).filter(([l])=>reports[l]).map(([l,s])=>oddsObservation(s,offers,reports[l],Date.now()));
          await env.PRIZEPICKS_BOARD.put(checkpointKey,JSON.stringify({checkedAt,offers,reports,slot,coverageChecks:checks,version:4,incomplete:true}),{expirationTtl:7200});
          console.log("Free board checkpoint",JSON.stringify({slot,sides:offers.length}));
        } catch {console.log("Partial free board checkpoint unavailable");}
      }
      continue;
    }
    const map=markets[sport.split("_")[0]];
    if(Date.now()<await cooldown()) {reports[league]="cooldown";continue;}
    let stage="request";
    try {
      const url=new URL("https://api.prop-line.com/v1/sports/"+sport+"/odds");
      url.search=new URLSearchParams({markets:Object.keys(map).join(","),max_age:"1500",includeBookIds:"true",
        ...(league==="esports"?{period:"map1"}:{}),bookmakers:["prizepicks",...propLineBooksFor(sport)].join(",")}).toString();
      // A timed-out request has no quota response. Do not inherit another
      // sport's headroom as permission for optional follow-up provider reads.
      headroom=false;
      const response=await fetch(url.href,{headers:{Accept:"application/json","X-API-Key":env.PROPLINE_API_KEY},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(12000)});
      headroom=freeHeadroom(response.headers);
      if(response.status===429 || response.status===503) {
        const retry=response.headers.get("Retry-After");
        await pauseUntil(Math.max(Date.now()+3600000,
          (/^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry))||Date.now()+3600000));
      }
      if(!response.ok) {reports[league]="HTTP "+response.status;continue;}
      stage="response";
      let body=await response.json();
      let rows=[body,body?.events,body?.data,body?.data?.events,body?.odds,body?.data?.odds,body?.results].find(Array.isArray);
      if(!rows) {reports[league]="unexpected odds format";continue;}
      stage="parse";
      const {lines,quotes}=parseSport(rows,league,Date.now(),true);
      const rowCount=rows.length;
      const starts=new Map(rows.map(g=>[String(g.id),g.commence_time]));
      // Release the full provider payload before building indexes and history.
      rows=null;body=null;
      if(useSGO&&only&&lines.length) {
        try {sgo=await supplement(env,league,lines,quotes,slot);}
        catch {sgo={status:"unavailable",league};}
      }
      let prices=priceIndex(quotes,Date.now()),compare=comparisons(quotes,Date.now());
      let roster=null;
      if(lines.length && ["nba","nhl","nfl"].includes(league)) {
        const rosterKey="free-roster/v1/"+sport;
        const requestRoster=!oddsOnly||rosterSport===sport&&headroom;
        // The ordinary full NHL collector already has one lineup read.
        // If its existing retained cache lists only prior-day games with
        // zero exact matches, request today's date on that same read.
        // No extra provider call or fall-back read; old rows never confer proof.
        let fullDateScoped=false;
        if(requestRoster&&!oddsOnly&&league==="nhl")try {
          const priorRoster=await env.PRIZEPICKS_BOARD.get(rosterKey,"json");
          const at=Date.now();
          const receipt=rosterObservation(lines,priorRoster,false,at);
          fullDateScoped=rotationDay.format(at)===rotationDay.format(slot)&&
            priorDayNhlRoster({historyStats:{rosterCoverage:{nhl:receipt}}},at);
        }catch{ /* Use the original unfiltered request if cache is unavailable. */ }
        if(requestRoster) roster=await extra(rosterPath(sport,fullDateScoped));
        try {
          if(!requestRoster) roster=await env.PRIZEPICKS_BOARD.get(rosterKey,"json");
        } catch { /* No confirmation without evidence. */ }
        rosterCoverage[league]=rosterObservation(lines,roster,requestRoster,Date.now());
        if(requestRoster&&(fullDateScoped&&roster!=null||dateScopedRoster&&rosterSport===sport&&evidenceRead))
          rosterCoverage[league].requestedDate=rotationDay.format(slot);
        const malformedField=rosterCoverage[league].malformedField;
        if(malformedField){
          // Stamp only the actual scheduled response; preserve older receipt
          // clocks on cached reads and avoid retaining the invalid raw rows.
          const observedAt=requestRoster?rosterCoverage[league].evaluatedAt:roster?.observedAt;
          roster={failure:"lineup_malformed",malformedField,
            ...(typeof observedAt==="string"?{observedAt}:{})};
          if(requestRoster)rosterCoverage[league].malformedObservedAt=observedAt;
        }
        // Replace older positive evidence after a malformed scheduled read.
        // Do not cache the raw invalid payload or throw away valid odds.
        if(requestRoster&&(malformedField||Array.isArray(roster?.games))) {
          try {await env.PRIZEPICKS_BOARD.put(rosterKey,JSON.stringify(roster),{expirationTtl:3600});}
          catch { /* Cache write failure must not discard current odds. */ }
        }
      }
      // Keep explicit inactive declarations separate from injury report timestamps.
      if(roster?.games) {
        holds[league]=[];
        for(const game of roster.games) for(const club of game.teams??[]) {
          const start=starts.get(String(game.event_id));
          if(!club.team_abbr || !(Date.parse(start)>Date.now()) || !fresh(club.updated_at,Date.now()) ||
            rosterScheduleConflict(game,start)) continue;
          for(const player of club.players??[]) {
            const hold=rosterPlayerHold(player,{definiteOnly:true});
            if(!player.player_name||!hold) continue;
            holds[league].push({leagueKey:league,athleteId:player.player_id,athlete:player.player_name,team:club.team_abbr,eventStart:start,
              status:hold,statusCategory:"inactive",observedAt:club.updated_at,
              sourceUrl:"https://api.prop-line.com/v1/sports/"+sport+"/lineups"});
          }
        }
      }
      stage="evidence";
      const injuries=lines.length && league!=="esports" ? await latestLiveAvailability(env,league):null;
      const checks=lines.map(line=>confirmed(line,roster,injuries,Date.now()));
      const participants=new Map();
      const officialByRow=new Map();
      let profiles=[],defense=[],outs=[],gameHolds=[],assess=()=>null;
      if(league==="nba" && lines.length) {
        try {
          const context=await loadContext({lines},{cachedQuotesOnly:true,rotate:true});
          const officialReport=context.officialReport;
          nbaAvailability={slot,observedAt:new Date().toISOString(),
            ...nbaSummaryCoverage(context.summaryCoverage,Date.now()),
            reportDiagnostic:context.officialReportDiagnostic,reportAt:officialReport?.publishedAt??null,
            reportRows:officialReport?.rows?.length??null,standard:0,identityMapped:0,
            matchedAvailable:0,matchedHold:0,confirmed:0,officialConfirmed:0,withheld:0,availableStillUnconfirmed:0};
          const extraPrices=supplementNBA(lines,quotes,context.quotes,Date.now());
          if(extraPrices.length) {
            quotes.push(...extraPrices);
            prices=priceIndex(quotes,Date.now());
            compare=comparisons(quotes,Date.now());
          }
          try {await rollingNBA(context.players??[],env.PRIZEPICKS_BOARD,Date.now(),team);}
          catch {console.log("Rolling history unavailable");}
          for(const [i,row] of lines.entries()) {
            row.homeClub=row.team;
            const exactGame=matchingNBAEvent(row,context.schedule,Date.now());
            if(exactGame){
              row.canonicalStart=exactGame.start;
              checks[i]=confirmed(row,roster,injuries,Date.now(),{officialGameStart:exactGame.start});
            }
            const matches=(context.players??[]).filter(player=>
              normal(player.player)===normal(row.player) &&
              [row.team,row.opponent].includes(team(player.team)));
            if(matches.length!==1) {
              row.matchFailure=matches.length?"ambiguous_player":"player_history_missing";
              row.team=null;
            }
            else {
              if(team(matches[0].team)===row.opponent) [row.team,row.opponent]=[row.opponent,row.team];
              if(exactGame&&matches[0].id)row.nbaIdentity={eventId:String(exactGame.id),athleteId:String(matches[0].id)};
              if(exactGame&&row.nbaIdentity)officialByRow.set(row,officialGameReports(row,exactGame,matches[0],context.officialReport,Date.now()));
              row.rolling=matches[0].rolling30??matches[0].rolling;
              row.researchWindowKnown=Array.isArray(matches[0].researchGames);
            }
          }
          for(const p of context.players??[]) for(const g of p.games??[]) {
            if(!(g.minutes>0 && Date.parse(g.date)<Date.now())) continue;
            const key=team(p.team)+"|"+g.date;
            if(!participants.has(key)) participants.set(key,new Set());
            participants.get(key).add(normal(p.player));
          }
          profiles=context.profiles??[];
          defense=context.defenses??[];
          if(injuries?.status==="ok"&&fresh(injuries.observedAt,Date.now()))
            outs=injuries.records.filter(r=>["out","inactive"].includes(r.statusCategory) && (!r.sourceUpdatedAt||fresh(r.sourceUpdatedAt,Date.now())));
          const officialHolds=[...officialByRow.values()].flat().filter(r=>r.status!=="Available");
          gameHolds=[...(context.gameReports??[]),...officialHolds].filter(r=>/^(out|inactive|suspended|questionable|doubtful|gtd|day.to.day|game.time.decision)\b/i.test(String(r.status).trim()));
          // Avoid a quadratic join on all books and alternate tiers.
          const byPlayer=new Map();
          for(const q of quotes) {
            const k=normal(q.player);
            if(!byPlayer.has(k)) byPlayer.set(k,[]);
            byPlayer.get(k).push(q);
          }
          // Expanded markets have no validated NBA model, but explicit
          // independent game participation is still valid research evidence.
          // Keep the current roster/identity/injury vetoes and quote clocks.
          const independentClearance=new Map();
          if(context.gameReports?.length||context.starters?.length||context.officialReport)for(const [i,row] of lines.entries()) {
            const a=checks[i],at=Date.now();
            const official=officialByRow.get(row)??[];
            if((!row.expanded&&!official.some(r=>r.status==="Available"))||row.sides[0].tier!=="standard"||a.until>at||
              a.reason!=="availability_unverified"||
              !["lineup_expected","player_not_listed","game_not_listed","no_lineup_feed","lineup_timestamp_stale"].includes(a.detail)||
              injuries?.status!=="ok"||!Array.isArray(injuries.records)||!fresh(injuries.observedAt,at)||
              row.matchFailure||!row.canonicalStart||contextHold(row,gameHolds,at))continue;
            const identity=JSON.stringify([row.eventId,row.eventStart,row.playerId,normal(row.player),row.team,row.opponent]);
            const rosterConflict=(roster?.games??[]).filter(g=>String(g.event_id)===String(row.eventId)).some(g=>
              (g.teams??[]).some(t=>(t.players??[]).some(p=>String(p.player_id)===String(row.playerId)&&team(t.team_abbr)!==row.team)));
            if(rosterConflict||(official.length&&(!Array.isArray(context.availability?.reports)||!fresh(context.availability.checkedAt,at))))continue;
            if(!independentClearance.has(identity))independentClearance.set(identity,nbaExplicitGameClearance(row,{...context,gameReports:[...(context.gameReports??[]),...official]},at));
            const proof=independentClearance.get(identity);
            if(proof?.until>at)checks[i]={until:Math.min(proof.until,Date.parse(injuries.observedAt)+1800000,
              ...(official.length?[Date.parse(context.availability.checkedAt)+1800000,Date.parse(row.canonicalStart)]:[])),
              club:row.team,source:proof.source,...(!row.expanded?{playerId:row.playerId,independent:true}:{})};
          }
          assess=(line,i)=>line.sides[0].tier==="standard"&&!line.expanded?
            assessOffers([line],{...context,directAvailability:{...checks[i],eventId:line.eventId,eventStart:line.eventStart},
              quotes:(byPlayer.get(normal(line.player))??[]).filter(q=>String(q.eventId)===String(line.eventId)&&(!line.playerId||!q.playerId||String(line.playerId)===String(q.playerId)))},Date.now())[0]:null;
        } catch {reports[league]="evidence unavailable";}
      }
      stage="assemble";
      const alternateQuotes=[],nearby=nearbyBooks(quotes,prices);
      for(const [i,line] of lines.entries()) {
        // Only keep one full NBA assessment (including its history) at a time.
        let assessment=null;
        try {assessment=assess(line,i);} catch {reports[league]="evidence unavailable";}
        const [offer]=flatten([line],[assessment],Date.now());
        if(!offer) continue;
        const price=consensus(line,prices,Date.now()),availability=checks[i];
        if(availability.until && availability.until<=Date.now()) availability.reason="availability_unverified";
        Object.assign(offer,{eventId:line.eventId,playerId:line.playerId,sport,rosterIssue:availability.detail??availability.reason,confirmedUntil:availability.until,
          clearance:availability.source,team:league==="nba"?line.team:availability.club});
        // Only direct, exact-athlete positive evidence has a trustworthy
        // source clock for overturning a previously observed hold.
        if(line.playerId!=null && String(availability.playerId)===String(line.playerId) &&
          !availability.reason && availability.source && !availability.independent && availability.until>Date.now())
          offer.clearanceEvidenceAt=availability.until-1800000;
        if(offer.tier==="standard") {
          offer.lineComparison=compare(offer);
          if(line.homeName&&line.awayName)offer.availabilityContext={homeName:line.homeName,awayName:line.awayName,
            ...(line.canonicalStart?{officialGameStart:line.canonicalStart}:{}),
            ...(line.nbaIdentity?{nbaIdentity:line.nbaIdentity}:{})};
        }
        if(price.prices.length) {
          offer.books=price.prices.length;
          offer.consensus=marketStrength(price,offer.side);
          offer.reference=price.score;
          offer.quoteExpiry=price.until;
          if(offer.tier==="standard") {
            offer.quotes=price.prices;
            offer.otherLines=nearby(line,price.prices,Date.now());
          }
          else alternateQuotes.push({offer,prices:price.prices});
        }
        if(league==="nba"&&!line.expanded) {
          const extraHolds=[];
          if(contextHold(line,gameHolds,Date.now())) extraHolds.push("availability_hold");
          const model=assessment?.forecasts?.stats?.[line.sides[0].side];
          if(Number.isFinite(model)&&Number.isFinite(price.score)) offer.modelGap=Math.abs(model-price.score);
          // An independent starter feed can supplement an expected roster,
          // but cannot resolve contradictory game times or malformed evidence.
          const rosterVeto=["event_time_conflict","event_date_conflict","lineup_malformed"].includes(availability.detail) ||
            availability.reason==="injury_report_unavailable";
          if(rosterVeto)extraHolds.push(availability.reason);
          if(!rosterVeto && assessment?.availableUntil>Date.now()) {
            offer.confirmedUntil=assessment.availableUntil;
            offer.clearance??=assessment.starter?"Confirmed starter":"Game report available";
            delete offer.rosterIssue;
          }
          if(availability.until && line.team && team(availability.club)!==line.team) extraHolds.push("player_id_conflict");
          if(line.matchFailure && offer.blockers?.includes("ambiguous_matchup"))
            offer.blockers=offer.blockers.map(b=>b==="ambiguous_matchup"?line.matchFailure:b);
          if(price.reason) extraHolds.push(price.reason);
          if(line.line%1!==.5) extraHolds.push("push_possible");
          if(!line.id) extraHolds.push("missing_projection_id");
          if(availability.reason==="ambiguous_player") extraHolds.push(availability.reason);
          if(assessment?.history?.length>=4) {
            const h=assessment;
            const indices={"points":[0],"rebounds":[1],"assists":[2],"three-pointers":[3],"points + rebounds + assists":[0,1,2]}[h.stat];
            if(indices) {
              const values=h.history.map(g=>indices.reduce((sum,j)=>sum+g.values[j],0)).filter(Number.isFinite);
              offer.opponent=line.opponent;
              offer.workload=workload(h.history,indices);
              if(offer.tier==="standard" && price.score>.5)offer.roleWorkload=roleWorkload(h.history,indices,h.starter);
              offer.environment=environment(profiles,line.team,h.start);
              offer.opposingEnvironment=environment(profiles,line.opponent,h.start);
              offer.defense=defense.find(d=>d.club===line.opponent);
              const absent=new Set(outs.filter(r=>normal(r.athlete)!==normal(line.player)&&team(r.team)===line.team&&(!r.eventId||String(r.eventId)===String(line.eventId))).map(r=>normal(r.athlete)));
              const sample=h.history.map(g=>({...g,club:line.team,nextOpponent:line.opponent,opponent:team(g.opponent),inactive:g.inactive?.map(normal)}));
              for(const g of sample) {
                g.missing=g.inactive?.some(id=>absent.has(id));
                g.played=participants.get(line.team+"|"+g.date);
              }
              offer.splits=roleSplits(sample,values,offer);
              offer.context=contextEstimate(sample,values,h.start,line.homeClub===line.team,[...absent]);
              if(offer.tier==="standard" && price.score>.5) offer.simulation=roleScenarios(h.history,indices,offer);
              const researchValues=(line.rolling??[]).map(v=>indices.reduce((sum,j)=>sum+v[j],0));
              const sampleValues=researchValues.length>=values.length?researchValues:values.slice().reverse();
              offer.history={stats:distribution(sampleValues,line.line,offer.side),
                rates:splits(line.researchWindowKnown?researchValues:sampleValues,offer.side,line.line),
                games:values.length,hits:values.filter(x=>offer.side==="MORE"?x>line.line:x<line.line).length};
            }
          }
          if(availability.reason==="availability_hold"||availability.reason==="player_id_conflict") extraHolds.push(availability.reason);
          if(Number.isFinite(offer.score) && !(price.score>=.60)) extraHolds.push("market_below_threshold");
          // The publication score must match the displayed independent exact-price
          // consensus, and the history agreement must hold for that same consensus.
          if(Number.isFinite(offer.score) && Number.isFinite(model) && Math.abs(model-price.score)>.15)
            extraHolds.push("models_disagree");
          if(price.prices.length>=2 && price.score>.5 && offer.consensus.agree*2<=price.prices.length) extraHolds.push("books_disagree");
          if(price.spread>.10) extraHolds.push("books_disagree");
          if(price.prices.length<2) extraHolds.push("need_two_exact_books");
          if(offer.tier!=="standard") extraHolds.push("alternate_tier");
          if(Number.isFinite(offer.score)) {
            if(!(offer.confirmedUntil>Date.now())) extraHolds.push("availability_unverified");
            else {offer.expiresAt=Math.min(offer.expiresAt,offer.confirmedUntil,price.until);offer.score=price.score;}
          }
          if(rosterVeto || extraHolds.some(x=>["availability_hold","player_id_conflict","ambiguous_player"].includes(x)) ||
             offer.blockers?.includes("availability_hold")) {
            delete offer.confirmedUntil;delete offer.clearance;delete offer.clearanceEvidenceAt;
            delete offer.expiresAt;delete offer.score;
            offer.rosterIssue=availability.detail??availability.reason??"availability_hold";
          }
          if(extraHolds.length) {
            delete offer.score;
            offer.blockers=[...new Set([...(offer.blockers??[]),...extraHolds])];
          }
        } else {
          Object.assign(offer,evaluate(line,price,availability,null,Date.now()));
          if(league==="nba"&&contextHold(line,gameHolds,Date.now())) {
            availability.reason="availability_hold";delete availability.until;
            offer.blockers=[...new Set([...offer.blockers,"availability_hold"])];
            delete offer.confirmedUntil;delete offer.clearance;delete offer.clearanceEvidenceAt;
            delete offer.score;delete offer.expiresAt;offer.rosterIssue="availability_hold";
          }
          // Preserve push-aware last-game evidence for exact two-book Standard
          // integer lines as well. They are cache-only research; evaluate()
          // still blocks push-possible lines and cannot publish an approval.
          const exactResearch=price.prices.length>=2 && Number.isFinite(price.score) && line.playerId && line.id;
          if(offer.tier==="standard" &&
            (line.line%1===.5 ? price.score>.5 || exactResearch : Number.isInteger(line.line) && exactResearch))
            candidates.push({offer,line,sport,price,availability});
        }
        if(line.expanded)offer.marketResearch=true;
        if(league==="nba"&&offer.tier==="standard"&&nbaAvailability) {
          nbaAvailability.standard++;
          if(line.nbaIdentity)nbaAvailability.identityMapped++;
          const official=officialByRow.get(line)?.[0];
          const cleared=offer.confirmedUntil>Date.now();
          if(official?.status==="Available"){
            nbaAvailability.matchedAvailable++;
            if(!cleared)nbaAvailability.availableStillUnconfirmed++;
          }else if(official)nbaAvailability.matchedHold++;
          if(cleared)nbaAvailability.confirmed++;
          if(cleared&&offer.clearance==="NBA official available")nbaAvailability.officialConfirmed++;
          if(offer.blockers?.includes("availability_hold")&&!cleared&&!Number.isFinite(offer.score))nbaAvailability.withheld++;
        }
        offers.push(offer);
      }
      // Preserve exact price comparisons for likely published alternate rows
      // while bounding snapshot growth (the raw archive contains many thousands).
      for(const tier of ["goblin","demon"]) {
        const days=new Map(),calendar=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
        for(const entry of alternateQuotes.filter(e=>e.offer.tier===tier).sort((a,b)=>b.offer.reference-a.offer.reference)) {
          const day=calendar.format(Date.parse(entry.offer.eventStart)),count=days.get(day)??0;
          if(count>=40) continue;
          days.set(day,count+1);entry.offer.quotes=entry.prices;
        }
      }
      reports[league]??=lines.length?"current":rowCount?"no fresh matching lines":"no events";
    } catch (err) {reports[league]=stage+" "+(err?.name==="TimeoutError"?"timeout":"failed");}
    console.log("Free board sport",JSON.stringify({league,report:reports[league],sides:offers.length}));
  }
  if(only) {
    const index=new Map(offers.map((o,i)=>[o,i]));
    return {offers,sgo,nbaAvailability,report:reports[only]??"unavailable",holds:holds[only],rosterCoverage:rosterCoverage[only],headroom,evidenceRead,
      resumeAt:await cooldown(),
      candidates:candidates.map(({offer,line,price,availability})=>{
        const {rolling,...compactLine}=line,{prices,...compactPrice}=price;
        return {index:index.get(offer),line:compactLine,price:compactPrice,availability};
      })};
  }
  for(const [league,sport] of Object.entries(feeds))if(reports[league]){
    const observation=oddsObservation(sport,offers,reports[league],Date.now());
    if(collectorFailures.has(sport))observation.collectorFailure=collectorFailures.get(sport);
    coverageChecks.push(observation);
  }
  const reserved=focus?null:target(offers.filter(o=>!o.marketResearch),slot,Date.now());
  // Late review is optional. Keep its budget reserved even on ambiguous
  // write failure, without losing this scan or scheduling replacement work.
  let reservationFailed=false;
  if(reserved)try {await storage.put("closeReview",{slot:slot+900000,sport:reserved});}
  catch {reservationFailed=true;}
  // One exploratory sport replaces one history lookup, never a core poll.
  // Only use the documented free plan and observed daily quota headers.
  let exploration=0;
  let rotationCheck=focus?"targeted":reservationFailed?"reservation_failed":reserved?"reserved":"quota_unconfirmed";
  if(idle||(!focus&&!reserved)) {

    if(!idle)reports.soccer=reports.tennis=reports.mma=reports.pga=reports.motorsport=reports.cricket="not selected in current rotation";
    if(!shardFailure&&headroom&&Date.now()>=await cooldown()) {
      let seed;
      try {
        if(!await storage.get("exploration:attempts:v1"))
          seed=(await env.PRIZEPICKS_BOARD.get("prop-tracker/v1","json"))?.coverageLedger;
      } catch { /* Missing history starts an ordinary fair rotation. */ }
      const sport=await claimFeed(storage,slot,seed);
      if(!sport)rotationCheck="slot_unavailable";
      else {
      rotationCheck=sport;
      const family=sport.split("_")[0],reportKey=sport==="golf"?"pga":family;
      exploration=1;
      if(discoverySports.includes(sport)){
        // Free, aggregate market inventory, not the paid graded-results API.
        const params=new URLSearchParams({sport,days:"3",periods:"true"});
        const body=await extra("coverage/markets?"+params,true);
        const observation=providerObservation(sport,body,Date.now());
        coverageChecks.push(observation);
        reports[reportKey]=sport+": "+observation.status;
      } else {
        const params=new URLSearchParams({markets:Object.keys(markets[family]).join(","),max_age:"1500",includeBookIds:"true",
          bookmakers:["prizepicks",...propLineBooksFor(sport)].join(",")});
        const body=await extra(sport+"/odds?"+params);
        const rows=[body,body?.events,body?.data?.events,body?.odds,body?.results].find(Array.isArray);
        let status="unavailable";
        if(rows) {
          const {lines,quotes}=parseSport(rows,sport,Date.now(),true);
          const prices=priceIndex(quotes,Date.now()),nearby=nearbyBooks(quotes,prices);
          for(const line of lines) {
            const [offer]=flatten([line],[],Date.now());
            if(!offer)continue;
            const price=consensus(line,prices,Date.now());
            Object.assign(offer,{sport,eventId:line.eventId,playerId:line.playerId,marketResearch:true,
              ...(sport==="mma_ufc"?{eventParticipants:[line.homeName,line.awayName]}:{}),
              blockers:["research_market_unvalidated","availability_unverified",...(price.reason?[price.reason]:[])]});
            if(price.prices.length)Object.assign(offer,{books:price.prices.length,consensus:marketStrength(price,offer.side),
              reference:price.score,quoteExpiry:price.until,quotes:price.prices,
              otherLines:offer.tier==="standard"?nearby(line,price.prices,Date.now()):undefined});
            offers.push(offer);
          }
          status=lines.length?"current":rows.length?"no matching PrizePicks lines":"no events";
        }
        reports[reportKey]=sport+": "+status;
        coverageChecks.push(oddsObservation(sport,offers,status,Date.now()));
      }
      }
    } else {
      rotationCheck=shardFailure?"collector_failure":headroom?"cooldown":"quota_unconfirmed";
    }
  }
  // Keep attempts observable even when no publishable lines exist. Never re-date old offers.
  if(targets&&coverageChecks.length){
    try {
      const kv=env.PRIZEPICKS_BOARD;
      const prior=await kv.get("target-checks/v1","json");
      const ledger=mergeCoverage(prior?.ledger,coverageChecks);
      const lastSportsGameOdds=sgo?{...sgo,checkedAt:new Date(Date.now()).toISOString()}:prior?.lastSportsGameOdds;
      await kv.put("target-checks/v1",JSON.stringify({checkedAt,rotationCheck,ledger,lastSportsGameOdds}),{expirationTtl:86400});
    } catch {console.log("Target check diagnostics unavailable");}
  }
  if(idle){
    if(!offers.some(o=>o.tier==="standard"&&o.quoteExpiry>Date.now()))return;
    targets=[rotationCheck];
  }
  const historyLimit=focus?(evidencePlan==="history"&&headroom&&!shardFailure?1:0):reserved?1:3-exploration;
  progress.stage="history";
  const historyStats=await enrich(candidates,env.PRIZEPICKS_BOARD,extra,Date.now(),historyLimit,{retryShort:!!focus&&evidencePlan==="history"});
  historyStats.exploration=exploration;
  historyStats.rosterCoverage={...previous?.historyStats?.rosterCoverage,...rosterCoverage};
  const latestNBAAvailability=nbaAvailability??(!Object.hasOwn(reports,"nba")?previous?.historyStats?.nbaAvailability:null);
  if(latestNBAAvailability)historyStats.nbaAvailability=latestNBAAvailability;
  if(evidencePlan) {
    Object.assign(historyStats,{evidenceRefresh:evidencePlan,evidenceAttempted:evidenceRead});
    if(evidenceRead&&targets?.[0]) {
      evidenceAttempts[targets[0]]={kind:evidencePlan,slot};
      try {await storage.put("coverage:evidence",evidenceAttempts);} catch {}
    }
  }

  progress.stage="assembly";
  candidates.length=0;
  if(focus) {
    const updated=idle?new Set(targets):new Set((targets??[focus]).filter(s=>["current","no events","no fresh matching lines"].includes(reports[Object.keys(feeds).find(k=>feeds[k]===s)])));
    if(!updated.size){
      // A failed-only coverage turn must not renew the old board or grade
      // new forecasts, but must withdraw its affected recommendations just
      // like a failed shard in a mixed turn. Keep all source clocks intact.
      if(targets&&fresh(previous?.checkedAt,Date.now())){
        const failed=new Set(attempted),at=Date.now();
        let changed=false;
        const rows=previous.offers.map(o=>{
          if(!failed.has(o.sport)||!fresh(o.observedAt,at)||!(Date.parse(o.eventStart)>at))return o;
          changed=true;
          return failedObservation(o);
        });
        if(changed){
          await env.PRIZEPICKS_BOARD.put(key,JSON.stringify({...previous,offers:rows,
            reports:{...previous.reports,...reports},quota:{freeHeadroom:headroom===true}}),{expirationTtl:7200});
        }
      }
      return;
    }
    for(const sport of updated)if(reports[Object.keys(feeds).find(k=>feeds[k]===sport)]==="no events")delete priorToday[sport];
    // Keep expired targets out of rotation when all of their games have ended.
    if(rotation&&targets)rotation=rotation.filter(s=>!updated.has(s)||offers.some(o=>o.sport===s&&Date.parse(o.eventStart)>slot))
      .sort((a,b)=>(last[a]??0)-(last[b]??0));
    if(!rotation)rotation=previous.rotation;
    if(targets) focus=[...updated].join(",");
    if(oddsOnly) {
      const holdsByGame=new Map();
      for(const old of previous.offers)if(updated.has(old.sport) && old.blockers?.includes("availability_hold")){
        const key=JSON.stringify([old.sport,String(old.eventId)]);
        if(!holdsByGame.has(key))holdsByGame.set(key,[]);
        holdsByGame.get(key).push(old);
      }
      const at=Date.now(),measured=previous.evidenceMeasuredAt;
      for(const o of offers){
        const start=Date.parse(o.eventStart);
        const priorHolds=(holdsByGame.get(JSON.stringify([o.sport,String(o.eventId)]))??[]).filter(old=>
          (!Number.isFinite(Date.parse(old.eventStart)) || Date.parse(old.eventStart)===start) &&
          (normal(old.player)===normal(o.player) || (o.playerId!=null && String(old.playerId)===String(o.playerId))));
        if(!priorHolds.length)continue;
        // Missing injury rows cannot remove an earlier hold. A targeted
        // full reassessment can remove it only with an exact, explicit
        // positive declaration newer than the prior board measurement.
        const newerPositive=Number.isSafeInteger(measured) && measured<at &&
          Number.isFinite(o.clearanceEvidenceAt) && o.clearanceEvidenceAt>measured && o.clearanceEvidenceAt<=at &&
          o.confirmedUntil>at && o.playerId!=null && o.eventId!=null && start>at &&
          !o.blockers?.some(b=>["availability_hold","player_id_conflict","ambiguous_player","injury_report_unavailable","availability_unverified"].includes(b)) &&
          priorHolds.every(old=>old.playerId!=null && String(old.playerId)===String(o.playerId) &&
            normal(old.player)===normal(o.player) && Date.parse(old.eventStart)===start);
        if(newerPositive)continue;
        o.blockers=[...new Set([...(o.blockers??[]),"availability_hold"])];
        delete o.score;delete o.expiresAt;delete o.confirmedUntil;delete o.clearance;delete o.clearanceEvidenceAt;
      }
      const priorSports=new Set(previous.offers.filter(o=>fresh(o.observedAt,Date.now())).map(o=>o.sport));
      // A successful refresh is authoritative even when prices or rows disappear.
      const removed=previous.offers.some(o=>updated.has(o.sport));
      if(!removed && !offers.some(o=>o.tier==="standard"&&o.quoteExpiry>Date.now()) &&
         !offers.some(o=>o.tier==="standard" && fresh(o.observedAt,Date.now()) &&
           !priorSports.has(o.sport))) return;
    }
    // Distinguish a failed second collector from an untouched sport.
    const failed=new Set(attempted.filter(s=>!updated.has(s)));
    for(const o of previous.offers) {
      if(updated.has(o.sport)||!fresh(o.observedAt,Date.now())||!(Date.parse(o.eventStart)>Date.now()))continue;
      if(failed.has(o.sport))offers.push(failedObservation(o));
      else {offers.push(o);retained.add(o);}
    }
    for(const [k,v] of Object.entries(previous.reports??{})) if(!Object.hasOwn(reports,k)) reports[k]=v;
    try {
      const priorHolds=await env.PRIZEPICKS_BOARD.get("roster-holds/v1","json");
      for(const [k,v] of Object.entries(priorHolds??{})) if(!holds[k]) holds[k]=v;
    } catch {
      // Preserve the shared supplement when unrefreshed league holds could not be read.
      saveRosterHolds=false;
      console.log("Prior roster supplement unavailable");
    }
  }
  let lastSportsGameOdds,priorEvidence;
  try {
    const prior=previous??await env.PRIZEPICKS_BOARD.get(key,"json");
    lastSportsGameOdds=prior?.lastSportsGameOdds??
      (prior?.historyStats?.sportsGameOdds&&!["idle","not_configured"].includes(prior.historyStats.sportsGameOdds.status)?
        {...prior.historyStats.sportsGameOdds,checkedAt:prior.checkedAt}:undefined);
    if(Array.isArray(prior?.offers)) {
      try {if(Number.isSafeInteger(prior.evidenceMeasuredAt))priorEvidence=exactEvidenceCohort(prior.offers,prior.evidenceMeasuredAt);}
      catch {console.log("Prior evidence comparison unavailable");}
      if(!focus){
        const failed=new Set(Object.entries(feeds).filter(([l])=> /failed|timeout|unavailable|unexpected odds format|^HTTP 5/.test(reports[l]??"") || reports[l]==="cooldown").map(([,s])=>s));
        // A full failed shard can lose every old quote to freshness expiry.
        // Preserve its prior same-day horizon solely to schedule recovery,
        // just as targeted polls do. Do not carry it for authoritative
        // successful/no-events sports, nor revive stale prices or clearance.
        for(const [sport,end] of Object.entries(todaySportEnds(prior,slot)))
          if(failed.has(sport))priorToday[sport]=end;
        const fetched=new Set(offers.map(o=>o.sport));
        for(const o of prior.offers)if(failed.has(o.sport)&&!fetched.has(o.sport)&&fresh(o.observedAt,Date.now())&&Date.parse(o.eventStart)>Date.now()){
          offers.push(failedObservation(o));
        }
      }
      movement(offers,prior.offers);openingLines(offers,prior.offers);
    }
  } catch { console.log("Prior board unavailable"); }
  await recheckRetainedAvailability(env,offers,Date.now(),retained);
  if(sgo)lastSportsGameOdds={...sgo,checkedAt:new Date(Date.now()).toISOString()};
  previous=null;
  if(!focus) {
    const active=coverageOrder({offers},slot);
    rotation=active;
    try {
      const last=await storage.get("coverage:last")??{};
      rotation=active.sort((a,b)=>(last[a]??0)-(last[b]??0));
      const choices=rotation.map(s=>Object.keys(feeds).find(k=>feeds[k]===s)).filter(k=>leagueIDs[k]);
      const prior=await storage.get("sgo:next");
      if(choices.length)await storage.put("sgo:next",choices[(choices.indexOf(prior)+1)%choices.length]);
    } catch { /* Optional rotation metadata must not prevent publication. */ }
  }
  historyStats.sportsGameOdds=sgo??{status:env.SPORTSGAMEODDS_API_KEY?"idle":"not_configured"};
  const evidenceMeasuredAt=Date.now();
  let evidenceComparison;
  try {evidenceComparison=compareExactEvidence(priorEvidence,exactEvidenceCohort(offers,evidenceMeasuredAt));}
  catch {console.log("Exact evidence comparison unavailable");}
  const snapshot={checkedAt,offers,reports,slot,historyStats,lastSportsGameOdds,focus,rotation,coverageChecks,rotationCheck,
    evidenceMeasuredAt,evidenceComparison,
    todaySportEnds:todaySportEnds({todaySportEnds:priorToday,offers},slot),quota:{freeHeadroom:headroom===true},version:4};
  if(saveRosterHolds) {
    try {await env.PRIZEPICKS_BOARD.put("roster-holds/v1",JSON.stringify(holds),{expirationTtl:1800});}
    catch {console.log("Roster supplement unavailable");}
  }
  progress.stage="publish";
  // Make current lines durable before potentially expensive archive grading.
  // If the isolate resets afterwards, the public reader still has the board.
  await env.PRIZEPICKS_BOARD.put(key,JSON.stringify(snapshot),{expirationTtl:7200});
  console.log("Free board",JSON.stringify({checkedAt,reports,sides:offers.length}));
  try {await storage.put("freeBoardPublishedSlot",slot);}
  catch {console.log("Free board publication marker unavailable");}
  try {
    progress.stage="tracking";
    snapshot.results=await track(env.PRIZEPICKS_BOARD,snapshot,extra,Date.now(),!focus,env.PRIZEPICKS_HISTORY_DB,headroom&&!shardFailure);
    progress.stage="summary";
    await env.PRIZEPICKS_BOARD.put(key,JSON.stringify(snapshot),{expirationTtl:7200});
  } catch(error) {progress.failed=true;progress.kind=classifyScanError(error);console.log("Pregame tracker unavailable; current board retained");}
}

// Late free-source evidence is tied to the exact odds publication. Never
// rewrite the primary KV board or revive prices if another writer supersedes it.
const lateNBAKey=snapshot=>"free-board/late-nba-v1/"+snapshot.slot+"/"+snapshot.evidenceMeasuredAt;
const lateNBAReasons=new Set(["lineup_expected","player_not_listed","game_not_listed","no_lineup_feed","lineup_timestamp_stale"]);
const lateNBAHolds=new Set(["availability_hold","player_id_conflict","ambiguous_player","refresh_failed","injury_report_unavailable"]);
const lateNBAReportMatchPriority={noExact:0,otherExact:1,timedAvailable:2,undatedAdverse:3,timedAdverse:4};
const lateNBACheckWindow=75*60000;
const lateNBAIdentity=o=>JSON.stringify([o.sport,o.eventId,o.eventStart,o.playerId,normal(o.player),o.market,o.period,o.side,o.line,o.observedAt,o.quoteExpiry,
  o.team,o.availabilityContext?.homeName,o.availabilityContext?.awayName,o.availabilityContext?.officialGameStart,
  o.availabilityContext?.nbaIdentity?.eventId,o.availabilityContext?.nbaIdentity?.athleteId]);
// Separate the historical near-tip cohort from eligibility for the free
// independent recheck. All exclusion counters are aggregate only.
function lateNBAHistorical(o,now) {
  const start=Date.parse(o.eventStart);
  return o.league==="NBA"&&o.tier==="standard"&&start>now&&start-now<=lateNBACheckWindow&&
    fresh(o.observedAt,now)&&o.quoteExpiry>now&&retainedPairs(o,now).length>=2&&o.history?.games>=4;
}
function lateNBAExclusion(o,now) {
  const m=o.availabilityContext,canonical=Date.parse(m?.officialGameStart),start=Date.parse(o.eventStart);
  if(o.blockers?.some(b=>lateNBAHolds.has(b)))return "adverse_or_conflict";
  if(!o.eventId||!o.playerId||!o.team||!m?.nbaIdentity?.eventId||!m.nbaIdentity.athleteId||!m.homeName||!m.awayName)return "independent_identity_missing";
  if(!(canonical>now&&canonical-now<=lateNBACheckWindow&&Math.abs(canonical-start)<=15*60000))return "outside_exact_tip_window";
  if(!(o.confirmedUntil>now)&&!lateNBAReasons.has(o.rosterIssue))return "other_roster_blocker";
  return null;
}
function lateNBACandidate(o,now) {return lateNBAHistorical(o,now)&&!lateNBAExclusion(o,now);}
export async function recheckLateSupplementalNBA(env,load,now=Date.now()) {
  const kv=env.PRIZEPICKS_BOARD;
  if(!kv)return;
  const snapshot=await kv.get(key,"json");
  if(!fresh(snapshot?.checkedAt,now)||!Number.isSafeInteger(snapshot.slot)||
    !Number.isSafeInteger(snapshot.evidenceMeasuredAt)||!Array.isArray(snapshot.offers))return;
  const historical=snapshot.offers.filter(o=>lateNBAHistorical(o,now));
  if(!historical.length)return;
  const exclusions={},candidates=[],confirmedRows=[];
  for(const o of historical) {
    const reason=lateNBAExclusion(o,now);
    if(o.confirmedUntil>now){
      if(!reason)confirmedRows.push(o);
    }else if(reason)exclusions[reason]=(exclusions[reason]??0)+1;
    else candidates.push(o);
  }
  const proofs={},officialHolds={},gameReportHolds={};
  const receiptKey=lateNBAKey(snapshot);
  const prior=await kv.get(receiptKey,"json");
  if(Date.parse(prior?.observedAt)>=now)return;
  const receipt={slot:snapshot.slot,checkedAt:snapshot.checkedAt,measuredAt:snapshot.evidenceMeasuredAt,
    observedAt:new Date(now).toISOString(),historical:historical.filter(o=>!(o.confirmedUntil>now)).length,candidates:candidates.length,alreadyConfirmed:confirmedRows.length,exclusions,proofs,officialHolds,gameReportHolds,sourceStatus:"not_needed"};
  // No model, odds, history or paid provider read is made by this late pass.
  const checks=[...candidates,...confirmedRows];
  const [context,injuries,roster]=checks.length?await Promise.all([
    load().catch(()=>null),latestLiveAvailability(env,"nba",now),
    kv.get("free-roster/v1/basketball_nba","json").catch(()=>({failure:"cache unavailable"}))]):[null,null,null];
  const at=Date.now();
  const validLineups=Array.isArray(context?.starters)&&Array.isArray(context?.gameReports),
    validAvailability=Array.isArray(context?.availability?.reports)&&fresh(context.availability.checkedAt,at);
  const validContext=validLineups&&validAvailability;
  const validInjuries=injuries?.status==="ok"&&Array.isArray(injuries.records)&&fresh(injuries.observedAt,at);
  const validRoster=!rosterPayloadIssue(roster)&&!roster?.failure;
  if(checks.length) {
    receipt.sourceStatus=validContext?"observed":"unavailable";
    receipt.starterTeams=Array.isArray(context?.starters)?context.starters.length:null;
    receipt.gameReports=Array.isArray(context?.gameReports)?context.gameReports.length:null;
    Object.assign(receipt,nbaSummaryCoverage(context?.summaryCoverage,at));
    if(Array.isArray(context?.gameReports))receipt.gameReportMatches={checked:0,timedAvailable:0,timedAdverse:0,undatedAdverse:0,otherExact:0,noExact:0};
    receipt.officialReportAt=context?.officialReport?.publishedAt??null;
    receipt.officialReportRows=context?.officialReport?.rows?.length??null;
    receipt.officialReportDiagnostic=context?.officialReportDiagnostic??null;
    receipt.lineupStatus=validLineups?receipt.summaryCoverageStatus==="partial"?"partial":receipt.summaryCoverageStatus==="unavailable"?"summary_unavailable":"observed":context?.lineupReadStatus==="rejected"?"fetch_error":"invalid_payload";
    receipt.availabilityStatus=validAvailability?"observed":context?.availabilityReadStatus==="rejected"?"fetch_error":
      Array.isArray(context?.availability?.reports)?"invalid_clock":"invalid_payload";
    receipt.availabilityCheckedAt=typeof context?.availability?.checkedAt==="string"&&Number.isFinite(Date.parse(context.availability.checkedAt))?
      new Date(context.availability.checkedAt).toISOString():null;
    receipt.injuryCache=validInjuries?"fresh":"unavailable";
    receipt.rosterCache=validRoster?(roster?"available":"missing"):"unavailable";
  }
  for(const o of checks) {
    if(!lateNBACandidate(o,at))continue;
    const m=o.availabilityContext,club=team(o.team),clubs=[m.homeName,m.awayName].map(team);
    if(new Set(clubs).size!==2||!clubs.includes(club))continue;
    const line={...o,...m,team:club,opponent:clubs.find(c=>c!==club)};
    const game={id:m.nbaIdentity.eventId,start:m.officialGameStart,teams:clubs},athlete={id:m.nbaIdentity.athleteId,player:o.player,team:club};
    const official=officialGameReports(line,game,athlete,context?.officialReport,at);
    const sideKey=lateNBAIdentity(o);
    // A fresh exact league hold can withdraw clearance even if the other
    // sources fail. Keep it for its original lifetime on this publication.
    const adverse=official.find(r=>r.status!=="Available");
    const holdUntil=adverse?Math.min(Date.parse(adverse.updatedAt)+1800000,Date.parse(game.start),o.quoteExpiry):0;
    const priorUntil=prior?.officialHolds?.[sideKey];
    const heldUntil=Math.max(holdUntil,Number.isFinite(priorUntil)?priorUntil:0);
    if(heldUntil>at)officialHolds[sideKey]=heldUntil;
    // The independent game-summary feed can also withdraw a prior positive
    // without the PDF or general injury feed. Require its preserved event
    // ID, exact canonical tip, athlete ID/name and club. Do not stamp an
    // undated adverse declaration as fresh source evidence: the receipt only
    // bounds the negative veto and cannot establish a new clearance.
    let reportUntil=0,matchKind="noExact";
    const observeMatch=kind=>{if(lateNBAReportMatchPriority[kind]>lateNBAReportMatchPriority[matchKind])matchKind=kind;};
    if(Array.isArray(context?.gameReports))for(const r of context.gameReports){
      if(!r||String(r.eventId??"")!==String(game.id)||String(r.id??"")!==String(athlete.id)||
        normal(r.player)!==normal(athlete.player)||team(r.team)!==club)continue;
      if(typeof r.eventStart==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(r.eventStart)&&Date.parse(r.eventStart)===Date.parse(game.start))observeMatch("otherExact");
      if(!currentNBAGameReport(r,{start:Date.parse(game.start),athleteId:athlete.id,player:athlete.player,club},at))continue;
      const sourceClock=typeof r.updatedAt==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(r.updatedAt)&&Number.isFinite(Date.parse(r.updatedAt));
      if(!riskyAvailabilityStatus(r.status)){
        if(sourceClock&&/^(?:available|active|confirmed available)$/i.test(String(r.status).trim()))observeMatch("timedAvailable");
        continue;
      }
      observeMatch(sourceClock?"timedAdverse":"undatedAdverse");
      const bound=sourceClock?Date.parse(r.updatedAt)+1800000:now+1800000;
      reportUntil=Math.max(reportUntil,Math.min(bound,Date.parse(game.start),o.quoteExpiry));
    }
    if(receipt.gameReportMatches){receipt.gameReportMatches.checked++;receipt.gameReportMatches[matchKind]++;}
    const priorReportUntil=prior?.gameReportHolds?.[sideKey];
    reportUntil=Math.max(reportUntil,Number.isFinite(priorReportUntil)?priorReportUntil:0);
    if(reportUntil>at)gameReportHolds[sideKey]=reportUntil;
    if(heldUntil>at||reportUntil>at)continue;
    if(o.confirmedUntil>at||!validContext||!validInjuries||!validRoster)continue;
    const current=confirmed(line,roster,injuries,at,{officialGameStart:m.officialGameStart});
    // A wrong-club projected roster is a contradiction, not permission
    // to identify a different athlete through a free-source starting list.
    const rosterConflict=(roster?.games??[]).filter(g=>String(g.event_id)===String(o.eventId)).some(g=>
      (g.teams??[]).some(t=>(t.players??[]).some(p=>String(p.player_id)===String(o.playerId)&&team(t.team_abbr)!==club)));
    if(rosterConflict||current.reason&&!lateNBAReasons.has(current.detail)||
      current.until&&team(current.club)!==club)continue;
    const proof=nbaExplicitGameClearance(line,{...context,schedule:[game],players:[athlete],gameReports:[...context.gameReports,...official],
      directAvailability:{...current,eventId:line.eventId,eventStart:line.eventStart}},at);
    if(!proof)continue;
    const until=Math.min(proof.until,Date.parse(injuries.observedAt)+1800000,Date.parse(context.availability.checkedAt)+1800000,
      Date.parse(m.officialGameStart),o.quoteExpiry);
    if(until>at)proofs[sideKey]={until,source:proof.source};
  }
  // Separate publication keys prevent an old-board pass from replacing a
  // newer publication. For repeated checks of the same board, skip an
  // already-observed newer receipt. The original clocks bound every proof.
  const latest=await kv.get(receiptKey,"json");
  if(Date.parse(latest?.observedAt)>=now)return;
  await kv.put(receiptKey,JSON.stringify(receipt),{expirationTtl:1800});
  return true;
}
export async function applyLateSupplementalNBA(env,snapshot,offers,now) {
  if(!offers.some(o=>lateNBAHistorical(o,now)))return null;
  let receipt;
  try{receipt=await env.PRIZEPICKS_BOARD.get(lateNBAKey(snapshot),"json");}catch{return null;}
  if(!fresh(receipt?.observedAt,now)||receipt.slot!==snapshot.slot||receipt.checkedAt!==snapshot.checkedAt||
    receipt.measuredAt!==snapshot.evidenceMeasuredAt||!receipt.proofs)return null;
  const applied=new Set();
  let officialHeld=0,gameReportHeld=0;
  for(let i=0;i<offers.length;i++){
    const o=offers[i];
    if(!lateNBACandidate(o,now))continue;
    const sideKey=lateNBAIdentity(o);
    const heldUntil=receipt.officialHolds?.[sideKey];
    const reportUntil=receipt.gameReportHolds?.[sideKey];
    if(Number.isFinite(heldUntil)&&heldUntil>now&&heldUntil<=Date.parse(receipt.observedAt)+1800000){
      offers[i]=revokeClearance(o,"availability_hold","nba_official_hold");
      officialHeld++;
      continue;
    }
    if(Number.isFinite(reportUntil)&&reportUntil>now&&reportUntil<=Date.parse(receipt.observedAt)+1800000){
      offers[i]=revokeClearance(o,"availability_hold","nba_game_report_hold");
      gameReportHeld++;
      continue;
    }
    if(o.confirmedUntil>now)continue;
    const proof=receipt.proofs[sideKey];
    if(!proof||!Number.isFinite(proof.until)||proof.until<=now||proof.until>Date.parse(receipt.observedAt)+1800000||
      !["Confirmed starter","Confirmed active","Confirmed bench","Game report available","NBA official available"].includes(proof.source))continue;
    const row={...o,confirmedUntil:proof.until,clearance:proof.source,
      blockers:[...new Set([...(o.blockers??[]).filter(b=>b!=="availability_unverified"),"full_reassessment_required"])]};
    delete row.rosterIssue;delete row.score;delete row.expiresAt;delete row.clearanceEvidenceAt;
    offers[i]=row;applied.add(row);
  }
  return {observedAt:receipt.observedAt,historical:receipt.historical,candidates:receipt.candidates,alreadyConfirmed:receipt.alreadyConfirmed,officialHeld,gameReportHeld,exclusions:receipt.exclusions,sourceStatus:receipt.sourceStatus,starterTeams:receipt.starterTeams,gameReports:receipt.gameReports,gameReportMatches:receipt.gameReportMatches,officialReportAt:receipt.officialReportAt,officialReportRows:receipt.officialReportRows,officialReportDiagnostic:receipt.officialReportDiagnostic,lineupStatus:receipt.lineupStatus,summaryCoverageStatus:receipt.summaryCoverageStatus,summaryCoverage:receipt.summaryCoverage,availabilityStatus:receipt.availabilityStatus,availabilityCheckedAt:receipt.availabilityCheckedAt,injuryCache:receipt.injuryCache,rosterCache:receipt.rosterCache,applied};
}

export async function combinedFeed(env,readBoard,now=Date.now()) {
  const external=await readPropResearchFeed(env,now);
  if(external.status!=="not_connected" || !env.PRIZEPICKS_BOARD || !env.PRIZEPICKS_API_KEY && !env.PROPLINE_API_KEY) return external;
  const kv=env.PRIZEPICKS_BOARD;
  let snapshot,primaryFailed=false;
  try {snapshot=await kv.get(key,"json");} catch {primaryFailed=true;}
  const observedClock=at=>typeof at==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(at)&&Date.parse(at)<=now?Date.parse(at):NaN;
  const liveOffer=o=>fresh(o?.observedAt,now)&&Date.parse(o.eventStart)>now;
  const hasLiveOffers=board=>fresh(board?.checkedAt,now)&&Array.isArray(board.offers)&&board.offers.some(liveOffer);
  // Prefer an intact full board with live offers. A fresh publication
  // clock alone does not guarantee that its individual offers are current.
  // A fresh primary with no live offers requires a usable replacement.
  // For a stale/missing primary a fresh empty checkpoint still supplies
  // collection provenance, without publishing any stale or missing offers.
  if(!hasLiveOffers(snapshot)) {
    const primaryAt=observedClock(snapshot?.checkedAt),primaryFresh=fresh(snapshot?.checkedAt,now);
    // Release obsolete offers before loading the existing checkpoint.
    if(Array.isArray(snapshot?.offers)) snapshot={...snapshot,receivedCount:snapshot.offers.length,offers:null};
    try {
      const partial=await kv.get(checkpointKey,"json");
      if(fresh(partial?.checkedAt,now)&&(!primaryFresh||hasLiveOffers(partial))&&
         (!Number.isFinite(primaryAt)||observedClock(partial.checkedAt)>primaryAt)) snapshot=partial;
    } catch { /* A checkpoint must never create a provider read. */ }
  }
  if(primaryFailed&&!snapshot&&!env.PRIZEPICKS_API_KEY) return {status:"unavailable",offers:[]};
  let board=null;
  if(env.PRIZEPICKS_API_KEY) {
    try {board=await readBoard();} catch { /* Independent free snapshot remains usable. */ }
  }
  const rows=board?.connected && !board.savedBoard ? board.lines??[] : [];
  const evidence=new Map((board?.evidence??[]).map(row=>[row.id,row]));
  const native=flatten(rows,rows.map(row=>evidence.get(row.id)),now);
  const live=fresh(snapshot?.checkedAt,now);
  const supplemental=live&&Array.isArray(snapshot.offers)?snapshot.offers.filter(liveOffer):[];
  const lateNBA=live?await applyLateSupplementalNBA(env,snapshot,supplemental,now):null;
  await recheckRetainedAvailability(env,supplemental,now);
  const offers=[...native,...supplemental];
  // Keep the independent paper record readable after the overnight board expires.
  let archive;
  if(!latestScheduledEvidence(snapshot,null,now) || !snapshot?.results || snapshot?.models?.scoreEvidenceVersion!==scoreEvidenceVersion || !snapshot?.models?.study || !snapshot?.models?.quality || !snapshot?.coverageLedger || !snapshot?.models?.walkForward || !snapshot?.historicalCoverage) {
    try {archive=await kv.get("prop-tracker/v1","json");} catch {}
  }
  let models=snapshot?.models;
  if((models?.scoreEvidenceVersion!==scoreEvidenceVersion||!models?.study) && Array.isArray(archive?.rows)) {
    const recent=firstPublications(archive.rows).filter(r=>r.kind!=="research"&&r.capturedAt>=now-30*86400000);
    models={paired:[],late:0,better:0,same:0,...models,scoreEvidenceVersion,cutoffs:replayThresholds(recent,now),study:measurements(recent,now),probabilityScores:pairedScores(recent,now),quality:researchQuality(recent,now),
      topTenPerformance:Array.isArray(archive.topTenRows)?topTenPerformance(archive.topTenRows,now):undefined,
      walkForward:walkForwardResearch(recent,now)};
  }
  if(models&&models.scoreEvidenceVersion!==scoreEvidenceVersion) {
    // Never present an outdated score series as verified when its source archive is unavailable.
    const {cutoffs,study,probabilityScores,quality,topTenPerformance:oldTopTen,walkForward:oldWalkForward,...rest}=models;
    models=rest;
  }
  if(models?.study && !models.quality && Array.isArray(archive?.rows)) {
    const recent=firstPublications(archive.rows).filter(r=>r.kind!=="research");
    models={...models,quality:researchQuality(recent,now)};
  }
  if(archive?.gradingSummary&&!models?.gradingQueue)models={...models,gradingQueue:archive.gradingSummary};
  if(archive?.settledHistorySummary&&!models?.settledHistory)models={...models,settledHistory:archive.settledHistorySummary};
  if(archive?.confidenceStudySummary&&!models?.confidenceChallenger)models={...models,confidenceChallenger:archive.confidenceStudySummary};
  if(Array.isArray(archive?.topTenRows)&&!models?.topTenPerformance)
    models={...models,topTenPerformance:topTenPerformance(archive.topTenRows,now)};
  if(Array.isArray(archive?.rows)&&!models?.walkForward){
    const recent=firstPublications(archive.rows).filter(r=>r.kind!=="research");
    models={...models,walkForward:walkForwardResearch(recent,now)};
  }
  const retainedCoverage=Array.isArray(archive?.rows)?historicalCoverage([...firstPublications(archive.rows),...(archive.topTenRows??[])],now):(snapshot?.models?.scoreEvidenceVersion===scoreEvidenceVersion?snapshot?.historicalCoverage??[]:[]);
  const nativeStamp=native.length&&Number.isFinite(observedClock(board.lastSuccessfulCheckAt))?board.lastSuccessfulCheckAt:null;
  const checkedAt=[nativeStamp,snapshot?.checkedAt].filter(at=>Number.isFinite(observedClock(at))).sort((a,b)=>observedClock(a)-observedClock(b)).at(-1);
  const receipt=latestScheduledEvidence(snapshot,archive?.lastScheduledEvidenceComparison,now);
  const nonemptyReceipt=latestScheduledEvidence(snapshot,[snapshot?.lastNonemptyScheduledEvidenceComparison,archive?.lastNonemptyScheduledEvidenceComparison,archive?.lastScheduledEvidenceComparison],now,true);
  const scheduledEvidence=scheduledEvidenceStatus(snapshot,nativeStamp,receipt,models?.gradingQueue,now);
  const coreReports=Object.entries(snapshot?.reports??{}).filter(([k])=>!["soccer","tennis","mma","pga","motorsport","cricket"].includes(k)).map(([,v])=>v);
  const failed=live && coreReports.length>=8 &&
    coreReports.every(v=>["unavailable","request failed","request timeout","response failed","parse failed","evidence failed","assemble failed","collector failed"].includes(v));
  // Migrate a pre-upgrade snapshot through the same single-slot recovery
  // ledger. Never add an unbounded client-triggered provider fetch.
  const obsolete=live && snapshot.version===undefined && Number.isFinite(snapshot.slot);
  return {received:native.length+(snapshot?.offers?.length??snapshot?.receivedCount??0),retrySlot:failed||obsolete?snapshot.slot:undefined,status:offers.length?"current":failed?"unavailable":live?"empty":snapshot||rows.length?"stale":"waiting",
    checkedAt,offers,reports:snapshot?.reports,historicalCoverage:retainedCoverage,coverageLedger:mergeCoverage(archive?.coverageLedger??snapshot?.coverageLedger,snapshot?.coverageChecks),historyStats:live?{...snapshot.historyStats,...(lateNBA?{lateNBA:{observedAt:lateNBA.observedAt,historical:lateNBA.historical,candidates:lateNBA.candidates,alreadyConfirmed:lateNBA.alreadyConfirmed,officialHeld:lateNBA.officialHeld,gameReportHeld:lateNBA.gameReportHeld,exclusions:lateNBA.exclusions,sourceStatus:lateNBA.sourceStatus,starterTeams:lateNBA.starterTeams,gameReports:lateNBA.gameReports,gameReportMatches:lateNBA.gameReportMatches,officialReportAt:lateNBA.officialReportAt,officialReportRows:lateNBA.officialReportRows,officialReportDiagnostic:lateNBA.officialReportDiagnostic,lineupStatus:lateNBA.lineupStatus,summaryCoverageStatus:lateNBA.summaryCoverageStatus,summaryCoverage:lateNBA.summaryCoverage,availabilityStatus:lateNBA.availabilityStatus,availabilityCheckedAt:lateNBA.availabilityCheckedAt,officialConfirmed:supplemental.filter(o=>lateNBA.applied.has(o)&&o.confirmedUntil>now&&o.clearance==="NBA official available").length,injuryCache:lateNBA.injuryCache,rosterCache:lateNBA.rosterCache,confirmed:supplemental.filter(o=>lateNBA.applied.has(o)&&o.confirmedUntil>now).length}}:{})}:null,evidenceComparison:scheduledEvidence.comparison.status==="current_supplemental"?receipt.comparison:null,lastScheduledEvidenceComparison:receipt,lastNonemptyScheduledEvidenceComparison:nonemptyReceipt,scheduledEvidence,focus:live?snapshot.focus:null,models,results:snapshot?.results??archive?.summary,audit:snapshot?.audit??archive?.audit,validation:snapshot?.validation??archive?.validation,partial:true};
}


