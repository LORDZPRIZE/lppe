import {mappedStat,signedStat,validPropStat,sportDistributionResearch} from "./propline-markets.js";
// Exact market keys include the provider event and period. No synthetic DFS prices.
import {canonicalPropBook,independentBookPairs} from "./prop-evidence.js";
import {historicalLineResearch} from "./prop-coverage-inventory.js";
import {gameFeatures,matchup} from "./prop-matchups.js";
import {splits,assists,distribution} from "./prop-insights.js";
import {teamCode} from "../fanduel-optimizer.js";
export const normal=x=>String(x??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
const identity=o=>JSON.stringify([o.league,String(o.eventId),when(o.eventStart),normal(o.player),o.period,o.market,o.line]);
const athleteIdentity=o=>JSON.stringify([o.league,String(o.eventId),when(o.eventStart),normal(o.player)]);
const age=1800000;
const when=s=>typeof s==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const implied=n=>n>0?100/(100+n):-n/(100-n);

// Record stable identity separately from the latest quote pair so a
// replacement price cannot erase a still-fresh competing athlete.
export function recordQuoteIdentity(evidence,q,t){
  if(!Number.isFinite(t)||!Number.isFinite(when(q.eventStart))||!q.eventId||!normal(q.player)||q.playerId==null||!String(q.playerId))return;
  const athlete=athleteIdentity(q),id=String(q.playerId);
  if(!evidence.has(athlete))evidence.set(athlete,new Map());
  const seen=evidence.get(athlete);
  seen.set(id,Math.max(t,seen.get(id)??-Infinity));
}
export function freshQuoteIdentityIds(evidence,line,now){
  return new Set([...(evidence.get(athleteIdentity(line))??[])].filter(([,t])=>t<=now&&t+age>now).map(([id])=>id));
}

export function priceIndex(quotes,now) {
  const index=new Map();
  index.athleteEvidence=new Map();
  for(const q of quotes) {
    const t=when(q.updatedAt),book=canonicalPropBook(q);
    if(!Number.isFinite(when(q.eventStart)) || !q.eventId || !normal(q.player) || !(t<=now&&now-t<age) || !Number.isFinite(q.americanOdds) ||
      Math.abs(q.americanOdds)<100 || !["MORE","LESS"].includes(q.side) || !book || book==="prizepicks") continue;
    const key=identity(q);
    if(!index.has(key)) index.set(key,new Map());
    const group=index.get(key);
    if(!group.has(book)||group.get(book).t<t) group.set(book,{t,ids:new Set(),MORE:new Set(),LESS:new Set()});
    const pair=group.get(book);
    // Identity evidence spans the exact event and athlete name, not a
    // particular threshold, book, period or market. A fresh competing ID
    // must not disappear when a newer anonymous quote replaces its price.
    // Track each ID's actual observation clock independently of pricing.
    recordQuoteIdentity(index.athleteEvidence,q,t);
    if(pair.t===t) {
      if(q.playerId!=null&&String(q.playerId)){
        pair.ids.add(String(q.playerId));
        (pair.identifiedSides??=new Set()).add(q.side);
      }
      pair[q.side].add(q.americanOdds);
      if(q.stableIdAlias===true)(pair.aliasSides??=new Set()).add(q.side);
    }
  }
  return index;
}

export function consensus(line,index,now) {
  let prices=[];
  const group=index.get(identity(line));
  const known=freshQuoteIdentityIds(index.athleteEvidence,line,now);
  const playerId=line.playerId==null?"":String(line.playerId);
  if(!playerId&&known.size>1)return {prices,reason:"player_id_conflict"};
  const competing=!!playerId&&[...known].some(id=>id!==playerId);
  for(const [book,p] of group??[]) {
    if(p.ids.size>1||(playerId&&p.ids.size&&!p.ids.has(playerId)))continue;
    // If a competing identity appeared at this exact event, both
    // prices must explicitly name the intended athlete.
    if(competing&&(!p.ids.has(playerId)||p.identifiedSides?.size!==2))continue;
    if(p.MORE.size!==1||p.LESS.size!==1||p.t+age<=now) continue;
    const [over]=p.MORE,[under]=p.LESS;
    const total=implied(over)+implied(under);
    if(total<.98||total>1.25) continue;
    prices.push({book,over,under,at:new Date(p.t).toISOString(),more:implied(over)/total,
      ...(p.aliasSides?.size===2?{identityAlias:true}:{})});
  }
  prices=independentBookPairs(prices);
  if(!prices.length) return competing?{prices,reason:"player_id_conflict"}:{prices};
  const sorted=prices.map(p=>p.more).sort((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  const more=(sorted[mid]+sorted[sorted.length-1-mid])/2;
  return {prices,score:line.sides[0].side==="more"?more:1-more,
    spread:sorted.at(-1)-sorted[0],until:Math.min(...prices.map(p=>when(p.at)+age))};
}

// A report can forbid participation, but an empty injury list never proves it.
export function availabilityReportHold(row) {
  // A denial applies only to the matching phrase, never an entire report.
  const details=[row.status,row.details,row.note].join(" ").replace(/[-_]+/g," ")
    .replace(/\b(?:no|without) (?:a )?(?:minutes?|workload|snap count|pitch count) (?:limits?|restrictions?|caps?)\b/gi,"");
  if(/\b(?:(?:minutes?|workload|snap count|pitch count) (?:limits?|restrictions?|caps?)|(?:limited|restricted) minutes|(?:limited to|capped at) \d+ (?:minutes?|snaps?|pitches))\b/i.test(details))
    return "workload_restriction";
  if(!["available","active"].includes(row.statusCategory))return row.statusCategory||"injury_conflict";
  return adverseDesignation(row.status);
}

function adverseDesignation(status) {
  const raw=String(status??"").trim().toLowerCase().replace(/[_./\s-]+/g," ");
  const adverse=/^(out|ruled out|inactive|not active|not playing|not available|unavailable|not dressing|not in (?:starting )?lineup|not with team|not on active roster|did not travel|will not play|suspended|scratch(?:ed)?|healthy scratch|late scratch|waived|released|practice squad|questionable|doubtful|probable|injured reserve|injured list|injured|physically unable to perform|gtd|day to day|game time decision)\b/.exec(raw);
  if(adverse)return adverse[1].replaceAll(" ","_");
  return null;
}

// The status and role may disagree, or another explicit provider flag may
// carry the hold. No positive flag is itself evidence of current participation.
const definiteRosterHolds=new Set(["out","ruled_out","inactive","not_active","not_playing","not_available","unavailable",
  "not_dressing","not_in_lineup","not_in_starting_lineup","not_with_team","not_on_active_roster","did_not_travel","will_not_play","suspended",
  "scratch","scratched","healthy_scratch","late_scratch","waived","released","practice_squad","injured_reserve","injured_list",
  "injured","physically_unable_to_perform"]);
export function rosterPlayerHold(player,{definiteOnly=false}={}) {
  const flag=[player.active,player.is_active,player.isActive].some(v=>/^(?:false|no|0)$/i.test(String(v??"").trim()));
  const codes={o:"out",q:"questionable",d:"doubtful",ir:"injured_reserve",il:"injured_list",pup:"physically_unable_to_perform",
    nfi:"injured_reserve",dtd:"day_to_day",gtd:"gtd"};
  const statuses=[player.status,player.statusCategory,player.status_category,player.injuryStatus,player.injury_status,
    player.injuryIndicator,player.injury_indicator,player.rosterStatus,player.roster_status,player.playerStatus,player.player_status];
  const reasons=[flag?"inactive":null,adverseDesignation(player.role),
    ...statuses.map(v=>{
      const code=String(v??"").trim().toLowerCase();
      return Object.hasOwn(codes,code)?codes[code]:adverseDesignation(v);
    })].filter(Boolean);
  return reasons.find(r=>definiteRosterHolds.has(r))??(definiteOnly?null:reasons[0]??null);
}

export function eventApplies(r,line){
  if(r.eventId!=null && line.eventId!=null && String(r.eventId)!==String(line.eventId)) return false;
  return true;
}
// A college conference report uses ESPN IDs. Apply the same namespaced
// identity to adverse reports as to positive clearance; never match the raw
// numeric ID across namespaces unless the report is explicitly a conference feed.
export function reportAthleteIds(r,league) {
  if(r?.athleteId==null||!String(r.athleteId))return [];
  const id=String(r.athleteId);
  return ["CFB","CBB","WCBB"].includes(league)&&r.conference&&/^\d+$/.test(id)?[id,"espn:"+id]:[id];
}
const reportIdMatches=(r,line)=>line.playerId!=null&&reportAthleteIds(r,line.league).includes(String(line.playerId));
// Do not run hockey labels through the NBA nickname map (e.g. Kings).
// Match explicit NHL provider codes and names; unknown aliases are never
// guessed from city/nickname. Historical Arizona remains a separate club.
const nhlClubs=new Map([
  ["ANA","Anaheim Ducks"],["BOS","Boston Bruins"],["BUF","Buffalo Sabres"],["CGY","Calgary Flames"],
  ["CAR","Carolina Hurricanes"],["CHI","Chicago Blackhawks"],["COL","Colorado Avalanche"],["CBJ","Columbus Blue Jackets"],
  ["DAL","Dallas Stars"],["DET","Detroit Red Wings"],["EDM","Edmonton Oilers"],["FLA","Florida Panthers"],
  ["LAK","LA","Los Angeles Kings","LA Kings"],["MIN","Minnesota Wild"],["MTL","Montréal Canadiens"],
  ["NSH","Nashville Predators"],["NJD","NJ","New Jersey Devils"],["NYI","New York Islanders"],["NYR","New York Rangers"],
  ["OTT","Ottawa Senators"],["PHI","Philadelphia Flyers"],["PIT","Pittsburgh Penguins"],
  ["SJS","SJ","San Jose Sharks"],["SEA","Seattle Kraken"],["STL","St. Louis Blues"],
  ["TBL","TB","Tampa Bay Lightning"],["TOR","Toronto Maple Leafs"],["UTA","Utah Hockey Club","Utah Mammoth"],
  ["VAN","Vancouver Canucks"],["VGK","VG","Vegas Golden Knights"],["WSH","WAS","Washington Capitals"],
  ["WPG","Winnipeg Jets"],["ARI","Arizona Coyotes"]
].flatMap(([code,...aliases])=>[code,...aliases].map(label=>[normal(label),normal(code)])));
export function clubKey(league,club) {
  if(league==="NHL")return nhlClubs.get(normal(club))??normal(club);
  return normal(["NBA","NFL"].includes(league)?teamCode(String(club??""),league):club);
}
// Historical opponent labels are compared only when explicitly supplied.
export const historyOpponent=(league,g)=>typeof g?.opponent==="string"?clubKey(league,g.opponent):"";
const sameClub=(league,a,b)=>!!clubKey(league,a)&&clubKey(league,a)===clubKey(league,b);
// The odds row may list the home club first regardless of player team.
// Compare reports only to a roster or retained player club, never that raw pair.
function exactReportGame(r,line,officialGameStart,now) {
  return !!(line.eventId && eventApplies(r,line) &&
    (r.eventId!=null || line.league==="NBA" && r.official &&
      officialTipMatches(line,r.official.game,officialGameStart,now)));
}
// A same-tip official record without a provider event ID must also
// belong to the advertised matchup before a competing same-name ID can
// veto this athlete. An explicit event ID already defines that scope.
export function reportIdConflict(r,line,officialGameStart,now) {
  return !!(line.playerId && normal(r.athlete)===normal(line.player) &&
    exactReportGame(r,line,officialGameStart,now) &&
    (r.eventId!=null || r.team && inMatchup(line,r.team)) &&
    reportAthleteIds(r,line.league).length && !reportIdMatches(r,line));
}
export function reportClubConflict(r,line,club,officialGameStart,now) {
  return !!(club && r.team && exactReportGame(r,line,officialGameStart,now) &&
    reportIdMatches(r,line) && !sameClub(line.league,club,r.team));
}
export function inMatchup(line,club) {
  if(["CFB","CBB","WCBB"].includes(line.league)){
    // College reports use heterogeneous school abbreviations. An event ID
    // and an athlete ID do not independently establish the reported club.
    // Match the advertised pair exactly; unknown aliases require an
    // attributable mapping, not a guessed abbreviation or nickname.
    const raw=Object.hasOwn(line,"homeName")||Object.hasOwn(line,"awayName");
    const pair=raw?[line.homeName,line.awayName]:[line.team,line.opponent];
    if(!raw&&!pair.some(Boolean))return true; // legacy exact-event callers
    const teams=pair.map(x=>clubKey(line.league,x));
    return teams.every(Boolean)&&teams[0]!==teams[1]&&teams.includes(clubKey(line.league,club));
  }
  if(line.league==="NHL"){
    // Current odds and retained availability contexts include the raw pair.
    // Prefer it to the legacy NBA-normalized team/opponent labels. A supplied
    // incomplete or same-club pair cannot establish a valid matchup.
    const raw=Object.hasOwn(line,"homeName")||Object.hasOwn(line,"awayName");
    const pair=raw?[line.homeName,line.awayName]:[line.team,line.opponent];
    if(!raw&&!pair.some(Boolean))return true; // legacy exact-event callers
    const teams=pair.map(x=>clubKey("NHL",x));
    return teams.every(Boolean)&&teams[0]!==teams[1]&&teams.includes(clubKey("NHL",club));
  }
  if(!["NBA","NFL"].includes(line.league))return true;
  // The raw advertised pair is authoritative when supplied; do not
  // silently replace a malformed/missing side with a legacy abbreviation.
  const raw=Object.hasOwn(line,"homeName")||Object.hasOwn(line,"awayName");
  const pair=raw?[line.homeName,line.awayName]:[line.team,line.opponent];
  const teams=pair.map(x=>clubKey(line.league,x));
  if(!raw&&!teams.every(Boolean))return true; // legacy exact-event callers
  return teams.every(Boolean)&&teams[0]!==teams[1]&&teams.includes(clubKey(line.league,club));
}
// Validate the envelope before a roster can supply positive participation
// evidence or be used by a collector. Persist only a coarse diagnostic code
// for malformed responses, not raw invalid provider data.
const rosterIssues=new Set(["games_missing","games_not_array","event_rows_invalid","team_rows_invalid","player_rows_invalid","failed_with_games"]);
export function rosterPayloadIssue(roster) {
  if(roster==null)return null;
  if(roster?.failure==="lineup_malformed")return rosterIssues.has(roster.malformedField)?roster.malformedField:"games_missing";
  if(roster?.failure)return Object.hasOwn(roster,"games")?"failed_with_games":null;
  if(!Object.hasOwn(roster,"games"))return "games_missing";
  if(!Array.isArray(roster.games))return "games_not_array";
  const row=x=>x!=null&&typeof x==="object"&&!Array.isArray(x);
  if(roster.games.some(g=>!row(g)||g.event_id==null||!String(g.event_id).trim()))return "event_rows_invalid";
  // Event-only rows can diagnose schedule and never establish clearance.
  // A complete same-event athlete row may independently supply evidence.
  if(roster.games.some(g=>g.teams!==undefined&&(!Array.isArray(g.teams)||g.teams.some(t=>!row(t)))))return "team_rows_invalid";
  if(roster.games.some(g=>(g.teams??[]).some(t=>!Array.isArray(t.players)||t.players.some(p=>!row(p)))))return "player_rows_invalid";
  return null;
}
// Only the collector's independently matched NBA schedule may supply an
// alternate advertised tip. Roster and odds event times remain exact.
export function officialTipMatches(line,game,officialGameStart,now) {
  const start=when(line.eventStart),officialStart=when(officialGameStart);
  return when(game)===start||line.league==="NBA"&&officialStart>now&&start>now&&
    Math.abs(officialStart-start)<=15*60000&&when(game)===officialStart;
}
// An explicitly timed athlete declaration cannot be renewed just because the
// enclosing team row was refreshed. NBA game.checked_at is documented as a
// reread of the actual lineup file, even when the confirmed roster did not
// change. Accept that explicit, exact-game observation only for confirmed
// team/player rows with coherent clocks. Other sports retain their current
// team-level behavior; a distinct athlete clock still bounds the result.
function rosterClock(team,player,now,checkedAt=null) {
  const changed=when(team.updated_at);
  if(!Number.isFinite(changed)||changed>now)return NaN;
  const checked=when(checkedAt);
  const t=team.status==="confirmed"&&player.status==="confirmed"&&checked>=changed&&checked<=now?checked:changed;
  if(!Object.hasOwn(player,"updated_at"))return t;
  const p=when(player.updated_at);
  return Number.isFinite(p)&&p<=now?Math.min(t,p):NaN;
}
const rosterDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
export function validRosterDate(d){
  return typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&
    Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
}
// A calendar label is not an event timestamp or positive clearance. An
// explicitly incompatible label is negative schedule evidence, however.
// Accept either Pacific or UTC calendar day for North American events;
// require the exact zoned instant whenever a start is supplied.
export function rosterScheduleConflict(game,start){
  const t=typeof start==="number"?start:when(start);
  if(game.commence_time!=null&&(!Number.isFinite(t)||when(game.commence_time)!==t))return "event_time_conflict";
  if(game.game_date!=null&&(!Number.isFinite(t)||!validRosterDate(game.game_date)||
    (game.game_date!==rosterDay.format(t)&&game.game_date!==new Date(t).toISOString().slice(0,10))))return "event_date_conflict";
  return null;
}
export function confirmed(line,roster,injuries,now,{officialGameStart=null}={}) {
  const officialTip=game=>officialTipMatches(line,game,officialGameStart,now);
  const malformed=Array.isArray(injuries?.records)&&injuries.records.some(r=>!r||typeof r!=="object");
  const reports=injuries?.status==="ok" && Array.isArray(injuries.records)?
    injuries.records.filter(r=>r&&typeof r==="object"&&eventApplies(r,line)).filter(r=>normal(r.athlete)===normal(line.player) ||
      reportIdMatches(r,line)):[];
  const adverse=reports.map(availabilityReportHold).find(Boolean);
  if(adverse)return {reason:"availability_hold",detail:adverse};
  if(malformed)return {reason:"injury_report_unavailable"};
  if(reports.some(r=>reportIdMatches(r,line)&&normal(r.athlete)!==normal(line.player)))
    return {reason:"player_id_conflict",detail:"report_name_conflict"};
  const official=reports.filter(r=>line.league==="NBA" && r.official &&
    officialTip(r.official.game));
  const risk=official.find(r=>!/^available$/i.test(r.official.status));
  if(risk) return {reason:"availability_hold",detail:"nba_official_"+String(risk.official.status).toLowerCase()};
  // Scope positive identity conflicts to this event. General injury lists
  // may use different ID namespaces. Adverse reports still take priority.
  if(reports.some(r=>reportIdConflict(r,line,officialGameStart,now)))
    return {reason:"player_id_conflict",detail:"report_id_conflict"};
  // A same-tip NBA official declaration can omit the provider event ID.
  // Exact game/athlete club conflicts must veto every positive path, not
  // merely the official path that a generic report could otherwise bypass.
  const gameClubs=new Set(reports.filter(r=>exactReportGame(r,line,officialGameStart,now)&&reportIdMatches(r,line))
    .map(r=>clubKey(line.league,r.team)).filter(Boolean));
  if(gameClubs.size>1)return {reason:"player_id_conflict",detail:"report_club_conflict"};
  const entries=[];
  let scheduleOnly=false;
  const badRoster={reason:"availability_unverified",detail:"lineup_malformed"};
  if(rosterPayloadIssue(roster))return badRoster;
  for(const game of roster?.games??[]) {
    if(!game||typeof game!=="object")return badRoster;
    if(!line.eventId||String(game.event_id)!==String(line.eventId)) continue;
    // Check even schedule-only duplicates for incompatible event times.
    const conflict=rosterScheduleConflict(game,line.eventStart);
    if(conflict)return {reason:"availability_unverified",detail:conflict};
    // A schedule-only row is not malformed player data, but it cannot
    // establish participation or justify falling back to a separate report.
    // Keep scanning actual athlete rows, including their adverse evidence.
    if(game.teams===undefined){scheduleOnly=true;continue;}
    if(!Array.isArray(game.teams)||game.teams.some(t=>!t||!Array.isArray(t.players)||
      t.players.some(p=>!p||typeof p!=="object")))return badRoster;
    for(const team of game.teams) for(const player of team.players) {
      if(!normal(line.player)) continue;
      const sameId=line.playerId && String(player.player_id)===String(line.playerId);
      if(!sameId && normal(player.player_name)!==normal(line.player)) continue;
      const token=x=>String(x??"").trim().toLowerCase().replace(/[ -]+/g,"_");
      if(player.minutes_limit!=null && Number(player.minutes_limit)>0 ||
          player.workload_restriction===true || player.snap_count_limit>0 || player.pitch_count_limit>0 ||
          availabilityReportHold({statusCategory:"active",status:player.status,details:player.details,note:player.note})==="workload_restriction")
        return {reason:"availability_hold",detail:"workload_restriction"};
      entries.push({team:{...team,status:token(team.status)},player:{...player,status:token(player.status),role:token(player.role)},
        checkedAt:line.league==="NBA"?game.checked_at:null});
    }
  }
  if(scheduleOnly&&!entries.length)return badRoster;
  // A matching name with a conflicting provider ID must not clear
  // a different player via the official report fallback.
  if(line.playerId && entries.some(({player})=>String(player.player_id)===String(line.playerId) &&
     normal(player.player_name)!==normal(line.player))) return {reason:"player_id_conflict"};
  // Preserve an adverse declaration even when another team entry has a better ID match.
  // Check qualified statuses before exact-ID selection can discard an ID-less scratch.
  if(entries.some(({player})=>rosterPlayerHold(player)))
    return {reason:"availability_hold",detail:"roster_hold"};
  const exact=entries.filter(({player})=>line.playerId && String(line.playerId)===String(player.player_id));
  // A same-name row with a competing ID makes this game ambiguous.
  // ID-less duplicates do not outweigh an exact match, but their holds still apply.
  if(exact.length && entries.some(({player})=>String(player.player_id??"").trim() &&
     String(player.player_id)!==String(line.playerId))) return {reason:"player_id_conflict"};
  // An ID-less same-name alias may not contradict the exact player's club.
  // Adverse aliases were already checked; benign aliases never establish clearance.
  if(exact.length && entries.some(({team,player})=>!String(player.player_id??"").trim() &&
     String(team.team_abbr??"").trim() && !sameClub(line.league,team.team_abbr,exact[0].team.team_abbr)))
    return {reason:"player_id_conflict",detail:"roster_club_conflict"};
  // Providers can repeat the same exact-ID row alongside a benign ID-less alias.
  // Collapse only identical exact-ID declarations; disagreeing clubs, roles,
  // statuses, timestamps or other same-name IDs stay ambiguous.
  // Expected rows still need independent positive evidence below.
  // The adverse, event-time and identity checks above still run on every row.
  if(exact.length>1) {
    const first=exact[0], at=rosterClock(first.team,first.player,now,first.checkedAt);
    if(["expected","confirmed"].includes(first.team.status) && ["expected","confirmed"].includes(first.player.status) &&
       Number.isFinite(at) && exact.every(({team,player,checkedAt})=>
         sameClub(line.league,team.team_abbr,first.team.team_abbr) &&
         team.status===first.team.status && player.status===first.player.status &&
         player.role===first.player.role && when(team.updated_at)===when(first.team.updated_at) && rosterClock(team,player,now,checkedAt)===at))
      entries.splice(0,entries.length,first);
  } else if(exact.length===1) entries.splice(0,entries.length,exact[0]);
  // A general injury-list entry, return date or projected starter cannot
  // confirm participation. Accept explicit current game-specific clearance.
  const entry=entries.length===1 ? entries[0] : null;
  const rosterTime=entry?rosterClock(entry.team,entry.player,now,entry.checkedAt):NaN;
  if(entry && entry.team.team_abbr && !inMatchup(line,entry.team.team_abbr))
    return {reason:"player_id_conflict",detail:"wrong_matchup"};
  if(entry && line.playerId && String(entry.player.player_id)!==String(line.playerId))
    return {reason:"player_id_conflict"};
  if(entry && reports.some(r=>reportClubConflict(r,line,entry.team.team_abbr,officialGameStart,now)))
    return {reason:"player_id_conflict",detail:"report_club_conflict"};
  if(line.league==="NHL" && line.market==="Saves" &&
     !(entry && ["starting_goalie","goalie_starter","starter"].includes(entry.player.role) &&
       entry.team.status==="confirmed" && entry.player.status==="confirmed" &&
       rosterTime<=now && now-rosterTime<age))
    return {reason:"availability_unverified",detail:"starting_goalie_unconfirmed"};
  const staleMatch=entry && rosterTime<=now-age && entry.team.team_abbr &&
    entry.team.status==="confirmed" && entry.player.status==="confirmed" &&
    ["active","starter","starting_goalie","goalie_starter","bench"].includes(entry.player.role) &&
    String(entry.player.player_id)===String(line.playerId) && normal(entry.player.player_name)===normal(line.player);
  // Expected is never clearance. A separate explicit event report can be
  // authoritative when the matching projected roster has no adverse status.
  const projected=entry && entry.team.team_abbr && rosterTime<=now &&
    ["expected","confirmed"].includes(entry.team.status) &&
    ["expected","confirmed"].includes(entry.player.status) &&
    [entry.team.status,entry.player.status].includes("expected") &&
    ["active","starter","starting_goalie","goalie_starter","bench"].includes(entry.player.role) &&
    String(entry.player.player_id)===String(line.playerId) && normal(entry.player.player_name)===normal(line.player);
  if((!entries.length || staleMatch || projected) && line.playerId && line.eventId && injuries?.status==="ok") {
    // Official designation is scoped to the tip time. Do not interpret
    // an empty injury list, a probable or a projected lineup as available.
    // Multiple official rows can describe the same exact game and athlete.
    // Do not mistake duplicate positive reports for conflicting evidence.
    // Require every matching row to agree on the same identity and club,
    // and keep the actual freshest eligible report timestamp.
    // A compatible general positive report is not itself clearance, but
    // must not suppress a separate fresh, exact-game official declaration.
    // All matching records must still agree on athlete and club; an official
    // record for a different tip or any adverse report remains a veto.
    if(official.length && line.team && line.opponent &&
      reports.every(r=>r.team && inMatchup(line,r.team) && sameClub(line.league,r.team,official[0].team) &&
        (!entry || sameClub(line.league,entry.team.team_abbr,r.team)) &&
        normal(r.athlete)===normal(line.player) && String(r.athleteId)===String(line.playerId) &&
        (r.eventId==null||String(r.eventId)===String(line.eventId)) &&
        (r.official?officialTip(r.official.game):
          ["available","active"].includes(r.statusCategory)&&/^(available|active)$/i.test(r.status)))) {
      const checked=when(injuries.observedAt);
      const row=official.filter(r=>{
        const t=when(r.official.at);
        return t<=now && checked<=now && now-Math.min(t,checked)<age && (!projected||t>=rosterTime);
      }).sort((a,b)=>when(b.official.at)-when(a.official.at))[0];
      if(row)return {until:Math.min(when(row.official.at),checked)+age,club:row.team,playerId:line.playerId,source:"NBA official available"};
    }
    // An official declaration is tied to its published tip time and
    // must pass the dedicated official check, not the generic event-ID fallback.
    const cleared=reports.filter(r=>!r.official && r.eventId!=null && String(r.eventId)===String(line.eventId) &&
      reportIdMatches(r,line) && normal(r.athlete)===normal(line.player) && r.team &&
      ["active","available"].includes(r.statusCategory) && /^(active|available)$/i.test(r.status));
    // Repeated consistent positive declarations are not ambiguity. Require
    // the same exact athlete/event and a single canonical club, and use only
    // fresh, non-future source timestamps. Adverse rows were checked above.
    if(cleared.length && cleared.every(r=>sameClub(line.league,r.team,cleared[0].team))) {
      const checked=when(injuries.observedAt);
      const row=cleared.filter(r=>{
        const t=when(r.sourceUpdatedAt);
        return t<=now && checked<=now && now-Math.min(t,checked)<age && (!projected||t>=rosterTime);
      }).sort((a,b)=>when(b.sourceUpdatedAt)-when(a.sourceUpdatedAt))[0];
      if(row && (!entry || sameClub(line.league,row.team,entry.team.team_abbr)) && inMatchup(line,row.team))
        return {until:Math.min(when(row.sourceUpdatedAt),checked)+age,club:row.team,playerId:line.playerId,source:"Game report available"};
    }
  }
  if(entries.length!==1) return {reason:entries.length?"ambiguous_player":"availability_unverified",detail:roster?.failure?"lineup_request_failed":!roster?.games?"no_lineup_feed":roster.games.some(g=>String(g.event_id)===String(line.eventId))?"player_not_listed":"game_not_listed"};
  const {team,player,checkedAt}=entries[0],t=rosterClock(team,player,now,checkedAt);
  if(normal(player.player_name)!==normal(line.player)) return {reason:"player_id_conflict"};
  if(line.playerId && String(line.playerId)!==String(player.player_id)) return {reason:"player_id_conflict"};
  if(["inactive","scratch","scratched","out","injured"].includes(player.role)) return {reason:"availability_hold"};
  // A matching name can carry an adverse hold, but positive roster proof
  // requires the same provider athlete ID on the odds and lineup records.
  if(!line.playerId||!String(line.playerId).trim())
    return {reason:"availability_unverified",detail:"player_id_missing"};
  if(!team.team_abbr||player.status!=="confirmed"||team.status!=="confirmed" ||
    !["active","starter","starting_goalie","goalie_starter","bench"].includes(player.role) || !(t<=now&&now-t<age))
    return {reason:"availability_unverified",detail:team.status!=="confirmed"||player.status!=="confirmed"?"lineup_expected":!(t<=now&&now-t<age)?"lineup_timestamp_stale":"role_unconfirmed"};
  const checked=when(injuries?.observedAt);
  if(injuries?.status!=="ok" || !Array.isArray(injuries.records)||!(checked<=now&&now-checked<age))
    return {reason:"injury_report_unavailable"};
  if(reports.some(r=>normal(r.athlete)===normal(line.player)&&
    !["available","active"].includes(r.statusCategory))) return {reason:"availability_hold"};
  return {until:Math.min(t,checked)+age,club:team.team_abbr,playerId:player.player_id,source:"Confirmed "+player.role};
}

const stats={"Passing yards":"passing_yards","Rushing yards":"rushing_yards","Receiving yards":"receiving_yards",
  Receptions:"receptions","Shots on goal":"shots_on_goal",Goals:"goals",Saves:"saves",Hits:"hits",
  "Pitcher strikeouts":"strikeouts","Total bases":"total_bases","Three-pointers":"threes",
  "Points + Rebounds + Assists":"points_rebounds_assists","Map 1 kills":"kills_map_1"};
export const statFor=line=>line.league==="NHL"&&line.market==="Points"?"points_nhl":mappedStat(line.sport,line.market)??stats[line.market]??line.market.toLowerCase();
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
export const nhlScoringStats=Object.freeze(["points_nhl","goals","assists"]);
// A direct scoring count is not independent of other explicitly supplied
// scoring counts. Missing fields are allowed; malformed or mutually
// impossible fields cannot support any of these three markets.
export function validNhlScoring(stats) {
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  if(nhlScoringStats.some(k=>Object.hasOwn(stats,k)&&!count(stats[k])))return false;
  const {points_nhl:p,goals:g,assists:a}=stats;
  if(count(p)&&((count(g)&&g>p)||(count(a)&&a>p)))return false;
  if(count(g)&&count(a)&&(!count(g+a)||(count(p)&&p!==g+a)))return false;
  return true;
}
const reboundStats=Object.freeze(["rebounds","offensive_rebounds","defensive_rebounds"]);
const praStats=Object.freeze(["points_rebounds_assists","points","assists",...reboundStats]);
const defensiveTotalStats=Object.freeze(["blocks_steals","blocks","steals"]);
export function nbaRelatedStats(stat){
  return stat==="points_rebounds_assists"?praStats:stat==="blocks_steals"?defensiveTotalStats:reboundStats.includes(stat)?reboundStats:[];
}
// A known partial component establishes a lower bound on its total. Use
// independently valid numeric components only; malformed/missing siblings
// cannot establish an inferred total or invalidate an independent direct split.
export function validNbaComponents(stats,stat){
  if(!nbaRelatedStats(stat).length)return true;
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  if(stat==="blocks_steals"){
    // A partial component still sets a lower bound on the reported total.
    // An explicitly malformed component is not interchangeable with an absent one.
    if(defensiveTotalStats.some(k=>Object.hasOwn(stats,k)&&!count(stats[k])))return false;
    const {blocks_steals:total,blocks,steals}=stats;
    const known=(blocks??0)+(steals??0);
    if(!count(known))return false;
    return total===undefined||known<=total&&(blocks===undefined||steals===undefined||known===total);
  }
  const {rebounds:r,offensive_rebounds:o,defensive_rebounds:d,points:p,assists:a,points_rebounds_assists:total}=stats;
  const split=count(o)&&count(d)?o+d:undefined;
  if(split!==undefined&&!count(split))return false;
  if(count(r)&&((count(o)&&o>r)||(count(d)&&d>r)||(split!==undefined&&split!==r)))return false;
  if(stat==="points_rebounds_assists"&&count(total)){
    const lower=count(r)?r:split??(count(o)?o:count(d)?d:0);
    const known=lower+(count(p)?p:0)+(count(a)?a:0);
    if(!count(known)||known>total||((count(r)||split!==undefined)&&count(p)&&count(a)&&known!==total))return false;
  }
  return true;
}
// Signed football yardage components share the same exact-total contract
// in historical logs and final box settlement. Explicit invalid values are
// not equivalent to absent components.
export const footballYardageParts=stat=>stat==="pass_rush_yds"?["passing_yards","rushing_yards"]:
  stat==="rush_reception_yds"?["rushing_yards","receiving_yards"]:[];
export function historyValue(g,line,sport) {
  const stat=statFor({...line,sport}),stats=g?.stats;
  if(!stats||typeof stats!=="object")return;
  const sum=(keys,signed=false)=>{
    const v=keys.map(k=>stats[k]);
    return v.every(n=>Number.isSafeInteger(n)&&(signed||n>=0))?v.reduce((a,b)=>a+b,0):undefined;
  };
  let derived;
  if(line.period==="Full game") {
    if(sport==="hockey_nhl"&&nhlScoringStats.includes(stat)&&!validNhlScoring(stats))return;
    if(sport==="basketball_nba"&&!validNbaComponents(stats,stat))return;
    if(sport==="basketball_nba"&&line.league==="NBA"&&line.playerId&&
       ["rebounds","points_rebounds_assists"].includes(stat)) {
      derived=sum(["offensive_rebounds","defensive_rebounds"]);
      if(!Number.isSafeInteger(derived))derived=undefined;
      if(stat==="points_rebounds_assists"){
        if(stats.rebounds!=null&&derived!=null&&stats.rebounds!==derived)return;
        const rebounds=stats.rebounds??derived;
        const other=sum(["points","assists"]);
        derived=Number.isSafeInteger(rebounds)&&rebounds>=0&&Number.isSafeInteger(other+rebounds)
          ?other+rebounds:undefined;
      }
    }
    // Only expanded, exact-athlete NBA research may infer one rebound
    // split from the total and its complement. Zero is a valid count.
    else if(sport==="basketball_nba"&&line.league==="NBA"&&line.playerId&&line.expanded===true&&
      ["offensive_rebounds","defensive_rebounds"].includes(stat)) {
      const total=stats.rebounds,other=stat==="offensive_rebounds"?stats.defensive_rebounds:stats.offensive_rebounds;
      if(Number.isSafeInteger(total)&&Number.isSafeInteger(other)&&other>=0) {
        if(total<other)return;
        derived=total-other;
      }
    }
    else if(sport==="hockey_nhl"&&stat==="assists")derived=assists(stats.points_nhl,stats.goals);
    else if(sport==="hockey_nhl"&&stat==="points_nhl")derived=sum(["goals","assists"]);
    else if(sport.startsWith("basketball")&&stat==="points_rebounds_assists")derived=sum(["points","rebounds","assists"]);
    else if(sport.startsWith("basketball")&&stat==="blocks_steals")derived=sum(["blocks","steals"]);
    else if(sport.startsWith("football")&&footballYardageParts(stat).length){
      const parts=footballYardageParts(stat);
      if([stat,...parts].some(k=>Object.hasOwn(stats,k)&&!Number.isSafeInteger(stats[k])))return;
      derived=sum(parts,true);
      if(derived!==undefined&&!Number.isSafeInteger(derived))return;
    }
  }
  const direct=stats[stat];
  if(direct!=null&&derived!=null&&direct!==derived)return;
  const value=direct??derived;
  return validPropStat(sport,line.market,value)&&(value>=0||signedStat(sport,line.market))?value:undefined;
}
// Different IDs at the same start cannot establish distinct appearances
// for an athlete in these team sports.
export function latestSimultaneousFinal(sport,events) {
  if(!["basketball_nba","hockey_nhl","football_nfl"].includes(sport))return -Infinity;
  const seen=new Map();
  let latest=-Infinity;
  for(const [id,at] of events){
    if(seen.has(at)&&seen.get(at)!==id)latest=Math.max(latest,at);
    else seen.set(at,id);
  }
  return latest;
}
export function historyCheck(line,log,sport,now,club) {
  if(log?.player_id && line.playerId && String(log.player_id)!==String(line.playerId)) return {reason:"player_id_conflict"};
  if(log?.sport_key!==sport||normal(log?.player_name)!==normal(line.player)||!Array.isArray(log.games))
    return {reason:"history_unavailable"};
  // Do not extend name-only research with component-derived rebounds.
  const historyLine=sport==="basketball_nba"&&
    String(log.player_id)!==String(line.playerId)?{...line,playerId:null}:line;
  const games=new Map(),excluded=new Set(),teams=new Map(),missing=new Map(),homes=new Map(),opponents=new Map();
  let unplacedGap=-Infinity;
  const recordGap=(id,at)=>{
    if(!missing.has(id))missing.set(id,new Set());
    missing.get(id).add(at);
  };
  for(const g of log.games) {
    if(!g||typeof g!=="object")continue;
    const at=when(g.commence_time);
    if(String(g.event_id)===String(line.eventId)||g.status!=="final"||
      !["regular","postseason","play_in"].includes(g.season_type))continue;
    if(Number.isFinite(at)&&!(at<Math.min(now,when(line.eventStart))))continue;
    const team=clubKey(line.league,g.team_abbr),id=String(g.event_id??"");
    const outside=g.did_not_play===true||g.played===false||(club&&team&&team!==clubKey(line.league,club));
    // An eligible final whose time/ID cannot be ordered is an observed gap,
    // not evidence that the older games are a complete recent window.
    // A known timestamp can bound the gap; an undated played final can be
    // anywhere in the window. Known non-appearances/other clubs stay out.
    if(!g.event_id||!Number.isFinite(at)){
      if(outside){
        if(id){if(games.has(id))return {reason:"conflicting_history"};excluded.add(id);}
      }else unplacedGap=Math.max(unplacedGap,Number.isFinite(at)?at:Infinity);
      continue;
    }
    const venueKey=JSON.stringify([id,at]);
    // A known venue may fill an exact duplicate's missing metadata, but
    // contradictory explicit flags cannot choose a matchup by row order.
    if(typeof g.is_home==="boolean"){
      if(homes.has(venueKey)&&homes.get(venueKey)!==g.is_home)return {reason:"conflicting_history"};
      homes.set(venueKey,g.is_home);
    }
    const opponent=historyOpponent(line.league,g);
    if(opponent){
      if(opponents.has(venueKey)&&opponents.get(venueKey)!==opponent)return {reason:"conflicting_history"};
      opponents.set(venueKey,opponent);
    }
    // A contradictory final must veto the matching played record in
    // either order, even when the DNP itself contains no statistics.
    if(outside) {
      if(games.has(id))return {reason:"conflicting_history"};
      excluded.add(id);
      continue;
    }
    // Unknown club cannot prove this final belongs outside the sample.
    // An exact dated duplicate with a known club can still fill the gap.
    if(club && !team){
      recordGap(id,at);
      continue;
    }
    const value=historyValue(g,historyLine,sport);
    if(!Number.isFinite(value)){
      recordGap(id,at);
      continue;
    }
    if(excluded.has(id)||(team&&teams.has(id)&&teams.get(id)!==team))return {reason:"conflicting_history"};
    if(team)teams.set(id,team);
    if(games.has(id)&&(games.get(id).value!==value||games.get(id).at!==at)) return {reason:"conflicting_history"};
    const features=gameFeatures(g,line);
    // Exact duplicate finals may omit workload metadata. Keep a measured
    // observation (including zero) rather than let row order erase it.
    const volume=features.volume??games.get(id)?.volume??null;
    games.set(id,{value,at,...features,volume,playerTeam:team||clubKey(line.league,g.player_team)});
  }
  const rows=[...games].map(([id,g])=>({...g,playerTeam:teams.get(id)||g.playerTeam,home:homes.get(JSON.stringify([id,g.at])),opponent:opponents.get(JSON.stringify([id,g.at]))})).sort((a,b)=>a.at-b.at).slice(-30);
  // A valid-observation count is not a consecutive last-N window. Only
  // the same final at the same time can fill an observed gap.
  const simultaneous=latestSimultaneousFinal(sport,Array.from(games,([id,g])=>[id,g.at]));
  let gap=Math.max(simultaneous,unplacedGap);
  for(const [id,times] of missing){
    const exact=games.get(id)?.at;
    for(const at of times)if(at!==exact)gap=Math.max(gap,at);
  }
  const consecutive=rows.filter(g=>g.at>gap).map(g=>g.value);
  const rates=splits(consecutive,line.sides[0].side.toUpperCase(),line.line);
  // Keep descriptive windows wholly after the disputed event. An
  // ambiguous appearance cannot enter a statistical or approval sample.
  if(Number.isFinite(simultaneous))return {reason:"conflicting_history",rates};
  const all=rows.map(g=>g.value);
  const values=all.slice(-20),consecutiveGames=Math.min(20,consecutive.length);
  if(values.length<8) return {reason:"insufficient_games",games:values.length,rates,consecutiveGames};
  // The model's rolling-origin error, support and distribution require
  // the same ordered sample. Known missing played stats must not turn
  // two separated segments into a fictitious last-20 model history.
  // Preserve descriptive valid-game coverage and proven shorter rates.
  if(consecutiveGames<values.length)return {reason:"incomplete_history_window",games:values.length,rates,consecutiveGames};
  // Rolling-origin forecast error in stat units. Today's line is never used
  // as a historical sportsbook line. Compare a 5-game mean to expanding mean.
  let recent=0,base=0;
  for(let i=5;i<values.length;i++) {
    recent+=Math.abs(mean(values.slice(i-5,i))-values[i]);
    base+=Math.abs(mean(values.slice(0,i))-values[i]);
  }
  const n=values.length-5,forecast=recent<base?mean(values.slice(-5)):mean(values);
  const more=line.sides[0].side==="more";
  const hits=values.filter(x=>more?x>line.line:x<line.line).length;
  const support=(hits+2)/(values.length+4);
  const lineResearch=line.playerId && log.player_id && String(line.playerId)===String(log.player_id) && club && line.sides[0].tier==="standard" ?
    historicalLineResearch(values,line.line,line.sides[0].side):null;
  const distributionTrial=lineResearch?sportDistributionResearch(values,line.line,line.sides[0].side,sport,line.market):null;
  return {research:matchup(rows,{...line,homeName:clubKey(line.league,line.homeName),awayName:clubKey(line.league,line.awayName)}),...(lineResearch?{lineResearch}:{}),...(distributionTrial?{distributionTrial}:{}),stats:distribution(all,line.line,line.sides[0].side.toUpperCase()),games:values.length,rates,consecutiveGames,hits,forecast,windows:n,recentMAE:recent/n,baselineMAE:base/n,
    reason:support<=.5 || !(more?forecast>line.line:forecast<line.line)?"history_opposes":null,support};
}

export function evaluate(line,price,availability,history,now) {
  const blockers=[];
  if(line.expanded) blockers.push("research_market_unvalidated");
  if(!line.id) blockers.push("missing_projection_id");
  if(line.sides[0].tier!=="standard") blockers.push("alternate_tier");
  if(line.line%1!==.5) blockers.push("push_possible");
  if(price.reason) blockers.push(price.reason);
  if(price.prices.length<2) blockers.push("need_two_exact_books");
  const votes=price.prices.filter(p=>Number.isFinite(p.more));
  const agree=votes.filter(p=>line.sides[0].side==="more"?p.more>.5:p.more<.5);
  if(price.spread>.10 || votes.length>=2 && agree.length*2<=votes.length) blockers.push("books_disagree");
  if(!(price.score>=.60)) blockers.push("below_market_threshold");
  if(availability.reason) blockers.push(availability.reason);
  if(!history || history.reason) blockers.push(history?.reason??"history_unverified");
  else if(Math.abs(history.support-price.score)>.15) blockers.push("models_disagree");
  const expiresAt=Math.min(when(line.eventStart),when(line.observedAt)+age,price.until,availability.until);
  if(!(expiresAt>now) && !blockers.length) blockers.push("evidence_expired");
  return blockers.length?{blockers}:{blockers,score:price.score,expiresAt};
}


