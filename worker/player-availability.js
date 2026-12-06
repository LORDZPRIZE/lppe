const ORIGIN = "https://lppe.pages.dev";
const API_ROOT = "https://site.api.espn.com/apis/site/v2/sports";
const FETCH_TIMEOUT_MS = 12000;
const SLOT_MS = 60 * 60 * 1000;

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
            sourceUrl: "https://www.espn.com/" + league.sport + "/" + league.league + "/injuries",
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
    "status", "statusCategory", "details", "observedAt", "sourceUrl"];
  return [columns.join(","), ...rows.map(row => columns.map(key => csvCell(row[key])).join(","))].join("\r\n") + "\r\n";
}

async function fetchLeague(leagueKey, observedAt) {
  const league = AVAILABILITY_LEAGUES[leagueKey];
  const url = API_ROOT + "/" + league.sport + "/" + league.league + "/injuries";
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "LPPE player availability dashboard" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("Source returned HTTP " + response.status);
  const payload = await response.json();
  const rows = normalizeInjuryPayload(payload, leagueKey, observedAt);
  if (!payload || typeof payload !== "object") throw new Error("Source response was not JSON data");
  return { rows, url };
}

function hourSlot(time) {
  return new Date(Math.floor(time / SLOT_MS) * SLOT_MS).toISOString();
}

export async function syncPlayerAvailability(env, scheduledTime = Date.now()) {
  const db = env.AVAILABILITY_DB;
  if (!db) return { configured: false, reason: "missing_d1_binding" };
  const observedAt = hourSlot(Number(scheduledTime));
  const results = await Promise.all(Object.keys(AVAILABILITY_LEAGUES).map(async leagueKey => {
    const league = AVAILABILITY_LEAGUES[leagueKey];
    try {
      const { rows, url } = await fetchLeague(leagueKey, observedAt);
      const work = [
        db.prepare("UPDATE player_availability_current SET is_current = 0 WHERE league_key = ?").bind(leagueKey)
      ];
      for (const row of rows) {
        work.push(db.prepare(`INSERT INTO player_availability_snapshots
          (snapshot_hour,sport,league_key,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(snapshot_hour,league_key,athlete_id) DO UPDATE SET
          status=excluded.status,status_category=excluded.status_category,details=excluded.details,
          team=excluded.team,team_id=excluded.team_id,position=excluded.position,observed_at=excluded.observed_at`)
          .bind(observedAt,row.sport,row.leagueKey,row.league,row.athleteId,row.athlete,row.teamId,row.team,
            row.position,row.status,row.statusCategory,row.details,row.sourceUrl,row.observedAt));
        work.push(db.prepare(`INSERT INTO player_availability_current
          (league_key,sport,league,athlete_id,athlete,team_id,team,position,status,status_category,details,source_url,observed_at,last_seen_slot,is_current)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
          ON CONFLICT(league_key,athlete_id) DO UPDATE SET
          sport=excluded.sport,league=excluded.league,athlete=excluded.athlete,team_id=excluded.team_id,
          team=excluded.team,position=excluded.position,status=excluded.status,status_category=excluded.status_category,
          details=excluded.details,source_url=excluded.source_url,observed_at=excluded.observed_at,
          last_seen_slot=excluded.last_seen_slot,is_current=1`)
          .bind(row.leagueKey,row.sport,row.league,row.athleteId,row.athlete,row.teamId,row.team,row.position,
            row.status,row.statusCategory,row.details,row.sourceUrl,row.observedAt,observedAt));
      }
      for (let start = 0; start < work.length; start += 80) await db.batch(work.slice(start,start + 80));
      await db.prepare(`INSERT INTO availability_sync_runs
        (snapshot_hour,league_key,league,label,source_url,status,record_count,error,completed_at)
        VALUES (?,?,?,?,?,'ok',?,'',?)
        ON CONFLICT(snapshot_hour,league_key) DO UPDATE SET status='ok',record_count=excluded.record_count,
        error='',completed_at=excluded.completed_at,source_url=excluded.source_url`)
        .bind(observedAt,leagueKey,league.league,league.label,url,rows.length,new Date().toISOString()).run();
      return { leagueKey, status: "ok", recordCount: rows.length, observedAt };
    } catch (error) {
      const message = cleanText(error?.message ?? "Source request failed", 250);
      await db.prepare(`INSERT INTO availability_sync_runs
        (snapshot_hour,league_key,league,label,source_url,status,record_count,error,completed_at)
        VALUES (?,?,?,?,?,'error',0,?,?)
        ON CONFLICT(snapshot_hour,league_key) DO UPDATE SET status='error',error=excluded.error,
        completed_at=excluded.completed_at`)
        .bind(observedAt,leagueKey,league.league,league.label,
          "https://www.espn.com/" + league.sport + "/" + league.league + "/injuries",
          message,new Date().toISOString()).run();
      return { leagueKey, status: "error", error: message, observedAt };
    }
  }));
  return { configured: true, source: "ESPN public injuries feed", observedAt, results };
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
      "SELECT sport,league,athlete_id AS athleteId,athlete,team,position,status,status_category AS statusCategory,details,observed_at AS observedAt,source_url AS sourceUrl FROM player_availability_current WHERE " +
      clauses.join(" AND ") + " ORDER BY league,team,athlete"
    ).bind(...params).all();
    return new Response(csv(results), { headers: {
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
    db.prepare("SELECT league_key AS leagueKey,league,label,source_url AS sourceUrl,status,record_count AS recordCount,error,snapshot_hour AS observedAt,completed_at AS completedAt FROM availability_sync_runs ORDER BY snapshot_hour DESC,league_key LIMIT 100").all()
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
    source: "ESPN public injuries feed",
    attribution: "Source links are included with each report. Reported injury information only; absence from this feed is not confirmation that a player is active or healthy.",
    supportedLeagues: Object.entries(AVAILABILITY_LEAGUES).map(([key,value]) => ({ key,label:value.label })),
    records: current.results ?? [],
    syncRuns: runs.results ?? []
  });
}
