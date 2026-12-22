// Private v2 supplement. Never emit vendor payloads, credentials, or DFS prices.
import {normal} from "./sport-checks.js";
import {canonicalPropBook} from "./prop-evidence.js";
export const leagueIDs={nba:"NBA",nfl:"NFL",cfb:"NCAAF",ncaam:"NCAAB",mlb:"MLB",nhl:"NHL"};
const basketball={points:"Points",assists:"Assists",rebounds:"Rebounds",threePointersMade:"Three-pointers",
  "points+rebounds+assists":"Points + Rebounds + Assists",steals:"Steals",blocks:"Blocks",turnovers:"Turnovers"};
const football={passing_yards:"Passing yards",rushing_yards:"Rushing yards",receiving_yards:"Receiving yards",
  receiving_receptions:"Receptions",passing_touchdowns:"Passing touchdowns",passing_attempts:"Pass attempts",
  rushing_attempts:"Rush attempts",rushing_touchdowns:"Rushing touchdowns",receiving_touchdowns:"Receiving touchdowns",
  "passing+rushing_yards":"Passing + rushing yards","rushing+receiving_yards":"Rushing + receiving yards"};
const markets={nba:basketball,ncaam:basketball,nfl:football,cfb:football,
  nhl:{assists:"Assists",shots_onGoal:"Shots on goal","goals+assists":"Points",goalie_saves:"Saves"},
  mlb:{pitching_strikeouts:"Pitcher strikeouts",batting_hits:"Hits",batting_RBI:"RBIs",
    batting_totalBases:"Total bases",batting_stolenBases:"Stolen bases"}};
// Only consume complete pairs already in the free event response. No extra
// provider requests. Exclude exchanges, DFS, and known white-label copies.
const books=new Set(["1xbet","888sport","ballybet","betvictor","betclic","betfred",
  "betonline","betparx","betus","betway","bookmakereu","boylesports","coolbet",
  "everygame","gtbets","ladbrokes","leovegas","marathonbet","mybookie","paddypower",
  "primesports","superbook","tab","tipico","wynnbet","caesars","espnbet","thescorebet","fanduel","draftkings","betmgm",
  "bovada","unibet","betrivers","hardrockbet","fanatics","pinnacle","betonlineag"]);
const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const fresh=(t,now)=>typeof t==="string"&&/(Z|[+-]\d\d:\d\d)$/.test(t)&&Date.parse(t)<=now&&now-Date.parse(t)<1800000;
const number=x=>typeof x==="number"?x:typeof x==="string"&&/^[+-]?\d+(\.\d+)?$/.test(x)?Number(x):NaN;
const family=q=>({williamhill:"caesars",pointsbet:"fanatics"})[canonicalPropBook(q)]??canonicalPropBook(q);
const identity=q=>JSON.stringify([String(q.eventId),normal(q.player),q.market,q.period,q.line,family(q)]);
export function pairedQuotes(event,league,lines,primary,now) {
  const status=event?.status,start=Date.parse(status?.startsAt);
  if(!event?.eventID||!markets[league]||event.leagueID!==leagueIDs[league]||!(start>now)||
    status.started!==false||status.live||status.cancelled||status.ended||status.completed||status.finalized||status.delayed) return [];
  const home=normal(event.teams?.home?.names?.long),away=normal(event.teams?.away?.names?.long);
  if(!home||!away||home===away)return [];
  const matching=lines.filter(l=>Date.parse(l.eventStart)===start&&normal(l.homeName)===home&&normal(l.awayName)===away&&l.period==="Full game");
  if(new Set(matching.map(l=>l.eventId)).size!==1)return [];
  const seen=new Set(primary.map(identity)),out=[],names=new Map(),pairs=new Map();
  for(const [id,p] of Object.entries(event.players??{})){
    const n=normal(p.name);
    if(n)names.set(n,names.has(n)?null:id);
  }
  for(const odd of Object.values(event.odds??{})){
    const id=odd.statEntityID,market=markets[league][odd.statID],n=normal(event.players?.[id]?.name);
    if(!n||names.get(n)!==id||typeof market!=="string"||odd.periodID!=="game"||odd.betTypeID!=="ou"||
      !["over","under"].includes(odd.sideID)||odd.cancelled||odd.ended||odd.available===false)continue;
    const candidates=matching.filter(l=>normal(l.player)===n&&l.market===market);
    if(!candidates.length||new Set(candidates.map(l=>String(l.playerId??"")).filter(Boolean)).size>1)continue;
    const l=candidates[0];
    for(const [book,v] of Object.entries(odd.byBookmaker??{})){
      if(!books.has(book)||v?.same_prices_as||v?.available!==true||!fresh(v.lastUpdatedAt,now))continue;
      const point=number(v.overUnder),price=number(v.odds);
      if(!Number.isFinite(point)||!Number.isInteger(price)||Math.abs(price)<100)continue;
      const q={league:l.league,player:l.player,playerId:l.playerId,eventId:l.eventId,eventStart:l.eventStart,
        homeTeam:l.homeName,awayTeam:l.awayName,period:l.period,market,line:point,bookmakerKey:book==="betonline"?"betonlineag":book,bookmaker:book,
        source:"sportsbook",provider:"sportsgameodds",side:odd.sideID==="over"?"MORE":"LESS",americanOdds:price,updatedAt:v.lastUpdatedAt};
      const k=JSON.stringify([identity(q),book]);
      if(!pairs.has(k))pairs.set(k,[]);
      pairs.get(k).push(q);
    }
  }
  for(const pair of pairs.values()){
    const [a,b]=pair;
    if(pair.length!==2||a.side===b.side||seen.has(identity(a)))continue;
    const t=Math.min(Date.parse(a.updatedAt),Date.parse(b.updatedAt));
    if(Math.abs(Date.parse(a.updatedAt)-Date.parse(b.updatedAt))>60000)continue;
    seen.add(identity(a));
    for(const q of pair)out.push({...q,bookmakerKey:canonicalPropBook(q),updatedAt:new Date(t).toISOString()});
  }
  return out;
}

// One centrally reserved event per slot across all shards, including retries.
// Fail closed when the account does not advertise the free object allowance.
// Budget two objects per reservation (usage response + at most one event),
// leaving 100 objects of the 2,500 allowance as a local calendar-month buffer.
// The provider usage gate also enforces its own rolling billing interval.
export async function reserveEvent(env,storage,slot,now) {
  if(!env.SPORTSGAMEODDS_API_KEY||!storage?.transaction||!Number.isSafeInteger(slot)||slot%900000||
    now<slot||now-slot>=600000)return false;
  const date=new Date(now).toISOString().slice(0,10),month=date.slice(0,7);
  return storage.transaction(async tx=>{
    const old=await tx.get("sgo:v1");
    const daily=old?.date===date?old.daily:0,monthly=old?.month===month?old.monthly:0;
    if(old?.slot>=slot||daily>=60||monthly>=1200||now<Number(await tx.get("sgo:pause")??0))return false;
    await tx.put("sgo:v1",{slot,date,month,daily:daily+1,monthly:monthly+1});
    return true;
  });
}

export async function supplement(env,league,lines,quotes,slot,now) {
  const startedAt=now??Date.now();
  const key=env.SPORTSGAMEODDS_API_KEY,leagueID=leagueIDs[league];
  if(!key||!leagueID)return;
  const times=[...new Set(lines.filter(l=>l.sides.some(s=>s.tier==="standard")&&l.period==="Full game")
    .map(l=>Date.parse(l.eventStart)).filter(t=>t>startedAt&&day.format(t)===day.format(startedAt)))].sort((a,b)=>a-b);
  if(!times.length)return;
  const start=times[Math.floor(slot/900000)%times.length];
  let stage="usage";
  const read=async path=>{
    let response;
    try {
      // The Worker compatibility date predates fetch_redirect_error.
      // Do not follow redirects or transmit credentials to another origin.
      response=await fetch("https://api.sportsgameodds.com/v2/"+path,{
        headers:{"x-api-key":key,Accept:"application/json"},cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(5500)});
    } catch(error) {
      throw Error(error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":"network_error");
    }
    if(!response.ok) {
      const error=Error("http_"+response.status);
      const retry=response.headers.get("Retry-After");
      error.resumeAt=Math.max(startedAt+3600000,/^\d+$/.test(retry??"")?startedAt+1000*Number(retry):Date.parse(retry)||0);
      throw error;
    }
    let body;
    try {body=await response.json();} catch {throw Error("invalid_json");}
    if(body?.success!==true)throw Error("invalid_response");
    return body.data;
  };
  try {
    const account=await read("account/usage"),m=account?.rateLimits?.["per-month"],minute=account?.rateLimits?.["per-minute"];
    // v2 documents hyphenated usage fields, and the Amateur plan is free.
    // https://sportsgameodds.com/docs/endpoints/getUsageData
    // The usage result itself counts as at least one object.
    if(account?.isActive!==true||account?.tier!=="amateur"||m?.["max-entities"]!==2500||
       !Number.isInteger(m["current-entities"])||m["current-entities"]<0||m["current-entities"]>=2475||
       minute?.["max-requests"]!==10||!Number.isInteger(minute["current-requests"])||
       minute["current-requests"]<0||minute["current-requests"]>=9)
      return {status:"free_quota_unconfirmed_or_low",league,stage};
    stage="events";
    const query=new URLSearchParams({leagueID,limit:"1",oddsAvailable:"true",started:"false",
      startsAfter:new Date(start-1000).toISOString(),startsBefore:new Date(start+1000).toISOString()});
    const events=await read("events?"+query);
    if(!Array.isArray(events)||events.length!==1)return {status:"no_unique_event",league,stage};
    stage="match";
    const additions=pairedQuotes(events[0],league,lines,quotes,now??Date.now());
    for(const q of additions)quotes.push(q);
    const exact=additions.filter(q=>q.side==="MORE"&&lines.some(l=>String(l.eventId)===String(q.eventId)&&
      normal(l.player)===normal(q.player)&&l.market===q.market&&l.period===q.period&&l.line===q.line&&
      l.sides.some(s=>s.tier==="standard")));
    return {status:additions.length?"matched":"no_new_pairs",league,stage,pairs:additions.length/2,
      exactPairs:exact.length,otherLinePairs:additions.length/2-exact.length,
      books:[...new Set(additions.map(x=>x.bookmakerKey))]};
  } catch(error){
    // Diagnostic values are allowlisted. Never return exception messages,
    // account data, credentials, response bodies, or request URLs.
    const http=/^http_[1-5]\d{2}$/.test(error?.message);
    const reason=["timeout","network_error","invalid_json","invalid_response"].includes(error?.message)?error.message:"unexpected_response";
    return {status:http?error.message:"unavailable",league,stage,...(!http?{reason}:{}),
      ...(Number.isFinite(error?.resumeAt)?{resumeAt:error.resumeAt}:{})};
  }
}

// The coordinator already reserved one read for each targeted slot.
// On ordinary UTC days: 576 injury + 23*16 full + 35 targeted + 2 evening
// fallback + 19 optional = 1000. No optional reads on DST transitions.
export async function extraTarget(storage,slot,available,{evidence=false}={}) {
  // A second sport is necessary only for a second odds request. A planned
  // same-sport evidence read can instead consume this very same reservation.
  // The writer still requires live free headroom after the base odds read.
  if(available<1||available<2&&!evidence||!storage?.transaction||slot%900000)return false;
  const date=new Date(slot).toISOString().slice(0,10);
  const utc=Date.parse(date+"T00:00:00Z");
  const hour=new Intl.DateTimeFormat("en-GB",{timeZone:"America/Los_Angeles",hour:"2-digit",hourCycle:"h23"});
  if(hour.format(utc)!==hour.format(utc+86400000))return false;
  return storage.transaction(async tx=>{
    const base=await tx.get("coverageReads"),prior=await tx.get("sgo:additional");
    const count=prior?.date===date?prior.count:0;
    if(base?.day!==date||base.slot!==slot||base.count>37||prior?.slot>=slot||count>=19)return false;
    if(base.count%2===0&&base.count<34)return false;
    await tx.put("sgo:additional",{date,slot,count:count+1});
    return true;
  });
}
