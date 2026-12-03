import {
  addNBAProjections, attachSlateGames, currentNBAProjections,
  easternDay, normalizePublicSlate, readSchedule
} from "../functions/api/nba/fanduel.js";
import {verifiedMain} from "../functions/api/nba/saved-main.js";

const prefix = "dfs/prelock/nba/v1/";
const hour = 3600000;
const freshness = 2*hour;
const captureWindow = 4*hour;
const easternHour = new Intl.DateTimeFormat("en-US",{
  timeZone:"America/New_York",hour:"numeric",hourCycle:"h23"
});

export const validArchiveDate = date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date+"T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === date;
};

async function savedMain(origin,date) {
  // This route reads existing salary caches and can verify them with a public schedule.
  // Never call the live FanDuel salary endpoint from the archive job.
  const url = new URL("/api/nba/saved-main",origin);
  url.searchParams.set("date",date);
  const response = await fetch(url,{signal:AbortSignal.timeout(6500)});
  return response.ok ? response.json() : null;
}

export async function captureNBAPrelock(storage,origin,{
  now = Date.now, projections = currentNBAProjections, schedule = readSchedule, main = savedMain
} = {}) {
  const started = now();
  // Include daytime and evening games. Determine the actual lock from the slate.
  if (Number(easternHour.format(started)) < 9) return;
  const date = easternDay(started);
  const feed = await projections();
  const updatedAt = Date.parse(feed?.updatedAt);
  if (!(updatedAt <= started && started-updatedAt <= freshness) || !feed.rows?.length) return;
  const rows = feed.rows.filter(row=>row.date === date);
  if (!rows.length) return;
  const dailyFeed = {rows,updatedAt:feed.updatedAt};
  const cached = await main(origin,date).catch(()=>null);
  const verifiedSlateId = verifiedMain(cached,date,now());
  let pool;
  let scope;
  if (verifiedSlateId) {
    // Discard old cached projections before matching the current source to verified IDs.
    const salary = {...cached,players:cached.players.map(player=>({
      ...player,points:null,source:null,projectionUpdatedAt:null
    }))};
    pool = addNBAProjections(salary,dailyFeed,now());
    scope = "verified-fanduel-main";
  }
  if (!(pool?.projectionCoverage?.matched >= 9)) {
    const events = await schedule("NBA",date);
    const checkingAt = now();
    const preview = normalizePublicSlate(dailyFeed,events,checkingAt,{requireBuildable:false});
    if (preview.error) return;
    pool = attachSlateGames(preview,events,checkingAt);
    if (pool === preview) return;
    scope = "public-preview";
  }
  const slateId = scope === "verified-fanduel-main" ? verifiedSlateId : null;
  const capturedAt = now();
  if (!(updatedAt <= capturedAt && capturedAt < pool.lockAt &&
      pool.lockAt-capturedAt <= captureWindow && capturedAt-updatedAt <= freshness)) return;

  const players = pool.players.map(player => {
    const projected = player.source === "Daily Fantasy Fuel" &&
      Date.parse(player.projectionUpdatedAt) === updatedAt && Number.isFinite(player.points) && player.points >= 0;
    return {
      id:player.id,name:player.name,team:player.team,positions:player.positions,salary:player.salary,
      game:player.game,gameStart:player.gameStart,status:player.status,selection:player.selection,
      projectedPoints:projected ? player.points : null
    };
  });
  const projectedCount = players.filter(player=>player.projectedPoints !== null).length;
  if (projectedCount < 9 || new Set(players.map(player=>player.id)).size !== players.length) return;
  const key = prefix+date+"/"+(slateId || "preview")+"/"+updatedAt;
  if (await storage.get(key)) return;
  // A network call to storage must not turn a pre-lock fetch into a post-lock capture.
  if (now() >= pool.lockAt) return;
  await storage.put(key,JSON.stringify({
    version:1,sport:"NBA",date,scope,slateId,source:"Daily Fantasy Fuel",
    lockAt:new Date(pool.lockAt).toISOString(),capturedAt:new Date(capturedAt).toISOString(),
    projectionUpdatedAt:new Date(updatedAt).toISOString(),projectedCount,playerCount:players.length,players
  }),{metadata:{scope,slateId,capturedAt,updatedAt,projectedCount}});
}

export async function archivedNBAProjections(storage,date,requestedKey) {
  const day = prefix+date+"/";
  if (requestedKey !== null) {
    if (!/^(?:preview|\d+)\/\d{13}$/.test(requestedKey)) return null;
    return storage.get(day+requestedKey,"json");
  }

  const {keys} = await storage.list({prefix:day,limit:1000});
  // A single quarter-hour trigger cannot generate 1000 snapshots in one day.
  return keys.map(({name,metadata})=>({...metadata,id:name.slice(day.length)}))
    .sort((a,b)=>b.capturedAt-a.capturedAt || a.id.localeCompare(b.id));
}
