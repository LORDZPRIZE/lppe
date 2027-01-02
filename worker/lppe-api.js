import {loadOfficialNBAReport,shouldReadOfficialNBAReport} from "./nba-official-report.js";
import {officialReportBridgeReader} from "./nba-report-bridge.js";
import {replayCachedFinals} from "./nhl-recovery.js";
import {entryPool} from "./sport-views.js";
import {paperReport} from "./paper-test.js";
import {paperPage} from "./paper-page.js";
import {explorationPlan} from "./propline-markets.js";
import {healthPage} from "./data-health-page.js";
import {dataHealth,fullFailureStage,fullFailureKind,classifyScanError} from "./data-health.js";
import {historicalCoverage} from "./historical-prop-study.js";
import {firstPublications} from "./prop-performance.js";
import {planRotations,reconcileRotations} from "./rotation-history.js";
import {diagnose} from "./board-review.js";
import {combinedFeed,collectFreeBoard,recheckLateSupplementalNBA} from "./free-board.js";
import {archivedNBAProjections,captureNBAPrelock,validArchiveDate} from "./nba-prelock.js";
import {handleAvailabilityRequest,syncPlayerAvailability,PROPLINE_SPORTS} from "./player-availability.js";
import {captureOffers,mergePropHistory,updateScorecard,market as nbaPropMarket,team as nbaTeamCode} from "./prop-evidence.js";
import {refreshBenchmark,refreshDFS,BENCHMARK_SPORTS,SPORTS} from "./dfs-intelligence.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";
import {publishPicks,refreshPropResearchFeed} from "./prop-research-feed.js";
// LPPE Cloudflare Worker — deploy this separately to lppe-api after configuring secrets.
// THE_ODDS_API_KEY: Cloudflare Worker secret (never store a key in GitHub).
// The Odds API: https://the-odds-api.com/sports/nba-odds.html
const ORIGIN = "https://lppe.pages.dev";
// The provider bills up to ten selected bookmakers as one region.
const NBA_BOOKMAKERS = [
  "draftkings","fanduel","betmgm","betrivers","betonlineag","bovada",
  "hardrockbet","espnbet","ballybet","betparx"
];
const EVENTS_PER_ODDS_REFRESH = 4;
const MARKETS_PER_EVENT = 4;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type":"application/json; charset=utf-8",
    "Access-Control-Allow-Origin":ORIGIN,
    "Cache-Control":"no-store" }
});
const cacheHeaders = {"Accept":"application/json"};
const marketNames = {
  player_points:"Points", player_rebounds:"Rebounds",
  player_assists:"Assists", player_threes:"Three-pointers",
  player_points_rebounds_assists:"Points + Rebounds + Assists",
  player_points_rebounds:"Points + Rebounds", player_points_assists:"Points + Assists",
  player_rebounds_assists:"Rebounds + Assists"
};
const oddsMarketKeys = Object.keys(marketNames);
const oddsMarketByName = new Map(oddsMarketKeys.map(key=>[marketNames[key].toLowerCase(),key]));
const oddsMarketForOffer = line => oddsMarketByName.get(nbaPropMarket(line.market));

function boardOffersForOdds(board,now) {
  return (board?.lines ?? []).filter(line => {
    const age = now-Date.parse(line.observedAt);
    return Date.parse(line.eventStart)>now && age>=0 && age<30*60000 &&
      line.line%1===.5 && line.period.toLowerCase()==="full game" && oddsMarketForOffer(line);
  });
}

export function nbaOddsPlan(events,offers,now) {
  return events.filter(event => typeof event?.id === "string" && Date.parse(event.commence_time)>now)
    .map(event => {
      const teams = [event.home_team,event.away_team].map(nbaTeamCode);
      const byMarket = new Map();
      for (const offer of offers) {
        const team = nbaTeamCode(offer.team), opponent = nbaTeamCode(offer.opponent);
        if (!team || !opponent || team===opponent || !teams.includes(team) || !teams.includes(opponent) ||
            Math.abs(Date.parse(offer.eventStart)-Date.parse(event.commence_time))>15*60000) continue;
        const key = oddsMarketForOffer(offer);
        const weight = offer.sides.some(side=>side.tier==="standard") ? 2 : 1;
        byMarket.set(key,(byMarket.get(key) ?? 0)+weight);
      }
      const markets = [...oddsMarketKeys].sort((a,b)=>(byMarket.get(b) ?? 0)-(byMarket.get(a) ?? 0))
        .slice(0,MARKETS_PER_EVENT);
      return {event,matched:byMarket.size>0,markets};
    }).sort((a,b)=>Number(b.matched)-Number(a.matched) ||
      Date.parse(a.event.commence_time)-Date.parse(b.event.commence_time)).slice(0,EVENTS_PER_ODDS_REFRESH);
}

async function getJson(url) {
  const response = await fetch(url, {headers:cacheHeaders,signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error("Provider HTTP " + response.status);
  return response.json();
}

async function sportsbookLines(env,offers,now) {
  if (!env.THE_ODDS_API_KEY) return {connected:false,source:"the_odds_api",lines:[],
    message:"THE_ODDS_API_KEY has not been configured."};
  const key = encodeURIComponent(env.THE_ODDS_API_KEY);
  const base = "https://api.the-odds-api.com/v4/sports/basketball_nba";
  const events = await getJson(base + "/events?apiKey=" + key);
  if (!Array.isArray(events)) throw new Error("Invalid events payload");
  const lines = [];
  const plan = nbaOddsPlan(events,offers,now);
  const results = await Promise.allSettled(plan.map(({event,markets})=>{
    const u = base + "/events/" + encodeURIComponent(event.id) + "/odds?bookmakers=" + NBA_BOOKMAKERS.join(",") +
      "&markets=" + markets.join(",") + "&oddsFormat=american&apiKey=" + key;
    return getJson(u);
  }));
  if (results.length && results.every(result=>result.status==="rejected")) throw results[0].reason;
  for (const [index,result] of results.entries()) {
    if (result.status==="rejected") continue;
    const {event,markets} = plan[index];
    for (const book of result.value.bookmakers || []) {
      if (!NBA_BOOKMAKERS.includes(book.key)) continue;
      for (const market of book.markets || []) {
        if (!markets.includes(market.key)) continue;
        for (const outcome of market.outcomes || []) {
          if (!["Over","Under"].includes(outcome.name) ||
              typeof outcome.description !== "string" ||
              !Number.isFinite(outcome.point) || !Number.isFinite(outcome.price)) continue;
          lines.push({player:outcome.description,market:marketNames[market.key],
            line:outcome.point,side:outcome.name === "Over" ? "MORE" : "LESS",
            americanOdds:outcome.price,bookmaker:book.title || book.key,bookmakerKey:book.key,
            source:"sportsbook",eventId:event.id,homeTeam:event.home_team,awayTeam:event.away_team,
            eventStart:event.commence_time || null,
            updatedAt:market.last_update || book.last_update || null});
        }
      }
    }
  }
  return {connected:true,source:"the_odds_api",count:lines.length,lines,
    message:"Sportsbook odds only. No independent projections or model probabilities."};
}

const oddsArchiveKey = "prop-evidence/odds-v2";
const oddsRefreshAgeMs = 15*60000;
async function cachedSportsbookLines(env,now=Date.now()) {
  const cached = await env.PRIZEPICKS_BOARD?.get(oddsArchiveKey,"json");
  const age = now-cached?.observedAt;
  return cached?.connected && Array.isArray(cached.lines) && age>=0 && age<30*60000 ? cached : null;
}

async function reusableSportsbookLines(env,board) {
  const now = Date.now();
  const cached = await env.PRIZEPICKS_BOARD?.get(oddsArchiveKey,"json");
  if (cached?.connected && Array.isArray(cached.lines) &&
      cached.observedAt <= now && now-cached.observedAt < oddsRefreshAgeMs) return cached;
  const current = board ?? await env.PRIZEPICKS_BOARD?.get("board","json");
  const result = await sportsbookLines(env,boardOffersForOdds(current,now),now);
  if (result.connected) result.observedAt=now;
  if (result.connected && env.PRIZEPICKS_BOARD) {
    try {await env.PRIZEPICKS_BOARD.put(oddsArchiveKey,JSON.stringify(result),{expirationTtl:3600});} catch {}
  }
  return result;
}

async function archiveBoardEvidence(env,board,scheduledAt,options) {
  const nbaLines=board.lines.filter(row=>row.league==="NBA");
  if (!nbaLines.length) return {...board,evidence:[]};
  try {
    const nbaBoard={...board,lines:nbaLines};
    const rows=await captureOffers(env.PRIZEPICKS_BOARD,nbaBoard,scheduledAt,()=>loadPropContext(env,nbaBoard,options));
    // Expose only the canonical sports identities needed to reconcile a local
    // paper card against published final results. Do not include player history.
    return {...board,evidence:rows.map(({id,line,observedAt,eventId,playerId,stat,start,decisions,forecasts})=>
      ({id,line,observedAt,eventId,playerId,stat,start,decisions,marketScore:forecasts?.market ? {more:forecasts.market.more,less:forecasts.market.less}:undefined}))};
  } catch {
    console.log("PrizePicks evidence archive unavailable");
    return board;
  }
}

async function nbaEvidence(path,origin) {
  const response = await fetch(origin+"/api/nba/model?"+path,{signal:AbortSignal.timeout(24000)});
  if (!response.ok) throw new Error("NBA evidence unavailable");
  return response.json();
}

async function loadPropContext(env,board,{cachedQuotesOnly=false,rotate=false}={}) {
  const now=Date.now();
  const upcoming=board.lines.filter(row=>Date.parse(row.eventStart)>now &&
    now-Date.parse(row.observedAt)>=0 && now-Date.parse(row.observedAt)<30*60000);
  if (!upcoming.length) return {};
  const origin=env.LPPE_EVIDENCE_ORIGIN ?? ORIGIN;
  const matchups = new Map();
  for (const offer of upcoming) {
    const key = pregameMatchup([offer.team,offer.opponent])?.replace("/","-");
    const start = Date.parse(offer.eventStart);
    if (/^[A-Z]{2,3}-[A-Z]{2,3}$/.test(key ?? "")) matchups.set(key,Math.min(start,matchups.get(key) ?? Infinity));
  }
  if(rotate) for(const [pair,start] of matchups) {
    if(pacificDay.format(start)!==pacificDay.format(now)) matchups.delete(pair);
  }
  const plan=rotate && env.PRIZEPICKS_BOARD ?
    await planRotations(env.PRIZEPICKS_BOARD,matchups,now):null;
  const focused = plan?.focused??[...matchups].sort((a,b)=>a[1]-b[1] || a[0].localeCompare(b[0])).slice(0,4);
  let officialReportDiagnostic={status:"not_requested",attempts:[]};
  const officialReportPromise=shouldReadOfficialNBAReport(upcoming,now,rotate)?
    loadOfficialNBAReport(now,{relayOrigin:origin,readBridge:officialReportBridgeReader(env),onDiagnostic:result=>{officialReportDiagnostic=result;}}):Promise.resolve(null);
  const requests=["part=0","part=1","availability=1","starters=1"].map(path=>nbaEvidence(path,origin));
  if (cachedQuotesOnly) requests.push(cachedSportsbookLines(env,now));
  else requests.push(boardOffersForOdds(board,now).length ? reusableSportsbookLines(env,board) : Promise.resolve({lines:[]}));
  for (const [matchup] of focused) requests.push(nbaEvidence("matchup="+matchup,origin));
  const [first,second,availability,starters,sportsbook,...targeted]=(await Promise.allSettled(requests)).map(result=>result.value);
  const parts=[first,second,...targeted].filter(data=>Array.isArray(data?.schedule) && Array.isArray(data?.players));
  const schedule=[...new Map(parts.flatMap(data=>data.schedule).filter(row=>row.id)
    .map(row=>[row.id,row])).values()];
  if(plan) parts.push(...await reconcileRotations(env.PRIZEPICKS_BOARD,plan,targeted,schedule,now));
  const players=mergePropHistory(parts);
  const profiles=[...new Map(parts.flatMap(p=>p.profiles??[]).map(g=>[g.club+g.date,g])).values()];
  return {schedule,players,profiles,officialReport:await officialReportPromise,officialReportDiagnostic,defenses:first?.defenses??second?.defenses,availability,gameReports:starters?.reports,starters:starters?.teams,summaryCoverage:starters?.summaryCoverage,quotes:sportsbook?.lines};
}

const latePropEvidenceCron = "10,25,40,55 * * * *";
const latePropEvidenceKey = scheduledAt => "boardLateEvidence/"+scheduledAt;

async function recheckLatePropEvidence(env,scheduledTime,now=Date.now()) {
  const kv = env.PRIZEPICKS_BOARD;
  if (!kv) return;
  const {value:board,metadata} = await kv.getWithMetadata("board","json");
  if (!metadata?.scheduledAt || !Array.isArray(board?.lines)) return;
  const lines = board.lines.filter(offer => {
    const timeToStart = Date.parse(offer.eventStart)-now;
    const age = now-Date.parse(offer.observedAt);
    return offer.league==="NBA" && timeToStart>0 && timeToStart<=10*60000 && age>=0 && age<30*60000;
  });
  if (!lines.length) return;
  const key = latePropEvidenceKey(metadata.scheduledAt);
  const checkedAt = new Date(scheduledTime).toISOString();
  const prior = await kv.get(key,"json");
  if (prior?.checkedAt>=checkedAt) return;
  const rows = await captureOffers(kv,{...board,lines},checkedAt,
    () => loadPropContext(env,{...board,lines},{cachedQuotesOnly:true}),now);
  const byOffer = new Map((prior?.rows ?? []).map(row=>[row.id,row]));
  for (const {id,line,observedAt,eventId,playerId,stat,start,decisions} of rows) {
    byOffer.set(id,{id,line,observedAt,eventId,playerId,stat,start,decisions});
  }
  await kv.put(key,JSON.stringify({checkedAt,rows:[...byOffer.values()]}),{expirationTtl:3600});
}

function providerRetryAt(response,code,now) {
  const reset = response.headers.get("X-Quota-Reset");
  const retry = response.headers.get("Retry-After");
  const retryAt = retry && /^\d+$/.test(retry) ? now + Number(retry)*1000 : Date.parse(retry);
  if (code === "MONTHLY_QUOTA_EXCEEDED") {
    const date = new Date(now);
    const monthEnd = Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);
    const resetAt = reset && /^\d+$/.test(reset) ?
      Number(reset) * (reset.length < 13 ? 1000 : 1) : Date.parse(reset);
    return resetAt > now ? resetAt : monthEnd;
  }
  return retryAt > now ? retryAt : now + 300000;
}

function normalizePrizePicksOffer(offer) {
  const league = prizePicksLeague(offer?.league);
  if (!league || offer.is_demo === true ||
      typeof offer.id !== "string" || !offer.id.trim() || !Number.isFinite(offer.line)) return null;
  const compact = typeof offer.player === "string";
  if ((compact && offer.source && offer.source !== "prizepicks") ||
      (!compact && (offer.source !== "prizepicks" || offer.is_demo !== false)) ||
      (offer.status ?? (compact ? "active" : null)) !== "active") return null;
  const player = compact ? offer.player : offer.player?.name;
  const market = compact ? offer.stat : offer.market?.stat;
  const period = compact ? offer.period : offer.market?.period;
  const eventStart = compact ? offer.starts_at : offer.event?.starts_at;
  if (![player,market,period].every(value => typeof value === "string" && value.trim())) return null;

  // The compact API places one tier on the offer and returns available side names.
  const selections = compact ? (Array.isArray(offer.sides) ? offer.sides : []).map(side => ({
    side,tier:offer.tier,available:true
  })) : offer.selections;
  const sides = [];
  for (const selection of Array.isArray(selections) ? selections : []) {
    if (selection?.available !== true || !["more","less"].includes(selection.side)) continue;
    const tier = typeof selection.tier === "string" ? selection.tier.trim().toLowerCase() : "";
    if (!sides.some(item => item.side === selection.side && item.tier === tier)) {
      sides.push({side:selection.side,tier});
    }
  }
  if (!sides.length) return null;

  const team = compact ? offer.team : offer.player?.team;
  const opponent = compact ? offer.opponent : offer.event?.opponent;
  const openingLine = compact ? offer.opening_line : offer.line_context?.opening_line;
  return {id:offer.id,league,player:player.trim(),market:market.trim(),period:period.trim(),line:offer.line,sides,
    team:typeof team === "string" ? team : null,
    opponent:typeof opponent === "string" ? opponent : null,
    openingLine:Number.isFinite(openingLine) ? openingLine : null,
    eventStart:typeof eventStart === "string" ? eventStart : null,
    // Row freshness must come from the provider's confirmation for this offer.
    observedAt:typeof offer.observed_at === "string" ? offer.observed_at : null};
}

// Compact requests are billed per 100 rows requested. Do not paginate or raise this limit.
// Omitting the league filter uses the all-leagues board. The combined supported
// league string exceeds the provider's query length limit; normalize locally.
const prizePicksRequestUrl = "https://prizepicksapi.com/api/v1/projections?status=active&view=compact&limit=100";

async function refreshPrizePicksBoard(env,saved,{requestUrl,scope}) {
  const source = "prizepicksapi.com";
  function limited(details,saved) {
    if (saved?.board?.lines.length) return json({...saved.board,savedBoard:true,...details});
    return json({error:"PrizePicks provider limit reached",...details},429);
  }
  try {
    const cooldown = await env.PRIZEPICKS_BOARD.get("cooldown", "json");
    if (cooldown && Date.parse(cooldown.retryAt) > Date.now()) return limited(cooldown,saved);
    const headers = {Authorization: `Bearer ${env.PRIZEPICKS_API_KEY}`, Accept:"application/json",
      "X-User-Request":"Load supported PrizePicks league lines for LPPE"};
    if (saved?.etag) headers["If-None-Match"] = saved.etag;
    const response = await fetch(requestUrl,{headers,signal:AbortSignal.timeout(20000)});
    if (response.status === 304 && saved?.board) {
      return new Response(null,{status:304});
    }
    if (response.status === 429) {
      const error = await response.json().catch(() => null);
      const providerCode = ["MONTHLY_QUOTA_EXCEEDED","RATE_LIMIT_EXCEEDED"].includes(error?.error?.code)
        ? error.error.code : "PROVIDER_LIMIT";
      const now = Date.now();
      const next = providerRetryAt(response,providerCode,now);
      const details = {providerCode,retryAt:new Date(next).toISOString()};
      await env.PRIZEPICKS_BOARD.put("cooldown",JSON.stringify(details));
      return limited(details,saved);
    }
    if (!response.ok) {
      // Never persist or publish the provider's raw error message or request details.
      const error = response.status === 400 ? await response.json().catch(() => null) : null;
      const invalidQuery = error?.error?.code === "invalid_query";
      return json({error:invalidQuery ? "Provider rejected the board request" : "PrizePicks provider unavailable",
        providerStatus:response.status,...(invalidQuery ? {providerCode:"INVALID_QUERY"} : {})},502);
    }
    const data = await response.json();
    if (data.meta?.mode !== "live" || data.meta.is_demo === true || data.meta.source_status === "demo" || !Array.isArray(data.data)) {
      return json({error:"PrizePicks provider returned an unexpected response"},502);
    }
    const offers = data.data;
    const observedAt = typeof data.meta.observed_at === "string" ? data.meta.observed_at : null;
    const sourceStatus = data.meta.source_status;
    if (["stale","failed","not_configured"].includes(sourceStatus)) {
      return json({error:"PrizePicks provider has no current board",sourceStatus},502);
    }
    const lines = [];
    const offerIds = new Set();
    for (const offer of offers) {
      const prop = normalizePrizePicksOffer(offer);
      if (!prop || (scope==="nba" && prop.league!=="NBA") || offerIds.has(prop.id)) continue;
      offerIds.add(prop.id);
      lines.push(prop);
    }
    const partial = Boolean(data.meta.next_cursor) || sourceStatus === "partial";
    const board = {connected:true,source,lines,partial,observedAt,pages:1,scope,
      scanStatus:data.meta.next_cursor ? "page_limit" : partial ? "partial" : "complete"};
    if (offers.length && !lines.length) {
      return json({error:"PrizePicks provider returned no usable live rows"},502);
    }
    const remaining = response.headers.get("X-Credits-Remaining") ?? response.headers.get("X-RateLimit-Remaining");
    if (remaining !== null && /^\d+$/.test(remaining) && Number.isSafeInteger(Number(remaining))) {
      board.quotaRemaining = Number(remaining);
      board.quotaUnit = response.headers.has("X-Credits-Remaining") ? "credits" : "requests";
    }
    const result = json(board);
    const etag = response.headers.get("ETag");
    if (etag) result.headers.set("ETag",etag);
    return result;
  } catch {
    return json({error:"PrizePicks feed unavailable"},502);
  }
}

const pregameInterval = 15*60000;
const pregameDailyLimit = 3;
const manualRecoveryWindow = 90*60000;
const easternDate = new Intl.DateTimeFormat("en-US",{
  timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"
});

function easternDateKey(time) {
  const date = Object.fromEntries(easternDate.formatToParts(time).map(part => [part.type,part.value]));
  return date.year + date.month + date.day;
}

const pacificDay = new Intl.DateTimeFormat("en-CA",{
  timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"
});
const pacificClock = new Intl.DateTimeFormat("en-GB",{
  timeZone:"America/Los_Angeles",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});
const pregameCoverageMs = 25*60000;
const pregameMatchStartToleranceMs = 5*60000;

function pregameMatchup(teams) {
  const codes=teams.map(nbaTeamCode);
  return codes.length===2 && codes.every(Boolean) && codes[0]!==codes[1] ? codes.sort().join("/") : null;
}

function isEligibleNBAEvent(event) {
  return [2,3].includes(event?.season?.type) &&
    !["STATUS_CANCELED","STATUS_POSTPONED"].includes(event.status?.type?.name);
}

export function scheduledBoardDue(events,time,previousBoard) {
  if (!["08:45","14:00"].includes(pacificClock.format(time)) || hasFreshUpcomingLines(previousBoard,time)) return false;
  const day = pacificDay.format(time);
  return events.some(event => {
    const start = Date.parse(event?.date);
    return event?.id && isEligibleNBAEvent(event) && start > time && pacificDay.format(start) === day;
  });
}

export function pregameWindows(events,time,availableAt,previousBoard) {
  const dayStart = Math.floor(time/86400000)*86400000;
  const covered=new Map();
  for (const row of previousBoard?.lines ?? []) {
    if (row.league!=="NBA" || !row.sides?.length) continue;
    const matchup=pregameMatchup([row.team,row.opponent]);
    const observed=Date.parse(row.observedAt),start=Date.parse(row.eventStart);
    if (!matchup || !(observed<=time && start>time)) continue;
    if (!covered.has(matchup)) covered.set(matchup,[]);
    covered.get(matchup).push({observed,start});
  }
  const scheduled=[...new Map(events.filter(event => event?.id && isEligibleNBAEvent(event))
    .map(event => [event.id,event])).values()];
  // A snapshot timestamp alone does not establish that the previous provider
  // page had any playable NBA lines for this specific game.
  const starts=scheduled.flatMap(event=>{
    const start=Date.parse(event.date);
    if (!(start>time)) return [];
    const matchup=pregameMatchup((event.competitions?.[0]?.competitors ?? []).map(item=>item.team?.abbreviation));
    const alreadyCovered=covered.get(matchup)?.some(row=>Math.abs(row.start-start)<=pregameMatchStartToleranceMs &&
      start>row.observed && start-row.observed<=pregameCoverageMs);
    return alreadyCovered ? [] : [start];
  });
  const firstAvailableSlot = Math.max(Math.ceil(time/pregameInterval)*pregameInterval,
    availableAt ? Math.ceil(availableAt/pregameInterval)*pregameInterval : 0);
  const windows = [...new Set(starts.map(start => {
    const slot = Math.max(firstAvailableSlot,Math.floor((start-10*60000)/pregameInterval)*pregameInterval);
    return slot < start ? slot : null;
  }))].filter(slot => slot !== null && slot >= dayStart && slot < dayStart+86400000);
  const remaining = [...starts];
  const selected = [];
  while (selected.length < pregameDailyLimit && windows.length) {
    const coverage = slot => remaining.filter(start => start > slot && start-slot <= pregameCoverageMs).length;
    windows.sort((a,b) => coverage(b)-coverage(a) || a-b);
    const slot = windows.shift();
    if (!coverage(slot)) break;
    selected.push(slot);
    for (let index = remaining.length-1; index >= 0; index--) {
      if (remaining[index] > slot && remaining[index]-slot <= pregameCoverageMs) remaining.splice(index,1);
    }
  }
  return selected;
}

function fixedSnapshotTime(time) {
  const date = new Date(time);
  return date.getUTCMinutes() === 0 && [2,18,23].includes(date.getUTCHours());
}

async function shouldRefreshPregame(time,availableAt,recoveryTime,previousBoard) {
  const scheduleUrl = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=";
  const dayStart = Math.floor(time/86400000)*86400000;
  const dates = [...new Set([easternDateKey(dayStart),easternDateKey(dayStart+86399999)])];
  try {
    const results = await Promise.allSettled(dates.map(async date => {
      const response = await fetch(scheduleUrl+date,{signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error("ESPN schedule unavailable");
      const board = await response.json();
      if (!Array.isArray(board.events)) throw new Error("Unexpected ESPN schedule");
      return board.events;
    }));
    const available = results.filter(result=>result.status==="fulfilled");
    if (!available.length) throw new Error("NBA schedule unavailable");
    const events = available.flatMap(result=>result.value);
    if (recoveryTime !== undefined) {
      const upcoming = events.filter(event => isEligibleNBAEvent(event) && Date.parse(event.date)>recoveryTime);
      const nearTip = upcoming.some(event => Date.parse(event.date)<=recoveryTime+manualRecoveryWindow);
      // Allow a requested same-day snapshot from noon, protecting scheduled attempts.
      const early = !nearTip && pacificClock.format(recoveryTime)>="12:00" &&
        upcoming.some(event => event.id && pacificDay.format(Date.parse(event.date))===pacificDay.format(recoveryTime));
      // Only reserve a pretip attempt here if its window precedes the UTC reset.
      const protectTip = available.length!==dates.length || upcoming.some(event =>
        Date.parse(event.date)-pregameCoverageMs < dayStart+86400000);
      const protectedSlots = early ? Number(pacificClock.format(recoveryTime)<"14:00")+Number(protectTip) : 0;
      return {due:nearTip || early,protectedSlots,afternoon:early};
    }
    const nearTip = pregameWindows(events,time,availableAt,previousBoard).includes(time);
    // Retry a missed afternoon board at the UTC reset, once, with a game still ahead.
    const reset = time===dayStart && !nearTip && !hasFreshUpcomingLines(previousBoard,time) &&
      events.some(event=>event.id && isEligibleNBAEvent(event) && Date.parse(event.date)>time &&
        pacificDay.format(Date.parse(event.date))===pacificDay.format(time));
    const dailySnapshot = !nearTip && scheduledBoardDue(events,time,previousBoard);
    return {due:nearTip || dailySnapshot || reset,afternoon:dailySnapshot || reset,
      protectedSlots:dailySnapshot && pacificClock.format(time)==="08:45" ? 2 : 0,
      partial:available.length !== dates.length};
  } catch {
    // Retain the original snapshots when the schedule cannot be checked.
    return {due:recoveryTime === undefined && fixedSnapshotTime(time),unavailable:true};
  }
}

async function claimPregameRefresh(env,scheduledAt) {
  const budgetKey = "refresh-budget/" + scheduledAt.slice(0,10);
  const slots = await env.PRIZEPICKS_BOARD.get(budgetKey,"json") ?? [];
  if (slots.includes(scheduledAt) || slots.length >= pregameDailyLimit) return false;
  await env.PRIZEPICKS_BOARD.put(budgetKey,JSON.stringify([...slots,scheduledAt]),{expirationTtl:172800});
  return true;
}

async function deliveryFeed(env) {
  return combinedFeed(env,async()=> (await prizePicksLines(env)).json());
}

// Evening checks draw only from the two existing UTC-day recovery allowances.
export const eveningDue=slot=>["19:15","19:45"].includes(pacificClock.format(slot));
const boardSlot=slot=>freeBoardDue(slot)||eveningDue(slot);
export function freeBoardDue(slot) {
  const t=pacificClock.format(slot);
  // Redistribute the same 21 normal Pacific-day scans: early availability,
  // hourly morning updates, then half-hourly afternoon updates.
  return t==="06:15" || (t>="05:45" && t<="11:45" && t.endsWith(":45")) ||
    (t>="12:45" && t<="18:45" && (t.endsWith(":15") || t.endsWith(":45")));
}

export function coverageDue(slot) {
  const t=pacificClock.format(slot);
  return slot%900000===0 && t>="06:00" && t<="20:00" && !boardSlot(slot);
}

// Reserve all injury checks and both recovery scans first. Count scans
// in the provider's UTC day, including Pacific daylight-saving changes.
export function coverageLimit(time) {
  const start=Math.floor(time/86400000)*86400000;
  let full=0;
  for(let i=0;i<96;i++) if(freeBoardDue(start+i*900000)) full++;
  return Math.max(0,1000-576-16*(full+2));
}

export function nextBoardCheck(now,includeCoverage=false) {
  // Calculate the next existing schedule in Pacific time, including DST.
  for(let slot=(Math.floor(now/900000)+1)*900000;slot<=now+86400000;slot+=900000)
    if(boardSlot(slot)||(includeCoverage&&coverageDue(slot))) return new Date(slot).toISOString();
  return null;
}

async function prizePicksLines(env) {
  if (!env.PRIZEPICKS_API_KEY || !env.PRIZEPICKS_BOARD) {
    return json({connected:false,source:"prizepicksapi.com",lines:[]});
  }
  const refreshPolicy = env.PRIZEPICKS_PREGAME_REFRESH === "1" ? "pregame" : "fixed";
  const [{value:stored,metadata},cooldown,lastRefresh,lastSchedule,lastRecovery,evidence] = await Promise.all([
    env.PRIZEPICKS_BOARD.getWithMetadata("board","json"),
    env.PRIZEPICKS_BOARD.get("cooldown","json"),
    env.PRIZEPICKS_BOARD.get("lastRefresh","json"),
    env.PRIZEPICKS_BOARD.get("lastSchedule","json"),
    env.PRIZEPICKS_BOARD.get("lastRecovery","json"),
    env.PRIZEPICKS_BOARD.get("boardEvidence","json")
  ]);
  let board = stored && evidence?.scheduledAt && evidence.scheduledAt===metadata?.scheduledAt ?
    {...stored,evidence:evidence.rows} : stored;
  if (board && metadata?.scheduledAt && hasFreshUpcomingLines(board,Date.now())) {
    const late = await env.PRIZEPICKS_BOARD.get(latePropEvidenceKey(metadata.scheduledAt),"json");
    if (late?.rows?.length) {
      const byOffer = new Map((board.evidence ?? []).map(row=>[row.id,row]));
      for (const row of late.rows) byOffer.set(row.id,row);
      board = {...board,evidence:[...byOffer.values()]};
    }
  }
  const diagnostics = {lastSuccessfulCheckAt:board ? metadata?.scheduledAt ?? null : null,lastRefresh,lastSchedule,lastRecovery,refreshPolicy};
  if (cooldown && Date.parse(cooldown.retryAt) > Date.now()) {
    return board ? json({...board,...cooldown,savedBoard:true,...diagnostics}) :
      json({error:"PrizePicks provider limit reached",...cooldown,...diagnostics},429);
  }
  return json({...board ?? {connected:true,source:"prizepicksapi.com",lines:[],scheduled:true},...diagnostics});
}

function hasFreshUpcomingLines(board,time) {
  return board?.lines?.some(line => {
    const age = time - Date.parse(line.observedAt);
    return line.league === "NBA" && age >= 0 && age < 2*pregameInterval && Date.parse(line.eventStart) > time;
  });
}

function refreshCoordinator(env) {
  return env.PRIZEPICKS_REFRESH.getByName("nba-board");
}

// Keep collection state and the large publication cache in different Durable Objects.
function publicationCoordinator(env) {
  return env.PRIZEPICKS_REFRESH.getByName("board-publication-v1");
}

async function runPrizePicksRefresh(env,scheduledTime,{
  recoveryTime,reserve = scheduledAt => claimPregameRefresh(env,scheduledAt)
} = {}) {
  const scheduledAt = new Date(scheduledTime).toISOString();
  const log = (outcome,details = {}) => console.log(JSON.stringify({
    event:"prizepicks_refresh",scheduledAt,outcome,...details
  }));
  if (!env.PRIZEPICKS_API_KEY || !env.PRIZEPICKS_BOARD) {
    log("missing_configuration",{keyConfigured:Boolean(env.PRIZEPICKS_API_KEY),kvConfigured:Boolean(env.PRIZEPICKS_BOARD)});
    return;
  }
  const record = async (outcome,details = {}) => {
    log(outcome,details);
    await env.PRIZEPICKS_BOARD.put("lastRefresh",JSON.stringify({scheduledAt,outcome,...details}));
  };
  const noteSchedule = async outcome => {
    const manual = recoveryTime !== undefined;
    try { await env.PRIZEPICKS_BOARD.put(manual?"lastRecovery":"lastSchedule",JSON.stringify({
      scheduledAt:manual?new Date(recoveryTime).toISOString():scheduledAt,outcome
    })); }
    catch { log("schedule_status_not_saved"); }
  };
  const publish = async (board,etag,outcome,requestUrl,cachedQuotesOnly) => {
    const {evidence:_prior,...raw}=board;
    // Persist the provider snapshot before any optional enrichment can timeout.
    await env.PRIZEPICKS_BOARD.put("board",JSON.stringify({...raw,evidence:[]}),{
      metadata:{etag,scheduledAt,requestUrl}
    });
    await record(outcome,{lineCount:raw.lines.length,observedAt:raw.observedAt});
    const archived=await archiveBoardEvidence(env,raw,scheduledAt,{cachedQuotesOnly});
    if (archived.evidence?.length) {
      try { await env.PRIZEPICKS_BOARD.put("boardEvidence",JSON.stringify({scheduledAt,rows:archived.evidence})); }
      catch { log("board_evidence_not_saved"); }
    }
  };
  try {
    const cooldown = await env.PRIZEPICKS_BOARD.get("cooldown","json");
    const availableAt = Date.parse(cooldown?.retryAt);
    if (availableAt > (recoveryTime ?? scheduledTime)) return noteSchedule("provider_cooldown");
    const previous = await env.PRIZEPICKS_BOARD.getWithMetadata("board","json");
    if (previous.metadata?.scheduledAt >= scheduledAt) return noteSchedule("already_refreshed");
    const pregame = env.PRIZEPICKS_PREGAME_REFRESH === "1";
    if (recoveryTime !== undefined && (!pregame || hasFreshUpcomingLines(previous.value,recoveryTime))) return;
    const morning = pregame && recoveryTime===undefined && pacificClock.format(scheduledTime)==="08:45";
    const timing = morning ? {due:true,afternoon:true,protectedSlots:1} : pregame ? await shouldRefreshPregame(scheduledTime,availableAt,recoveryTime,previous.value) :
      {due:fixedSnapshotTime(scheduledTime)};
    if (!timing.due) return noteSchedule(timing.unavailable ? "schedule_unavailable" : timing.partial ? "schedule_partial" : "not_due");
    if (pregame) {
      const result=await reserve(scheduledAt,timing.protectedSlots);
      if(result!==true) return noteSchedule(typeof result==="string"?result:"budget_or_duplicate");
    }
    await noteSchedule("attempted");
    // A capped all-sports page can be entirely NFL during an NBA slate.
    // Use the existing morning credit across leagues. Later NBA checks stay scoped.
    const scope = pregame && !morning ? "nba" : "all";
    const requestUrl = scope==="nba" ? prizePicksRequestUrl+"&league=NBA" : prizePicksRequestUrl;
    // Reuse a validator only for a board saved from this exact query.
    const saved = {board:previous.value,etag:(!pregame || hasFreshUpcomingLines(previous.value,Date.now())) &&
      previous.metadata?.requestUrl === requestUrl ? previous.metadata?.etag : null};
    const response = await refreshPrizePicksBoard(env,saved,{requestUrl,scope});
    if (response.status === 304) return await publish(saved.board,saved.etag,"unchanged",requestUrl,timing.afternoon);
    const board = await response.json();
    if (!response.ok) {
      await record("refresh_failed",{status:response.status,reason:board.error,providerStatus:board.providerStatus,
        providerCode:board.providerCode,retryAt:board.retryAt,sourceStatus:board.sourceStatus});
      return;
    }
    if (board.savedBoard) {
      await record("retained_previous_board",{providerCode:board.providerCode,retryAt:board.retryAt});
      return;
    }
    await publish(board,response.headers.get("ETag"),"saved",requestUrl,timing.afternoon);
  } catch {
    await noteSchedule("handler_failed");
    log("scheduled_handler_failed");
    throw new Error("PrizePicks scheduled refresh could not save its result");
  }
}

export class PrizePicksRefresh {
  constructor(ctx,env) {
    this.storage = ctx.storage;
    this.boardCooldown = {resumeAt:0};
    this.env = env;
    this.pending = null;
    this.lastRecoverySlot = null;
    this.feedCache = null;
    this.feedPending = null;
    this.publication = null;
    this.generation = 0;
  }

  invalidateBoard() {
    this.generation++;
    this.feedCache = this.feedPending = this.publication = null;
  }

  async invalidatePublication() {
    this.invalidateBoard();
    // Cache invalidation is best effort; readers also expire within one minute.
    try { await publicationCoordinator(this.env).fetch("https://refresh.internal/invalidate",{method:"POST"}); }
    catch { console.log("Publication invalidation deferred to cache expiry"); }
  }

  async cachedFeed() {
    // A lookup already waiting on KV must also observe invalidation. Join
    // the replacement read, and fail closed if the board keeps changing.
    for(let attempt=0;attempt<3;attempt++){
      const now=Date.now();
      if(this.feedCache?.until>now) return this.feedCache.feed;
      const generation=this.generation;
      let pending=this.feedPending;
      if(!pending){
        this.feedCache=null;
        pending=(async()=>{
          const feed=await deliveryFeed(this.env);
          if(generation===this.generation){
            const observedUntil=Date.parse(feed.checkedAt)+1800000;
            const until=Date.now()+60000;
            this.feedCache={feed,until:feed.status==="current"&&Number.isFinite(observedUntil)?Math.min(until,observedUntil):until};
          }
          return feed;
        })();
        this.feedPending=pending;
      }
      try {
        const feed=await pending;
        if(generation===this.generation)return feed;
      } catch(error) {
        if(generation===this.generation)throw error;
      } finally {
        if(this.feedPending===pending)this.feedPending=null;
      }
    }
    throw new Error("Board changed during read");
  }

  async publishedBoard() {
    const now=Date.now();
    if(this.publication?.until>now) return this.publication.body;
    const generation=this.generation;
    const feed=await this.cachedFeed();
    // The concurrent reader may have finished publication while the feed loaded.
    if(this.publication?.until>Date.now()) return this.publication.body;
    if(generation!==this.generation) return this.publishedBoard();
    const at=Date.now(),data=publishPicks(feed,at);
    data.entryPool=entryPool(feed,at);
    let until=at+60000;
    const expire=time=>{if(Number.isFinite(time)&&time>at&&time<until)until=time;};
    expire(Date.parse(data.checkedAt)+1800000);
    // Every eligible input can affect coverage counts, even if it does
    // not appear in a ranked list. Compact views can expire earlier when
    // a constituent book price ages out before the saved quote clock.
    const groups=[feed.offers,data.picks,data.research,...Object.values(data.topTenByTier),data.entryPool,
      ...data.topTenBySport.map(group=>group.rows),data.confidenceView.rows];
    for(const group of groups)for(const row of group){
      expire(Date.parse(row.eventStart));
      expire(Date.parse(row.observedAt)+1800000);
      expire(row.quoteExpiry);
      expire(row.confirmedUntil);
      expire(row.expiresAt);
    }
    const body=JSON.stringify({...data,servedAt:new Date(at).toISOString(),nextScheduledCheckAt:nextBoardCheck(at),
      nextCoverageCheckAt:this.env.PROPLINE_API_KEY&&!this.env.PROP_RESEARCH_FEED_URL?nextBoardCheck(at,true):undefined});
    this.publication={body,until,retrySlot:feed.retrySlot};
    return body;
  }

  async refreshFreeBoard(env,slot,context,storage,focus=null,progress={}) {
    this.invalidateBoard();
    // Isolate sport-specific provider payloads and indexes from the
    // accumulated cross-sport board, retaining the central slot/quota ledger.
    const collectSport=env.PRIZEPICKS_REFRESH?async input=>{
      const res=await env.PRIZEPICKS_REFRESH.getByName("free-sport-v1/"+input.league).fetch("https://refresh.internal/collect-sport",{
        method:"POST",body:JSON.stringify(input)});
      if(!res.ok) throw Error("Sport collector "+res.status);
      return res.json();
    }:null;
    try {return await collectFreeBoard(env,slot,context,storage,focus,{collectSport,writer:this.boardCooldown,progress});}
    finally {await this.invalidatePublication();}
  }

  async refreshCoverage(slot,now=Date.now()) {
    if(!this.env.PROPLINE_API_KEY||this.env.PROP_RESEARCH_FEED_URL||(!coverageDue(slot)&&!eveningDue(slot))||
       now<slot||now-slot>=600000||now<Number(await this.storage.get("propLineResume")??0)) return;
    const day=new Date(now).toISOString().slice(0,10);
    // One base odds request per extra quarter hour; a separately reserved
    // optional second read can be exchanged for roster or history evidence.
    // Without atomic reservations, fail closed rather than risking a double read.
    if(typeof this.storage.transaction!=="function") return;
    const limit=coverageLimit(now);
    const claim=await this.storage.transaction(async tx=>{
      const prior=await tx.get("coverageReads");
      const count=prior?.day===day?prior.count:0;
      if(prior?.slot>=slot||count>=limit||Number(await tx.get("freeBoardPublishedSlot")??0)>=slot) return false;
      await tx.put("coverageReads",{day,slot,count:count+1});
      return true;
    });
    if(claim) await this.refreshFreeBoard(this.env,slot,(b,opt)=>loadPropContext(this.env,b,opt),this.storage,"coverage");
  }

  // Evening scans and public/quarter-hour recovery share the same existing
  // allowance. Claim it atomically, before any provider work, because
  // multiple requests may interleave at storage awaits.
  async claimBoardRecovery(slot,now,{retry=false}={}) {
    if(typeof this.storage.transaction!=="function")return "blocked";
    const day=new Date(now).toISOString().slice(0,10);
    try {
      return await this.storage.transaction(async tx=>{
        const state=await tx.get("boardRecovery");
        const count=state?.day===day?state.count:0;
        if(!Number.isSafeInteger(count)||count<0 || state?.day>day || state?.day===day&&state.slot>=slot ||
           await tx.get("researchSlot")!==slot ||
           Number(await tx.get("freeBoardPublishedSlot")??0)>slot ||
           retry&&now<Number(await tx.get("propLineResume")??0))return "blocked";
        if(count>=2)return "exhausted";
        await tx.put("boardRecovery",{day,count:count+1,slot});
        return "claimed";
      });
    } catch {return "blocked";} // No extra requests on uncertain storage state.
  }

  async retryFreeBoard(slot,now=Date.now()) {
    if (!Number.isSafeInteger(slot) || !this.env.PROPLINE_API_KEY || this.env.PROP_RESEARCH_FEED_URL ||
        !freeBoardDue(slot) || now-slot<60000 || now-slot>=1800000) return false;
    if(await this.claimBoardRecovery(slot,now,{retry:true})!=="claimed")return false;
    await this.refreshFreeBoard(this.env,slot,(board,options)=>loadPropContext(this.env,board,options),this.storage);
    return true;
  }

  async publishedFreeSlot(slot) {
    if(Number(await this.storage.get("freeBoardPublishedSlot")??0)>=slot) return true;
    // Deployment migration: older releases did not persist a slot marker.
    // An already-saved full OR partial board is sufficient to avoid extra calls.
    try {
      for(const key of ["free-board/v1","free-board/partial-v1"]) {
        const snapshot=await this.env.PRIZEPICKS_BOARD.get(key,"json");
        if(Number(snapshot?.slot)>=slot) return true;
      }
      return false;
    } catch {return true;} // Unknown storage state: fail closed on extra provider use.
  }

  async reserve(scheduledAt,recoveryTime,protectedSlots=0) {
    const day = scheduledAt.slice(0,10);
    const key = "budget";
    const previous = await this.storage.get(key);
    // Start with any attempts already made by the prior release on this UTC day.
    const slots = previous?.day === day ? previous.slots :
      await this.env.PRIZEPICKS_BOARD.get("refresh-budget/"+day,"json") ?? [];
    const time = Date.parse(scheduledAt);
    // A UTC budget includes the prior Pacific evening. Keep one slot until 2 pm.
    const endOfDay = Math.floor(time/86400000)*86400000+86399999;
    const beforeAfternoon = pacificDay.format(time)!==pacificDay.format(endOfDay) ||
      pacificClock.format(time)<"14:00";
    if(beforeAfternoon) protectedSlots=Math.max(1,protectedSlots);
    if(recoveryTime!==undefined) {
      if(slots.length>=pregameDailyLimit) return "daily_limit";
      if(slots.length>=pregameDailyLimit-protectedSlots) return "reserved";
      if(slots.some(slot=>time-Date.parse(slot)<2*pregameInterval)) return "recent_attempt";
    }
    if (previous?.day > day || slots.includes(scheduledAt) || slots.length >= pregameDailyLimit-protectedSlots ||
        (recoveryTime !== undefined && slots.some(slot => time-Date.parse(slot) < 2*pregameInterval))) return false;
    await this.storage.put(key,{day,slots:[...slots,scheduledAt]});
    return true;
  }

  async fetch(request) {
    const url=new URL(request.url);
    if(url.pathname==="/invalidate" && request.method==="POST") {
      this.invalidateBoard();
      return new Response(null,{status:204});
    }
    if(url.pathname==="/published") {
      // Public reads perform no live sports-provider request. Serialize once
      // inside the coordinator rather than rebuilding a large board per poll.
      try {
        const body=await this.publishedBoard();
        const headers={"Content-Type":"application/json"};
        if(Number.isFinite(this.publication?.retrySlot)) headers["X-LPPE-Retry-Slot"]=String(this.publication.retrySlot);
        return new Response(body,{headers});
      }
      catch {return json(publishPicks({status:"unavailable"}),503);}
    }
    if(url.pathname==="/lookup") {
      try {
        const feed=await this.cachedFeed();
        return json({status:feed.status,rows:diagnose(feed,url.searchParams.get("player")??"",Date.now())});
      } catch {return json({status:"unavailable",rows:[]},503);}
    }
    if(url.pathname==="/collect-sport" && request.method==="POST") {
      const {league,slot,resumeAt,headroom,oddsOnly,rosterRefresh,dateScopedRoster}=await request.json();
      if(!this.env.PROPLINE_API_KEY||!Number.isFinite(slot)||!["nfl","cfb","nba","wnba","ncaam","ncaaw","mlb","nhl","esports"].includes(league))
        return new Response(null,{status:400});
      // All entitlement and retry decisions remain with the writer. The
      // shard inherits its cooldown; it never schedules an independent poll.
      const local=new Map([["propLineResume",Number(resumeAt)||0]]);
      local.put=local.set;
      const result=await collectFreeBoard(this.env,slot,(b,opt)=>loadPropContext(this.env,b,opt),local,null,
        {only:league,initialHeadroom:headroom===true,oddsOnly:oddsOnly===true,rosterRefresh:rosterRefresh===true,dateScopedRoster:dateScopedRoster===true});
      return json(result);
    }
    if (url.pathname==="/retry-free-board") {
      await this.retryFreeBoard(Number(await request.text()));
      return new Response(null,{status:204});
    }
    if (new URL(request.url).pathname==="/close-review") {
      const slot=Number(await request.text());
      const now=Date.now(),previous=slot-900000;
      try {
        if(this.env.PROPLINE_API_KEY && !this.env.PROP_RESEARCH_FEED_URL &&
           now>=slot && now-slot<600000 && await this.storage.get("researchSlot")===previous) {
          const plan=await this.storage.get("closeReview");
          const published=await this.publishedFreeSlot(previous);
          if(plan?.slot===slot && plan.sport && published) {
            await this.storage.put("closeReview",{slot,sport:null});
            await this.refreshFreeBoard(this.env,slot,(b,opt)=>loadPropContext(this.env,b,opt),this.storage,plan.sport);
          } else if(!published && new Date(previous).getUTCDate()===new Date(slot).getUTCDate()) {
            // Recover a failed full scan on an existing quarter-hour invocation.
            // Do not add a cron, cross the UTC budget boundary, or use a paid feed.
            console.log("Recovering unpublished free-board slot",new Date(previous).toISOString());
            await this.retryFreeBoard(previous,now);
          }
        }
      } catch {console.log("Late review or full-board recovery unavailable");}
      // A failed optional scan must not cancel the independently reserved slot.
      if(coverageDue(slot)) await this.refreshCoverage(slot,now);
      return new Response(null,{status:204});
    }
    if (new URL(request.url).pathname==="/research") {
      const slot=Number(await request.text());
      if (!Number.isFinite(slot) || slot<=Number(await this.storage.get("researchSlot")??0))
        return new Response(null,{status:204});
      await this.storage.put("researchSlot",slot);
      if (!this.env.PROP_RESEARCH_FEED_URL) {
        if(this.env.PROPLINE_API_KEY && eveningDue(slot)) {
          const now=Date.now();
          if(now<slot||now-slot>=900000)return new Response(null,{status:204});
          const claim=await this.claimBoardRecovery(slot,now);
          if(claim!=="claimed") {
            if(claim==="exhausted")await this.refreshCoverage(slot,now);
            return new Response(null,{status:204});
          }
        }
        if(this.env.PROPLINE_API_KEY && boardSlot(slot)){
          const progress={stage:"coordinator"};
          try {await this.refreshFreeBoard(this.env,slot,(board,options)=>loadPropContext(this.env,board,options),this.storage,null,progress);}
          catch(error) {progress.failed=true;progress.kind=classifyScanError(error);}
          if(progress.failed)return new Response(null,{status:503,headers:{"X-LPPE-Stage":progress.stage,"X-LPPE-Kind":fullFailureKind(progress.kind)}});
        }
        return new Response(null,{status:204});
      }
      const retryAt=await this.storage.get("researchRetryAt");
      if (retryAt>Date.now()) return new Response(null,{status:204});
      const resume=await refreshPropResearchFeed(this.env);
      await this.invalidatePublication();
      if (resume) await this.storage.put("researchRetryAt",resume);
      return new Response(null,{status:204});
    }
    const isRecovery = new URL(request.url).pathname === "/recover";
    const now = Date.now();
    const slot = isRecovery ? Math.floor(now/pregameInterval)*pregameInterval : Number(await request.text());
    if (!isRecovery && this.pending) await this.pending.catch(() => {});
    if (this.pending || (isRecovery && this.lastRecoverySlot === slot)) return new Response(null,{status:202});
    if (isRecovery) this.lastRecoverySlot = slot;
    const recoveryTime = isRecovery ? now : undefined;
    this.pending = runPrizePicksRefresh(this.env,slot,{
      recoveryTime,reserve: (scheduledAt,protectedSlots) => this.reserve(scheduledAt,recoveryTime,protectedSlots)
    });
    try {
      await this.pending;
      return new Response(null,{status:204});
    } finally {
      this.pending = null;
      await this.invalidatePublication();
    }
  }
}

// Reserve free capacity for lineups, raw stats and esports. Keep 15-minute
// updates 16:00–04:00 UTC and 30-minute updates overnight.
export function injuryDue(time) {
  const d=new Date(time);
  return d.getUTCHours()>=16 || d.getUTCHours()<4 || d.getUTCMinutes()%30===0;
}

export default {
  async scheduled(controller,env,ctx) {
    if (controller.cron===latePropEvidenceCron) {
      // A short catch-up pass after the evening replay, using saved boxes only.
      if(["20:10","21:10"].includes(pacificClock.format(controller.scheduledTime))&&env.PRIZEPICKS_HISTORY_DB&&env.PRIZEPICKS_BOARD){
        try{console.log("All-sport cached catch-up",await replayCachedFinals(env.PRIZEPICKS_HISTORY_DB,env.PRIZEPICKS_BOARD,Date.now()));}
        catch{console.log("All-sport cached catch-up unavailable");}
      }
      // Supplemental board uses the same scheduled late clock, but needs
      // only free ESPN evidence and the public NBA report. No odds refresh.
      const origin=env.LPPE_EVIDENCE_ORIGIN ?? ORIGIN;
      const latePublished=await recheckLateSupplementalNBA(env,async()=>{
        let officialReportDiagnostic;
        const [lineups,availability,officialReport]=await Promise.allSettled([nbaEvidence("starters=1",origin),nbaEvidence("availability=1",origin),loadOfficialNBAReport(Date.now(),{relayOrigin:origin,readBridge:officialReportBridgeReader(env),onDiagnostic:d=>{officialReportDiagnostic=d;}})]);
        // Preserve independent acquisition diagnostics even when one free
        // source fails. The downstream proof still requires every existing gate.
        return {starters:lineups.value?.teams,gameReports:lineups.value?.reports,summaryCoverage:lineups.value?.summaryCoverage,availability:availability.value,officialReport:officialReport.value,
          lineupReadStatus:lineups.status,availabilityReadStatus:availability.status,officialReportDiagnostic};
      }).catch(()=>{console.log("Late supplemental NBA evidence unavailable");return false;});
      if(latePublished&&env.PRIZEPICKS_REFRESH) {
        try {await publicationCoordinator(env).fetch("https://refresh.internal/invalidate",{method:"POST"});}
        catch {console.log("Late confirmation invalidation deferred to cache expiry");}
      }
      await recheckLatePropEvidence(env,controller.scheduledTime);
      return;
    }
    // The free scan must not race this slot's injury poll. Release the
    // scan once KV publication finishes, independently of D1 archival.
    let availabilityReady=Promise.resolve();
    if (ctx && env.AVAILABILITY_DB && injuryDue(controller.scheduledTime)) {
      let release;
      availabilityReady=new Promise(resolve=>{release=resolve;});
      ctx.waitUntil(syncPlayerAvailability(env,controller.scheduledTime,release).finally(release).then(result => {
        if (result.status === "error") { const failures=(result.leagues ?? []).filter(item=>item.status==="error").map(item=>item.leagueKey+": "+item.error); console.log("Player availability sync failed: "+(failures.join("; ")||result.error||"source unavailable")); }
      }).catch(() => console.log("NFL availability sync failed")));
    }
    if (ctx && env.PRIZEPICKS_BOARD) {
      ctx.waitUntil(captureNBAPrelock(env.PRIZEPICKS_BOARD,ORIGIN)
        .catch(() => console.log("NBA pre-lock archive capture failed")));
    }
    // Cron events may carry seconds after the nominal boundary. The planner
    // and the shared attempt ledger both use the same 15-minute slot key.
    const propSlot = Math.floor(controller.scheduledTime/pregameInterval)*pregameInterval;
    const scheduledAt = new Date(propSlot).toISOString();
    const refresh = async () => {
      try {
        if (env.PRIZEPICKS_REFRESH) {
          const response = await refreshCoordinator(env).fetch("https://refresh.internal/scheduled",{
            method:"POST",body:String(propSlot)
          });
          if (!response.ok) throw new Error("PrizePicks coordinator returned "+response.status);
        } else {
          await runPrizePicksRefresh(env,propSlot);
        }
      } catch (error) {
        if (env.PRIZEPICKS_REFRESH && env.PRIZEPICKS_BOARD) {
          try { await env.PRIZEPICKS_BOARD.put("lastSchedule",JSON.stringify({scheduledAt,outcome:"coordinator_failed"})); }
          catch { console.log("PrizePicks coordinator status unavailable"); }
        }
        throw error;
      }
    };
    // Run grading and refresh independently so older results cannot hold up today's data.
    const extras = async () => {
      // Reuse overnight cron ticks outside normal board collection.
      if(["20:00","21:00"].includes(pacificClock.format(propSlot))&&env.PRIZEPICKS_HISTORY_DB&&env.PRIZEPICKS_BOARD){
        try{console.log("All-sport cached grades saved",await replayCachedFinals(env.PRIZEPICKS_HISTORY_DB,env.PRIZEPICKS_BOARD,Date.now()));}
        catch{console.log("Saved finals unavailable");}
      }
      if(env.DFS_ARCHIVE && env.DFS_BENCHMARK_URL) {
        const sport = BENCHMARK_SPORTS[Math.floor(controller.scheduledTime/900000)%BENCHMARK_SPORTS.length];
        try { await refreshBenchmark(env,sport); } catch { console.log("DFS benchmark archive refresh failed"); }
      }
      if(env.DFS_ARCHIVE && (env.DFS_INJURY_URL || env.DFS_RESULTS_URL)) {
        const sport=SPORTS[Math.floor(controller.scheduledTime/900000)%SPORTS.length];
        try { await refreshDFS(env,[sport]); } catch { console.log("DFS archive refresh failed"); }
      }
      if (env.PRIZEPICKS_BOARD && new Date(controller.scheduledTime).getUTCMinutes() === 30) {
        try {await updateScorecard(env.PRIZEPICKS_BOARD,date=>nbaEvidence("results="+date,env.LPPE_EVIDENCE_ORIGIN ?? ORIGIN));}
        catch {console.log("PrizePicks evidence settlement unavailable");}
      }
    };
    // Do not overlap the two large collectors in the same Durable Object.
    // Grading and availability remain independent.
    const nativeRefresh=refresh();
    const research = (async()=>{
      await nativeRefresh.catch(()=>{});
      if (["06:00","06:30","07:00","09:00"].includes(pacificClock.format(propSlot))) {
        try {
        // Cache-only observability; do not obtain extra provider quotes.
        const {picks,topTen,topTenByTier,status,checkedAt,offerCount,later}=env.PRIZEPICKS_REFRESH
          ? await (await publicationCoordinator(env).fetch("https://refresh.internal/published")).json()
          : publishPicks(await deliveryFeed(env));
        console.log("Pacific delivery check",JSON.stringify({at:pacificClock.format(propSlot),
          status,checkedAt,offerCount,later,topTen:topTen.length,goblins:topTenByTier.goblin.length,demons:topTenByTier.demon.length,verified:picks.length}));
        } catch {console.log("Delivery diagnostics unavailable; proceeding with scheduled scan");}
      }
      if(!env.PROP_RESEARCH_FEED_URL && env.PROPLINE_API_KEY && env.PRIZEPICKS_REFRESH)
        await availabilityReady;
      if (!env.PROP_RESEARCH_FEED_URL && env.PROPLINE_API_KEY && env.PRIZEPICKS_REFRESH && (boardSlot(propSlot-900000)||coverageDue(propSlot))) {
        await refreshCoordinator(env).fetch("https://refresh.internal/close-review",{method:"POST",body:String(propSlot)});
        return;
      }
      if (!env.PROP_RESEARCH_FEED_URL && !(env.PROPLINE_API_KEY && env.PRIZEPICKS_REFRESH && boardSlot(propSlot))) return;
      if (env.PRIZEPICKS_REFRESH) {
        // Keep a failure receipt outside the writer isolate. A reset can
        // otherwise erase every diagnostic after the partial checkpoint.
        let stage="coordinator",kind="other";
        try {
          const res=await refreshCoordinator(env).fetch("https://refresh.internal/research",{
            method:"POST",body:String(propSlot)});
          if(res.ok)return;
          stage=fullFailureStage(res.headers.get("X-LPPE-Stage"))??stage;
          kind=fullFailureKind(res.headers.get("X-LPPE-Kind"));
        } catch(error) {kind=classifyScanError(error);}
        if(!env.PROP_RESEARCH_FEED_URL&&boardSlot(propSlot)&&env.PRIZEPICKS_BOARD)
          await env.PRIZEPICKS_BOARD.put("free-board/last-failure-v1",JSON.stringify({slot:scheduledAt,stage,kind}),{expirationTtl:86400});
        console.log("Prop research failure",stage);
      } else await refreshPropResearchFeed(env);
    })()
      .catch(() => console.log("Prop research snapshot could not be saved"));
    await Promise.all([nativeRefresh,extras(),research]);
  },
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, {status:204,
      headers:{"Access-Control-Allow-Origin":ORIGIN,
        "Access-Control-Allow-Methods":"GET, OPTIONS",
        "Access-Control-Allow-Headers":"Content-Type"}});
    if (request.method !== "GET") return json({error:"Method not allowed"},405);
    const path = new URL(request.url).pathname;
    if (path === "/" || path === "/health") return json({
      app:"LPPE",status:"online",version:"0.7",revision:env.LPPE_VERSION?.id ?? null,tag:env.LPPE_VERSION?.tag ?? null,paperHistoryConfigured:Boolean(env.PRIZEPICKS_HISTORY_DB),message:"LPPE API is running"});
    if(path==="/paper-test"||path==="/api/paper-test"){
      try {
        const report=await paperReport(env.PRIZEPICKS_HISTORY_DB,Date.now(),env.PRIZEPICKS_BOARD);
        if(path==="/api/paper-test")return json(report);
        return new Response(paperPage(report,new URL(request.url).searchParams),{headers:{
          "Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
          "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}});
      }catch{return json({error:"Paper archive temporarily unavailable. No score calculated."},503);}
    }
    if (path === "/api/data-health" || path === "/health-dashboard") {
      const report=await dataHealth(env,[...Object.values(PROPLINE_SPORTS),"esports",...explorationPlan]);
      if(path==="/api/data-health")return json(report);
      return new Response(healthPage(report),{headers:{"Content-Type":"text/html; charset=utf-8",
        "Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}});
    }
    if (path.startsWith("/api/availability")) return handleAvailabilityRequest(request,env);
    if (path === "/api/dfs/prelock/nba") {
      if (!env.PRIZEPICKS_BOARD) return json({error:"Projection archive storage unavailable."},503);
      const {searchParams} = new URL(request.url);
      const date = searchParams.get("date");
      if (!validArchiveDate(date)) return json({error:"Choose a valid date (YYYY-MM-DD Eastern)."},400);
      const key = searchParams.get("snapshot");
      const result = await archivedNBAProjections(env.PRIZEPICKS_BOARD,date,key);
      if (!result) return json({error:"Snapshot not found."},404);
      return key === null ? json({date,snapshots:result}) : json(result);
    }
    if (path === "/api/dfs/benchmark") {
      if (!env.DFS_ARCHIVE || !env.DFS_BENCHMARK_URL) return json({
        configured:false,reason:env.DFS_ARCHIVE ? "missing_feed" : "missing_storage",sports:BENCHMARK_SPORTS
      });
      const statuses = await Promise.all(BENCHMARK_SPORTS.map(async sport =>
        await env.DFS_ARCHIVE.get("dfs/benchmark/status/"+sport,"json") ?? {sport,status:"not_checked"}));
      return json({configured:true,statuses});
    }
    if (path === "/api/dfs/status") {
      if(!env.DFS_ARCHIVE) return json({configured:false,reason:"missing_storage",sports:SPORTS});
      const feeds = {injuries:Boolean(env.DFS_INJURY_URL),results:Boolean(env.DFS_RESULTS_URL)};
      const statuses = await Promise.all(SPORTS.flatMap(sport => Object.entries(feeds).map(async ([kind,connected]) => {
        if (!connected) return {sport,kind,status:"not_configured"};
        const saved = await env.DFS_ARCHIVE.get("dfs/status/"+kind+"/"+sport,"json");
        return saved && saved.status !== "not_configured" ? saved : {sport,kind,status:"not_checked"};
      })));
      return json({configured:true,feeds,statuses});
    }
    if (path === "/api/props") return json({sport:"NBA",live:false,
      source:"not_connected",count:0,props:[],
      message:"No independent projections are connected. Do not infer probabilities from odds."});
    if (path === "/api/prizepicks/coverage") {
      // Cache only; never call a provider or trigger refresh from this endpoint.
      const archive=await env.PRIZEPICKS_BOARD?.get("prop-tracker/v1","json");
      return json({source:"scheduled_cache",checks:archive?.coverageLedger??{},historicalCoverage:historicalCoverage([...firstPublications(archive?.rows??[]),...(archive?.topTenRows??[])],Date.now()),historicalWindowDays:30});
    }
    if (path === "/api/prizepicks/evidence") {
      const scorecard=await env.PRIZEPICKS_BOARD?.get("prop-evidence/scorecard","json");
      return json(scorecard ?? {checkedAt:null,windowDays:14,archived:0,ungraded:0,groups:[]});
    }
    if (path === "/api/prizepicks/check") {
      const query=new URL(request.url).searchParams.get("player")??"";
      if(env.PRIZEPICKS_REFRESH) {
        try {
          const res=await publicationCoordinator(env).fetch("https://refresh.internal/lookup?player="+encodeURIComponent(query.slice(0,100)));
          return new Response(res.body,{status:res.status,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":ORIGIN,"Cache-Control":"no-store"}});
        } catch {return json({status:"unavailable",rows:[]},503);}
      }
      const feed=await deliveryFeed(env);
      return json({status:feed.status,rows:diagnose(feed,query,Date.now())});
    }
    if (path === "/api/prizepicks/picks") {
      try {
        if(env.PRIZEPICKS_REFRESH) {
          const res=await publicationCoordinator(env).fetch("https://refresh.internal/published");
          const retry=Number(res.headers.get("X-LPPE-Retry-Slot"));
          if(!new URL(request.url).searchParams.has("cached")&&retry>0&&Date.now()-retry>=60000&&ctx)
            ctx.waitUntil(refreshCoordinator(env).fetch("https://refresh.internal/retry-free-board",{method:"POST",body:String(retry)}));
          return new Response(res.body,{status:res.status,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":ORIGIN,"Cache-Control":"no-store"}});
        }
        const feed=await deliveryFeed(env);
        // A failed or pre-upgrade snapshot can be retried once per slot.
        // Additional single-sport reads are separately capped by coverageLimit.
        if (!new URL(request.url).searchParams.has("cached") && feed.retrySlot && ctx && env.PRIZEPICKS_REFRESH && Date.now()-feed.retrySlot>=60000)
          ctx.waitUntil(refreshCoordinator(env).fetch("https://refresh.internal/retry-free-board",{
            method:"POST",body:String(feed.retrySlot)}));
        const at=Date.now();
        return json({...publishPicks(feed,at),entryPool:entryPool(feed,at)});
      }
      catch { return json(publishPicks({status:"unavailable"}),503); }
    }
    if (path === "/api/prizepicks/research-feed") {
      try {
        const feed=await deliveryFeed(env);
        if (!feed.partial) return json(feed);
        // Public research shows examples per sport, never a bulk provider export.
        const counts=new Map();
        const offers=feed.offers.filter(o=>{
          counts.set(o.league,(counts.get(o.league)??0)+1);
          return counts.get(o.league)<=4;
        }).map(({score,reference,quotes,history,expiresAt,...row})=>row);
        return json({...feed,offers});
      }
      catch { return json({status:"unavailable",offers:[]},503); }
    }
    if (path === "/api/prizepicks/scan") {
      const response = await prizePicksLines(env);
      if (env.PRIZEPICKS_REFRESH && ctx && response.ok) {
        const board = await response.clone().json();
        if (board.connected && board.refreshPolicy === "pregame" && !board.savedBoard &&
            !hasFreshUpcomingLines(board,Date.now())) {
          ctx.waitUntil(refreshCoordinator(env).fetch("https://refresh.internal/recover",{method:"POST"})
            .then(result => {
              if (!result.ok) throw new Error("PrizePicks recovery refresh failed");
            }).catch(error => console.log(error.message)));
        }
      }
      return response;
    }
    if (path === "/api/prizepicks") return prizePicksLines(env);
    if (path === "/api/lines/cached") {
      const cached = await cachedSportsbookLines(env);
      return json(cached ?
        {...cached,lines:cached.lines.map(quote=>({...quote,
          teams:[nbaTeamCode(quote.homeTeam),nbaTeamCode(quote.awayTeam)]
        }))} : {connected:false,source:"cache",lines:[]});
    }
    if (path === "/api/lines") {
      // Share successful results without extending the lifetime of the underlying snapshot.
      const cache = caches.default;
      const cacheUrl = new URL("/api/lines",request.url);
      cacheUrl.searchParams.set("schema","3");
      const cacheKey = new Request(cacheUrl, {method:"GET"});
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
      try {
        const result = await reusableSportsbookLines(env);
        const response = json(result);
        const cacheSeconds = Math.floor((result.observedAt + oddsRefreshAgeMs - Date.now())/1000);
        if (result.connected && cacheSeconds > 0) {
          const cacheResponse = new Response(JSON.stringify(result), {headers:{
            "Content-Type":"application/json; charset=utf-8",
            "Access-Control-Allow-Origin":ORIGIN,
            "Cache-Control":"public, max-age="+cacheSeconds
          }});
          try { await cache.put(cacheKey, cacheResponse); } catch {}
        }
        return response;
      } catch {
        return json({error:"Sportsbook feed unavailable"},502);
      }
    }
    return json({error:"Endpoint not found"},404);
  }
};



