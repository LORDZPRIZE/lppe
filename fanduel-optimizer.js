import {wilsonInterval, contestHandle, finalizedField, percentilePlaces, rankSummary} from "./fanduel-contest-metrics.js";

export const roster = [
  ["PG", ["PG"]], ["SG", ["SG"]], ["SF", ["SF"]], ["PF", ["PF"]], ["C", ["C"]],
  ["G/F", ["PG", "SG", "SF", "PF"]], ["F/C", ["SF", "PF", "C"]],
  ["UTIL", ["PG", "SG", "SF", "PF", "C"]], ["UTIL", ["PG", "SG", "SF", "PF", "C"]]
];
export const salaryCap = 60000;
export const AVAILABILITY_SYNC_MAX_AGE_MS = 45 * 60 * 1000;
export const AUTOMATIC_BUILD_PROJECTION_COVERAGE = 0.5;
export const NBA_PROJECTION_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export const NBA_MODEL_SOURCE="LPPE matchup v1 (experimental)";
export const NBA_ROTATION_SOURCE="LPPE rotation risk (experimental)";
const modelAge=30*60000;

export function combineNBAHistory(primary,older,now=Date.now()) {
  if (!Array.isArray(primary?.dfs)) return primary;
  const rows=new Map();
  for (const part of [primary,older]) {
    const stamp=Date.parse(part?.observedAt);
    if (!(stamp>=now-modelAge && stamp<=now+120000) || !Array.isArray(part.dfs)) continue;
    for (const r of [...part.dfs,...(part.bench??[])]) {
      if (!r.id || !r.team || !r.player) continue;
      const key=JSON.stringify([r.id,teamCode(r.team),matchName(r.player)]);
      if (!rows.has(key)) rows.set(key,{id:r.id,team:r.team,player:r.player,games:[],bench:[]});
      const row=rows.get(key);
      if (Array.isArray(r.games)) row.games.push(...r.games);
      else if (r.date) row.bench.push(r.date);
    }
  }
  return {...primary,dfs:[...rows.values()]};
}

// Pre-lock challenger. No prediction of accuracy is implied by a recent input timestamp.
export function matchupForecasts(pool,context,now=Date.now()) {
  const observed=Date.parse(context?.observedAt);
  if (!(observed<=now+120000 && observed>=now-modelAge) ||
      !Array.isArray(context?.dfs) || !Array.isArray(context.schedule)) return pool;
  const key=(name,team)=>teamCode(team)+":"+nameVariant(name);
  const rows=new Map(), ids=new Set(), duplicates=new Set();
  for (const p of pool) {
    const k=key(p.name,p.team);
    if (ids.has(k)) duplicates.add(k);
    ids.add(k);
  }
  for (const r of context.dfs) {
    const k=key(r.player,r.team);
    rows.set(k,rows.has(k)?null:r);
  }
  const schedule=new Map();
  for (const g of context.schedule) {
    if (g.teams?.length!==2 || !(Date.parse(g.start)>Math.max(now,observed))) continue;
    const k=g.teams.map(t=>teamCode(t)).sort().join("/")+"@"+Date.parse(g.start);
    schedule.set(k,schedule.has(k)?null:g);
  }
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  return pool.map(p=>{
    if (p.source!=="FanDuel FPPG" || !(p.points>0) || !Number.isFinite(p.points) ||
        p.selection==="exclude" || playerHeld(p)) return p;
    const k=key(p.name,p.team), row=rows.get(k);
    const game=schedule.get(p.game+"@"+p.gameStart);
    const implied=game?.implied?.[teamCode(p.team)];
    if (duplicates.has(k) || !row || !samePlayerName(p.name,row.player) ||
        !Number.isFinite(implied) || implied<70 || implied>170 || !Array.isArray(row.games)) return p;
    const seen=new Set();
    const recent=row.games.filter(g=>{
      const at=Date.parse(g.date);
      if (!Number.isFinite(g.fd) || !Number.isFinite(g.minutes) || g.minutes<1 || g.minutes>68 ||
          !(at<observed && observed-at<=14*86400000) || seen.has(at)) return false;
      seen.add(at);return true;
    }).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,6);
    const bench=[...new Set((row.bench??[]).map(t=>Date.parse(t)))].filter(t=>
      t<observed && observed-t<=14*86400000 && !seen.has(t));
    const latest=Math.max(...bench,...recent.map(g=>Date.parse(g.date)));
    if (observed-latest>7*86400000) return p;
    const adjustment=clamp(1+.5*(implied/113-1),.90,1.10);
    // Sparse rotations: estimate points per appearance and probability of playing separately.
    // Only explicit coach decisions are zero-minute observations. Injury absences never enter.
    const limited=recent.reduce((n,g,i)=>n+g.minutes*.8**i,0)<12;
    if (limited || bench.length) {
      if (recent.length+bench.length<2 || (!recent.length && (bench.length<3 || p.confirmedStarter))) return p;
      const appearance=p.confirmedStarter ? 1 : (1+recent.length)/(2+recent.length+bench.length);
      const conditional=(2*p.points+recent.reduce((n,g)=>n+g.fd,0))/(2+recent.length);
      const estimate=conditional*appearance*adjustment;
      if (!(estimate>0) || !Number.isFinite(estimate)) return p;
      return {...p,points:Math.round(estimate*100)/100,historicalPoints:p.points,source:NBA_ROTATION_SOURCE,
        modelGames:recent.length,coachDecisions:bench.length,projectionUpdatedAt:new Date(observed).toISOString()};
    }
    if (recent.length<2) return p;
    let points=0,minutes=0,weight=0;
    for (const [i,g] of recent.entries()) {
      const w=.8**i;
      points+=w*g.fd;minutes+=w*g.minutes;weight+=w;
    }

    const role=recent.filter(g=>typeof p.confirmedStarter==="boolean" && g.starter===p.confirmedStarter);
    const expectedMinutes=role.length>=2 ? role.reduce((sum,g)=>sum+g.minutes,0)/role.length : minutes/weight;
    const recentForecast=points/minutes*clamp(expectedMinutes,1,44);
    // Five prior games of shrinkage, then a bounded adjustment for the projected team total.
    const blend=(5*p.points+recent.length*recentForecast)/(5+recent.length);
    const forecast=blend*adjustment;
    if (!(forecast>0) || !Number.isFinite(forecast)) return p;
    return {...p,points:Math.round(forecast*100)/100,historicalPoints:p.points,source:NBA_MODEL_SOURCE,
      modelGames:recent.length,projectionUpdatedAt:new Date(observed).toISOString()};
  });
}

export function useCurrentNBAProjection(player, now = Date.now()) {
  if (player.source !== "Daily Fantasy Fuel" && player.source!==NBA_MODEL_SOURCE && player.source!==NBA_ROTATION_SOURCE) return player;
  const age = now - Date.parse(player.projectionUpdatedAt);
  if (age >= -120000 && age <= ([NBA_MODEL_SOURCE,NBA_ROTATION_SOURCE].includes(player.source) ? modelAge : NBA_PROJECTION_MAX_AGE_MS)) return player;
  if (!Number.isFinite(player.historicalPoints)) return {...player,selection:"exclude"};
  return {...player,points:player.historicalPoints,source:"FanDuel FPPG",
    projectionUpdatedAt:null,ceiling:undefined,ownership:undefined};
}

export function playerHeld(player) {
  return player.active===false || player.isActive===false ||
    [player.status,player.statusCategory,player.injuryStatus,player.rosterStatus,player.injuryIndicator,player.playerStatus].some(availabilityHold);
}

export function blockedPlayerIds(players) {
  return new Set(players.filter(p=>p.id && playerHeld(p)).map(p=>p.id));
}

export function projectionCoverageStatus(players, now = Date.now()) {
  // Missing point estimates are a coverage gap, not a reason to shrink the eligible denominator.
  const eligible = Array.isArray(players) ? players.filter(player =>
    player && player.selection !== "exclude" && !playerHeld(player)) : [];
  const projected = eligible.filter(player => {
    const age = now - Date.parse(player.projectionUpdatedAt);
    return Number.isFinite(player.points) && player.points >= 0 &&
      player.source && player.source !== "FanDuel FPPG" && age >= -120000 && age <= ([NBA_MODEL_SOURCE,NBA_ROTATION_SOURCE].includes(player.source) ? modelAge : NBA_PROJECTION_MAX_AGE_MS);
  }).length;
  const ratio = eligible.length ? projected/eligible.length : 0;
  return {
    eligible:eligible.length,
    projected,
    ratio,
    sufficient:eligible.length > 0 && ratio >= AUTOMATIC_BUILD_PROJECTION_COVERAGE
  };
}

export function availabilitySyncFreshness(syncRun, now = Date.now(), maxAgeMs = AVAILABILITY_SYNC_MAX_AGE_MS) {
  const observedAt = Date.parse(syncRun?.completedAt || syncRun?.observedAt || "");
  const ageMs = now - observedAt;
  const fresh = syncRun?.status === "ok" && Number.isFinite(observedAt) &&
    ageMs >= -30_000 && ageMs <= maxAgeMs;
  return {fresh, observedAt: Number.isFinite(observedAt) ? observedAt : null, ageMs};
}

export function automaticSlateChoice(slates,sport,selectedId,now = Date.now()) {
  const upcoming = slates.filter(slate => slate.lockAt == null || slate.lockAt > now);
  const selected = upcoming.find(slate => String(slate.id) === selectedId);
  if (selected || sport !== "NBA") return {slate:selected || upcoming[0]};
  const contestDay = new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York"});
  const today = contestDay.format(now);
  const main = upcoming.filter(slate => Number.isFinite(slate.lockAt) && contestDay.format(slate.lockAt) === today &&
    /^(?:NBA\s+)?Main(?:\s+Slate)?$/i.test(String(slate.label).trim()));
  if (main.length === 1) return {slate:main[0]};
  return {message:(main.length ? "Multiple NBA Main slates are listed." : "Today's NBA Main slate could not be identified.") +
    " Use the Live contest slate menu or import your FanDuel player-list CSV."};
}

const slot = (label,...positions) => [label,positions.length ? positions : [label]];
export const profiles = {
  NBA:{name:"NBA",roster,salaryCap,maxTeam:4},
  NFL:{name:"NFL",salaryCap:60000,maxTeam:4,roster:[
    slot("QB"),slot("RB"),slot("RB"),slot("WR"),slot("WR"),slot("WR"),slot("TE"),
    slot("FLEX","RB","WR","TE"),slot("DEF")
  ]},
  MLB:{name:"MLB",salaryCap:35000,maxTeam:5,maxHitters:4,roster:[
    slot("P"),slot("C/1B","C","1B"),slot("2B"),slot("3B"),slot("SS"),slot("OF"),slot("OF"),slot("OF"),
    slot("UTIL","C","1B","2B","3B","SS","OF","DH")
  ]},
  CFB:{name:"College Football",salaryCap:60000,maxTeam:4,roster:[
    slot("QB"),slot("RB"),slot("RB"),slot("WR","WR","TE"),slot("WR","WR","TE"),slot("WR","WR","TE"),
    slot("SFLEX","QB","RB","WR","TE")
  ]}
};

function rosterProfile(sport) {
  if (!Object.hasOwn(profiles,sport)) throw new Error("Choose a supported FanDuel Classic sport.");
  return profiles[sport];
}

function positionCodes(raw, sport, allowed) {
  const aliases = sport === "NFL" ? {DST:"DEF",D:"DEF",DEFENSE:"DEF"} :
    sport === "MLB" ? {SP:"P",RP:"P",LF:"OF",CF:"OF",RF:"OF"} : {};
  return [...new Set(raw.toUpperCase().replace(/D\/ST/g,"DST").split(/[\s/,;|-]+/)
    .map(position => aliases[position] || position).filter(position => allowed.has(position)))];
}

export function csvRecords(source, onRecord) {
  const records = [];
  let record = [], field = "", quoted = false;
  let start = 0, fieldEnds = onRecord ? [] : null;
  function finishRecord(end) {
    if (record.some(Boolean)) {
      records.push(record);
      onRecord?.({start,end,fieldEnds});
    }
  }
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (character === '"') {
      if (quoted && source[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (character === "," || character === "\n" || character === "\r")) {
      record.push(field.trim());
      fieldEnds?.push(i);
      field = "";
      if (character !== ",") {
        finishRecord(i);
        if (character === "\r" && source[i + 1] === "\n") i++;
        start = i + 1;
        record = [];
        if (onRecord) fieldEnds = [];
      }
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error("The CSV has an unclosed quoted field.");
  record.push(field.trim());
  fieldEnds?.push(source.length);
  finishRecord(source.length);
  return records;
}

export function parseCSV(source) {
  const records=csvRecords(source);
  const headings = records.shift()?.map(name => name.toLowerCase().replace(/[^a-z0-9]/g, "")) || [];
  if (!headings.length) throw new Error("The CSV is empty.");
  return records.map(row => Object.fromEntries(headings.map((name, i) => [name, row[i] || ""])));
}

export function reviewContest(source, username = "") {
  const rows = typeof source === "string" ? parseCSV(source) : source;
  if (!["entryid","entryname","rank","points"].every(key => key in (rows[0] || {}))) {
    throw new Error("Choose a FanDuel contest leaderboard CSV.");
  }
  let entries = 0;
  let userEntries = 0;
  let cutoff = Infinity;
  let winningScore = null;
  let wins = 0;
  let best = -Infinity;
  let top20Entries = 0;
  const handle = contestHandle(username);
  for (const row of rows) {
    if (!row.entryid) continue;
    entries++;
    const rank = Number(row.rank);
    if (!Number.isInteger(rank) || rank < 1) throw new Error("An entry has no valid finishing rank.");
    const score = row.points ? Number(row.points) : NaN;
    if (rank <= 20) {
      if (!Number.isFinite(score)) throw new Error("A top-20 entry is missing its score.");
      cutoff = Math.min(cutoff,score);
      if (rank===1) winningScore=score;
    }
    if (handle && contestHandle(row.entryname) === handle) {
      userEntries++;
      if (Number.isFinite(score)) best = Math.max(best,score);
      if (rank <= 20) top20Entries++;
      if (rank===1) wins++;
    }
  }
  if (!entries) throw new Error("No contest entries found in this leaderboard.");
  if (userEntries && !Number.isFinite(best)) throw new Error("No scored entries found for that username.");
  const finalized = finalizedField(rows);
  const top3 = finalized ? rankSummary(finalized.filter(row => handle && contestHandle(row.entryname) === handle)
    .map(row => Number(row.rank)),finalized.length) : null;
  const top3Cutoff = top3?.top3Places ? Number(finalized[top3.top3Places-1].points) : null;
  return {entries,userEntries,top3,top3Cutoff,best:userEntries ? best : null,winningScore,wins,cutoff:entries >= 20 && Number.isFinite(cutoff) ? cutoff : null,top20Entries};
}

const csvNumber = value => value?.trim() ? Number(value.replace(/[$,]/g, "")) : NaN;
const playerName = row => row.nickname || row.playername || row.player || row.name ||
  [row.firstname,row.lastname].filter(Boolean).join(" ");
const nbaNames = {hawks:"ATL",celtics:"BOS",nets:"BKN",hornets:"CHA",bulls:"CHI",cavaliers:"CLE",mavericks:"DAL",
  nuggets:"DEN",pistons:"DET",warriors:"GSW",rockets:"HOU",pacers:"IND",clippers:"LAC",lakers:"LAL",grizzlies:"MEM",
  heat:"MIA",bucks:"MIL",timberwolves:"MIN",pelicans:"NOP",knicks:"NYK",thunder:"OKC",magic:"ORL","76ers":"PHI",
  suns:"PHX",blazers:"POR",kings:"SAC",spurs:"SAS",raptors:"TOR",jazz:"UTA",wizards:"WAS"};
const nflNames = {cardinals:"ARI",falcons:"ATL",ravens:"BAL",bills:"BUF",panthers:"CAR",bears:"CHI",
  bengals:"CIN",browns:"CLE",cowboys:"DAL",broncos:"DEN",lions:"DET",packers:"GB",texans:"HOU",
  colts:"IND",jaguars:"JAC",chiefs:"KC",raiders:"LV",chargers:"LAC",rams:"LAR",dolphins:"MIA",
  vikings:"MIN",patriots:"NE",saints:"NO",giants:"NYG",jets:"NYJ",eagles:"PHI",steelers:"PIT",
  "49ers":"SF",seahawks:"SEA",buccaneers:"TB",titans:"TEN",commanders:"WAS"};
export const teamCode = (raw,sport = "NBA") => {
  const team = raw?.trim().toUpperCase() || "";
  if ((sport === "NBA" || sport === "NFL") && team.length>3) {
    const clubs=sport==="NBA" ? nbaNames : nflNames;
    const nickname=team.toLowerCase().split(" ").at(-1);
    if (Object.hasOwn(clubs,nickname)) return clubs[nickname];
  }
  if (sport === "NBA") return {BRK:"BKN",GS:"GSW",NO:"NOP",NY:"NYK",PHO:"PHX",SA:"SAS",UTAH:"UTA",WSH:"WAS"}[team] || team;
  if (sport === "NFL") return {JAX:"JAC",WSH:"WAS"}[team] || team;
  if (sport === "CFB") return {BAMA:"ALA",NCST:"NCSU",MIZZ:"MIZ",IND:"IU",VANDY:"VAN"}[team] || team;
  return team;
};
export function cfbGameKey(game,team,opponent) {
  team=teamCode(team,"CFB");
  const raw = String(game ?? "").trim().toUpperCase();
  const pair = raw.split(/\s*(?:@|\/|\bVS\.?\s+)\s*/).map(code=>teamCode(code,"CFB"));
  if (pair.length === 2 && pair.every(code=>/^[A-Z0-9]{2,8}$/.test(code))) {
    if (pair[0] === pair[1] || !pair.includes(team)) return "";
    return pair.sort().join("/");
  }
  const other = teamCode(opponent,"CFB");
  if (other && other!==team && /^[A-Z0-9]{2,8}$/.test(other)) return [team,other].sort().join("/");
  return /^[A-Z0-9_-]+$/.test(raw) && !/^(?:0|NA|N\/A|NONE|NULL|UNKNOWN)$/.test(raw) ? raw : "";
}

export function cfbMatchupIssue(players) {
  const teamGames = new Map();
  const gameTeams = new Map();
  for (const player of players) {
    if (!player.game) return "College football simulations need a verified Game or Opponent for every eligible player.";
    if (teamGames.has(player.team) && teamGames.get(player.team)!==player.game) {
      return "College football player rows disagree on a team's matchup.";
    }
    teamGames.set(player.team,player.game);
    const teams=gameTeams.get(player.game) ?? new Set();
    teams.add(player.team);
    gameTeams.set(player.game,teams);
    if (teams.size>2) return "A college football matchup has more than two teams.";
  }
  return gameTeams.size<2 ? "College football Classic requires players from at least two games." : null;
}

export const matchName = name => String(name ?? "").normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const nameVariant = name => matchName(String(name ?? "").trim().replace(/[\s,]+(?:jr\.?|sr\.?|ii|iii|iv|v)$/i,""));
export function samePlayerName(first,second) {
  const a = matchName(first);
  const b = matchName(second);
  const key = nameVariant(first);
  return Boolean(a && b && (a === b || (key === nameVariant(second) && (a === key || b === key))));
}
function recordNameVariant(groups,name,team) {
  if (!name || !team) return;
  const key = nameVariant(name) + ":" + team;
  if (!groups.has(key)) groups.set(key,new Set());
  groups.get(key).add(matchName(name) + ":" + team);
}
export const unavailable = status => /^(O|OUT|IR|INACTIVE|SUSPENDED|SUSP|DOUBTFUL|D|INJURED RESERVE|NOT WITH TEAM|G LEAGUE|G-LEAGUE)$/i.test(status || "");

export function availabilityHold(status) {
  const value = String(status ?? "").trim();
  const normalized = value.replace(/[_-]+/g," ").replace(/\s+/g," ").trim();
  return /^(?:D|SUSP|not active|not playing|unavailable|practice squad|practice roster|PS|PSQ|not on active roster|released|waived)(?:$|[ (:/])/i.test(normalized) ||
    unavailable(value) || unavailable(normalized) ||
    /^(?:scratched|healthy scratch|late scratch|did not travel|will not play|not dressing|not in lineup|not in starting lineup|ruled out|dnp|injured reserve|inactive list|out for season|IR|PUP|NFI|IL|GTD|DTD|Q|O)(?:$|\s|[(:/])/i.test(normalized) ||
    /^(Q|GTD|DTD|PUP|NFI|IL(?:-?(?:10|15|60))?|(?:10|15|60)[ -]day IL|injured|day[ -]to[ -]day|game[ -]time decision|reserve|physically unable to perform|not[ _-]active|not playing|unavailable)$/i.test(value) ||
    /^(Q|GTD|DTD|PUP|NFI|IL(?:-?(?:10|15|60))?|(?:10|15|60)[ -]day IL|injured|day[ -]to[ -]day|game[ -]time decision|reserve|physically unable to perform|not[ _-]active|not playing|unavailable)$/i.test(normalized) ||
    /^(?:reserve[ /-].*|questionable\b|doubtful\b|inactive\b|out\b|suspended\b)|\b(?:injured[ -]reserve|injured list|ruled out|non[ -]football injury)\b/i.test(value) ||
    /^(?:reserve[ /-].*|questionable\b|doubtful\b|inactive\b|out\b|suspended\b)|\b(?:injured[ -]reserve|injured list|ruled out|non[ -]football injury)\b/i.test(normalized);
}

export const availabilityLeagueForSport = Object.freeze({NBA:"nba",NFL:"nfl",MLB:"mlb",CFB:"cfb"});
export function availabilityHoldIds(players, records, sport) {
  const leagueKey = availabilityLeagueForSport[sport];
  if (!leagueKey || !Array.isArray(players) || !Array.isArray(records)) return new Set();
  const reports = records.filter(record => record?.leagueKey === leagueKey &&
    playerHeld(record));
  const held = new Set();
  for (const report of reports) {
    const club = teamCode(report.team,sport);
    if (club) {
      for (const player of players) {
        if (teamCode(player.team,sport) === club && samePlayerName(player.name,report.athlete)) held.add(player.id);
      }
      continue;
    }
    // A teamless report can identify a player only by a unique full-name match.
    const name = matchName(report.athlete);
    if (!name) continue;
    const matches = players.filter(player=>matchName(player.name)===name);
    if (matches.length===1) held.add(matches[0].id);
  }
  return held;
}

const nbaReportDay = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"});

export function nbaReportHoldIds(players,report,{now=Date.now(),slateDate}={}) {
  const checkedAt = Date.parse(report?.checkedAt);
  if (!(checkedAt>=now-10*60_000 && checkedAt<=now+30_000) || !Array.isArray(report?.reports)) return null;
  const holds = new Set();
  for (const player of players) {
    const club = teamCode(player.team);
    const latest = report.reports.filter(row=>row && club && teamCode(row.team)===club &&
      samePlayerName(player.name,row.player)).map(row=>({row,when:Date.parse(row.updatedAt)}))
      .filter(({row,when})=>when<=now && when>=now-72*3600000 &&
        (availabilityHold(row.status) || /^(available|active)$/i.test(String(row.status).trim())))
      .sort((a,b)=>b.when-a.when || Number(availabilityHold(b.row.status))-Number(availabilityHold(a.row.status)))[0];
    if (!latest || !availabilityHold(latest.row.status)) continue;
    const date = player.gameDate || slateDate || nbaReportDay.format(now);
    const returnDate = String(latest.row.returnDate ?? "").slice(0,10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || returnDate>=date || nbaReportDay.format(latest.when)>=date) {
      holds.add(player.id);
    }
  }
  return holds;
}

const isCheatsheet = rows => rows.length > 0 &&
  ["ppgprojection","slate","gamedate","opp"].every(key => key in rows[0]);
const cheatsheetKey = row => JSON.stringify([row.slate,row.gamedate]);

export function inspectSalaryCSV(source) {
  const rows = parseCSV(source);
  const preview = isCheatsheet(rows);
  const slates = new Map();
  if (preview) {
    for (const row of rows) {
      const key = cheatsheetKey(row);
      const slate = slates.get(key) ?? {key,name:row.slate,date:row.gamedate,entries:0};
      slate.entries++;
      slates.set(key,slate);
    }
  }
  return {rows,preview,slates:[...slates.values()]};
}

const readOwnership = row => {
  const raw = row.ownershippct || row.projectedownership || row.ownershipprojection || row.ownership || "";
  const percent = csvNumber(raw.trim().replace(/%$/, ""));
  return percent >= 0 && percent <= 100 ? percent/100 : undefined;
};
const readCeiling = row => csvNumber(row.ceiling || row.ceilingfpts || row.projectedceiling);

const forecastPoints = row => row.projection || row.projectedpoints || row.ppgprojection ||
  row.projectedfpts || row.projectedfantasypoints || row.fdprojection;
export const forecastTimestamp = row => row.projectionupdatedat || row.projectiontimestamp || row.forecastupdatedat;

// A projection date needs an explicit timezone. A file or game date is not a projection update.
function projectionTime(row, now = Date.now()) {
  const value=(forecastTimestamp(row) || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const time=Date.parse(value);
  const day=value.slice(0,10);
  const midnight=Date.parse(day+"T00:00:00Z");
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10)!==day ||
      !Number.isFinite(time) || time>now) return null;
  return new Date(time).toISOString();
}

export function applyPlayerProjections(players,projectionCSV,sport = "NBA",{selectedSlate,date,asOf} = {}) {
  if (!projectionCSV.trim()) return {players,matched:0};
  const gameDates = new Set([date,...players.map(player => player.gameDate)].filter(Boolean));
  const byId = new Map();
  const byName = new Map();
  const projectionVariants = new Map();
  const salaryVariants = new Map();
  const idCounts = new Map();
  const nameCounts = new Map();
  const knownIds = new Set(players.map(player => player.id));
  function append(map,key,evidence) {
    const group = map.get(key) ?? [];
    group.push(evidence);
    map.set(key,group);
  }
  for (const row of parseCSV(projectionCSV)) {
    if (selectedSlate && row.slate && row.gamedate && cheatsheetKey(row) !== selectedSlate) continue;
    if (gameDates.size && row.gamedate && !gameDates.has(row.gamedate)) continue;
    const points = csvNumber(forecastPoints(row) || row.fantasypoints || row.fpts || row.fppg);
    if (!Number.isFinite(points) || (sport === "NBA" && points < 0)) continue;
    const id = row.id || row.playerid;
    const displayName = playerName(row);
    const team = teamCode(row.team || row.teamabbr,sport);
    const hasTimestamp = Boolean(forecastTimestamp(row));
    const timestamp = projectionTime(row,asOf);
    // Historical runs cannot silently admit forecasts timestamped after their capture.
    if (Number.isFinite(asOf) && hasTimestamp && !timestamp) continue;
    const evidence = {id,name:matchName(displayName),team,date:row.gamedate,points,
      timestamp,ceiling:readCeiling(row),ownership:readOwnership(row)};
    if (id) append(byId,id,evidence);
    if (evidence.name && team) {
      append(byName,evidence.name+":"+team,evidence);
      recordNameVariant(projectionVariants,displayName,team);
    }
  }
  if (!byId.size && !byName.size) throw new Error("Projection CSV needs a numeric Projection column and an ID or player name plus team.");
  for (const player of players) {
    const identity = matchName(player.name)+":"+player.team;
    idCounts.set(player.id,(idCounts.get(player.id) || 0)+1);
    nameCounts.set(identity,(nameCounts.get(identity) || 0)+1);
    recordNameVariant(salaryVariants,player.name,player.team);
  }
  const diagnostics = {id:0,name:0,variant:0,ambiguous:0,unmatched:0};
  const updated = players.map(player => {
    const {id,name,team,gameDate} = player;
    const nameKey = matchName(name)+":"+team;
    const variantKey = nameVariant(name)+":"+team;
    const variants = projectionVariants.get(variantKey);
    const uniqueName = nameCounts.get(nameKey) === 1;
    const alternate = uniqueName && salaryVariants.get(variantKey)?.size === 1 && variants?.size === 1 ?
      variants.values().next().value : undefined;
    const suffixless = nameVariant(name);
    const comparableAlternate = alternate && (matchName(name)===suffixless || alternate===suffixless+":"+team)
      ? alternate : undefined;
    const kind = byId.has(id) ? "id" : uniqueName && byName.has(nameKey) ? "name" : comparableAlternate ? "variant" : null;
    const rows = kind === "id" ? byId.get(id) : kind === "name" ? byName.get(nameKey) : byName.get(comparableAlternate);
    if (!rows) {
      diagnostics.unmatched++;
      return player;
    }
    const compatible = rows.filter(row => !row.date || !(gameDate || date) || row.date === (gameDate || date));
    const first = compatible[0];
    if (!first || idCounts.get(id) !== 1 || compatible.some(row =>
        (row.team && row.team !== team) || (kind === "id" && row.name && row.name !== matchName(name) &&
          !(comparableAlternate && row.name+":"+team===comparableAlternate)) ||
        (kind !== "id" && row.id && knownIds.has(row.id) && row.id !== id) ||
        row.points !== first.points) ||
        (kind !== "id" && new Set(compatible.map(row=>row.id).filter(Boolean)).size > 1)) {
      diagnostics.ambiguous++;
      return player;
    }
    const common = key => compatible.every(row => Object.is(row[key],first[key])) ? first[key] : undefined;
    const ceiling = common("ceiling");
    diagnostics[kind]++;
    return {...player,points:first.points,source:"Projection CSV",projectionUpdatedAt:common("timestamp") ?? null,
      ceiling:Number.isFinite(ceiling) && ceiling >= first.points ? ceiling : undefined,
      ownership:common("ownership") ?? player.ownership};
  });
  const matched = diagnostics.id+diagnostics.name+diagnostics.variant;
  if (!matched) throw new Error("No projections matched this slate. Choose a matching file with player IDs or names and teams.");
  return {players:updated,matched,projectionMatches:diagnostics};
}

export function importPlayers(salaryCSV, projectionCSV = "", sport = "NBA", {inspection,slateKey} = {}) {
  const profile = rosterProfile(sport);
  const allowed = new Set(profile.roster.flatMap(([,positions]) => positions));
  const {rows,preview,slates} = inspection ?? inspectSalaryCSV(salaryCSV);
  const selectedSlate = slateKey ?? (slates.length === 1 ? slates[0].key : undefined);
  if (slates.length > 1 && !slates.some(slate => slate.key === selectedSlate)) {
    throw new Error("This cheatsheet contains multiple slates or dates. Choose a slate before building.");
  }
  const salaryRows = slates.length > 1 ? rows.filter(row => cheatsheetKey(row) === selectedSlate) : rows;
  const players = new Map();
  let skipped = 0;
  for (const row of salaryRows) {
    const name = playerName(row);
    const slots = positionCodes(row.rosterposition || "",sport,allowed);
    const positions = slots.length ? slots : positionCodes(row.position || "",sport,allowed);
    const salary = csvNumber(row.salary);
    const team = teamCode(row.team || row.teamabbr,sport);
    const id = row.id || row.playerid || (preview && name && team ? "preview:"+team+":"+matchName(name) : "");
    if (!id || !name || !positions.length || !Number.isInteger(salary) || salary <= 0 || !team) {
      skipped++;
      continue;
    }
    const provided = csvNumber(forecastPoints(row) || row.fpts);
    const average = csvNumber(row.fppg);
    const points = Number.isFinite(provided) ? provided : average;
    const source = Number.isFinite(provided) ? "Salary CSV projection" :
      Number.isFinite(average) ? "FanDuel FPPG" : "";
    const statuses = [row.injuryindicator,row.injurystatus,row.status,row.rosterstatus,row.playerstatus,row.statuscategory, ...[row.active,row.isactive].filter(v=>/^(false|no|0)$/i.test(v)).map(()=>"Inactive")];
    const status = statuses.find(availabilityHold) || statuses.find(Boolean) || "";
    const rawGame = row.game || row.gameid || row.matchup;
    const game = sport==="CFB" ? cfbGameKey(rawGame,team,row.opp || row.opponent) :
      (rawGame || (preview && row.opp ? [team,teamCode(row.opp,sport)].sort().join("/") : "")).toUpperCase().replace(/\s+/g,"");
    if (players.has(id)) {
      const existing = players.get(id);
      if (existing.team !== team || existing.salary !== salary || existing.name !== name ||
          (sport==="CFB" && existing.game && game && existing.game!==game) ||
          (existing.gameDate && row.gamedate && existing.gameDate !== row.gamedate) ||
          (Number.isFinite(existing.points) && Number.isFinite(points) && existing.points !== points)) {
        throw new Error("Conflicting rows share a FanDuel player ID. Use a single slate CSV.");
      }
      if (existing.projectionUpdatedAt!==projectionTime(row)) existing.projectionUpdatedAt=null;
      existing.positions = [...new Set([...existing.positions, ...positions])];
      if (!existing.game) existing.game=game;
      if (!Number.isFinite(existing.points) && Number.isFinite(points)) {
        existing.points=points;
        existing.source=source;
      }
      if (availabilityHold(status)) {
        existing.status = status;
        existing.selection = "exclude";
      } else if (!existing.status) {
        existing.status = status;
      }
      continue;
    }
    players.set(id,{id,name,positions,salary,team,points,gameDate:row.gamedate || undefined,confirmedStarter:/^(1|true|yes)$/i.test(row.starter) ? true : /^(0|false|no)$/i.test(row.starter) ? false : undefined,ceiling:readCeiling(row),ownership:readOwnership(row),source,projectionUpdatedAt:Number.isFinite(provided) ? projectionTime(row) : null,status,game,
      selection:availabilityHold(status) ? "exclude" : "available"});
  }
  if (!players.size) throw new Error("No compatible " + profile.name + " players found. Upload a CSV with ID, Name or Nickname, Position, Salary, and Team.");
  return {...applyPlayerProjections([...players.values()],projectionCSV,sport,{selectedSlate}),skipped,preview};
}

function requiredLockSlots(locked, profile) {
  if (!locked.length) return 0;
  if (locked.length > profile.roster.length) throw new Error("Lock at most " + profile.roster.length + " players.");
  if (locked.reduce((sum,player) => sum + player.salary,0) > profile.salaryCap) {
    throw new Error("Locked salaries exceed the salary cap. Unlock at least one player.");
  }
  const teams = new Map();
  for (const player of locked) {
    const total = (teams.get(player.team) || 0) + 1;
    if (total > profile.maxTeam) throw new Error("Too many locks from " + player.team + ". Keep at most " + profile.maxTeam + " from one team.");
    teams.set(player.team,total);
  }

  // Any group of locks needs at least as many distinct eligible slots as players.
  // Classic rosters have at most nine slots, including FLEX and multi-position slots.
  const eligibleSlots = locked.map(player => profile.roster.reduce((mask,[,positions],index) =>
    player.positions.some(position => positions.includes(position)) ? mask | (1 << index) : mask, 0));
  let required = 0;
  for (let group = 1; group < (1 << locked.length); group++) {
    let slots = 0;
    const names = [];
    for (let index = 0; index < locked.length; index++) {
      if (!(group & (1 << index))) continue;
      slots |= eligibleSlots[index];
      names.push(locked[index].name);
    }
    const labels = profile.roster.filter((_,index) => slots & (1 << index)).map(([label]) => label);
    if (labels.length === names.length) required |= slots;
    if (labels.length < names.length) {
      throw new Error(names.join(", ") + " need " + names.length + " slots. Eligible slots: " +
        (labels.join(", ") || "none") + ". Unlock at least one of these players.");
    }
  }
  return required;
}

export function buildLineups(players, count, difference, searchLimit = 160000, sport = "NBA", {exposure = 100,stack = 0,exactFirst = false,fixedSlots = new Map(),onLineup} = {}) {
  const profile = rosterProfile(sport);
  const roster = profile.roster;
  const salaryCap = profile.salaryCap;
  if (!Number.isInteger(count) || count < 1 || count > (sport==="NBA"?40:20) ||
      !Number.isInteger(difference) || difference < 1 || difference > roster.length) {
    throw new Error("Choose 1–" + (sport==="NBA"?40:20) + " lineups and a minimum difference of 1–" + roster.length + " players.");
  }
  // A second position or stale duplicate must not reintroduce a held player.
  const blockedIds=blockedPlayerIds(players);
  const available = players.filter(player => player.selection !== "exclude" && !blockedIds.has(player.id) && !availabilityHold(player.status));
  const eligible = available.filter(player => Number.isFinite(player.points));
  const locked = available.filter(player => player.selection === "lock");
  if (locked.some(player => !Number.isFinite(player.points))) throw new Error("A locked player is missing a projection.");
  const reservedSlots = fixedSlots.size ? 0 : requiredLockSlots(locked,profile);
  if (new Set(eligible.map(player => player.team)).size < 3) return {lineups:[],limited:false};
  const usage = new Map();
  const exposureLimits = new Map(eligible.map(player => [
    player.id,Math.floor(count*Math.min(exposure,player.maxExposure ?? 100)/100)
  ]));
  const lockedIds = new Set(locked.map(player => player.id));
  const stackRequired = (sport === "NFL" || sport === "CFB") ? stack : 0;
  const passCatchers = new Map();
  if (stackRequired) {
    for (const player of eligible) {
      if (!player.positions.some(position => position === "WR" || position === "TE")) continue;
      if (!passCatchers.has(player.team)) passCatchers.set(player.team,[]);
      passCatchers.get(player.team).push(player);
    }
  }
  const projectionOrder = [...eligible].sort((a,b) => b.points-a.points || a.salary-b.salary || a.id.localeCompare(b.id));
  const eligibleSlots = new Map(projectionOrder.map(player => [player.id,0]));
  const slots = roster.map(([label,positions],index) => ({
    label,index,pool:projectionOrder.filter(player => {
      if (fixedSlots.has(index) && fixedSlots.get(index)!==player.id) return false;
      if (fixedSlots.size && [...fixedSlots].some(([slot,id])=>id===player.id && slot!==index)) return false;
      if ((reservedSlots & (1 << index)) && !lockedIds.has(player.id)) return false;
      if (!player.positions.some(position => positions.includes(position))) return false;
      eligibleSlots.set(player.id,eligibleSlots.get(player.id) | (1 << index));
      return true;
    })
  })).sort((a,b) => a.pool.length-b.pool.length || a.index-b.index);
  const playerOrder = new Map(projectionOrder.map((player,index) => [player.id,index]));
  // Keep the primary QB and pitcher slots distinct because their roster roles affect constraints.
  const swappable = slots.map((slot,index) => ["QB","P"].includes(slot.label) ? [] :
    slots.slice(0,index).map((earlier,depth) => ({earlier,depth}))
      .filter(({earlier}) => !["QB","P"].includes(earlier.label) &&
        earlier.pool.some(player => eligibleSlots.get(player.id) & (1 << slot.index))));
  if (slots.some(slot => !slot.pool.length)) return {lineups:[],limited:false};
  const salaryFloor = new Array(slots.length+1).fill(0);
  const pointsCeiling = new Array(slots.length+1).fill(0);
  const possible = new Array(slots.length+1);
  possible[slots.length] = new Set();
  for (let index = slots.length-1; index >= 0; index--) {
    const {pool} = slots[index];
    salaryFloor[index] = salaryFloor[index+1] + Math.min(...pool.map(player => player.salary));
    pointsCeiling[index] = pointsCeiling[index+1] + pool[0].points;
    possible[index] = new Set([...possible[index+1],...pool.map(player => player.id)]);
  }
  // Relax uniqueness and team constraints to bound the points attainable at each budget.
  // Rounding costs down keeps the bound safe even for nonstandard salary increments.
  const budgetUnit = 100;
  const budgetSteps = Math.floor(salaryCap / budgetUnit);
  const maximumOverlap = roster.length-difference;
  function scoreBounds(previous, canUse) {
    // Count shared players against the most recent lineup. Repeated players in
    // this relaxed calculation are allowed, so it remains an upper bound.
    const sharedLimit = previous ? maximumOverlap : 0;
    const budgetBounds = [Array.from({length:sharedLimit+1},() => new Float64Array(budgetSteps+1))];
    for (let index = slots.length-1; index >= 0; index--) {
      const next = budgetBounds[0];
      const bounds = Array.from({length:sharedLimit+1},() => new Float64Array(budgetSteps+1).fill(-Infinity));
      const cheapest = [Infinity,Infinity];
      for (const player of slots[index].pool) {
        if (!canUse(player)) continue;
        const shared = Number(Boolean(previous?.ids.has(player.id)));
        const cost = Math.floor(player.salary / budgetUnit);
        if (cost >= cheapest[shared]) continue;
        cheapest[shared] = cost;
        for (let allowed = shared; allowed <= sharedLimit; allowed++) {
          const floor = next[allowed-shared];
          const ceiling = bounds[allowed];
          for (let budget = cost; budget <= budgetSteps; budget++) {
            ceiling[budget] = Math.max(ceiling[budget],player.points + floor[budget-cost]);
          }
        }
      }
      budgetBounds.unshift(bounds);
    }
    return budgetBounds;
  }
  // A second relaxation keeps players distinct and drops position-by-position
  // assignments. It is strongest when flexible slots share the same expensive players.
  // Small searches, such as individual modeled opponent lineups, can spend
  // more time building this table than the additional pruning would save.
  function distinctScoreBounds(excludedId) {
    return possible.slice(0,-1).map((ids,index) => {
      const remaining = slots.length-index;
      const scores = Array.from({length:remaining+1},(_,count) =>
        new Float64Array(budgetSteps+1).fill(count ? -Infinity : 0));
      for (const player of projectionOrder) {
        if (!ids.has(player.id) || lockedIds.has(player.id) || player.id === excludedId) continue;
        const cost = Math.floor(player.salary/budgetUnit);
        for (let count = remaining; count > 0; count--) {
          for (let budget = cost; budget <= budgetSteps; budget++) {
            scores[count][budget] = Math.max(scores[count][budget],player.points + scores[count-1][budget-cost]);
          }
        }
      }
      return scores;
    });
  }
  const distinctBounds = exactFirst || searchLimit > 5000 ? distinctScoreBounds() : null;
  // A high outlier can otherwise contribute again to the relaxed bound even
  // after the search has selected them. Keep a table without that player.
  const highest = projectionOrder[0];
  const outlier = highest.points-projectionOrder[1].points >= 10 ? highest.id : undefined;
  const withoutOutlier = exactFirst && outlier !== undefined ? distinctScoreBounds(outlier) : null;
  const baseBounds = scoreBounds(null,() => true);
  const lockSalary = locked.reduce((sum,player) => sum+player.salary,0);
  const lockPoints = locked.reduce((sum,player) => sum+player.points,0);
  const lineups = [];
  let limited = false;
  let restriction;
  for (let number = 0; number < count; number++) {
    const selected = [];
    const ids = new Set();
    const teams = new Map();
    const hitters = new Map();
    const overlaps = lineups.map(() => 0);
    if (number && locked.length > maximumOverlap) {
      restriction = "Your locked players leave room for at most " + (roster.length-locked.length) +
        " different players between lineups. Lower the minimum difference or unlock players.";
      break;
    }
    const canUse = player => lockedIds.has(player.id) ||
      (usage.get(player.id) || 0) < exposureLimits.get(player.id);
    const activeTeams = new Set(eligible.filter(canUse).map(player => player.team));
    if (activeTeams.size < 3) {
      restriction = "The exposure limits leave eligible players on fewer than three teams.";
      break;
    }
    const qbSlot = stackRequired ? slots.find(slot => slot.label === "QB") : undefined;
    const stackQuarterbacks = new Set(qbSlot?.pool.filter(qb => canUse(qb) &&
      (passCatchers.get(qb.team) || []).filter(player => player.id !== qb.id && canUse(player)).length >= stackRequired)
      .map(qb => qb.id));
    if (qbSlot && !stackQuarterbacks.size) {
      restriction = "No eligible quarterback has enough available WR/TE teammates for this stack.";
      break;
    }
    const previous = lineups.at(-1);
    const budgetBounds = previous ? scoreBounds(previous,canUse) : baseBounds;
    const nodeLimit = exactFirst && number === 0 ? Infinity : searchLimit;
    let nodes = 0;
    let best = null;
    function search(index,salary,points,locksRemaining,unplacedSalary,unplacedPoints) {
      nodes++;
      if (salary + Math.max(unplacedSalary,salaryFloor[index]) > salaryCap || locksRemaining > slots.length-index ||
          (best && points+pointsCeiling[index] <= best.points) ||
          overlaps.some(overlap => overlap > maximumOverlap)) return;
      const allowedOverlap = previous ? maximumOverlap-overlaps.at(-1) : 0;
      const budget = Math.floor((salaryCap-salary)/budgetUnit);
      const slotBound = budgetBounds[index][allowedOverlap][budget];
      const uniqueBounds = withoutOutlier && ids.has(outlier) ? withoutOutlier : distinctBounds;
      const unfilled = slots.length-index-locksRemaining;
      const uncommitted = Math.floor((salaryCap-salary-unplacedSalary)/budgetUnit);
      const uniqueBound = uniqueBounds?.[index]?.[unfilled][uncommitted] ?? Infinity;
      const budgetBound = Math.min(slotBound,unplacedPoints+uniqueBound);
      if (budgetBound === -Infinity || (best && points + budgetBound + 1e-9 < best.points)) return;
      if (nodeLimit === Infinity && best && index < slots.length) {
        let remaining = slots.length-index;
        let ceiling = points;
        for (const player of projectionOrder) {
          if (ids.has(player.id) || (!lockedIds.has(player.id) && exposureLimits.get(player.id) === 0)) continue;
          ceiling += player.points;
          if (--remaining === 0) break;
        }
        if (remaining || ceiling+1e-9 <= best.points) return;
      }
      if (locksRemaining && locked.some(player => !ids.has(player.id) && !possible[index].has(player.id))) return;
      if (index === slots.length) {
        if (teams.size < 3) return;
        if (qbSlot) {
          const qb = selected.find(({slot}) => slot === qbSlot.index).player;
          const teammates = (passCatchers.get(qb.team) || [])
            .filter(player => player.id !== qb.id && ids.has(player.id));
          if (teammates.length < stackRequired) return;
        }
        if (sport === "CFB" && selected.every(({player}) => player.game) &&
            new Set(selected.map(({player}) => player.game)).size < 2) return;
        best = {picks:[...selected].sort((a,b)=>a.slot-b.slot),ids:new Set(ids),salary,points};
        return;
      }
      const slot = slots[index];
      for (let rank = 0; rank < slot.pool.length && nodes < nodeLimit; rank++) {
        const player = slot.pool[rank];
        if (!canUse(player)) continue;
        if (slot === qbSlot && !stackQuarterbacks.has(player.id)) continue;
        if (ids.has(player.id) || (teams.get(player.team) || 0) >= profile.maxTeam) continue;
        const isHitter = profile.maxHitters && slot.label !== "P";
        if (isHitter && (hitters.get(player.team) || 0) >= profile.maxHitters) continue;
        if (locksRemaining === slots.length-index && !lockedIds.has(player.id)) continue;
        if (salary+player.salary+salaryFloor[index+1] > salaryCap) continue;
        if (best && points+player.points+pointsCeiling[index+1] <= best.points) break;
        const playerMask = eligibleSlots.get(player.id);
        // Swapping two eligible players preserves the lineup. Visit only the ordering
        // that places the higher-ranked player in the earlier searched slot.
        if (swappable[index].some(({earlier,depth}) => (playerMask & (1 << earlier.index)) &&
          (eligibleSlots.get(selected[depth].player.id) & (1 << slot.index)) &&
          playerOrder.get(player.id) < playerOrder.get(selected[depth].player.id))) continue;
        selected.push({player,slot:slot.index});
        ids.add(player.id);
        teams.set(player.team,(teams.get(player.team) || 0)+1);
        if (isHitter) hitters.set(player.team,(hitters.get(player.team) || 0)+1);
        for (const [i,lineup] of lineups.entries()) if (lineup.ids.has(player.id)) overlaps[i]++;
        const isLock = lockedIds.has(player.id);
        search(index+1,salary+player.salary,points+player.points,locksRemaining-Number(isLock),
          unplacedSalary-(isLock ? player.salary : 0),unplacedPoints-(isLock ? player.points : 0));
        for (const [i,lineup] of lineups.entries()) if (lineup.ids.has(player.id)) overlaps[i]--;
        const remaining = teams.get(player.team)-1;
        if (remaining) teams.set(player.team,remaining);
        else teams.delete(player.team);
        if (isHitter) hitters.set(player.team,hitters.get(player.team)-1);
        ids.delete(player.id);
        selected.pop();
      }
    }
    search(0,0,0,locked.length,lockSalary,lockPoints);
    if (nodes >= nodeLimit) limited = true;
    if (!best) break;
    lineups.push(best);
    for (const id of best.ids) usage.set(id,(usage.get(id) || 0)+1);
    onLineup?.(best,limited);
  }
  return {lineups,limited,restriction};
}

export function summarizeReviewExport(lineups) {
  const rosters=new Set();
  const players=new Map();
  for (const {picks} of lineups) {
    rosters.add(JSON.stringify(picks.map(({player})=>String(player.id)).sort()));
    for (const {player} of picks) players.set(player.id,player);
  }
  const sources=new Map();
  const datedBySource=new Map();
  for (const player of players.values()) {
    const source=player.source || "Unknown source";
    if (player.projectionUpdatedAt && Number.isFinite(Date.parse(player.projectionUpdatedAt))) {
      const dates=datedBySource.get(source) || [];
      dates.push(Date.parse(player.projectionUpdatedAt));
      datedBySource.set(source,dates);
    }
    sources.set(source,(sources.get(source) || 0)+1);
  }
  return {distinct:rosters.size,players:players.size,sources,datedBySource};
}

export function reviewCSV(lineups,sport = "NBA") {
  const {roster} = rosterProfile(sport);
  const escape = value => {
    const text = String(value);
    return '"' + (/^[=+@\-\t\r]/.test(text) ? "'" : "") + text.replaceAll('"','""') + '"';
  };
  const rows = [["Lineup","Slot","Player ID","Player","Team","Salary","Projected FPTS","Projection source","Projection updated at (UTC)"]];
  for (const [index,lineup] of lineups.entries()) {
    for (const {slot,player} of lineup.picks) {
      rows.push([index+1,roster[slot][0],player.id,player.name,player.team,player.salary,player.points,player.source,player.projectionUpdatedAt || ""]);
    }
  }
  return rows.map(row => row.map(escape).join(",")).join("\r\n");
}

export function contestPlayerScores(rows) {
  const actual=new Map();
  for (const row of rows) {
    const id=row.player?.match(/\((\d+-\d+)\)$/)?.[1];
    const raw=String(row.fpts??"").trim();
    const value=Number(raw);
    if (!id || !raw || !Number.isFinite(value)) continue;
    if (!actual.has(id)) actual.set(id,value);
    else if (actual.get(id)!==value) actual.set(id,null);
  }
  return actual;
}

export function scoreSavedBuilds(rows,records,cutoff) {
  const field = rows.filter(row=>row.entryid && row.points && Number.isFinite(Number(row.points))).map(row=>Number(row.points)).sort((a,b)=>b-a);
  const finalized = finalizedField(rows);
  const finalScores = finalized?.map(row => Math.round(Number(row.points)*100)/100);
  const payouts = new Map();
  for (const row of rows) {
    const range = row.prizerank?.replaceAll(",","").match(/^(\d+)(?:st|nd|rd|th)?(?:\s*-\s*(\d+)(?:st|nd|rd|th)?)?$/i);
    const amount = csvNumber(row.prizepayout);
    if (range && Number.isFinite(amount)) {
      const last=Math.min(Number(range[2] || range[1]),rows.length);
      for(let rank=Number(range[1]);rank<=last;rank++) payouts.set(rank,amount);
    }
  }
  const fee = csvNumber(rows.find(row=>row.contestinfo==="Entry Fee")?.contestvalue);
  const actuals = contestPlayerScores(rows);
  const results = [];
  for (const [recordIndex,record] of records.entries()) {
    for (const [version,build] of Object.entries(record)) {
      if (version === "latest" && build.capturedAt === record.first?.capturedAt) continue;
      if (!(Date.parse(build.capturedAt) < Date.parse(build.lockAt))) continue;
      const scores = build.lineups.filter(players => players.length &&
        players.every(player => Number.isFinite(actuals.get(player.id)))).map(players =>
          players.reduce((total,player) => total+actuals.get(player.id),0));
      if (!scores.length) continue;
      const rounded = scores.map(value=>Math.round(value*100)/100);
      const best = Math.max(...rounded);
      const bestRank = 1+field.filter(value=>value>best).length;
      // Insert the entire synthetic portfolio; the benchmark retains all observed entries.
      const paperField = (finalScores?.length ?? 0)+rounded.length;
      const paperRanks = finalized && rounded.length === build.lineups.length
        ? rounded.map(value => 1+finalScores.filter(n=>n>value).length+rounded.filter(n=>n>value).length)
        : null;
      const top3 = paperRanks ? rankSummary(paperRanks,paperField) : null;
      const top1Places = percentilePlaces(paperField,1);
      const top1 = paperRanks && top1Places ? {places:top1Places,count:paperRanks.filter(rank=>rank<=top1Places).length} : null;
      let gross = 0;
      for (const value of rounded) {
        const rank = 1+field.filter(n=>n>value).length+rounded.filter(n=>n>value).length;
        const ties = field.filter(n=>n===value).length+rounded.filter(n=>n===value).length;
        for (let place=rank;place<rank+ties;place++) gross+=(payouts.get(place)||0)/ties;
      }
      results.push({version,recordIndex,slate:build.slate,capturedAt:build.capturedAt,lockAt:build.lockAt,requested:build.requested,target:build.target,scored:scores.length,total:build.lineups.length,
        best,bestRank,top3,top1,gapToFirst:Math.max(0,(field[0]??best)-best),
        net:rounded.length===build.lineups.length && payouts.size && Number.isFinite(fee) ? gross-fee*rounded.length : null,hits:cutoff === null ? null : scores.filter(score => Math.round(score*100) >= Math.round(cutoff*100)).length});
    }
  }
  return results;
}


// Keep provider requests infrequent until the slate enters its final hour.
export function liveRefreshSeconds(lockAt,now = Date.now()) {
  if (!Number.isFinite(lockAt)) return 1800;
  const remaining = Math.ceil((lockAt-now)/1000);
  if (remaining <= 3600) return 600;
  return Math.min(1800,remaining-3600);
}

// Sensitivity of paired tournament vs projection outcomes to a single batch.
export function batchSensitivity(pairs) {
  if(pairs.length<3||pairs.some(([a,b,n])=>!Number.isInteger(n)||n<1||
    [a,b].some(x=>!Number.isInteger(x)||x<0||x>n))) return null;
  const total=pairs.reduce((s,[a,b])=>s+a-b,0);
  const count=pairs.reduce((s,[,,n])=>s+n,0);
  const deltas=pairs.map(([a,b,n])=>(total-a+b)/(count-n));
  return {low:Math.min(...deltas),high:Math.max(...deltas)};
}

// Shrink simulated player shares toward imported estimates. The 50-entry
// weight is a diagnostic assumption, never a change to the objective.
export function fieldSignals(lineup,forecast,size) {
  const copies=lineup.tournament?.duplicates;
  if(!Number.isInteger(size)||size<1||!Number.isInteger(copies)||copies<0||copies>size||!Array.isArray(forecast)) return;
  const lookup=new Map(forecast.map(p=>[p.id,p]));
  const shares=lineup.picks.map(({player})=>lookup.get(player.id));
  if(!shares.length||shares.some(p=>!Number.isFinite(p?.estimate)||p.estimate<0||p.estimate>1)) return;
  const blended=shares.map(p=>Number.isFinite(p.input)&&p.input>=0&&p.input<=1?
    (p.estimate*size+50*p.input)/(size+50):p.estimate);
  return {average:blended.reduce((a,b)=>a+b,0)/blended.length,rate:copies/size,range:wilsonInterval(copies,size)};
}

// Select subsets before accessing outcomes. Caller supplies the lock-matched,
// finalized first pregame portfolio from pairHeldOut.
export function replaySubsets(snapshot,rows) {
  if(!(Date.parse(snapshot?.capturedAt)<Date.parse(snapshot?.lockAt))||!Array.isArray(snapshot.lineups)||
    snapshot.lineups.length<2||snapshot.lineups.length!==snapshot.requested) return [];
  const estimates=new Map((snapshot.ownershipForecast??[]).map(p=>[p.id,p.estimate]));
  const pool=snapshot.lineups.map(players=>({
    players,points:players.reduce((n,p)=>n+p.points,0),
    popularity:players.reduce((n,p)=>n+(estimates.get(p.id)??p.ownership??NaN),0)
  }));
  if(pool.some(a=>a.players.length!==9||new Set(a.players.map(p=>p.id)).size!==9||
    a.players.some(p=>!p.id||!Number.isFinite(p.points)))) return [];
  const k=Math.ceil(pool.length/2);
  const plans=[["Original order",pool.slice(0,k)],["Highest projection",[...pool].sort((a,b)=>b.points-a.points).slice(0,k)]];
  if(pool.every(a=>Number.isFinite(a.popularity))) plans.push(["Lower ownership",[...pool].sort((a,b)=>a.popularity-b.popularity).slice(0,k)]);
  const field=finalizedField(rows),actual=contestPlayerScores(rows);
  if(!field||pool.some(a=>a.players.some(p=>!Number.isFinite(actual.get(p.id))))) return [];
  return plans.map(([label,items])=>{
    const scores=items.map(a=>Math.round(100*a.players.reduce((n,p)=>n+actual.get(p.id),0)));
    const best=Math.max(...scores);
    return {label,k,mean:scores.reduce((s,x)=>s+x,0)/k/100,bestRank:1+field.filter(p=>Math.round(Number(p.points)*100)>best).length};
  });
}
