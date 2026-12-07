#!/usr/bin/env node
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";
import {canonicalPropBook,propAvailabilityExpiry,market,team} from "../worker/prop-evidence.js";

const boardURL = "https://lppe.pages.dev/api/prizepicks-board";
const oddsURL = "https://lppe-api.lord-joseph.workers.dev/api/lines/cached";
const injuriesURL = "https://lppe.pages.dev/api/nba/model?availability=1";
const pacificDay = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Los_Angeles",dateStyle:"short"});
const supportedMarkets = new Set(["points","rebounds","assists","three-pointers","points + rebounds",
  "points + assists","rebounds + assists","points + rebounds + assists"]);
const maxAge = 30*60000;
const matchWindow = 15*60000;
const name = value => String(value ?? "").normalize("NFD").replace(/\p{Mark}/gu,"")
  .toLowerCase().replace(/[^a-z0-9]/g,"");
const teamsKey = (first,second) => {
  const teams = [team(first),team(second)].sort();
  return teams.every(code=>/^[A-Z]{3}$/.test(code)) && teams[0]!==teams[1] ? teams.join("/") : null;
};
const offerKey = (row,matchup) => JSON.stringify([name(row.player),market(row.market),row.line,matchup]);
const fresh = (time,now,limit = maxAge) => time<=now && now-time<limit;
const implied = odds => odds>0 ? 100/(odds+100) : -odds/(100-odds);
const median = values => {
  const sorted = [...values].sort((a,b)=>a-b);
  return (sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
};
const heldAvailabilityStatus = status =>
  /^(?:out|doubtful|questionable|gtd|day[\s-]+to[\s-]+day|game[\s-]+time decision)\b/i.test(String(status ?? "").trim());

function indexQuotes(sources,now) {
  const totals = new Map();
  const index = new Map();
  for (const {id,lines,nativeFullGame} of sources) {
    totals.set(id,0);
    for (const quote of lines) {
      if (!quote || typeof quote !== "object") continue;
      const updatedAt = Date.parse(quote.updatedAt);
      const eventStart = Date.parse(quote?.eventStart);
      const matchup = teamsKey(quote?.homeTeam,quote?.awayTeam);
      const book = canonicalPropBook(quote);
      const period = quote.period==null && nativeFullGame ? "full game" : String(quote.period ?? "").trim().toLowerCase();
      if (!matchup || !book || period!=="full game" || !quote.eventId || !name(quote.player) || !supportedMarkets.has(market(quote.market)) ||
          !Number.isFinite(quote.line) || quote.line<0 || !fresh(updatedAt,now) || !(eventStart>now) ||
          pacificDay.format(eventStart)!==pacificDay.format(now) || !["MORE","LESS"].includes(quote.side) ||
          !Number.isFinite(quote.americanOdds) || Math.abs(quote.americanOdds)<100) continue;
      const key = offerKey(quote,matchup);
      if (!index.has(key)) index.set(key,[]);
      index.get(key).push({...quote,book,updatedAt,eventStart,sourceId:id});
      totals.set(id,totals.get(id)+1);
    }
  }
  return {index,totals:Object.fromEntries(totals),booksSeen:new Set([...index.values()].flatMap(rows=>rows.map(row=>row.book))).size};
}

function estimateOffer(quotes,start) {
  const snapshots = new Map(), newest = new Map();
  for (const quote of quotes) {
    if (Math.abs(quote.eventStart-start)>matchWindow) continue;
    newest.set(quote.book,Math.max(newest.get(quote.book) ?? -Infinity,quote.updatedAt));
    const key = JSON.stringify([quote.book,quote.sourceId,quote.eventId,quote.snapshotId??null,quote.updatedAt,quote.eventStart]);
    if (!snapshots.has(key)) snapshots.set(key,{book:quote.book,source:quote.sourceId,time:quote.updatedAt,MORE:new Set(),LESS:new Set()});
    snapshots.get(key)[quote.side].add(quote.americanOdds);
  }
  const books = new Map(), conflicts = new Set();
  for (const entry of snapshots.values()) {
    if (entry.time!==newest.get(entry.book) || entry.MORE.size!==1 || entry.LESS.size!==1) continue;
    const [moreOdds]=entry.MORE, [lessOdds]=entry.LESS;
    const prior=books.get(entry.book);
    if (prior && (prior.moreOdds!==moreOdds || prior.lessOdds!==lessOdds)) conflicts.add(entry.book);
    if (prior) prior.sources.push(entry.source);
    else books.set(entry.book,{book:entry.book,moreOdds,lessOdds,sources:[entry.source],time:entry.time,
      more:implied(moreOdds)/(implied(moreOdds)+implied(lessOdds))});
  }
  return [...books.values()].filter(entry=>!conflicts.has(entry.book));
}

function makeLineup(picks,size) {
  const selected = [];
  const usedGames = new Set();
  for (const pick of picks) {
    if (usedGames.has(pick.matchup)) continue;
    selected.push(pick);
    usedGames.add(pick.matchup);
    if (selected.length===size) return selected;
  }
  return [];
}

export function rankDailyProps({board,sources,availability,now=Date.now(),minBooks=2}) {
  const {index,totals,booksSeen} = indexQuotes(sources,now);
  const availabilityReady = Array.isArray(availability?.reports) &&
    fresh(Date.parse(availability.checkedAt),now,60*60000);
  const holds = new Set((availabilityReady ? availability.reports : []).filter(row=>
    row && heldAvailabilityStatus(row.status))
    .map(row=>JSON.stringify([name(row.player),team(row.team)])));
  const lines = board?.savedBoard || board?.scheduled || !Array.isArray(board?.lines) ? [] :
    board.lines.filter(offer=>offer && typeof offer === "object");
  const eligibleOffers = lines.filter(offer=>{
    const start = Date.parse(offer.eventStart);
    return (!offer.league || offer.league==="NBA") && name(offer.player) && teamsKey(offer.team,offer.opponent) && supportedMarkets.has(market(offer.market)) &&
      Number.isFinite(offer.line) && offer.line>=0 && offer.line%1===.5 &&
      typeof offer.period === "string" && offer.period.trim().toLowerCase()==="full game" && start>now &&
      pacificDay.format(start)===pacificDay.format(now) && fresh(Date.parse(offer.observedAt),now);
  });
  const bestByPlayer = new Map();
  for (const offer of eligibleOffers) {
    const player = name(offer.player);
    if (holds.has(JSON.stringify([player,team(offer.team)]))) continue;
    const matchup = teamsKey(offer.team,offer.opponent);
    const start = Date.parse(offer.eventStart);
    const quotes = index.get(offerKey(offer,matchup)) ?? [];
    const books = estimateOffer(quotes,start);
    if (books.length<minBooks) continue;
    const more = median(books.map(row=>row.more));
    const side = more>.5 ? "MORE" : "LESS";
    if (more===.5 || !Array.isArray(offer.sides) || !offer.sides.some(row=>row.side?.toUpperCase()===side && row.tier?.toLowerCase()==="standard")) continue;
    const availableUntil=propAvailabilityExpiry(availability,offer.player,offer.team,start,now);
    const pick = {
      player:offer.player,market:market(offer.market),line:offer.line,side,
      eventStart:offer.eventStart,matchup,availabilityVerified:availableUntil>now,
      tier:"standard",period:"full game",estimate:Math.max(more,1-more),
      books:books.map(row=>row.book),
      quotes:books.map(({book,moreOdds,lessOdds,time})=>({book,moreOdds,lessOdds,updatedAt:new Date(time).toISOString()})),
      sources:[...new Set(books.flatMap(row=>row.sources))],
      expiresAt:new Date(Math.min(start,Date.parse(offer.observedAt)+maxAge,...books.map(row=>row.time+maxAge),availableUntil || Infinity)).toISOString()
    };
    const previous = bestByPlayer.get(player);
    if (!previous || pick.estimate>previous.estimate ||
        (pick.estimate===previous.estimate && pick.books.length>previous.books.length)) bestByPlayer.set(player,pick);
  }
  const picks = [...bestByPlayer.values()].sort((a,b)=>b.estimate-a.estimate || b.books.length-a.books.length ||
    a.player.localeCompare(b.player));
  // Distinct matchups limit obvious correlations. Do not multiply individual estimates.
  const verifiedPicks = picks.filter(pick=>pick.availabilityVerified);
  const lineups = [2,3].map(size=>makeLineup(verifiedPicks,size)).filter(rows=>rows.length);
  return {date:pacificDay.format(now),checkedAt:new Date(now).toISOString(),minBooks,availabilityReady,
    eligiblePrizePicksOffers:eligibleOffers.length,booksSeen,quotesPerSource:totals,picks:picks.slice(0,10),lineups};
}

function location(value) {
  if (/^https:\/\//i.test(value)) return new URL(value).href;
  return pathToFileURL(resolve(value)).href;
}

async function readJSON(id) {
  if (id.startsWith("file:")) return JSON.parse(await readFile(new URL(id),"utf8"));
  const response = await fetch(id,{signal:AbortSignal.timeout(10000),redirect:"error"});
  if (!response.ok) throw Error("HTTP "+response.status);
  return response.json();
}

function sourceLabel(id,index) {
  const url = new URL(id);
  return index+": "+(url.protocol==="file:" ? url.pathname.split("/").at(-1) : url.host+url.pathname);
}

async function readQuoteSources(ids) {
  const sources = [], failures = [];
  for (let i=0;i<ids.length;i+=8) {
    const batch = ids.slice(i,i+8);
    const results = await Promise.allSettled(batch.map(async (id,index)=>{
      const payload = await readJSON(id);
      const lines = Array.isArray(payload) ? payload : payload?.lines;
      if (!Array.isArray(lines)) throw Error("Expected a quote array or an object with lines");
      return {id:sourceLabel(id,i+index+1),lines,nativeFullGame:id===oddsURL};
    }));
    for (const [index,result] of results.entries()) {
      if (result.status==="fulfilled") sources.push(result.value);
      else failures.push({id:sourceLabel(batch[index],i+index+1),error:result.reason.code || result.reason.name});
    }
  }
  return {sources,failures};
}

async function main() {
  const {values} = parseArgs({options:{
    board:{type:"string",default:boardURL},
    availability:{type:"string",default:injuriesURL},
    quotes:{type:"string",multiple:true,default:[]},
    "min-books":{type:"string",default:"2"},
    help:{type:"boolean"}
  }});
  if (values.help) {
    console.log("Usage: node scripts/prop-consensus.mjs [--quotes FILE_OR_HTTPS_URL ...] [--board FILE_OR_HTTPS_URL] [--availability FILE_OR_HTTPS_URL] [--min-books N]");
    return;
  }
  const minBooks = Number(values["min-books"]);
  if (!Number.isInteger(minBooks) || minBooks<2 || minBooks>100) throw Error("Use --min-books between 2 and 100.");
  const ids = [...new Set((values.quotes.length ? values.quotes : [oddsURL]).map(location))];
  if (ids.length>100) throw Error("Supply at most 100 distinct --quotes inputs.");
  const [board,availability,odds] = await Promise.all([
    readJSON(location(values.board)).then(data=>({data}),error=>({error:error.message})),
    readJSON(location(values.availability)).then(data=>({data}),error=>({error:error.message})),
    readQuoteSources(ids)
  ]);
  const report = rankDailyProps({board:board.data,sources:odds.sources,availability:availability.data,minBooks});
  console.log(JSON.stringify({...report,quoteInputsRequested:ids.length,quoteInputsRead:odds.sources.length,
    quoteFailures:odds.failures,boardError:board.error,availabilityError:availability.error},null,2));
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
