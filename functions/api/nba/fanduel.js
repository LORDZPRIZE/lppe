import { availabilityHold, liveRefreshSeconds, importPlayers, matchName, nameVariant, samePlayerName, profiles, salaryCap, teamCode, unavailable } from "../../../fanduel-optimizer.js";

const source = "https://www.dailyfantasyfuel.com/nba/projections/fanduel/";
const scoreboards = {
  NBA:"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=",
  NFL:"https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=",
  CFB:"https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates="
};
const eastern = new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
const salaryProvider = "https://fanduelapi.com/api/v1";
const noStore = {"Cache-Control":"no-store"};

function reply(data,status = 200) {
  return Response.json(data,{status,headers:noStore});
}

export function easternDay(timestamp) {
  const parts = Object.fromEntries(eastern.formatToParts(timestamp).map(({type,value}) => [type,value]));
  return parts.year + "-" + parts.month + "-" + parts.day;
}

export async function readPublicSlate(response) {
  const rows = [];
  let updatedAt;
  const document = new HTMLRewriter()
    .on('[itemprop="dateModified"]',{
      element(element) { updatedAt = element.getAttribute("datetime") || updatedAt; }
    })
    .on("tr.projections-listing",{
      element(element) {
        const attr = key => element.getAttribute("data-"+key) || "";
        rows.push({date:attr("start_date"),id:attr("player_id"),name:attr("name"),
          positions:[attr("pos"),attr("pos_alt")].filter(Boolean).join("/"),
          team:attr("team"),opponent:attr("opp"),salary:attr("salary"),
          points:attr("ppg_proj"),injury:attr("inj")});
      }
    }).transform(response);
  await document.text();
  return {rows,updatedAt};
}

const pairing = (team,opponent) => [teamCode(team),teamCode(opponent)].sort().join(":");
const csvCell = value => '"' + String(value).replaceAll('"','""') + '"';

export function normalizePublicSlate({rows,updatedAt},events,now,{requireBuildable = true} = {}) {
  const dates = new Set(rows.map(row => row.date));
  const [date] = dates;
  const age = now-Date.parse(updatedAt);
  if (dates.size !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < easternDay(now) || date > easternDay(now+86400000) ||
      !(age >= -120000 && age <= 24*60*60000)) return {error:"No current public FanDuel slate is available."};
  const games = new Map();
  for (const event of events) {
    const teams = event.competitions?.[0]?.competitors?.map(item => item.team?.abbreviation);
    const starts = Date.parse(event.date);
    if (teams?.length !== 2 || !teams.every(Boolean) || !Number.isFinite(starts)) continue;
    const key = pairing(...teams);
    games.set(key,games.has(key) ? null : {starts,upcoming:event.status?.type?.state === "pre"});
  }
  const usedGames = new Map();
  for (const row of rows) {
    const key = pairing(row.team,row.opponent);
    const game = games.get(key);
    if (!game) return {error:"The public player pool could not be matched to the NBA schedule."};
    if (!game.upcoming || game.starts <= now) return {error:"At least one game in the public pool has started. Import your specific slate to build for another contest."};
    usedGames.set(key,game.starts);
  }
  const csv = ["ID,Name,Position,Team,Salary,Projection,Injury Indicator,Game",
    ...rows.map(row => [row.id,row.name,row.positions,row.team,row.salary,row.points,row.injury,
      [teamCode(row.team),teamCode(row.opponent)].sort().join("/")].map(csvCell).join(","))].join("\n");
  const {players,skipped} = importPlayers(csv);
  const usable = players.filter(player => player.selection !== "exclude" && Number.isFinite(player.points));
  if (usable.length < 9 || usedGames.size < 2) return {error:"The public pool does not have enough eligible players."};
  const cheapest = usable.map(player=>player.salary).sort((a,b)=>a-b).slice(0,9);
  if (requireBuildable && cheapest.reduce((total,salary)=>total+salary,0) > salaryCap) {
    return {error:"The public preview omits the lower-salary players needed to build under $60,000. Connect the salary API or import your contest CSV."};
  }
  for (const player of players) if (player.source) {
    player.source = "Daily Fantasy Fuel";
    player.projectionUpdatedAt = new Date(updatedAt).toISOString();
  }
  return {date,updatedAt,lockAt:Math.min(...usedGames.values()),gameCount:usedGames.size,players,skipped,
    provider:"Daily Fantasy Fuel",poolType:"public preview",label:"Published FanDuel pool"};
}

function eligibleProviderSlates(data,now,sport) {
  const profile = profiles[sport];
  // NBA Main can be posted two calendar days ahead across an off-day.
  const lastDay = easternDay(now+(sport === "NBA" ? 2 : 1)*86400000);
  return data.filter(slate => {
    const starts = Date.parse(slate.starts_at);
    return (slate.sport === sport || (sport === "CFB" && slate.sport === "NCAAF")) &&
      slate.started === false && slate.salary_cap === profile.salaryCap &&
      slate.games >= 2 && slate.players >= profile.roster.length && /^[a-z0-9_-]+$/i.test(String(slate.id)) &&
      starts > now && easternDay(starts) <= lastDay &&
      !/single|showdown|quarter|half|tiers|mvp|express|super\s*flex|snake draft|\b(?:test|dnp|dummy|qtr)\b/i.test(slate.label || "");
  }).sort((a,b) => easternDay(Date.parse(a.starts_at)).localeCompare(easternDay(Date.parse(b.starts_at))) ||
    Number(/main/i.test(b.label))-Number(/main/i.test(a.label)) ||
    b.games-a.games || Date.parse(a.starts_at)-Date.parse(b.starts_at));
}

export function selectProviderSlate(data,now,sport = "NBA") {
  return eligibleProviderSlates(data,now,sport)[0];
}

export function normalizeProviderPlayers(data,slate,sport = "NBA") {
  const profile = profiles[sport];
  const csv = ["ID,Name,Position,Team,Salary,FPPG,Injury Indicator,Game,Opponent",
    ...data.map(row => {
      const offered = row.roster_positions || row.positions || row.position || "";
      const positions = sport==="CFB" ? [offered,row.position].flat().filter(Boolean) : offered;
      // Preserve adverse evidence when serializing the provider's JSON to the shared CSV importer.
      // Missing or true active flags are not proof of availability.
      const activeFlags = [row.active,row.is_active,row.isActive];
      const statuses = [row.injury_status,row.injuryStatus,row.injury_indicator,row.injuryIndicator,
        row.status,row.status_category,row.statusCategory,row.roster_status,row.rosterStatus,
        row.player_status,row.playerStatus,
        ...activeFlags.filter(flag => /^(?:false|no|0)$/i.test(String(flag ?? "").trim())).map(()=>"Inactive")];
      const status = statuses.find(availabilityHold) || statuses.find(Boolean) || "";
      return [row.id ?? row.player_id ?? "",row.name ?? row.player ?? "",
        Array.isArray(positions) ? positions.join("/") : positions,row.team ?? "",row.salary ?? "",
        row.fppg ?? row.fantasy_points_per_game ?? "",status,row.game_id ?? row.game ?? "",row.opponent ?? row.opp ?? ""].map(csvCell).join(",");
    })].join("\n");
  const {players,skipped} = importPlayers(csv,"",sport);
  if (["NBA","CFB"].includes(sport) && (players.length !== Number(slate.players) || skipped)) {
    return {error:profile.name+" salary pool incomplete: "+players.length+" distinct usable player IDs for "+
      slate.players+" listed players. Refresh the slate or import its FanDuel player-list CSV."};
  }
  if (players.filter(player => Number.isFinite(player.points) && player.selection !== "exclude").length < profile.roster.length) {
    return {error:"The supplied salary slate has too few eligible players with FPPG."};
  }
  return {date:easternDay(Date.parse(slate.starts_at)),updatedAt:slate.players_read_at || null,
    lockAt:Date.parse(slate.starts_at),gameCount:slate.games,players,skipped,
    ...(sport === "NBA" ? {listedPlayerCount:Number(slate.players)} : {}),
    provider:"FanDuelAPI.com",poolType:"salary feed",label:slate.label || "FanDuel " + profile.name + " Classic"};
}

function providerReader(env) {
  const key = env.FANDUEL_API_KEY.trim();
  if (!/^fd_[A-Za-z0-9_-]+$/.test(key)) throw new Error("The FanDuel salary API secret must contain only the full fd_ key.");
  const headers = {Authorization:"Bearer "+key,Accept:"application/json"};
  return async function read(path) {
    let response;
    try {
      response = await fetch(salaryProvider+path,{headers,signal:AbortSignal.timeout(12000)});
    } catch {
      throw new Error("The FanDuel salary provider could not be reached from LPPE.");
    }
    if (response.status === 429) throw new Error("The FanDuel salary provider has reached its usage limit.");
    if (response.status === 401 || response.status === 403) throw new Error("The FanDuel salary API key was rejected.");
    if (!response.ok) throw new Error("The FanDuel salary API is unavailable.");
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body?.data)) throw new Error("The FanDuel salary API returned an unexpected response.");
    return body.data;
  };
}

async function listProviderSlates(cache,key,read,sport) {
  const cached = await cache.match(key);
  if (cached && (sport !== "NBA" || cached.headers.get("X-LPPE-Slate-List") === "nba-two-days")) {
    const slates = await cached.json();
    const upcoming = slates.filter(slate => Date.parse(slate.starts_at) > Date.now());
    if (!slates.length || upcoming.length) return upcoming;
  }
  const fetchSlates = async code => eligibleProviderSlates(
    await read("/dfs/slates?sport="+code+"&started=false&limit=50"),Date.now(),sport
  );
  let slates = await fetchSlates(sport);
  if (!slates.length && sport === "CFB") slates = await fetchSlates("NCAAF");
  const ttl = slates.length ? 1800 : 600;
  const headers = {"Cache-Control":"public, max-age="+ttl};
  if (sport === "NBA") headers["X-LPPE-Slate-List"] = "nba-two-days";
  try { await cache.put(key,Response.json(slates,{headers})); } catch {}
  return slates;
}

export async function providerPool(read,slate,sport) {
  const cap = sport==="CFB" ? 2400 : 800;
  const count = Number(slate.players);
  if (!Number.isSafeInteger(count) || count<profiles[sport].roster.length || count>cap) {
    return {error:"The advertised salary pool size is outside the supported range. Import the complete contest CSV."};
  }
  const rows = [];
  while (rows.length < count) {
    if (Date.parse(slate.starts_at) <= Date.now()) return {error:"The salary slate has already locked."};
    const limit = Math.min(200,count-rows.length);
    const page = await read("/dfs/slates/"+encodeURIComponent(slate.id)+"/players?limit="+limit+"&offset="+rows.length);
    if (!page.length || page.length>limit) break;
    rows.push(...page);
  }
  if (rows.length !== count) return {error:"The salary provider returned an incomplete player pool ("+
    rows.length+" of "+count+" rows). Import the full salary CSV for this contest."};
  if (Date.parse(slate.starts_at) <= Date.now()) return {error:"The salary slate has already locked."};
  return normalizeProviderPlayers(rows,slate,sport);
}

export function attachSlateGames(pool,events,now,sport = "NBA") {
  const normalizedTeam=player=>teamCode(player.team,sport);
  const slateTeams = new Set(pool.players.map(normalizedTeam));
  const games = new Map();
  const seen = new Set();
  for (const event of events) {
    const teams = event.competitions?.[0]?.competitors?.map(item => teamCode(item.team?.abbreviation,sport));
    const start = Date.parse(event.date);
    if (teams?.length !== 2 || teams[0] === teams[1] ||
        !teams.every(team => slateTeams.has(team)) ||
        event.status?.type?.state !== "pre" || !(start > now && start >= pool.lockAt)) continue;
    const game = teams.sort().join("/");
    const identity = game+":"+start;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const schedule = {game,gameDate:easternDay(start),start};
    for (const team of teams) games.set(team,games.has(team) ? null : schedule);
  }
  const unique = new Set([...games.values()].filter(Boolean));
  const firstStart = Math.min(...[...unique].map(game => game.start));
  if (unique.size !== pool.gameCount || firstStart !== pool.lockAt ||
      [...slateTeams].some(team => !games.get(team))) return pool;
  const players = pool.players.map(player => {
    const team=normalizedTeam(player);
    const {game,gameDate,start} = games.get(team);
    return {...player,team,game,gameDate,gameStart:start};
  });
  return {...pool,players,...(sport==="CFB" ? {matchupSource:"ESPN"} : {})};
}

export function addNBAProjections(pool,{rows,updatedAt},now) {
  const age = now-Date.parse(updatedAt);
  if (!(age >= -120000 && age <= 2*60*60000) || !Array.isArray(rows) ||
      (Number.isFinite(pool.lockAt) && (now >= pool.lockAt || Date.parse(updatedAt) >= pool.lockAt))) return pool;

  const key = (name,team) => JSON.stringify([nameVariant(name),teamCode(team)]);
  const slateTeams = new Set(pool.players.map(player => teamCode(player.team)));
  const projections = new Map();
  for (const row of rows) {
    const team = teamCode(row.team);
    const opponent = teamCode(row.opponent);
    if (row.date !== pool.date || !row.name || !slateTeams.has(team) ||
        !slateTeams.has(opponent) || team === opponent) continue;
    const points = String(row.points ?? "").trim() ? Number(row.points) : NaN;
    if (!Number.isFinite(points) || points < 0) continue;
    const identity = key(row.name,team);
    const positions = String(row.positions ?? "").toUpperCase().split(/[\s/,;|-]+/);
    const game = [team,opponent].sort().join("/");
    projections.set(identity,projections.has(identity) ? null : {...row,points,positions,game});
  }

  const canProject = player => player.selection !== "exclude" && !availabilityHold(player.status);
  const eligible = pool.players.filter(canProject).length;
  const counts = new Map();
  for (const player of pool.players) {
    const identity = key(player.name,player.team);
    counts.set(identity,(counts.get(identity) || 0)+1);
  }
  let matched = 0;
  const players = pool.players.map(player => {
    if (!canProject(player)) return player;
    const identity = key(player.name,player.team);
    const projection = projections.get(identity);
    if (counts.get(identity) !== 1 || !projection || !samePlayerName(player.name,projection.name)) return player;
    // The preview sometimes lists a wing at an adjacent position. Never change FanDuel eligibility.
    if (!player.positions.some(position => projection.positions.includes(position))) {
      const adjacent = player.positions.some(pos => projection.positions.some(other =>
        ["PG/SG","SF/SG","PF/SF"].includes([pos,other].sort().join("/"))));
      if (!adjacent || !player.game?.includes("/") || player.game !== projection.game ||
          matchName(player.name) !== matchName(projection.name) || player.salary !== Number(projection.salary)) return player;
    }
    const verifiedGame = player.game?.includes("/");
    if (verifiedGame ? player.game !== projection.game :
        matchName(player.name) !== matchName(projection.name) || player.salary !== Number(projection.salary)) return player;
    matched++;
    return {...player,points:projection.points,historicalPoints:player.points,source:"Daily Fantasy Fuel",projectionUpdatedAt:new Date(updatedAt).toISOString(),
      ceiling:undefined};
  });
  return matched ? {...pool,players,projectionCoverage:{matched,eligible,updatedAt}} : pool;
}

export function applyNBAInjuryReport(pool,report,now) {
  const reportAge = now-Date.parse(report?.timestamp);
  if (!Array.isArray(report?.injuries) || !(reportAge >= -120000 && reportAge <= 3600000)) return pool;

  const health = new Map();
  const salaryReadAt = Date.parse(pool.updatedAt);
  for (const group of report.injuries) {
    if (!Array.isArray(group?.injuries)) continue;
    for (const entry of group.injuries) {
      if (!entry) continue;
      const name = entry.athlete?.displayName;
      const team = teamCode(entry.athlete?.team?.abbreviation);
      const updated = Date.parse(entry.date);
      if (!name || !team || !(updated <= now+120000 && now-updated <= 72*3600000) ||
          (Number.isFinite(salaryReadAt) && updated <= salaryReadAt)) continue;
      const key = JSON.stringify([matchName(name),team]);
      if (!health.has(key) || updated > health.get(key).updated) {
        health.set(key,{updated,status:entry.status,returnDate:entry.details?.returnDate});
      }
    }
  }
  const identities = new Map();
  const identity = player => JSON.stringify([matchName(player.name),player.team]);
  for (const player of pool.players) {
    const key = identity(player);
    identities.set(key,(identities.get(key) || 0)+1);
  }
  let excluded = 0;
  const players = pool.players.map(player => {
    const key = identity(player);
    const entry = health.get(key);
    // Reject day-to-day records and single-game reports with unclear applicability.
    if (!entry || entry.status !== "Out" || identities.get(key) !== 1 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(entry.returnDate) || entry.returnDate <= pool.date ||
        unavailable(player.status)) return player;
    excluded++;
    return {...player,status:"Out",selection:"exclude",injurySource:"injury report"};
  });
  return excluded ? {...pool,players,injuryCoverage:{excluded,updatedAt:report.timestamp}} : pool;
}

export async function currentNBAProjections() {
  try {
    const response = await fetch(source,{signal:AbortSignal.timeout(3500)});
    return response.ok ? await readPublicSlate(response) : null;
  } catch {
    return null;
  }
}

export async function readSchedule(sport,date,timeout = 3500) {
  const params = sport==="CFB" ? "&groups=80&limit=300" : "";
  const schedule = await fetch(scoreboards[sport]+date.replaceAll("-","")+params,{signal:AbortSignal.timeout(timeout)});
  if (!schedule.ok) throw new Error(sport+" schedule unavailable");
  const {events} = await schedule.json();
  return Array.isArray(events) ? events : [];
}

async function publicPool() {
  const publicPage = await fetch(source,{signal:AbortSignal.timeout(12000)});
  if (!publicPage.ok) throw new Error("Public source unavailable");
  const slate = await readPublicSlate(publicPage);
  const date = slate.rows[0]?.date;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return {error:"No current public FanDuel slate is available."};
  return normalizePublicSlate(slate,await readSchedule("NBA",date,8000),Date.now());
}

async function cachedPool(cache,key) {
  const response = await cache.match(key);
  if (!response) return null;
  const pool = await response.json();
  if (key.url.includes("/NBA/") && pool.poolType === "salary feed" &&
      pool.listedPlayerCount !== pool.players?.length) return null;
  return pool.lockAt > Date.now() ? pool : null;
}

async function storePool(cache,key,pool,maxAge) {
  const ttl = Math.min(maxAge,Math.floor((pool.lockAt-Date.now())/1000));
  if (ttl <= 0) return;
  try {
    await cache.put(key,Response.json(pool,{headers:{"Cache-Control":"public, max-age="+ttl}}));
  } catch {}
}

// Explicit cache-only mode for verification. Never call providerReader,
// the public projection feed, or the CFB schedule enrichment from here.
async function cachedSalaryList(cache,key,sport) {
  const response=await cache.match(key);
  if(!response || sport==="NBA"&&response.headers.get("X-LPPE-Slate-List")!=="nba-two-days")return null;
  const rows=await response.json();
  if(!Array.isArray(rows)||rows.some(row=>!row||!/^[-a-z0-9_]{1,128}$/i.test(String(row.id??""))||
    !Number.isFinite(Date.parse(row.starts_at))))return null;
  return rows;
}
async function readCachedSalary(cache,cacheKey,sport,list,slateId) {
  const unavailable=()=>reply({cacheOnly:true,status:"unavailable",error:"No complete current salary cache is available. Import the FanDuel contest CSV or wait for a normal saved slate."},404);
  if(list) {
    const rows=await cachedSalaryList(cache,cacheKey("slates"),sport);
    if(!rows)return unavailable();
    const upcoming=rows.filter(row=>Date.parse(row.starts_at)>Date.now());
    if(rows.length&&!upcoming.length)return unavailable();
    return reply({cacheOnly:true,status:upcoming.length?"available":"no_upcoming",slates:upcoming.map(item=>({
      id:String(item.id),label:item.label||"FanDuel "+profiles[sport].name+" Classic",
      lockAt:Date.parse(item.starts_at),games:item.games
    }))});
  }
  const pool=await cachedPool(cache,cacheKey("provider/"+slateId));
  if(pool?.poolType!=="salary feed"||!Number.isFinite(pool.lockAt)||pool.date!==easternDay(pool.lockAt)||
    !Array.isArray(pool.players)||pool.players.length<profiles[sport].roster.length||
    pool.players.some(player=>!player?.id||!Array.isArray(player.positions)||!player.positions.length||
      !Number.isInteger(player.salary)||player.salary<=0)||
    new Set(pool.players.map(player=>String(player.id))).size!==pool.players.length)return unavailable();
  const rows=await cachedSalaryList(cache,cacheKey("slates"),sport);
  const exact=rows?.filter(row=>String(row.id)===slateId)??[];
  if(exact.length>1||exact.length===1&&Date.parse(exact[0].starts_at)!==pool.lockAt)return unavailable();
  const count=Number.isSafeInteger(pool.listedPlayerCount)?pool.listedPlayerCount:Number(exact[0]?.players);
  if(!Number.isSafeInteger(count)||count!==pool.players.length||
    exact.length===1&&Number(exact[0].players)!==count)return unavailable();
  return reply({...pool,listedPlayerCount:count,cacheOnly:true});
}

export async function onRequestGet({request,env}) {
  const {searchParams} = new URL(request.url);
  const sport = searchParams.get("sport")?.toUpperCase() || "NBA";
  const list = searchParams.get("list") === "1";
  const slateId = searchParams.get("slate");
  const cacheOnly=searchParams.get("cached")==="1";
  if(cacheOnly&&!list&&slateId===null)return reply({cacheOnly:true,error:"Select a cached slate ID or list cached slates."},400);
  if (list && slateId !== null) return reply({error:"Request the slate list or one slate ID at a time."},400);
  if (slateId !== null && !/^[a-z0-9_-]{1,128}$/i.test(slateId)) return reply({error:"Invalid slate selection."},400);
  if (!Object.hasOwn(profiles,sport)) return reply({error:"Unsupported FanDuel Classic sport."},400);
  const configured = Boolean(env.FANDUEL_API_KEY);
  if (!cacheOnly && !configured && sport !== "NBA") return reply({
    error:"Automatic " + profiles[sport].name + " loading needs the salary API key. Import a FanDuel contest CSV to build now."
  },503);
  try {
    const cache = caches.default;
    const cacheKey = suffix => new Request(new URL("/lppe-internal/fanduel-v9/"+sport+"/"+suffix,request.url));
    if(cacheOnly)return await readCachedSalary(cache,cacheKey,sport,list,slateId);
    async function respondFromCache(pool,key) {
      if (sport!=="CFB" || pool.matchupSource || pool.players.every(player=>player.game)) return reply(pool);
      const events=await readSchedule(sport,pool.date,6000).catch(()=>[]);
      const enriched=attachSlateGames(pool,events,Date.now(),sport);
      if (enriched!==pool) await storePool(cache,key,enriched,120);
      return reply(enriched);
    }
    if (configured && !list && slateId !== null) {
      const key=cacheKey("provider/"+slateId);
      const ready = await cachedPool(cache,key);
      if (ready) return respondFromCache(ready,key);
    }
    let slate;
    let mainCandidates;
    let read;
    if (configured) {
      read = providerReader(env);
      const slates = await listProviderSlates(cache,cacheKey("slates"),read,sport);
      mainCandidates = slates.filter(item => /^(?:NBA )?Main(?: Slate)?$/i.test((item.label || "").trim()));
      if (list) return reply({...(sport === "NBA" ? {throughDate:easternDay(Date.now()+2*86400000)} : {}),slates:slates.map(item => ({
        id:String(item.id),label:item.label || "FanDuel " + profiles[sport].name + " Classic",
        lockAt:Date.parse(item.starts_at),games:item.games
      }))});
      slate = slateId === null ? slates[0] : slates.find(item => String(item.id) === slateId);
      if (!slate) return reply({error:slateId === null ?
        "No upcoming " + profiles[sport].name + " Classic slate was returned by the salary provider." :
        "This slate is no longer available. Refresh the slate list and choose another."},404);
    } else {
      if (list) return reply({slates:[{id:"public",label:"NBA public preview"}]});
      if (slateId !== null && slateId !== "public") return reply({error:"This slate is no longer available."},404);
    }
    const key = cacheKey(configured ? "provider/"+slate.id : "public");
    const cached = await cachedPool(cache,key);
    if (cached) return respondFromCache(cached,key);
    const isLiveNBA = configured && sport === "NBA";
    const projectionsRequest = isLiveNBA ? currentNBAProjections() : null;
    const scheduledSport = configured && Object.hasOwn(scoreboards,sport);
    const scheduleRequest = scheduledSport ?
      readSchedule(sport,easternDay(Date.parse(slate.starts_at)),sport==="CFB" ? 6000 : undefined).catch(() => []) : null;
    const salaryKey = isLiveNBA ? cacheKey("nba-salaries/"+slate.id) : null;
    let data = salaryKey ? await cachedPool(cache,salaryKey) : null;
    if (!data) {
      data = configured ? await providerPool(read,slate,sport) : await publicPool();
      if (data.error) return reply(data,404);
      if (salaryKey) await storePool(cache,salaryKey,data,liveRefreshSeconds(data.lockAt));
    }
    const projections = await projectionsRequest;
    if (scheduleRequest) {
      const events = await scheduleRequest;
      const scheduled = attachSlateGames(data,events,Date.now(),sport);
      if (sport === "NFL" && scheduled === data) {
        const nextDays = await Promise.all([1,2,3].map(day =>
          readSchedule(sport,easternDay(data.lockAt+day*86400000)).catch(() => [])));
        data = attachSlateGames(data,events.concat(...nextDays),Date.now(),sport);
      } else {
        data = scheduled;
      }
    }
    if (projections) data = addNBAProjections(data,projections,Date.now());
    if (data.lockAt <= Date.now()) return reply({error:"The salary slate has already locked."},404);
    if (isLiveNBA && mainCandidates.includes(slate) &&
        mainCandidates.filter(item => easternDay(Date.parse(item.starts_at)) === data.date).length === 1 &&
        data.players.every(player => Number.isFinite(player.gameStart) && player.gameStart >= data.lockAt &&
          /^\d+-\d+$/.test(player.id)) &&
        new Set(data.players.map(player => player.id.split("-")[0])).size === 1) {
      const snapshot = {...data,slateId:data.players[0].id.split("-")[0],providerSlateId:String(slate.id),
        cachedAt:new Date().toISOString()};
      await storePool(cache,cacheKey("saved-main/"+data.date),snapshot,86400);
    }
    await storePool(cache,key,data,isLiveNBA || sport==="CFB" ? 120 : liveRefreshSeconds(data.lockAt));
    return reply(data);
  } catch (error) {
    if(cacheOnly)return reply({cacheOnly:true,status:"unavailable",error:"Salary cache could not be read."},503);
    const message = configured && /^The FanDuel salary/.test(error.message) ? error.message :
      "Automatic slate loading is temporarily unavailable. You can still import a FanDuel CSV.";
    return reply({error:message},502);
  }
}
