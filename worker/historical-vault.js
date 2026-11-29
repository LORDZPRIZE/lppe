const OWNER = "stayonthesidelinez";
const SPORTS = new Set(["NBA", "NFL", "CFB", "MLB"]);
const PLATFORMS = new Set(["fanduel", "draftkings"]);
const KINDS = new Set(["leaderboard", "salary", "projection"]);
const encoder = new TextEncoder();

const clean = value => String(value ?? "").trim();
const slug = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, "");
const number = value => {
  const cleaned = clean(value).replace(/[$,%]/g, "").replace(/,/g, "");
  const parsed = Number(cleaned);
  return cleaned && Number.isFinite(parsed) ? parsed : null;
};
const id = () => crypto.randomUUID();

function csvRows(source) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  if (quoted) throw new Error("CSV contains an unterminated quoted field");
  while (rows.length && rows.at(-1).every(cell => !clean(cell))) rows.pop();
  return rows;
}

function parseLineup(source) {
  const pattern = /(?:^|,\s*)([A-Z/]+)\s+(.+?)\s+\(([^()]*)\)/g;
  return [...String(source || "").matchAll(pattern)].map(match => ({
    position: match[1], player: match[2].trim(), playerId: match[3].trim()
  }));
}

function ownerEntry(entryName, platform) {
  if (platform !== "fanduel") return null;
  const base = clean(entryName).replace(/\s+\(\d+\s*\/\s*\d+\)\s*$/, "").toLowerCase();
  return base === OWNER ? OWNER : null;
}

function hashText(value) {
  return crypto.subtle.digest("SHA-256", encoder.encode(value)).then(buffer =>
    [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join(""));
}

function requireColumns(headers, type) {
  const forms = {
    leaderboard: {rank:["rank","place"], entry_id:["entryid","entrykey"],
      entry_name:["entryname","entry","username"], points:["points","fpts","score","fantasypoints"],
      lineup:["lineup","roster","players"]},
    salary: {player:["player","playername","name","nickname"], salary:["salary","cost"]},
    projection: {player:["player","playername","name","nickname"], projection:["projection","projectedpoints","proj","fppg"]}
  };
  const normalized = headers.map(slug);
  const missing = Object.entries(forms[type]).filter(([, aliases]) => !aliases.some(alias => normalized.includes(alias))).map(([name]) => name);
  if (missing.length) throw new Error(`Missing required ${type} columns: ${missing.join(", ")}`);
}

function rowObject(headers, row) {
  return Object.fromEntries(headers.map((name, index) => [slug(name), clean(row[index])]));
}

async function parseDataset(text, type, platform) {
  const rows = csvRows(text);
  if (rows.length < 2) throw new Error("CSV requires a header and at least one data row");
  const headers = rows[0].map(clean);
  requireColumns(headers, type);
  const entries = [], players = [], contest = {};
  const isFdLeaderboard = type === "leaderboard" && headers.slice(0, 5).join("|") === "Rank|EntryId|EntryName|Points|Lineup";
  if (isFdLeaderboard) {
    for (const row of rows.slice(1)) {
      const value = rowObject(headers, row);
      const contestKey = clean(row[13]);
      const contestValue = clean(row[14]);
      if (contestKey === "Contest Name") contest.name = contestValue;
      if (contestKey === "Slate") contest.slate = contestValue;
      if (contestKey === "Start Time") contest.start_time = contestValue;
      if (contestKey === "Contest Value") contest.contest_value = contestValue;
      const entryId = clean(row[1]), entryName = clean(row[2]), rosterText = clean(row[4]);
      if (entryId && entryName && rosterText && number(row[0]) !== null && number(row[3]) !== null) {
        const roster = parseLineup(rosterText);
        if (roster.length) entries.push({entry_id:entryId, entry_name:entryName,
          owner_username:ownerEntry(entryName, platform), rank:number(row[0]),
          actual_points:number(row[3]), payout:number(row[5]), players:roster});
      }
      const playerCell = clean(row[7]);
      if (playerCell && playerCell !== "Player") {
        const match = playerCell.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
        players.push({player_name:match ? match[1].trim() : playerCell,
          external_player_id:match ? match[2].trim() : null, positions:clean(row[8]) || null,
          ownership:number(row[9]), actual_points:number(row[10]), salary:number(row[11]),
          projection:null, team:null, captured_at:null, lock_at:null});
      }
    }
    const fee = clean(contest.name).match(/\$([\d,.]+)\s+to\s+enter/i);
    contest.entry_fee = fee ? number(fee[1]) : null;
  } else {
    const headersByKey = headers.map(slug);
    const indexOf = (...aliases) => headersByKey.findIndex(key => aliases.includes(key));
    const p = indexOf("player", "playername", "name", "nickname");
    const pid = indexOf("playerid", "id", "fandid", "dkid");
    const pos = indexOf("rosterposition", "position", "positions", "pos");
    const team = indexOf("team", "teamabbrev", "teamname");
    const salary = indexOf("salary", "cost");
    const projection = indexOf("projection", "projectedpoints", "proj", "fppg");
    const actual = indexOf("actualpoints", "actualfantasypoints", "fpts", "fantasypoints");
    const ownership = indexOf("ownership", "own", "draftpercentage", "drafted");
    const captured = indexOf("capturedat", "capturetime", "projectioncapturedat", "observedat");
    const lock = indexOf("lockat", "slatelock", "locktime", "gamelock");
    for (const row of rows.slice(1)) {
      if (!row.some(cell => clean(cell))) continue;
      const playerName = clean(row[p]);
      if (!playerName) continue;
      players.push({player_name:playerName, external_player_id:pid >= 0 ? clean(row[pid]) || null : null,
        positions:pos >= 0 ? clean(row[pos]) || null : null, team:team >= 0 ? clean(row[team]) || null : null,
        salary:salary >= 0 ? number(row[salary]) : null,
        projection:projection >= 0 ? number(row[projection]) : null,
        actual_points:actual >= 0 ? number(row[actual]) : null,
        ownership:ownership >= 0 ? number(row[ownership]) : null,
        captured_at:captured >= 0 ? clean(row[captured]) || null : null,
        lock_at:lock >= 0 ? clean(row[lock]) || null : null});
    }
  }
  if (type === "leaderboard" && !entries.length) throw new Error("No valid contest entry rows found");
  if (type !== "leaderboard" && !players.length) throw new Error("No player rows found");
  const warnings = type === "leaderboard" ? [
    "This export contains settled contest results, not pregame projections.",
    "Retrospective findings must not be described as predictive validation."
  ] : [];
  if (type === "projection" && players.some(player => {
    const cutoffTime = value => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
    const capturedAt = cutoffTime(player.captured_at), lockAt = cutoffTime(player.lock_at);
    return !Number.isFinite(capturedAt) || !Number.isFinite(lockAt) || capturedAt >= lockAt;
  })) warnings.push("Some projection rows lack zone-qualified timestamps or were captured at/after lock; they are excluded from pregame accuracy analysis.");
  return {entries, players, contest, warnings};
}

async function authorized(request, env) {
  if (!env.HISTORICAL_VAULT_TOKEN) return {ok:false, response:new Response(JSON.stringify({error:"Historical Vault access is not configured"}), {status:503,headers:{"Content-Type":"application/json"}})};
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  const [a,b] = await Promise.all([hashText(supplied), hashText(env.HISTORICAL_VAULT_TOKEN)]);
  let difference = 0;
  for (let i=0; i<a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  if (!supplied || difference !== 0) return {ok:false, response:new Response(JSON.stringify({error:"Unauthorized"}), {status:401,headers:{"Content-Type":"application/json"}})};
  return {ok:true};
}

function dbUnavailable(env, json) {
  if (!env.HISTORICAL_DB || !env.HISTORICAL_FILES) return json({error:"Historical Vault storage is not configured",configured:false,
    missing:[...(!env.HISTORICAL_DB ? ["D1 database binding HISTORICAL_DB"] : []),
      ...(!env.HISTORICAL_FILES ? ["private R2 bucket binding HISTORICAL_FILES"] : [])]},503);
  return null;
}

async function inventory(env) {
  const [datasets, contests, players, lineups] = await Promise.all([
    env.HISTORICAL_DB.prepare("SELECT count(*) AS n FROM datasets").first("n"),
    env.HISTORICAL_DB.prepare("SELECT count(*) AS n FROM contests").first("n"),
    env.HISTORICAL_DB.prepare("SELECT count(*) AS n FROM player_records").first("n"),
    env.HISTORICAL_DB.prepare("SELECT count(*) AS n FROM lineup_records").first("n")
  ]);
  const bySport = await env.HISTORICAL_DB.prepare("SELECT sport, platform, count(*) AS datasets FROM datasets GROUP BY sport, platform ORDER BY sport, platform").all();
  return {configured:true, counts:{datasets, contests, player_records:players, lineup_records:lineups}, bySport:bySport.results || []};
}

export async function handleHistoricalRequest(request, env, json) {
  const url = new URL(request.url), path = url.pathname;
  if (!path.startsWith("/api/historical/")) return null;
  const gate = await authorized(request, env);
  if (!gate.ok) return gate.response;
  const unavailable = dbUnavailable(env, json);
  if (unavailable) return unavailable;
  try {
    if (request.method === "GET" && path === "/api/historical/inventory") return json(await inventory(env));
    if (request.method === "GET" && path === "/api/historical/datasets") {
      const params = [];
      let sql = "SELECT id, original_name, platform, sport, dataset_type, slate_key, size_bytes, row_count, contest_count, imported_at, sha256 FROM datasets WHERE 1=1";
      for (const key of ["sport", "platform", "dataset_type"]) {
        const value = clean(url.searchParams.get(key));
        if (value) { sql += ` AND ${key}=?`; params.push(key === "sport" ? value.toUpperCase() : value.toLowerCase()); }
      }
      sql += " ORDER BY imported_at DESC LIMIT 200";
      const query = env.HISTORICAL_DB.prepare(sql);
      const result = await (params.length ? query.bind(...params) : query).all();
      return json({datasets:result.results || []});
    }
    if (request.method === "GET" && path === "/api/historical/imports") {
      const rows = await env.HISTORICAL_DB.prepare("SELECT id, dataset_id, started_at, finished_at, status, original_name, platform, sport, dataset_type, message FROM import_log ORDER BY started_at DESC LIMIT 100").all();
      return json({imports:rows.results || []});
    }
    if (request.method === "GET" && path === "/api/historical/research") {
      const [owner, duplicates, cutoffs, exposure, accuracy, ownership, roster] = await Promise.all([
        env.HISTORICAL_DB.prepare("SELECT d.sport, count(*) AS entries, sum(l.actual_points) AS points, sum(coalesce(l.payout,0)) AS payouts, sum(c.entry_fee) AS entry_fees, sum(coalesce(l.payout,0))-sum(c.entry_fee) AS net_roi, CASE WHEN sum(c.entry_fee)>0 THEN (sum(coalesce(l.payout,0))-sum(c.entry_fee))*100.0/sum(c.entry_fee) END AS roi_pct, avg(l.actual_points) AS avg_points, min(l.rank) AS best_rank FROM lineup_records l JOIN datasets d ON d.id=l.dataset_id LEFT JOIN contests c ON c.id=l.contest_id WHERE l.is_owner=1 AND l.owner_username=? AND d.platform='fanduel' GROUP BY d.sport ORDER BY d.sport").bind(OWNER).all(),
        env.HISTORICAL_DB.prepare("SELECT count(*) AS n FROM lineup_records WHERE is_duplicate=1").first("n"),
        env.HISTORICAL_DB.prepare("SELECT count(*) AS invalid_cutoffs FROM player_records WHERE source_kind='projection' AND (captured_at IS NULL OR lock_at IS NULL OR captured_at>=lock_at OR NOT (captured_at GLOB '*Z' OR captured_at GLOB '*+[0-9][0-9]:[0-9][0-9]' OR captured_at GLOB '*-[0-9][0-9]:[0-9][0-9]') OR NOT (lock_at GLOB '*Z' OR lock_at GLOB '*+[0-9][0-9]:[0-9][0-9]' OR lock_at GLOB '*-[0-9][0-9]:[0-9][0-9]'))").first("invalid_cutoffs"),
        env.HISTORICAL_DB.prepare("SELECT d.sport,d.platform,coalesce(json_extract(p.value,'$.player'),json_extract(p.value,'$.name')) AS player,count(*) AS field_lineups,sum(l.is_owner) AS owner_lineups,count(DISTINCT coalesce(d.slate_key,d.id)) AS slates FROM lineup_records l JOIN datasets d ON d.id=l.dataset_id JOIN json_each(l.players_json) p GROUP BY d.sport,d.platform,player HAVING player IS NOT NULL ORDER BY field_lineups DESC LIMIT 30").all(),
        env.HISTORICAL_DB.prepare("WITH eligible_projection AS (SELECT pr.*,pd.sport,pd.platform,pd.slate_key,ROW_NUMBER() OVER(PARTITION BY pd.sport,pd.platform,pd.slate_key,pr.external_player_id ORDER BY julianday(pr.captured_at),pd.imported_at) AS rn FROM player_records pr JOIN datasets pd ON pd.id=pr.dataset_id WHERE pr.source_kind='projection' AND pd.slate_key IS NOT NULL AND pd.slate_key<>'' AND pr.projection IS NOT NULL AND pr.external_player_id IS NOT NULL AND pr.captured_at IS NOT NULL AND pr.lock_at IS NOT NULL AND (pr.captured_at GLOB '*Z' OR pr.captured_at GLOB '*+[0-9][0-9]:[0-9][0-9]' OR pr.captured_at GLOB '*-[0-9][0-9]:[0-9][0-9]') AND (pr.lock_at GLOB '*Z' OR pr.lock_at GLOB '*+[0-9][0-9]:[0-9][0-9]' OR pr.lock_at GLOB '*-[0-9][0-9]:[0-9][0-9]') AND julianday(pr.captured_at)<julianday(pr.lock_at)), eligible_actual AS (SELECT ar.*,ad.sport,ad.platform,ad.slate_key,ROW_NUMBER() OVER(PARTITION BY ad.sport,ad.platform,ad.slate_key,ar.external_player_id ORDER BY ad.imported_at) AS rn FROM player_records ar JOIN datasets ad ON ad.id=ar.dataset_id WHERE ar.source_kind='leaderboard' AND ad.slate_key IS NOT NULL AND ad.slate_key<>'') SELECT ep.sport,ep.platform,ep.slate_key,count(*) AS matched_players,avg(abs(ep.projection-ea.actual_points)) AS mean_absolute_error FROM eligible_projection ep JOIN eligible_actual ea ON ea.sport=ep.sport AND ea.platform=ep.platform AND ea.slate_key=ep.slate_key AND ea.external_player_id=ep.external_player_id AND ea.rn=1 WHERE ep.rn=1 AND ea.actual_points IS NOT NULL GROUP BY ep.sport,ep.platform,ep.slate_key ORDER BY ep.slate_key LIMIT 100").all(),
        env.HISTORICAL_DB.prepare("SELECT d.sport,d.platform,count(*) AS records,avg(p.salary) AS average_salary,avg(p.ownership) AS average_ownership,avg(p.actual_points) AS average_actual_points FROM player_records p JOIN datasets d ON d.id=p.dataset_id WHERE p.source_kind='leaderboard' GROUP BY d.sport,d.platform ORDER BY d.sport,d.platform").all(),
        env.HISTORICAL_DB.prepare("SELECT d.sport,d.platform,count(*) AS lineups,avg(json_array_length(l.players_json)) AS average_roster_size,avg(l.actual_points) AS average_points,sum(l.is_duplicate) AS duplicate_lineups FROM lineup_records l JOIN datasets d ON d.id=l.dataset_id GROUP BY d.sport,d.platform ORDER BY d.sport,d.platform").all()
      ]);
      return json({owner_username:OWNER, platform:"fanduel", performance:owner.results || [], duplicate_lineups:duplicates,
        exposure:exposure.results || [], projection_accuracy:accuracy.results || [], ownership_summary:ownership.results || [],
        roster_construction:roster.results || [], data_quality:{projection_rows_invalid_cutoff:cutoffs}, methodology:{status:"retrospective_only",
          note:"Contest standings, ownership, salary and settled fantasy points describe historical outcomes. Predictive backtests require pre-lock snapshots with recorded capture and lock times; no projection without both times is eligible."}});
    }
    if (request.method !== "POST" || path !== "/api/historical/import") return json({error:"Method not allowed"},405);
    const form = await request.formData();
    const file = form.get("file");
    const platform = clean(form.get("platform")).toLowerCase();
    const sport = clean(form.get("sport")).toUpperCase();
    const type = clean(form.get("dataset_type")).toLowerCase();
    const slateKey = clean(form.get("slate_key")) || null;
    if (!(file instanceof File)) return json({error:"Choose a CSV file"},400);
    if (!PLATFORMS.has(platform) || !SPORTS.has(sport) || !KINDS.has(type)) return json({error:"Select a supported platform, sport, and dataset type"},400);
    const ownerInput = clean(form.get("owner_username")).toLowerCase();
    if (ownerInput && (platform !== "fanduel" || ownerInput !== OWNER)) return json({error:"Owner attribution is available only for stayonthesidelinez on FanDuel"},400);
    if (file.size <= 0 || file.size > 25 * 1024 * 1024) return json({error:"CSV size must be between 1 byte and 25 MiB"},413);
    if (!file.name.toLowerCase().endsWith(".csv")) return json({error:"Only CSV files are accepted"},415);
    const bytes = await file.arrayBuffer();
    const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(v=>v.toString(16).padStart(2,"0")).join("");
    const duplicate = await env.HISTORICAL_DB.prepare("SELECT id FROM datasets WHERE sha256=?").bind(sha256).first();
    const now = new Date().toISOString(), logId = id();
    if (duplicate) {
      await env.HISTORICAL_DB.prepare("INSERT INTO import_log (id,dataset_id,started_at,finished_at,status,sha256,original_name,platform,sport,dataset_type,message) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(logId,duplicate.id,now,now,"duplicate",sha256,file.name,platform,sport,type,"SHA-256 duplicate; raw file was not stored again").run();
      return json({status:"duplicate",dataset_id:duplicate.id,sha256},409);
    }
    let parsed;
    try {
      const raw = new TextDecoder("utf-8", {fatal:true}).decode(bytes);
      parsed = await parseDataset(raw,type,platform);
    } catch (error) {
      await env.HISTORICAL_DB.prepare("INSERT INTO import_log (id,started_at,finished_at,status,sha256,original_name,platform,sport,dataset_type,message) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(logId,now,new Date().toISOString(),"rejected",sha256,file.name,platform,sport,type,error.message || "CSV validation failed").run();
      return json({error:error instanceof TypeError ? "CSV is not valid UTF-8" : (error.message || "CSV validation failed")},400);
    }
    const datasetId = id(), objectKey = `${sport.toLowerCase()}/${platform}/${type}/${sha256}.csv`;
    await env.HISTORICAL_FILES.put(objectKey, bytes, {httpMetadata:{contentType:"text/csv"},customMetadata:{sha256,originalName:file.name}});
    const datasetRowCount = parsed.entries.length + parsed.players.length;
    try {
      await env.HISTORICAL_DB.prepare("INSERT INTO datasets (id,sha256,original_name,platform,sport,dataset_type,slate_key,size_bytes,row_count,contest_count,imported_at,r2_key,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(datasetId,sha256,file.name,platform,sport,type,slateKey,file.size,datasetRowCount,type === "leaderboard" ? 1 : 0,now,objectKey,JSON.stringify({warnings:parsed.warnings})).run();
      await env.HISTORICAL_DB.prepare("INSERT INTO import_log (id,dataset_id,started_at,finished_at,status,sha256,original_name,platform,sport,dataset_type,message) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(logId,datasetId,now,null,"accepted",sha256,file.name,platform,sport,type,parsed.warnings.join(" ") || null).run();
      let contestId = null;
      if (type === "leaderboard") {
        contestId = id();
        await env.HISTORICAL_DB.prepare("INSERT INTO contests (id,dataset_id,contest_key,name,slate,start_time,contest_value,entry_fee) VALUES (?,?,?,?,?,?,?,?)")
          .bind(contestId,datasetId,file.name,parsed.contest.name || null,parsed.contest.slate || null,parsed.contest.start_time || null,parsed.contest.contest_value || null,parsed.contest.entry_fee ?? null).run();
      }
      const seen = new Set();
      for (let offset=0; offset<parsed.entries.length; offset+=100) {
        const statements = await Promise.all(parsed.entries.slice(offset,offset+100).map(async entry => {
          const lineupHash = await hashText([...entry.players.map(player=>player.playerId || player.player).sort()].join("|"));
          const duplicateLineup = seen.has(lineupHash); seen.add(lineupHash);
          const entryOwner = platform === "fanduel" ? entry.owner_username : null;
          return env.HISTORICAL_DB.prepare("INSERT INTO lineup_records (id,dataset_id,contest_id,entry_id,entry_name,owner_username,is_owner,rank,actual_points,payout,lineup_hash,is_duplicate,players_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(id(),datasetId,contestId,entry.entry_id,entry.entry_name,entryOwner,entryOwner ? 1 : 0,entry.rank,entry.actual_points,entry.payout,lineupHash,duplicateLineup?1:0,JSON.stringify(entry.players));
        }));
        if (statements.length) await env.HISTORICAL_DB.batch(statements);
      }
      for (let offset=0; offset<parsed.players.length; offset+=100) {
        const statements = parsed.players.slice(offset,offset+100).map(player => env.HISTORICAL_DB.prepare("INSERT INTO player_records (id,dataset_id,contest_id,external_player_id,player_name,team,positions,salary,projection,actual_points,ownership,captured_at,lock_at,source_kind,raw_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id(),datasetId,contestId,player.external_player_id,player.player_name,player.team,player.positions,player.salary,player.projection,player.actual_points,player.ownership,player.captured_at,player.lock_at,type,JSON.stringify(player)));
        if (statements.length) await env.HISTORICAL_DB.batch(statements);
      }
      await env.HISTORICAL_DB.prepare("UPDATE import_log SET finished_at=? WHERE id=?")
        .bind(new Date().toISOString(),logId).run();
    } catch (error) {
      const failedAt = new Date().toISOString();
      const failureLog = env.HISTORICAL_DB.prepare("INSERT INTO import_log (id,dataset_id,started_at,finished_at,status,sha256,original_name,platform,sport,dataset_type,message) VALUES (?,NULL,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET dataset_id=NULL,finished_at=excluded.finished_at,status='failed',message=excluded.message")
        .bind(logId,now,failedAt,"failed",sha256,file.name,platform,sport,type,`Import failed; original source retained at private key ${objectKey}`);
      await env.HISTORICAL_DB.batch([failureLog,
        env.HISTORICAL_DB.prepare("DELETE FROM lineup_records WHERE dataset_id=?").bind(datasetId),
        env.HISTORICAL_DB.prepare("DELETE FROM player_records WHERE dataset_id=?").bind(datasetId),
        env.HISTORICAL_DB.prepare("DELETE FROM contests WHERE dataset_id=?").bind(datasetId),
        env.HISTORICAL_DB.prepare("DELETE FROM datasets WHERE id=?").bind(datasetId)]);
      throw error;
    }
    return json({status:"accepted",dataset_id:datasetId,sha256,rows:datasetRowCount,
      entries:parsed.entries.length,owner_entries:parsed.entries.filter(entry=>entry.owner_username).length,
      player_records:parsed.players.length,warnings:parsed.warnings,raw_storage:"private R2"},201);
  } catch (error) {
    return json({error:error instanceof TypeError ? "CSV is not valid UTF-8" : (error.message || "Historical request failed")},400);
  }
}

export const historicalVaultInternals = {csvRows, parseLineup, ownerEntry, parseDataset, number};
