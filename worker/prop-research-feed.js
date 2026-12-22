import {confidenceResearch,confidenceVersion} from "./confidence-study.js";
import {marketBySport,compactSportRow,retainedPairs} from "./sport-views.js";
import {sourceCoverage} from "./research-quality.js";
import {funnel,leaders} from "./prop-audit.js";
import {relationships} from "./board-review.js";
import {coverageInventory} from "./prop-coverage-inventory.js";
import {prizePicksLeague,commonPrizePicksLeagues} from "../prizepicks-leagues.js";

const key = "prop-research-feed/v1";
const maxAge = 30 * 60_000;
const maxBytes = 1_000_000;
const text = (value,limit) => typeof value === "string" ? value.trim().slice(0,limit) : "";
const time = value => typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
const fresh = (offer,now) => time(offer.eventStart)>now && now-time(offer.observedAt)>=0 && now-time(offer.observedAt)<maxAge;

export function normalizeResearchFeed(payload,now) {
  if (!Array.isArray(payload?.offers) || payload.offers.length>2000) throw new Error("Invalid research feed");
  const offers = new Map(), blocked = new Set();
  let skipped = 0;
  for (const input of payload.offers) {
    const league = prizePicksLeague(input?.league);
    const player = text(input?.player,120), market = text(input?.market,120);
    const side = text(input?.side,40).toUpperCase();
    const period = text(input?.period,60), tier = text(input?.tier,40);
    const eventTime=time(input?.eventStart);
    const identity=JSON.stringify([league,player.toLowerCase(),market,period,tier,eventTime,side,input?.line]);
    if (input?.suspended || input?.started || input?.available===false || input?.status==="suspended") blocked.add(identity);
    if (input?.suspended || input?.started || input?.available===false || (input?.status!=null && !["active","eligible"].includes(input.status)) || !league || !player || !market || !period || !Number.isFinite(input.line) ||
        !["MORE","LESS"].includes(side) || !fresh(input,now)) {
      skipped++;
      continue;
    }
    const offer = {league,player,market,side,line:input.line,period,tier,
      eventStart:new Date(time(input.eventStart)).toISOString(),observedAt:new Date(time(input.observedAt)).toISOString()};
    // A board line alone conveys no recommendation. Require an explicit,
    // exact selection from the configured trusted publisher.
    const pick=input.recommendation;
    if (input.status==="active" && input.verified===true && input.available===true &&
        input.provider==="PrizePicks" && pick?.verified===true &&
        pick.side===side && pick.line===offer.line && Number.isFinite(pick.score)) {
      offer.score=pick.score;
    }
    const id=identity;
    const prior=offers.get(id);
    if (!prior || prior.observedAt<=offer.observedAt) offers.set(id,offer);
  }
  for (const key of blocked) offers.delete(key);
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
  let result,retryAt;
  try {
    const endpoint = new URL(url);
    const host = endpoint.hostname.toLowerCase().replace(/\.$/,"");
    if (endpoint.protocol!=="https:" || endpoint.username || endpoint.password ||
        /(?:^|\.)(?:prizepicksapi\.com|the-odds-api\.com)$/.test(host)) throw new Error("Unsupported research source");
    const response = await fetch(endpoint,{redirect:"error",signal:AbortSignal.timeout(8000),
      headers:{Accept:"application/json",...(token ? {Authorization:"Bearer "+token} : {})}});
    if (response.status===429 || response.status===503) {
      const after=response.headers.get("Retry-After");
      retryAt=Math.max(now+900000,(/^\d+$/.test(after) ? now+Number(after)*1000 : Date.parse(after)) || now+3600000);
    }
    const {offers,skipped} = normalizeResearchFeed(await boundedJSON(response),Math.max(now,Date.now()));
    result = {checkedAt,status:offers.length ? "current" : "empty",offers,skipped};
  } catch {
    result = {checkedAt,status:"unavailable",offers:[]};
  }
  await kv.put(key,JSON.stringify(result),{expirationTtl:3600});
  return retryAt;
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

const day = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
export function publishPicks(feed,now=Date.now()) {
  const today=day.format(now),eventDays=new Map();
  const upcoming=new Map();
  let later=0,nextEvent=null;
  const offers=feed.status==="current" ? feed.offers.filter(o=>{
    if(!fresh(o,now)) return false;
    if(!eventDays.has(o.eventStart)) eventDays.set(o.eventStart,day.format(time(o.eventStart)));
    if(eventDays.get(o.eventStart)===today) return true;
    later++;
    const group=upcoming.get(o.league)??{league:o.league,count:0,start:o.eventStart};
    group.count++;
    if(time(o.eventStart)<time(group.start))group.start=o.eventStart;
    upcoming.set(o.league,group);
    if(!nextEvent||time(o.eventStart)<time(nextEvent)) nextEvent=o.eventStart;
    return false;
  }) : [];
  const hardHolds=new Set(["availability_hold","player_id_conflict","ambiguous_player"]);
  const personKeys=o=>[JSON.stringify([prizePicksLeague(o.league),time(o.eventStart),String(o.player).normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"")]),
    ...(o.playerId==null?[]:[JSON.stringify([prizePicksLeague(o.league),time(o.eventStart),"id:"+o.playerId])])];
  const hardKeys=new Set(offers.filter(o=>o.blockers?.some(b=>hardHolds.has(b))).flatMap(personKeys));
  // A conflicting source must also suppress verified-first picks, research,
  // and downstream leader lists. Preserve the original stored snapshot.
  if(hardKeys.size)for(let i=0;i<offers.length;i++){
    const o=offers[i];
    if(!o.blockers?.some(b=>hardHolds.has(b)) && personKeys(o).some(key=>hardKeys.has(key))){
      offers[i]={...o,score:undefined,confirmedUntil:undefined,blockers:[...(o.blockers??[]),"availability_hold"]};
    }
  }
  const blocked=new Set(["availability_hold","player_id_conflict","ambiguous_player","books_disagree","evidence_expired"]);
  const eligible=o=>Number.isFinite(o.score)&& !o.blockers?.length &&
    [o.expiresAt,o.confirmedUntil,o.quoteExpiry].every(t=>t===undefined||t>now);
  const ranked=offers.filter(eligible)
    .sort((a,b)=>b.score-a.score || b.observedAt.localeCompare(a.observedAt));
  const unique=new Map();
  for (const o of ranked) {
    const id=JSON.stringify([o.league,o.eventStart,o.player,o.market,o.period]);
    if (!unique.has(id)) unique.set(id,o);
  }
  const sports=[...new Set(offers.map(o=>o.league))];
  const reasons=new Map(),candidates=[];
  for(const o of offers) {
    if(eligible(o)) continue;
    const blockers=o.blockers?.length?o.blockers:o.score!==undefined?["evidence_expired"]:["evidence_unavailable"];
    for(const reason of blockers) reasons.set(reason,(reasons.get(reason)??0)+1);
    if(!(o.quoteExpiry>now && o.reference>.5 && o.books>=1 && o.tier==="standard" && o.line%1===.5) ||
        blockers.some(r=>blocked.has(r))) continue;
    // Selection score for ordering only, never displayed as a probability.
    // Shrink thin prices toward even and penalize contradictory history.
    const weight=o.books/(o.books+2);
    const conflict=blockers.some(b=>["history_opposes","stats_opposes","models_disagree"].includes(b));
    const disagreement=1-Math.min(.5,3*(o.consensus?.spread??0));
    const rank=(o.reference-.5)*weight*(conflict?.5:1)*disagreement;
    candidates.push({...o,blockers,rank});
  }
  const research=[];
  if(unique.size<10) {
    const selected=new Set(unique.keys());
    // Prefer current participation evidence backed by multiple books among research rows.
    const confirmedPrice=o=>Number(o.confirmedUntil>now && o.books>=2);
    candidates.sort((a,b)=>confirmedPrice(b)-confirmedPrice(a) || b.rank-a.rank ||
      b.books-a.books || b.observedAt.localeCompare(a.observedAt));
    for(const o of candidates) {
      const key=JSON.stringify([o.league,o.eventStart,o.player,o.market,o.period]);
      if(selected.has(key)) continue;
      selected.add(key);
      const {reference,score,rank,...display}=o;
      research.push(display);
      if(research.length+unique.size===10) break;
    }
  }
  // Avoid treating the number of books as a probability. Never alter
  // the estimate or promote a research row to verified through sorting.
  function evidenceBand(o) {
    if(o.tier!=="standard")return Math.min(3,o.consensus.n);
    if(o.consensus.n<2)return 0;
    if(eligible(o))return 3;
    if(o.blockers?.some(b=>["history_opposes","stats_opposes","models_disagree","research_market_unvalidated"].includes(b)))return 1;
    return 2;
  }
  const topTenByTier={standard:[],goblin:[],demon:[]};
  const seenTop=new Set();
  const ordered=offers.filter(o=>{
    const {probability:p,n}=o.consensus??{};
    return Object.hasOwn(topTenByTier,o.tier)&&Number.isFinite(p)&&p>0&&p<1&&Number.isInteger(n)&&n>0&&o.quoteExpiry>now&&
      Number.isFinite(o.line)&&["MORE","LESS"].includes(o.side)&&
      (o.tier!=="standard" || (p>.5 && !o.blockers?.includes("books_disagree") &&
        !(o.consensus.spread>.10) && !(n>=2 && o.consensus.agree*2<=n))) &&
      !personKeys(o).some(key=>hardKeys.has(key));
  }).sort((a,b)=>evidenceBand(b)-evidenceBand(a)||b.consensus.probability-a.consensus.probability||
    Number(b.confirmedUntil>now)-Number(a.confirmedUntil>now)||
    Number(b.history?.games>=4)-Number(a.history?.games>=4)||
    b.consensus.n-a.consensus.n||b.observedAt.localeCompare(a.observedAt));
  for(const o of ordered){
    const tierRows=topTenByTier[o.tier];
    if(tierRows.length===10 || (o.tier==="standard" && o.consensus.n<2)) continue;
    if(o.tier==="standard" && Array.isArray(o.quotes) && !retainedPairs(o,now).length)continue;
    const id=JSON.stringify([o.league,o.eventStart,o.playerId??o.player,o.market,o.period,o.line,o.tier]);
    if(seenTop.has(id)) continue;
    seenTop.add(id);
    const verified=eligible(o);
    const {score,reference,...row}=o;
    tierRows.push({...row,verified,blockers:verified?[]:o.blockers?.length?o.blockers:
      [Number.isFinite(score)?"evidence_expired":"evidence_unavailable"]});
    if(Object.values(topTenByTier).every(rows=>rows.length===10)) break;
  }
  for(const rows of Object.values(topTenByTier))
    relationships(rows).forEach((notes,i)=>{if(notes.length) rows[i].links=notes;});
  const topTen=topTenByTier.standard;
  // Additional bounded lists use actual retained exact two-sided prices.
  // Missing prices do not fill slots; the overall Top 10 stays unchanged.
  const topTenBySport=marketBySport(ordered,sports,now,eligible);
  const confidenceView={mode:"research_only",version:confidenceVersion,rows:confidenceResearch(offers,now).map(c=>{
    return {...compactSportRow(c.o,retainedPairs(c.o,now),now,eligible(c.o)),evidence:{
      agree:c.agree,spread:c.spread,historyGames:c.historyGames,availabilityConfirmed:c.availabilityConfirmed}};
  })};

  const coverage=sports.map(league=>{
    const rows=offers.filter(o=>o.league===league && o.tier==="standard");
    const priced=rows.filter(o=>o.books>=2 && o.quoteExpiry>now);
    return {league,standard:rows.length,priced:priced.length,
      confirmed:priced.filter(o=>o.confirmedUntil>now||Number.isFinite(o.score)&&o.expiresAt>now).length,
      history:priced.filter(o=>o.history?.games>=4).length,
      verified:ranked.filter(o=>o.league===league).length};
  });
  const picks=[...unique.values()].slice(0,10).map(({score,reference,...row})=>row);
  const shown=[...picks,...research];
  relationships(shown).forEach((notes,i)=>{if(notes.length) shown[i].links=notes;});
  for(const o of research) if(o.books>=2&&o.blockers.length&&o.blockers.every(b=>
    ["availability_unverified","injury_report_unavailable","history_unverified","insufficient_games","role_uncertain"].includes(b))) o.watch=true;
  const exclusions=Object.fromEntries([...reasons].sort((a,b)=>b[1]-a[1]));
  return {funnel:funnel(feed.received??feed.offers?.length??0,offers,later,ranked,unique,now),
    leaders:leaders(picks,candidates,now),reports:feed.reports,partial:feed.partial,status:feed.status,checkedAt:feed.checkedAt,offerCount:offers.length,sports,
    later,nextEvent,upcoming:[...upcoming.values()],validation:feed.validation?.slice(0,24),
    latestObservation:offers.map(o=>o.observedAt).sort().at(-1)??null,
    missing:commonPrizePicksLeagues.filter(s=>!sports.includes(s)),
    unranked:sports.filter(s=>!ranked.some(o=>o.league===s)),
    coverage,historicalCoverage:feed.historicalCoverage,coverageLedger:feed.coverageLedger,coverageInventory:coverageInventory(offers,feed.reports,now,eligible,topTen),bookCoverage:sourceCoverage(offers,now),models:feed.models,focus:feed.focus,audit:feed.audit,historyStats:feed.historyStats,evidenceComparison:feed.evidenceComparison,results:feed.results,research,exclusions,picks,topTen,topTenByTier,topTenBySport,confidenceView,topTenPolicy:"verified-consensus-v2"};
}


