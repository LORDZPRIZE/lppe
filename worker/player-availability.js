const ORIGIN = "https://lppe.pages.dev";
const SLOT_MS = 60 * 60 * 1000;
const NFLVERSE_RELEASE_PAGE = "https://github.com/nflverse/nflverse-data/releases/tag/injuries";
const NFLVERSE_LICENSE = "https://creativecommons.org/licenses/by/4.0/";
const NFLVERSE_ATTRIBUTION = "NFL injury data © FTN Data via nflverse; licensed under CC BY 4.0.";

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

const allowedStatuses = [
  ["injured reserve", "injured_reserve"], ["injured list", "injured_list"],
  ["day-to-day", "day_to_day"], ["day to day", "day_to_day"],
  ["questionable", "questionable"], ["doubtful", "doubtful"],
  ["probable", "probable"], ["out", "out"], ["suspended", "suspended"],
  ["inactive", "inactive"], ["active", "active"], ["available", "available"],
  ["healthy", "available"], ["pup", "injured_reserve"], ["il", "injured_list"]
];

export function classifyAvailabilityStatus(value) {
  const status = String(value ?? "").trim().toLowerCase();
  if (!status) return "unknown";
  return allowedStatuses.find(([needle]) => status === needle || status.includes(needle))?.[1] ?? "unknown";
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

export function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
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

async function saveSyncRun(db, {snapshotHour,sourceUrl,status,recordCount=0,error="",completedAt}) {
  await db.prepare("INSERT INTO availability_sync_runs (snapshot_hour,league_key,league,label,source_url,status,record_count,error,completed_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(snapshot_hour,league_key) DO UPDATE SET league=excluded.league,label=excluded.label,source_url=excluded.source_url,status=excluded.status,record_count=excluded.record_count,error=excluded.error,completed_at=excluded.completed_at")
    .bind(snapshotHour,"nfl","nfl","NFL",sourceUrl,status,recordCount,error,completedAt).run();
}

export async function syncPlayerAvailability(env, scheduledTime = Date.now()) {
  const db = env.AVAILABILITY_DB;
  if (!db) return {configured:false,sourceConfigured:true,reason:"missing_d1_binding",observedAt:hourSlot(Number(scheduledTime))};
  const time = Number(scheduledTime);
  const now = Number.isFinite(time) ? time : Date.now();
  const date = new Date(now).toISOString().slice(0,10);
  const utc = new Date(now);
  if (utc.getUTCHours() < 7 || (utc.getUTCHours() === 7 && utc.getUTCMinutes() < 10)) {
    return {configured:true,sourceConfigured:true,skipped:true,reason:"waiting_for_daily_release",observedAt:hourSlot(now)};
  }
  const lastRun = await db.prepare("SELECT status,completed_at AS completedAt FROM availability_sync_runs WHERE league_key='nfl' ORDER BY completed_at DESC LIMIT 1").first();
  const lastAt = Date.parse(lastRun?.completedAt);
  if (lastRun?.status === "ok" && Number.isFinite(lastAt) && new Date(lastAt).toISOString().slice(0,10) === date) {
    return {configured:true,sourceConfigured:true,skipped:true,reason:"already_synced_today",observedAt:hourSlot(lastAt)};
  }
  if (lastRun?.status === "error" && Number.isFinite(lastAt) && now-lastAt < 10*60*1000) {
    return {configured:true,sourceConfigured:true,skipped:true,reason:"retry_backoff",observedAt:hourSlot(lastAt)};
  }
  try {
    const season = utc.getUTCFullYear();
    const sourceUrl = "https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_" + season + ".csv";
    const response = await fetch(sourceUrl, {
      headers:{Accept:"text/csv","Cache-Control":"no-cache"},
      cache:"no-store",
      signal:AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("nflverse injury CSV HTTP " + response.status);
    const modified = response.headers.get("last-modified") || response.headers.get("x-ms-blob-last-modified");
    const releaseTime = Date.parse(modified || "");
    if (!Number.isFinite(releaseTime) || now-releaseTime > 36*60*60*1000 || releaseTime > now+10*60*1000) {
      throw new Error("The nflverse injury CSV is stale or has an invalid Last-Modified time.");
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 5*1024*1024) throw new Error("The nflverse injury CSV exceeded the 5 MB safety limit.");
    const source = new TextDecoder().decode(bytes);
    const records = normalizeNflverseInjuryCSV(source,{
      season,observedAt:new Date(releaseTime).toISOString(),sourceUrl
    });
    if (!records.length) throw new Error("The current nflverse report did not contain fresh player records.");
    const snapshotHour = hourSlot(releaseTime);
    const insertSnapshot = db.prepare(`INSERT INTO player_availability_snapshots
      (snapshot_hour,sport,league_key,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at)
      SELECT ?,json_extract(value,'$.sport'),json_extract(value,'$.leagueKey'),json_extract(value,'$.league'),
      json_extract(value,'$.athleteId'),json_extract(value,'$.athlete'),json_extract(value,'$.teamId'),json_extract(value,'$.team'),
      json_extract(value,'$.position'),json_extract(value,'$.status'),json_extract(value,'$.statusCategory'),
      json_extract(value,'$.details'),json_extract(value,'$.sourceUrl'),json_extract(value,'$.observedAt')
      FROM json_each(?) WHERE 1
      ON CONFLICT(snapshot_hour,league_key,athlete_id) DO UPDATE SET athlete=excluded.athlete,
      team_id=excluded.team_id,team=excluded.team,position=excluded.position,status=excluded.status,
      status_category=excluded.status_category,details=excluded.details,source_url=excluded.source_url,
      observed_at=excluded.observed_at`);
    const upsertCurrent = db.prepare(`INSERT INTO player_availability_current
      (league_key,sport,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at,last_seen_slot,is_current)
      SELECT json_extract(value,'$.leagueKey'),json_extract(value,'$.sport'),json_extract(value,'$.league'),
      json_extract(value,'$.athleteId'),json_extract(value,'$.athlete'),json_extract(value,'$.teamId'),json_extract(value,'$.team'),
      json_extract(value,'$.position'),json_extract(value,'$.status'),json_extract(value,'$.statusCategory'),
      json_extract(value,'$.details'),json_extract(value,'$.sourceUrl'),json_extract(value,'$.observedAt'),?,1
      FROM json_each(?) WHERE 1
      ON CONFLICT(league_key,athlete_id) DO UPDATE SET sport=excluded.sport,league=excluded.league,
      athlete=excluded.athlete,team_id=excluded.team_id,team=excluded.team,position=excluded.position,
      status=excluded.status,status_category=excluded.status_category,details=excluded.details,
      source_url=excluded.source_url,observed_at=excluded.observed_at,last_seen_slot=excluded.last_seen_slot,is_current=1`);
    for (let start=0; start<records.length; start+=40) {
      const jsonRows = JSON.stringify(records.slice(start,start+40));
      await db.batch([
        insertSnapshot.bind(snapshotHour,jsonRows),
        upsertCurrent.bind(snapshotHour,jsonRows)
      ]);
    }
    await db.prepare("UPDATE player_availability_current SET is_current=0 WHERE league_key='nfl' AND last_seen_slot<>?").bind(snapshotHour).run();
    const completedAt = new Date(now).toISOString();
    await saveSyncRun(db,{snapshotHour,sourceUrl:NFLVERSE_RELEASE_PAGE,status:"ok",recordCount:records.length,completedAt});
    return {configured:true,sourceConfigured:true,leagueKey:"nfl",source:"nflverse",recordCount:records.length,observedAt:new Date(releaseTime).toISOString(),completedAt};
  } catch (error) {
    const message = String(error?.message ?? error).slice(0,300);
    const snapshotHour = hourSlot(now);
    try { await saveSyncRun(db,{snapshotHour,sourceUrl:NFLVERSE_RELEASE_PAGE,status:"error",error:message,completedAt:new Date(now).toISOString()}); } catch {}
    return {configured:true,sourceConfigured:true,leagueKey:"nfl",source:"nflverse",status:"error",error:message,completedAt:new Date(now).toISOString()};
  }
}

async function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ORIGIN,
    "Cache-Control": "no-store",
    ...headers
  }});
}

export async function handleAvailabilityRequest(request, env) {
  const db = env.AVAILABILITY_DB;
  if (!db) return jsonResponse({ configured: false, reason: "missing_d1_binding" }, 503);
  const url = new URL(request.url);
  if (url.pathname.endsWith(".csv")) {
    const leagueKey = url.searchParams.get("league");
    const status = url.searchParams.get("status");
    const clauses = ["is_current = 1"];
    const params = [];
    if (leagueKey && leagueKey !== "all" && AVAILABILITY_LEAGUES[leagueKey]) {
      clauses.push("league_key = ?"); params.push(leagueKey);
    }
    if (status && status !== "all") {
      clauses.push("status_category = ?"); params.push(status);
    }
    const { results = [] } = await db.prepare(
      "SELECT league_key AS leagueKey,sport,league,athlete_id AS athleteId,athlete,team,position,status,status_category AS statusCategory,details,observed_at AS observedAt,source_url AS sourceUrl FROM player_availability_current WHERE " +
      clauses.join(" AND ") + " ORDER BY league,team,athlete"
    ).bind(...params).all();
    const attributed = results.map(row => ({...row,...(row.leagueKey === "nfl" ? {sourceAttribution:NFLVERSE_ATTRIBUTION,sourceLicense:NFLVERSE_LICENSE} : {})}));
    return new Response(csv(attributed), { headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="lppe-player-availability.csv"',
      "Access-Control-Allow-Origin": ORIGIN,
      "Cache-Control": "no-store"
    }});
  }
  const leagueFilter = url.searchParams.get("league");
  const statusFilter = url.searchParams.get("status");
  const clauses = ["is_current = 1"];
  const params = [];
  if (leagueFilter && leagueFilter !== "all" && AVAILABILITY_LEAGUES[leagueFilter]) {
    clauses.push("league_key = ?"); params.push(leagueFilter);
  }
  if (statusFilter && statusFilter !== "all") {
    clauses.push("status_category = ?"); params.push(statusFilter);
  }
  const [current, runs] = await Promise.all([
    db.prepare("SELECT league_key AS leagueKey,sport,league,athlete_id AS athleteId,athlete,team,position,status,status_category AS statusCategory,details,source_url AS sourceUrl,observed_at AS observedAt,last_seen_slot AS lastSeenSlot FROM player_availability_current WHERE " +
      clauses.join(" AND ") + " ORDER BY league,team,athlete LIMIT 1000").bind(...params).all(),
    db.prepare("SELECT league_key AS leagueKey,league,label,source_url AS sourceUrl,status,record_count AS recordCount,error,snapshot_hour AS observedAt,completed_at AS completedAt FROM availability_sync_runs ORDER BY completed_at DESC,league_key LIMIT 100").all()
  ]);
  if (url.pathname.endsWith("/history")) {
    const leagueKey = url.searchParams.get("league");
    const athleteId = url.searchParams.get("athlete_id");
    if (!leagueKey || !AVAILABILITY_LEAGUES[leagueKey] || !athleteId) {
      return jsonResponse({ error: "Provide a supported league and athlete_id." }, 400);
    }
    const history = await db.prepare(`SELECT snapshot_hour AS snapshotHour,status,status_category AS statusCategory,
      details,observed_at AS observedAt,source_url AS sourceUrl FROM player_availability_snapshots
      WHERE league_key=? AND athlete_id=? ORDER BY snapshot_hour DESC LIMIT 168`).bind(leagueKey,athleteId).all();
    return jsonResponse({ leagueKey, athleteId, history: history.results ?? [] });
  }
  return jsonResponse({
    configured: true,
    source: "nflverse",
    sourceConfigured: true,
    configuredLeagues: ["nfl"],
    attribution: NFLVERSE_ATTRIBUTION + " The NFL report is a practice and injury report, not confirmation of game-day inactive status. Missing players are not confirmed active or healthy.",
    licenseUrl: NFLVERSE_LICENSE,
    sourceUrl: NFLVERSE_RELEASE_PAGE,
    supportedLeagues: Object.entries(AVAILABILITY_LEAGUES).map(([key,value]) => ({ key,label:value.label,configured:key === "nfl" })),
    records: (current.results ?? []).map(row => ({...row,...(row.leagueKey === "nfl" ? {sourceAttribution:NFLVERSE_ATTRIBUTION,sourceLicense:NFLVERSE_LICENSE} : {})})),
    syncRuns: runs.results ?? []
  });
}
