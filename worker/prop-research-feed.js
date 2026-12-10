import {prizePicksLeague} from "../prizepicks-leagues.js";

const key = "prop-research-feed/v1";
const maxAge = 30 * 60_000;
const maxBytes = 1_000_000;
const text = (value,limit) => typeof value === "string" ? value.trim().slice(0,limit) : "";
const time = value => typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
const fresh = (offer,now) => time(offer.eventStart)>now && now-time(offer.observedAt)>=0 && now-time(offer.observedAt)<maxAge;

export function normalizeResearchFeed(payload,now) {
  if (!Array.isArray(payload?.offers) || payload.offers.length>2000) throw new Error("Invalid research feed");
  const offers = new Map();
  let skipped = 0;
  for (const input of payload.offers) {
    const league = prizePicksLeague(input?.league);
    const player = text(input?.player,120), market = text(input?.market,120);
    const side = text(input?.side,5).toUpperCase();
    const period = text(input?.period,60), tier = text(input?.tier,40);
    if (!league || !player || !market || !period || !Number.isFinite(input.line) ||
        !["MORE","LESS"].includes(side) || !fresh(input,now)) {
      skipped++;
      continue;
    }
    const offer = {league,player,market,side,line:input.line,period,tier,
      eventStart:new Date(time(input.eventStart)).toISOString(),observedAt:new Date(time(input.observedAt)).toISOString()};
    offers.set(JSON.stringify(offer),offer);
  }
  return {offers:[...offers.values()],skipped};
}

async function boundedJSON(response) {
  if (!response.ok || !response.body || Number(response.headers.get("Content-Length"))>maxBytes) {
    throw new Error("Research feed response unavailable");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, json = "";
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes>maxBytes) {
        await reader.cancel();
        throw new Error("Research feed exceeded size limit");
      }
      json += decoder.decode(value,{stream:true});
    }
    return JSON.parse(json+decoder.decode());
  } finally {reader.releaseLock();}
}

export async function refreshPropResearchFeed(env,now=Date.now()) {
  const {PROP_RESEARCH_FEED_URL:url,PROP_RESEARCH_FEED_TOKEN:token,PRIZEPICKS_BOARD:kv} = env;
  if (!url || !kv) return;
  const checkedAt = new Date(now).toISOString();
  let result;
  try {
    const endpoint = new URL(url);
    const host = endpoint.hostname.toLowerCase().replace(/\.$/,"");
    if (endpoint.protocol!=="https:" || endpoint.username || endpoint.password ||
        /(?:^|\.)(?:prizepicksapi\.com|the-odds-api\.com)$/.test(host)) throw new Error("Unsupported research source");
    const response = await fetch(endpoint,{redirect:"error",signal:AbortSignal.timeout(8000),
      headers:{Accept:"application/json",...(token ? {Authorization:"Bearer "+token} : {})}});
    const {offers,skipped} = normalizeResearchFeed(await boundedJSON(response),Math.max(now,Date.now()));
    result = {checkedAt,status:offers.length ? "current" : "empty",offers,skipped};
  } catch {
    result = {checkedAt,status:"unavailable",offers:[]};
  }
  await kv.put(key,JSON.stringify(result),{expirationTtl:3600});
}

export async function readPropResearchFeed(env,now=Date.now()) {
  if (!env.PROP_RESEARCH_FEED_URL || !env.PRIZEPICKS_BOARD) return {status:"not_connected",offers:[]};
  const saved = await env.PRIZEPICKS_BOARD.get(key,"json");
  if (!saved) return {status:"waiting",offers:[]};
  const age = now-time(saved.checkedAt);
  if (!(age>=0 && age<maxAge)) return {status:"stale",offers:[],checkedAt:saved.checkedAt};
  const offers = saved.offers.filter(offer=>fresh(offer,now));
  return {...saved,offers,status:saved.status==="current" && !offers.length ? "stale" : saved.status};
}
