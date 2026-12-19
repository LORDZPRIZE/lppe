import {freeHeadroom} from "./propline-markets.js";
import {matchName,teamCode} from "../fanduel-optimizer.js";
const ORIGIN = "https://lppe.pages.dev";
const SLOT_MS = 60 * 60 * 1000;
const NFLVERSE_RELEASE_PAGE = "https://github.com/nflverse/nflverse-data/releases/tag/injuries";
const NFLVERSE_LICENSE = "https://creativecommons.org/licenses/by/4.0/";
const NFLVERSE_ATTRIBUTION = "NFL injury report data via nflverse; licensed under CC BY 4.0.";

export const AVAILABILITY_LEAGUES = Object.freeze({
  nfl: { sport: "football", league: "nfl", label: "NFL" },
  cfb: { sport: "football", league: "college-football", label: "College Football" },
  nba: { sport: "basketball", league: "nba", label: "NBA" },
  wnba: { sport: "basketball", league: "wnba", label: "WNBA" },
  ncaam: { sport: "basketball", league: "mens-college-basketball", label: "Men’s College Basketball" },
  ncaaw: { sport: "basketball", league: "womens-college-basketball", label: "Women’s College Basketball" },
  mlb: { sport: "baseball", league: "mlb", label: "MLB" },
  nhl: { sport: "hockey", league: "nhl", label: "NHL" },
  mls: { sport: "soccer", league: "usa.1", label: "MLS" },
  epl: { sport: "soccer", league: "eng.1", label: "Premier League" },
  laliga: { sport: "soccer", league: "esp.1", label: "La Liga" }
});

// PropLine's free injury feed covers these eight leagues and refreshes about every ten minutes.
// The scheduled Worker makes 72 checks per UTC day, up to 576 injury requests.
export const PROPLINE_SPORTS = Object.freeze({
  nfl: "football_nfl", cfb: "football_ncaaf", nba: "basketball_nba",
  wnba: "basketball_wnba", ncaam: "basketball_ncaab", ncaaw: "basketball_ncaaw",
  mlb: "baseball_mlb", nhl: "hockey_nhl"
});

const allowedStatuses = [
  ["out first half", "out"], ["out_first_half", "out"],
  ["game time decision", "questionable"], ["game_time_decision", "questionable"],
  ["day_to_day", "day_to_day"], ["injured_list", "injured_list"],
  ["injured reserve", "injured_reserve"], ["injured list", "injured_list"],
  ["day-to-day", "day_to_day"], ["day to day", "day_to_day"],
  ["questionable", "questionable"], ["doubtful", "doubtful"],
  ["probable", "probable"], ["out", "out"], ["suspended", "suspended"],
  ["scratched","inactive"], ["scratch","inactive"], ["inactive", "inactive"], ["active", "active"], ["available", "available"],
  ["healthy", "available"], ["pup", "injured_reserve"], ["il", "injured_list"]
];

export function classifyAvailabilityStatus(value) {
  const status = String(value ?? "").trim().toLowerCase();
  if (!status) return "unknown";
  return allowedStatuses.find(([needle, category]) => {
    if (status === needle) return true;
    if (["active", "available"].includes(category) || needle.length <= 3 && needle !== "out") return false;
    return status.startsWith(needle) && /^[\s(:/-]/.test(status.slice(needle.length));
  })?.[1] ?? "unknown";
}

function cleanText(value, max = 500) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function teamParts(value) {
  if (!value || typeof value !== "object") return {};
  return {
    teamId: String(value.id ?? value.uid ?? ""),
    team: cleanText(value.displayName ?? value.name ?? value.abbreviation, 120)
  };
}

export function normalizeInjuryPayload(payload, leagueKey, observedAt = new Date().toISOString()) {
  const league = AVAILABILITY_LEAGUES[leagueKey];
  if (!league) throw new Error("Unsupported league");
  const rows = [];
  const seen = new Set();
  const visit = (node, inheritedTeam = {}) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, inheritedTeam);
      return;
    }
    if (!node || typeof node !== "object") return;
    const nestedTeam = teamParts(node.team);
    const team = nestedTeam.team ? nestedTeam : inheritedTeam;
    const athlete = node.athlete ?? node.player ?? node.participant ?? null;
    if (athlete && typeof athlete === "object" && (athlete.id != null || athlete.uid != null)) {
      const statusText = cleanText(node.status?.name ?? node.status?.type?.name ?? (typeof node.status === "string" ? node.status : "") ?? node.injuryStatus ??
        node.availability?.status?.name ?? node.availability?.status ?? athlete.status?.name ?? athlete.status, 100);
      const details = cleanText(node.longComment ?? node.shortComment ?? node.details ??
        node.description ?? node.injury?.type ?? node.type?.description ?? node.type?.name, 500);
      const id = String(athlete.id ?? athlete.uid);
      const name = cleanText(athlete.displayName ?? athlete.fullName ?? athlete.name, 160);
      if (id && name && (statusText || details)) {
        const key = leagueKey + ":" + id;
        if (!seen.has(key)) {
          seen.add(key);
          const position = cleanText(athlete.position?.abbreviation ?? athlete.position?.name ?? athlete.position, 60);
          rows.push({
            sport: league.sport,
            league: league.league,
            leagueKey,
            leagueLabel: league.label,
            athleteId: id,
            athlete: name,
            teamId: team.teamId ?? "",
            team: team.team ?? cleanText(athlete.team?.displayName ?? athlete.team?.name, 120),
            position,
            status: statusText || "Reported injury",
            statusCategory: classifyAvailabilityStatus(statusText),
            details,
            sourceUrl: "",
            observedAt
          });
        }
      }
    }
    for (const key of ["injuries", "items", "athletes", "players", "data", "teams", "entries"]) {
      if (node[key]) visit(node[key], team);
    }
  };
  visit(payload);
  return rows;
}

export function normalizePropLineInjuries(payload, leagueKey, observedAt = new Date().toISOString()) {
  const league = AVAILABILITY_LEAGUES[leagueKey];
  const sportKey = PROPLINE_SPORTS[leagueKey];
  if (!league || !sportKey) throw new Error("Unsupported PropLine injury league");
  const players = Array.isArray(payload?.players) ? payload.players :
    Array.isArray(payload?.data?.players) ? payload.data.players : null;
  if (!players) throw new Error("PropLine returned an invalid injury report.");
  const rows = new Map();
  for (const player of players) {
    if (!player || typeof player !== "object") continue;
    const name = cleanText(player.player_name ?? player.name, 160);
    const team = cleanText(player.team_abbr ?? player.team, 120);
    const providerId = player.player_id ?? player.espn_athlete_id;
    const athleteId = cleanText(Number.isSafeInteger(providerId) ? String(providerId) : providerId, 100) ||
      [sportKey, team.toLowerCase(), name.toLowerCase()].filter(Boolean).join(":");
    if (!name || !athleteId) continue;
    const code = cleanText(player.status_code, 100).toLowerCase();
    const rawStatus = cleanText(player.status, 100) || code.replaceAll("_", " ");
    const status = rawStatus || "Reported injury";
    const category = classifyAvailabilityStatus(code);
    const details = [
      player.injury_type ? "Injury: " + cleanText(player.injury_type, 120) : "",
      player.body_part ? "Body part: " + cleanText(player.body_part, 120) : "",
      player.detail ? cleanText(player.detail, 240) : "",
      player.expected_return ? "Expected return: " + cleanText(player.expected_return, 60) : "",
      player.source_updated_at ? "Provider status updated: " + cleanText(player.source_updated_at, 60) : ""
    ].filter(Boolean).join("; ").slice(0, 500);
    const row = {
      sport: league.sport, league: league.league, leagueKey, leagueLabel: league.label,
      athleteId, athlete: name, teamId: cleanText(player.team_id, 80), team,
      ...(leagueKey==="nba" && player.official_status && player.official_game_at && player.official_report_at ?
        {official:{status:cleanText(player.official_status,50),game:player.official_game_at,at:player.official_report_at}}:{}),
      ...(player.event_id && player.source_updated_at ? {
        eventId:String(player.event_id),sourceUpdatedAt:player.source_updated_at,
        ...(player.source==="conference_report"&&!player.player_id&&player.espn_athlete_id?{conference:true}:{})
      }:{}),
      position: cleanText(player.position, 60), status,
      statusCategory: category === "unknown" ? classifyAvailabilityStatus(status) : category, details,
      sourceUrl: "https://api.prop-line.com/v1/sports/" + sportKey + "/injuries",
      observedAt
    };
    // Keep event-specific evidence and contradictory declarations in live KV.
    rows.set(JSON.stringify(row),row);
  }
  return [...rows.values()];
}

export function csvCell(value) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

function csv(rows) {
  const columns = ["sport", "league", "athleteId", "athlete", "team", "position",
    "status", "statusCategory", "details", "observedAt", "sourceUrl", "sourceAttribution", "sourceLicense"];
  return [columns.join(","), ...rows.map(row => columns.map(key => csvCell(row[key])).join(","))].join("\r\n") + "\r\n";
}

function hourSlot(time) {
  return new Date(Math.floor(time / SLOT_MS) * SLOT_MS).toISOString();
}

export function parseCSVRows(source) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const text = String(source ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(value => value !== "")) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) throw new Error("Malformed quoted CSV field");
  if (cell !== "" || row.length) { row.push(cell); if (row.some(value => value !== "")) rows.push(row); }
  if (rows.length < 2) return [];
  const headers = rows.shift().map(value => value.trim().toLowerCase());
  return rows.map(values => Object.fromEntries(headers.map((header,index) => [header, values[index] ?? ""])));
}

export function normalizeNflverseInjuryCSV(source, {season,observedAt,sourceUrl = NFLVERSE_RELEASE_PAGE} = {}) {
  const releaseTime = Date.parse(observedAt);
  if (!Number.isInteger(season) || !Number.isFinite(releaseTime)) throw new Error("NFL injury report metadata is invalid.");
  const input = parseCSVRows(source).filter(row => Number(row.season) === season &&
    ["REG","POST"].includes(String(row.season_type ?? "").toUpperCase()));
  if (!input.length) throw new Error("The nflverse release has no regular or postseason rows for the active season.");

  // Current nflverse CSVs publish the asset-level Last-Modified time but no per-row
  // date_modified column. Keep row timestamps when a release provides them; otherwise
  // use the release time and select the latest week present in the current-season file.
  const rowTimes = input.map(row => Date.parse(row.date_modified));
  const hasRowTimes = rowTimes.some(Number.isFinite);
  const earliestFresh = releaseTime - 10 * 24 * 60 * 60 * 1000;
  const freshRows = hasRowTimes ? input.filter(row => {
    const modified = Date.parse(row.date_modified);
    return Number.isFinite(modified) && modified <= releaseTime + 24*60*60*1000 && modified >= earliestFresh;
  }) : input;
  if (!freshRows.length) return [];

  const currentPhase = freshRows.some(row => String(row.season_type).toUpperCase() === "POST") ? "POST" : "REG";
  const phaseRows = freshRows.filter(row => String(row.season_type).toUpperCase() === currentPhase);
  let currentWeek;
  if (hasRowTimes) {
    const latest = phaseRows.reduce((best,row) =>
      Date.parse(row.date_modified) > Date.parse(best.date_modified) ? row : best);
    currentWeek = Number(latest.week);
  } else {
    currentWeek = Math.max(...phaseRows.map(row => Number(row.week)).filter(Number.isFinite));
  }
  if (!Number.isFinite(currentWeek)) return [];

  const records = new Map();
  for (const row of phaseRows) {
    const week = Number(row.week);
    const modified = Date.parse(row.date_modified);
    const observed = Number.isFinite(modified) ? modified : releaseTime;
    if (week !== currentWeek) continue;
    const team = cleanText(row.team, 12).toUpperCase();
    const athlete = cleanText(row.full_name, 160);
    const athleteId = cleanText(row.gsis_id, 80) || (team && athlete ? team + ":" + athlete.toLowerCase() : "");
    const reportStatus = cleanText(row.report_status, 100);
    const practiceStatus = cleanText(row.practice_status, 100);
    const reportInjuries = [row.report_primary_injury,row.report_secondary_injury].map(value => cleanText(value,120)).filter(Boolean);
    const practiceInjuries = [row.practice_primary_injury,row.practice_secondary_injury].map(value => cleanText(value,120)).filter(Boolean);
    if (!athleteId || !athlete || !team || !(reportStatus || practiceStatus || reportInjuries.length || practiceInjuries.length)) continue;
    const status = reportStatus || (practiceStatus ? "Practice: " + practiceStatus : "Reported injury");
    const details = [
      reportInjuries.length ? "Game report: " + reportInjuries.join(", ") : "",
      practiceInjuries.length ? "Practice: " + practiceInjuries.join(", ") : "",
      practiceStatus ? "Practice status: " + practiceStatus : ""
    ].filter(Boolean).join("; ");
    const record = {
      sport:"football",league:"nfl",leagueKey:"nfl",leagueLabel:"NFL",
      athleteId,athlete,teamId:team,team,position:cleanText(row.position,40),
      status,statusCategory:classifyAvailabilityStatus(reportStatus),
      details:details.slice(0,500),sourceUrl,observedAt:new Date(observed).toISOString()
    };
    const previous = records.get(athleteId);
    if (!previous || Date.parse(record.observedAt) > Date.parse(previous.observedAt)) records.set(athleteId,record);
  }
  return [...records.values()];
}

function syncRunStatement(db, {snapshotHour,leagueKey,league,status,recordCount=0,error="",completedAt,sourceUrl}) {
  return db.prepare("INSERT INTO availability_sync_runs (snapshot_hour,league_key,league,label,source_url,status,record_count,error,completed_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(snapshot_hour,league_key) DO UPDATE SET league=excluded.league,label=excluded.label,source_url=excluded.source_url,status=excluded.status,record_count=excluded.record_count,error=excluded.error,completed_at=excluded.completed_at WHERE availability_sync_runs.completed_at<=excluded.completed_at")
    .bind(snapshotHour,leagueKey,league.league,league.label,sourceUrl,status,recordCount,error,completedAt);
}

const liveAvailabilitySlotMs = 15 * 60 * 1000;
const liveAvailabilityMaxAgeMs = 45 * 60 * 1000;
const liveAvailabilityKey = time => "availability/live/v1/" + Math.floor(time/liveAvailabilitySlotMs);

async function fetchLeagueAvailability(env, leagueKey, sportKey, completedAt) {
  const sourceUrl = "https://api.prop-line.com/v1/sports/" + sportKey + "/injuries";
  try {
    const response = await fetch(sourceUrl, {
      headers:{Accept:"application/json","X-API-Key":env.PROPLINE_API_KEY},
      cache:"no-store",signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("PropLine HTTP " + response.status);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 2*1024*1024) throw new Error("PropLine injury response exceeded 2 MB.");
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    const records = normalizePropLineInjuries(payload,leagueKey,completedAt);
    const rawCount = payload.count ?? payload.data?.count;
    const reportCount = typeof rawCount === "string" && /^\d+$/.test(rawCount) ? Number(rawCount) : rawCount;
    if (!Number.isSafeInteger(reportCount) || reportCount < 0 || records.length !== reportCount) {
      throw new Error("PropLine injury rows did not match the reported record count.");
    }
    return {status:"ok",sourceUrl,records,freeHeadroom:freeHeadroom(response.headers)};
  } catch (error) {
    return {status:"error",sourceUrl,error:String(error?.message ?? error).slice(0,300)};
  }
}

// An idle quarter-hour can reuse quota evidence from this exact scheduled poll only.
export async function slotHasFreeQuota(kv,slot,now){
  if(now<slot||now-slot>=600000)return false;
  try {
    const sample=await kv.get(liveAvailabilityKey(slot),"json");
    const at=Date.parse(sample?.observedAt);
    return at>=slot&&at<=now&&Object.keys(PROPLINE_SPORTS).every(k=>
      sample.reports?.[k]?.status==="ok"&&sample.reports[k].freeHeadroom===true);
  } catch {return false;}
}

async function pollLiveAvailability(env,time,completedAt) {
  const reports = Object.fromEntries(await Promise.all(Object.entries(PROPLINE_SPORTS).map(
    async ([leagueKey,sportKey]) => [leagueKey,await fetchLeagueAvailability(env,leagueKey,sportKey,completedAt)]
  )));
  try {
    // One KV write per existing scheduled poll. Save before archival so D1's
    // free-tier limit cannot prevent publication of a verified provider report.
    await env.PRIZEPICKS_BOARD.put(liveAvailabilityKey(time),
      JSON.stringify({observedAt:completedAt,reports}),{expirationTtl:3600});
  } catch {
    console.log("Live availability cache write failed; falling back to D1 when readable");
  }
  return reports;
}

// The full injury snapshot is shared by all leagues in the same scheduled poll.
export async function latestLiveAvailabilitySnapshot(env,now=Date.now()) {
  try {
    for(let i=0;i<4;i++) {
      const slot=liveAvailabilityKey(now-i*liveAvailabilitySlotMs);
      const snapshot=await env.PRIZEPICKS_BOARD.get(slot,"json");
      const time=Date.parse(snapshot?.observedAt);
      if(Number.isFinite(time) && time<=now && now-time<=liveAvailabilityMaxAgeMs &&
         liveAvailabilityKey(time)===slot) return snapshot;
    }
  } catch {
    // Never reload a provider or grant clearance on a storage failure.
  }
  return null;
}

export async function latestLiveAvailability(env,leagueKey,now=Date.now()) {
  const snapshot=await latestLiveAvailabilitySnapshot(env,now);
  if(!snapshot)return null;
  const report=snapshot.reports?.[leagueKey];
  // A newer failed provider check supersedes any older successful report.
  if(report?.status==="ok" && Array.isArray(report.records))
    return {...report,observedAt:snapshot.observedAt};
  return {status:"error",observedAt:snapshot.observedAt,records:[],sourceUrl:report?.sourceUrl};
}

export async function syncPlayerAvailability(env, scheduledTime = Date.now(), onLiveReady) {
  const db = env.AVAILABILITY_DB;
  if (!db) return {configured:false,sourceConfigured:Boolean(env.PROPLINE_API_KEY),reason:"missing_d1_binding",observedAt:hourSlot(Number(scheduledTime))};
  if (!env.PROPLINE_API_KEY) return {configured:true,sourceConfigured:false,reason:"missing_propline_api_key",observedAt:hourSlot(Number(scheduledTime))};
  const time = Number(scheduledTime);
  const now = Number.isFinite(time) ? time : Date.now();
  const completedAt = new Date(now).toISOString();
  const snapshotHour = hourSlot(now);
  const liveReports = env.PRIZEPICKS_BOARD
    ? await pollLiveAvailability(env,now,completedAt) : null;
  if(typeof onLiveReady==="function") onLiveReady();
  const checks = await Promise.all(Object.entries(PROPLINE_SPORTS).map(async ([leagueKey,sportKey]) => {
    const league = AVAILABILITY_LEAGUES[leagueKey];
    const sourceUrl = "https://api.prop-line.com/v1/sports/" + sportKey + "/injuries";
    try {
      const lastRun = await db.prepare("SELECT status,completed_at AS completedAt FROM availability_sync_runs WHERE league_key=? ORDER BY completed_at DESC LIMIT 1").bind(leagueKey).first();
      const lastAt = Date.parse(lastRun?.completedAt);
      if (lastRun?.status === "error" && Number.isFinite(lastAt) && now-lastAt < 10*60*1000) {
        return {leagueKey,status:"skipped",reason:"retry_backoff",recordCount:0};
      }
      // KV retains full live reports. D1 keeps a daily baseline plus changes.
      const baseline = !Number.isFinite(lastAt) || lastRun.status!=="ok" ||
        lastRun.completedAt.slice(0,10)!==completedAt.slice(0,10);
      const snapshotAlreadySaved = lastRun?.status === "ok" && Number.isFinite(lastAt) &&
        hourSlot(lastAt) === snapshotHour;
      const report = liveReports
        ? liveReports[leagueKey]
        : await fetchLeagueAvailability(env,leagueKey,sportKey,completedAt);
      if (report.status !== "ok") throw new Error(report.error);
      // D1's existing current table has athlete (not event) grain.
      const athletes=new Map();
      for(const row of report.records){
        const prior=athletes.get(row.athleteId);
        if(!prior || ["available","active"].includes(prior.statusCategory))athletes.set(row.athleteId,row);
      }
      const records=[...athletes.values()];
      const statements = [];
      for (let start=0; start<records.length; start+=40) {
        const chunk = records.slice(start,start+40);
        if (!snapshotAlreadySaved) {
          const insertSnapshot = db.prepare("INSERT INTO player_availability_snapshots (snapshot_hour,sport,league_key,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at) SELECT ?,json_extract(value,'$.sport'),json_extract(value,'$.leagueKey'),json_extract(value,'$.league'),json_extract(value,'$.athleteId'),json_extract(value,'$.athlete'),json_extract(value,'$.teamId'),json_extract(value,'$.team'),json_extract(value,'$.position'),json_extract(value,'$.status'),json_extract(value,'$.statusCategory'),json_extract(value,'$.details'),json_extract(value,'$.sourceUrl'),json_extract(value,'$.observedAt') FROM json_each(?) AS incoming WHERE ? OR NOT EXISTS (SELECT 1 FROM player_availability_current c WHERE c.is_current=1 AND c.league_key IS json_extract(incoming.value,'$.leagueKey') AND c.athlete_id IS json_extract(incoming.value,'$.athleteId') AND c.status IS json_extract(incoming.value,'$.status') AND c.status_category IS json_extract(incoming.value,'$.statusCategory') AND c.details IS json_extract(incoming.value,'$.details') AND c.team IS json_extract(incoming.value,'$.team') AND c.position IS json_extract(incoming.value,'$.position') AND c.athlete IS json_extract(incoming.value,'$.athlete') AND c.team_id IS json_extract(incoming.value,'$.teamId') AND c.source_url IS json_extract(incoming.value,'$.sourceUrl')) ON CONFLICT(snapshot_hour,league_key,athlete_id) DO NOTHING");
          statements.push(insertSnapshot.bind(snapshotHour,JSON.stringify(chunk),Number(baseline)));
        }
        const upsertCurrent = db.prepare("INSERT INTO player_availability_current (league_key,sport,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at,last_seen_slot,is_current) SELECT json_extract(value,'$.leagueKey'),json_extract(value,'$.sport'),json_extract(value,'$.league'),json_extract(value,'$.athleteId'),json_extract(value,'$.athlete'),json_extract(value,'$.teamId'),json_extract(value,'$.team'),json_extract(value,'$.position'),json_extract(value,'$.status'),json_extract(value,'$.statusCategory'),json_extract(value,'$.details'),json_extract(value,'$.sourceUrl'),json_extract(value,'$.observedAt'),?,1 FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM availability_sync_runs WHERE snapshot_hour>=? AND league_key=? AND completed_at>? AND status='ok') ON CONFLICT(league_key,athlete_id) DO UPDATE SET sport=excluded.sport,league=excluded.league,athlete=excluded.athlete,team_id=excluded.team_id,team=excluded.team,position=excluded.position,status=excluded.status,status_category=excluded.status_category,details=excluded.details,source_url=excluded.source_url,observed_at=excluded.observed_at,last_seen_slot=excluded.last_seen_slot,is_current=1 WHERE player_availability_current.sport<>excluded.sport OR player_availability_current.league<>excluded.league OR player_availability_current.athlete<>excluded.athlete OR player_availability_current.team_id<>excluded.team_id OR player_availability_current.team<>excluded.team OR player_availability_current.position<>excluded.position OR player_availability_current.status<>excluded.status OR player_availability_current.status_category<>excluded.status_category OR player_availability_current.details<>excluded.details OR player_availability_current.source_url<>excluded.source_url OR player_availability_current.is_current<>1 OR substr(player_availability_current.last_seen_slot,1,10)<>substr(excluded.last_seen_slot,1,10)");
        statements.push(upsertCurrent.bind(snapshotHour,JSON.stringify(chunk),snapshotHour,leagueKey,completedAt));
      }
      if (!snapshotAlreadySaved) {
        statements.push(db.prepare("UPDATE player_availability_current SET is_current=0 WHERE league_key=? AND is_current=1 AND last_seen_slot<? AND athlete_id NOT IN (SELECT CAST(value AS TEXT) FROM json_each(? /* current ids */)) AND NOT EXISTS (SELECT 1 FROM availability_sync_runs WHERE snapshot_hour>=? AND league_key=? AND completed_at>? AND status='ok')")
          .bind(leagueKey,snapshotHour,JSON.stringify(records.map(r=>String(r.athleteId))),snapshotHour,leagueKey,completedAt));
      }
      statements.push(syncRunStatement(db,{snapshotHour,leagueKey,league,status:"ok",recordCount:records.length,completedAt,sourceUrl}));
      // Commit the complete league report and its success record together.
      const results=await db.batch(statements);
      const writes=results.reduce((sum,r)=>sum+(r?.meta?.rows_written??0),0);
      if (writes) console.log("Availability D1 writes",leagueKey,writes);
      return {leagueKey,status:"ok",source:"propline",recordCount:records.length,observedAt:completedAt};
    } catch (error) {
      const message = String(error?.message ?? error).slice(0,300);
      try { await syncRunStatement(db,{snapshotHour,leagueKey,league,status:"error",error:message,completedAt,sourceUrl}).run(); } catch {}
      return {leagueKey,status:"error",source:"propline",recordCount:0,error:message,completedAt};
    }
  }));
  const completed = checks.filter(check=>check.status==="ok");
  return {configured:true,sourceConfigured:true,source:"propline",status:completed.length?"ok":"error",
    configuredLeagues:Object.keys(PROPLINE_SPORTS),recordCount:completed.reduce((sum,item)=>sum+item.recordCount,0),
    completedAt,leagues:checks};
}

async function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ORIGIN,
    "Cache-Control": "no-store",
    ...headers
  }});
}

function attributeSource(row) {
  let hostname;
  try { hostname = new URL(row.sourceUrl).hostname; } catch {}
  if (hostname === "api.prop-line.com") {
    return {...row,sourceAttribution:"PropLine API; original injury data source varies by league."};
  }
  if (row.leagueKey === "nfl" && (hostname === "github.com" || hostname === "raw.githubusercontent.com") &&
      new URL(row.sourceUrl).pathname.startsWith("/nflverse/")) {
    return {...row,sourceAttribution:NFLVERSE_ATTRIBUTION,sourceLicense:NFLVERSE_LICENSE};
  }
  return row;
}

const availabilityRoutes = new Set(["/api/availability", "/api/availability/export.csv", "/api/availability/history"]);

export async function handleAvailabilityRequest(request, env) {
  const url = new URL(request.url);
  if (!availabilityRoutes.has(url.pathname)) return jsonResponse({error:"Not found"},404);
  const leagueKey = url.searchParams.get("league");
  const status = url.searchParams.get("status");
  if (url.pathname === "/api/availability" && (!status || status === "all") &&
      env.PROPLINE_API_KEY && env.PRIZEPICKS_BOARD && Object.hasOwn(PROPLINE_SPORTS,leagueKey)) {
    const live = await latestLiveAvailability(env,leagueKey);
    if (live) {
      const league = AVAILABILITY_LEAGUES[leagueKey];
      const records = [...live.records];
      if(live.status==="ok" && ["nba","nfl","nhl"].includes(leagueKey)) {
        try {
          const supplement=await env.PRIZEPICKS_BOARD.get("roster-holds/v1","json");
          const now=Date.now();
          const byId=new Map(records.map((row,index)=>[String(row.athleteId),index]));
          const identity=row=>teamCode(row.team,leagueKey.toUpperCase())+":"+matchName(row.athlete);
          const byName=new Map();
          for (const [index,record] of records.entries()) {
            const key=identity(record);
            byName.set(key,byName.has(key) ? null : index);
          }
          for(const row of supplement?.[leagueKey]??[]) {
            const age=now-Date.parse(row.observedAt);
            if(row.leagueKey!==leagueKey || row.statusCategory!=="inactive" || !(age>=0 && age<1800000) ||
                !(Date.parse(row.eventStart)>now) || !row.team || !matchName(row.athlete)) continue;
            const key=identity(row);
            const providerId=String(row.athleteId??"").trim();
            const index=providerId ? byId.get(providerId) : byName.get(key);
            if (index!=null && identity(records[index])===key) {
              const prior=records[index];
              records[index]={...prior,...row,athleteId:prior.athleteId};
              continue;
            }
            // Older lineup snapshots lack IDs. Keep unmatched holds distinct from provider identities.
            const athleteId=providerId && !byId.has(providerId) ? providerId : "roster:"+leagueKey+":"+key;
            if (byId.has(athleteId)) continue;
            byId.set(athleteId,records.length);
            byName.set(key,byName.has(key) ? null : records.length);
            records.push({...row,athleteId,sport:league.sport,league:league.league,leagueLabel:league.label});
          }
        } catch { /* Injury records remain usable if the extra roster is unavailable. */ }
      }
      return jsonResponse({
        ...availabilityResponseMetadata(true),snapshotSource:"scheduled_provider",
        records:records.slice(0,1000).map(attributeSource),truncated:records.length>1000,
        syncRuns:[{leagueKey,league:league.league,label:league.label,sourceUrl:live.sourceUrl,
          status:live.status,recordCount:records.length,observedAt:live.observedAt,
          completedAt:live.observedAt,
          ...(live.status === "error" ? {error:"The latest provider report could not be verified."} : {})}]
      });
    }
  }
  const db = env.AVAILABILITY_DB;
  if (!db) return jsonResponse({ configured: false, reason: "missing_d1_binding" }, 503);
  try {
    return await readAvailability(url,db,Boolean(env.PROPLINE_API_KEY));
  } catch {
    return jsonResponse({configured:true,reason:"availability_storage_unavailable"},503);
  }
}

async function readAvailability(url, db, sourceConfigured) {
  const leagueFilter = url.searchParams.get("league");
  if (leagueFilter && leagueFilter !== "all" && !Object.hasOwn(AVAILABILITY_LEAGUES,leagueFilter)) {
    return jsonResponse({error:"Provide a supported league."},400);
  }
  if (url.pathname === "/api/availability/history") {
    const athleteId = url.searchParams.get("athlete_id")?.trim();
    if (!leagueFilter || leagueFilter === "all" || !athleteId) {
      return jsonResponse({error:"Provide a supported league and athlete_id."},400);
    }
    const history = await db.prepare(`SELECT snapshot_hour AS snapshotHour,status,status_category AS statusCategory,
      details,observed_at AS observedAt,source_url AS sourceUrl FROM player_availability_snapshots
      WHERE league_key=? AND athlete_id=? ORDER BY snapshot_hour DESC LIMIT 168`).bind(leagueFilter,athleteId).all();
    return jsonResponse({leagueKey:leagueFilter,athleteId,
      history:(history.results ?? []).map(row => attributeSource({...row,leagueKey:leagueFilter}))});
  }

  const statusFilter = url.searchParams.get("status");
  const clauses = ["is_current = 1"];
  const params = [];
  if (leagueFilter && leagueFilter !== "all") {
    clauses.push("league_key = ?"); params.push(leagueFilter);
  }
  if (statusFilter && statusFilter !== "all") {
    clauses.push("status_category = ?"); params.push(statusFilter);
  }
  const currentSQL = "SELECT league_key AS leagueKey,sport,league,athlete_id AS athleteId,athlete,team,position,status,status_category AS statusCategory,details,source_url AS sourceUrl,observed_at AS observedAt,last_seen_slot AS lastSeenSlot FROM player_availability_current WHERE " +
    clauses.join(" AND ") + " ORDER BY league,team,athlete";
  if (url.pathname === "/api/availability/export.csv") {
    const {results = []} = await db.prepare(currentSQL).bind(...params).all();
    const attributed = results.map(attributeSource);
    return new Response(csv(attributed), { headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="lppe-player-availability.csv"',
      "Access-Control-Allow-Origin": ORIGIN,
      "Cache-Control": "no-store"
    }});
  }
  const [current, runs] = await Promise.all([
    db.prepare(currentSQL + " LIMIT 1001").bind(...params).all(),
    db.prepare("SELECT league_key AS leagueKey,league,label,source_url AS sourceUrl,status,record_count AS recordCount,error,snapshot_hour AS observedAt,completed_at AS completedAt FROM availability_sync_runs ORDER BY completed_at DESC,league_key LIMIT 100").all()
  ]);
  const records = current.results ?? [];
  return jsonResponse({
    ...availabilityResponseMetadata(sourceConfigured),
    records: records.slice(0,1000).map(attributeSource),
    truncated: records.length > 1000,
    syncRuns: runs.results ?? []
  });
}

function availabilityResponseMetadata(sourceConfigured) {
  return {
    configured: true,
    source: "PropLine API",
    sourceConfigured,
    configuredLeagues: sourceConfigured ? Object.keys(PROPLINE_SPORTS) : [],
    attribution: "Player availability reports supplied through PropLine API. Original data sources vary by league. Missing players are not confirmed active or healthy.",
    sourceUrl: "https://prop-line.com/docs",
    supportedLeagues: Object.entries(AVAILABILITY_LEAGUES).map(([key,value]) => ({ key,label:value.label,configured:sourceConfigured && Object.hasOwn(PROPLINE_SPORTS,key) }))
  };
}
