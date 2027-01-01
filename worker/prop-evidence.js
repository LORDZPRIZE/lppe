import {teamCode} from "../fanduel-optimizer.js";
import {propHoldout} from "./prop-holdout.js";
import {discreteMarketProbabilities,minutesAdjustedMarket,pregameObservations} from "../nba-projection-research.js";

const prefix = "prop-evidence/";
const ageLimit = 30 * 60000;
const day = 86400000;
const version = "nba-history-v1";
const marketMinimum = .60;
const markets = new Map([
  ["points",[[0],4]],["rebounds",[[1],1.5]],["assists",[[2],1.5]],["three-pointers",[[3],1]],
  ["points + rebounds + assists",[[0,1,2],5]],["points + rebounds",[[0,1],4]],
  ["points + assists",[[0,2],4]],["rebounds + assists",[[1,2],2.5]]
]);
const aliases = {"3-pointers made":"three-pointers","3-pt made":"three-pointers",
  "pts+rebs+asts":"points + rebounds + assists","pts+rebs":"points + rebounds",
  "pts+asts":"points + assists","rebs+asts":"rebounds + assists"};
export const team = value => teamCode(String(value ?? "").trim().replace(/^(?:@|vs\.?)[ ]*/i,""),"NBA");
export const name = value => String(value ?? "").normalize("NFD").replace(/\p{Mark}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
export function market(value) {
  const key=String(value ?? "").trim().toLowerCase();
  return Object.hasOwn(aliases,key) ? aliases[key] : key;
}
// Each source segment is a proven consecutive run of observed club games.
// Prefer the newest run, and on the same anchor the longest agreeing run.
// Do not union disjoint shards or ignore conflicting overlapping boxes.
function mergeResearch(a,b) {
  if(!Array.isArray(a))return b;
  if(!Array.isArray(b))return a;
  const ordered=rows=>[...rows].filter(g=>Number.isFinite(Date.parse(g?.date))).sort((x,y)=>Date.parse(y.date)-Date.parse(x.date));
  a=ordered(a);b=ordered(b);
  if(!a.length)return b;
  if(!b.length)return a;
  const first=Date.parse(a[0].date)-Date.parse(b[0].date);
  const [current,other]=first>0||first===0&&a.length>=b.length?[a,b]:[b,a];
  const index=new Map(other.map(g=>[Date.parse(g.date),g]));
  const currentIndex=new Map(current.map(g=>[Date.parse(g.date),g]));
  const recentOther=Date.parse(other[0].date),oldOther=Date.parse(other.at(-1).date),
    recentCurrent=Date.parse(current[0].date),oldCurrent=Date.parse(current.at(-1).date);
  const conflicts=[];
  for(const [at,g] of currentIndex)if(at<=recentOther&&at>=oldOther){
    const same=index.get(at);
    if(!same||g.minutes!==same.minutes||JSON.stringify(g.values)!==JSON.stringify(same.values))conflicts.push(at);
  }
  for(const at of index.keys())if(at<=recentCurrent&&at>=oldCurrent&&!currentIndex.has(at))conflicts.push(at);
  if(conflicts.length)return current.filter(g=>Date.parse(g.date)>Math.max(...conflicts));
  // Append only the older tail of a proven, agreeing overlap. Never
  // bridge disjoint schedules or treat duplicates as extra appearances.
  if(recentOther<oldCurrent || currentIndex.size!==current.length || index.size!==other.length)return current;
  return current.concat(other.filter(g=>Date.parse(g.date)<oldCurrent)).slice(0,30);
}
// A player can appear in both schedule shards. Keep both sets of games so
// pregameObservations can deduplicate matches and drop disagreeing box scores.
export function mergePropHistory(parts) {
  const players = new Map();
  for (const row of parts.flatMap(part => part.players)) {
    const club = team(row.team), player = name(row.player);
    if (!row.id || !club || !player) continue;
    const key = JSON.stringify([String(row.id),club]);
    const prior = players.get(key);
    if (prior === null) continue;
    if (prior && name(prior.player)!==player) {
      players.set(key,null);
      continue;
    }
    const games = Array.isArray(row.games) ? row.games : [];
    if (prior) {
      prior.games.push(...games);
      const research=mergeResearch(prior.researchGames,row.researchGames);
      if(Array.isArray(research))prior.researchGames=research;
    }
    else players.set(key,{...row,games:[...games]});
  }
  return [...players.values()].filter(Boolean);
}

function pregameStarter(starters,club,game,now) {
  const gameStart=Date.parse(game.start);
  const matching = starters.filter(item => team(item?.team)===club && Date.parse(item.start)===gameStart);
  if (matching.length!==1) return null;
  const [row] = matching, ids=row.starterIds;
  const qualified=t=>typeof t==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(t);
  if(String(row.eventId??"")!==String(game.id)||!qualified(row.start)||!qualified(row.checkedAt)||!fresh(row.checkedAt,now)||
     !Array.isArray(ids)||ids.length!==5||!ids.every(p=>p?.id&&name(p.player))||
     new Set(ids.map(p=>String(p.id))).size!==5||new Set(ids.map(p=>name(p.player))).size!==5||
     !Array.isArray(row.starters)||row.starters.length!==5||new Set(row.starters.map(name)).size!==5||
     !ids.every(p=>row.starters.map(name).includes(name(p.player))))return null;
  return {ids:new Map(ids.map(p=>[String(p.id),name(p.player)])),checkedAt:row.checkedAt};
}

const average = values => values.reduce((sum,n)=>sum+n,0)/values.length;
const fresh = (value,now) => {
  const age = now-Date.parse(value);
  return age >= 0 && age < ageLimit;
};
export const riskyAvailabilityStatus = status =>
  /^(?:out|inactive|suspended|doubtful|questionable|gtd|day[\s-]+to[\s-]+day|game[\s-]+time decision)\b/i.test(String(status ?? "").trim());
const bookAliases = new Map([["thescorebet","penn"],["scorebet","penn"],["espnbet","penn"],["barstool","penn"],["fanduelus","fanduel"],["draftkingsus","draftkings"],["hardrock","hardrockbet"],["hardrocksportsbook","hardrockbet"]]);
export function canonicalPropBook(quote) {
  const key = name(quote?.bookmakerKey).replace(/sportsbook$/,"");
  const display = name(quote?.bookmaker).replace(/sportsbook$/,"");
  const normalized = bookAliases.get(key) ?? key;
  const label = bookAliases.get(display) ?? display;
  return ["fanduel","draftkings","penn"].includes(label) ? label : normalized || label;
}

// Conservatively count shared-price platforms once. Select a complete fresh
// pair; never assemble an Over and Under from different sportsbook brands.
export function independentBookPairs(rows,bookOf=r=>r.book,timeOf=r=>Date.parse(r.at)) {
  const groups=new Map();
  const family=book=>["unibet","ballybet","betparx"].includes(book)?"kambi":book;
  for(const row of rows) {
    const book=bookOf(row),key=family(book),previous=groups.get(key);
    if(!previous || timeOf(row)>timeOf(previous) ||
      timeOf(row)===timeOf(previous)&&book.localeCompare(bookOf(previous))<0) groups.set(key,row);
  }
  return [...groups.values()];
}

const confirmsAvailability = status => /^(?:available|active|confirmed available)$/i.test(String(status).trim());
// Positive availability must identify a real instant, not an implicit local clock.
const qualifiedReportClock=value=>typeof value==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(value);

export function currentNBAGameReport(report,{start,athleteId,player,club},now) {
  if(!report||!qualifiedReportClock(report.eventStart)||Date.parse(report.eventStart)!==start)return false;
  if(qualifiedReportClock(report.updatedAt)&&Number.isFinite(Date.parse(report.updatedAt)))return fresh(report.updatedAt,now);
  // Without an observation clock, only an exact athlete and game adverse
  // declaration can affect clearance. Never guess a timezone or freshness.
  return !!athleteId&&String(report.id??"")===String(athleteId)&&name(report.player)===name(player)&&
    team(report.team)===club&&riskyAvailabilityStatus(report.status);
}

export function propAvailabilityExpiry(availability,player,club,gameStart,now) {
  if (!qualifiedReportClock(availability?.checkedAt) || !fresh(availability.checkedAt,now) || !Array.isArray(availability.reports)) return 0;
  const verified = availability.reports.filter(report=>report && name(report.player)===name(player) &&
    team(report.team)===team(club) && confirmsAvailability(report.status) &&
    qualifiedReportClock(report.updatedAt) && qualifiedReportClock(report.eventStart) &&
    fresh(report.updatedAt,now) && Date.parse(report.eventStart)===gameStart);
  if (!verified.length) return 0;
  return Math.min(Date.parse(availability.checkedAt),Math.max(...verified.map(report=>Date.parse(report.updatedAt))))+ageLimit;
}

const outAvailabilityStatus = status => /^out\b/i.test(String(status ?? "").trim());
const east = new Intl.DateTimeFormat("en-US",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"America/New_York"});
function dateKey(time) {
  const fields = Object.fromEntries(east.formatToParts(time).map(x=>[x.type,x.value]));
  return fields.year+fields.month+fields.day;
}

function boxProbability(line,values,floor) {
  const above = values.filter(value=>value>line).length;
  const below = values.filter(value=>value<line).length;
  if (above+below < 4) return null;
  const push = Number.isInteger(line) ? (values.length-above-below+.5)/(values.length+1) : 0;
  let conditional = (above+2)/(above+below+4);
  if (line%1 === .5) {
    const projection = average(values);
    const spread = Math.max(floor,Math.sqrt(values.reduce((sum,n)=>sum+(n-projection)**2,0)/(values.length-1)));
    conditional = .7*conditional+.3*(.8*discreteMarketProbabilities({projection,spread},line).more+.1);
  }
  return {more:conditional*(1-push),less:(1-conditional)*(1-push),push};
}

function consensus(quotes,offer,game,now) {
  if (offer.line%1 !== .5) return {reason:"line_not_half_point"};
  const expected = game.teams.map(team).sort().join("/");
  const matching = quotes.filter(row=>row && (row.period==null || String(row.period).trim().toLowerCase()==="full game") &&
    name(row.player)===name(offer.player) && market(row.market)===market(offer.market) &&
    row.line===offer.line && Boolean(row.eventId) && fresh(row.updatedAt,now) && Date.parse(row.eventStart)>now &&
    Math.abs(Date.parse(row.eventStart)-Date.parse(game.start))<=15*60000 &&
    [row.homeTeam,row.awayTeam].map(team).sort().join("/")===expected);
  if (!matching.length) return {reason:"no_fresh_exact_quote"};
  if (new Set(matching.map(row=>row.eventId)).size !== 1) return {reason:"ambiguous_sportsbook_event"};
  const books = new Map();
  for (const quote of matching) {
    const key = canonicalPropBook(quote);
    if (!key || key==="prizepicks" || !["MORE","LESS"].includes(quote.side) || !Number.isFinite(quote.americanOdds) ||
        Math.abs(quote.americanOdds)<100) continue;
    const time = Date.parse(quote.updatedAt);
    if (!books.has(key) || time>books.get(key).time) books.set(key,{time,MORE:new Set(),LESS:new Set()});
    const book = books.get(key);
    if (time===book.time) book[quote.side].add(quote.americanOdds);
  }
  const implied = odds=>odds>0 ? 100/(odds+100) : -odds/(100-odds);
  const estimates = [...books.entries()].filter(([,book])=>book.MORE.size===1 && book.LESS.size===1).map(([bookmaker,book])=>{
    const [moreOdds]=book.MORE, [lessOdds]=book.LESS;
    const more=implied(moreOdds), less=implied(lessOdds);
    return {bookmaker,moreOdds,lessOdds,more:more/(more+less),time:book.time,total:more+less};
  });
  const validEstimates=independentBookPairs(estimates.filter(book=>book.total>=.98&&book.total<=1.25),r=>r.bookmaker,r=>r.time);
  if (validEstimates.length<2) return {reason:"too_few_two_sided_books"};
  const ordered=validEstimates.map(item=>item.more).sort((a,b)=>a-b);
  const more=(ordered[(ordered.length-1)>>1]+ordered[ordered.length>>1])/2;
  return {forecast:{more,less:1-more,push:0,books:validEstimates.length,estimates:validEstimates,
    expiresAt:Math.min(...validEstimates.map(item=>item.time+ageLimit))}};
}

// Independent schedule time may be the advertised tip while the odds
// provider uses an estimated start. Match one game by both clubs within
// the existing 15-minute window, without changing the provider identity.
export function matchingNBAEvent(offer,schedule,now) {
  const start=Date.parse(offer.eventStart),club=team(offer.team),opponent=team(offer.opponent);
  if(!club||!opponent||club===opponent||!(start>now))return null;
  const games=(Array.isArray(schedule)?schedule:[]).filter(game=>game?.id&&Array.isArray(game.teams)&&
    typeof game.start==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(game.start)&&
    Math.abs(Date.parse(game.start)-start)<=15*60000&&Date.parse(game.start)>now&&game.teams.map(team).includes(club));
  if(games.length!==1||new Set(games[0].teams.map(team)).size!==2||!games[0].teams.map(team).includes(opponent))return null;
  return games[0];
}

// Direct clearance is already qualified by confirmed() against the exact
// odds event and athlete. Keep its original clock when the independently
// matched NBA schedule differs by a few minutes; a general injury list or
// expected lineup cannot be passed as this evidence.
function directAvailabilityExpiry(offer,proof,club,now) {
  if(!proof||proof.reason||!offer.eventId||!offer.playerId||String(proof.eventId)!==String(offer.eventId)||
     String(proof.playerId)!==String(offer.playerId)||proof.eventStart!==offer.eventStart||team(proof.club)!==club||
     !Number.isFinite(proof.until)||!(proof.until>now&&proof.until<=now+ageLimit)||
     !/^(?:Confirmed (?:active|starter|starting_goalie|goalie_starter|bench)|Game report available|NBA official available)$/.test(proof.source??""))return 0;
  return proof.until;
}

// Participation is independent of the market model. A research-only NBA
// market may reuse an explicit game report, but not a name-only generic
// injury entry or projected starter. Require the same unique independently
// matched game and athlete used by the supported NBA model.
export function nbaExplicitGameClearance(offer,context,now) {
  const game=matchingNBAEvent(offer,context.schedule,now);
  const club=team(offer.team), athlete=name(offer.player);
  if(!game||!offer.playerId||!offer.eventId||!athlete)return null;
  const known=(context.players??[]).filter(p=>p.id&&name(p.player)===athlete&&game.teams.map(team).includes(team(p.team)));
  if(known.length!==1||team(known[0].team)!==club)return null;
  const id=String(known[0].id),start=Date.parse(game.start);
  const reports=(context.gameReports??[]).filter(r=>currentNBAGameReport(r,{start,athleteId:id,player:offer.player,club},now)&&
    (String(r.id??"")===id||name(r.player)===athlete));
  if(reports.some(r=>String(r.id??"")!==id||name(r.player)!==athlete||team(r.team)!==club||
     riskyAvailabilityStatus(r.status)))return null;
  // Never overturn adverse independent injury evidence with a research
  // clearance; the supported model retains its existing separate gates.
  if((context.availability?.reports??[]).some(r=>r&&name(r.player)===athlete&&team(r.team)===club&&riskyAvailabilityStatus(r.status)))return null;
  const clocks=reports.filter(r=>confirmsAvailability(r.status)&&qualifiedReportClock(r.updatedAt)&&fresh(r.updatedAt,now))
    .map(r=>Date.parse(r.updatedAt));
  const reportUntil=clocks.length?Math.max(...clocks)+ageLimit:0;
  // A complete confirmed five is another independent positive source.
  // A name-only lineup or a list for a different event cannot be reused.
  const lineup=pregameStarter(context.starters??[],club,game,now);
  const starterUntil=lineup?.ids.get(id)===athlete?Date.parse(lineup.checkedAt)+ageLimit:0;
  // A later cache recheck can already have an exact confirmed roster.
  // Reuse that proof only after the independent identity and hold gates
  // above, and never renew its original observation clock.
  const directUntil=directAvailabilityExpiry(offer,context.directAvailability,club,now);
  if(directUntil>Math.max(reportUntil,starterUntil))
    return {until:directUntil,source:context.directAvailability.source};
  if(starterUntil>reportUntil)return {until:starterUntil,source:"Confirmed starter"};
  return reportUntil?{until:reportUntil,source:reports.some(r=>r.source==="NBA official report"&&confirmsAvailability(r.status)&&Date.parse(r.updatedAt)+ageLimit===reportUntil)?"NBA official available":"Game report available"}:null;
}

export function assessOffers(lines,context,now) {
  const {schedule=[],players=[],availability,starters=[],quotes=[]} = context;
  return lines.map(offer=>{
    const stat = market(offer.market);
    const start = Date.parse(offer.eventStart);
    const row = {...offer,sport:"NBA",stat,start:Number.isFinite(start)?start:null};
    const pass = reason=>({...row,decisions:offer.sides.map(side=>({...side,status:"pass",reason}))});
    if (!markets.has(stat) || offer.period.toLowerCase()!=="full game") return pass("unsupported_market");
    if (!(start>now) || !fresh(offer.observedAt,now)) return pass("stale_or_started");
    const club = team(offer.team), opponent = team(offer.opponent);
    const game=matchingNBAEvent(offer,schedule,now);
    if(!game)return pass("ambiguous_matchup");
    row.eventId=String(game.id);
    row.start=Date.parse(game.start);
    const known = players.filter(player=>player.id && team(player.team)===club && name(player.player)===name(offer.player));
    if (!known.length) return pass("player_history_missing");
    if (known.length>1) return pass("ambiguous_player");
    const player=known[0];
    row.playerId=String(player.id);
    const [columns,floor]=markets.get(stat);
    const value=values=>columns.reduce((sum,column)=>sum+values[column],0);
    const observations=windowDays=>pregameObservations(player.games,now,{limit:6,windowDays})
      .filter(item=>Number.isFinite(value(item.values ?? [])));
    const recent=observations(14);
    // Require two recent games for role evidence and at least four total.
    // Supplement a short slate only. Never replace a complete recent sample.
    const gamesBefore=recent.length>=2 && recent.length<4 ? observations(21) : recent;
    const values=gamesBefore.map(item=>value(item.values));
    const model=values.length>=4 ? boxProbability(offer.line,values,floor) : null;
    const lineup=pregameStarter(starters,club,game,now);
    const starter=lineup?lineup.ids.get(row.playerId)===name(offer.player):undefined;
    const {forecast:baseline=null,reason:marketIssue}=consensus(quotes,offer,game,now);
    const roleModel=minutesAdjustedMarket(gamesBefore,value,{starter,marketFloor:floor});
    row.forecasts={stats:model,market:baseline,roleChallenger:discreteMarketProbabilities(roleModel,offer.line)};
    row.history=gamesBefore;
    row.starter=starter ?? null;
    const injuries=(Array.isArray(availability?.reports) ? availability.reports : []).filter(report=>report && team(report.team)===club && name(report.player)===name(offer.player));
    const injury=injuries.filter(item=>Date.parse(item.updatedAt)<=now).sort((a,b)=>
      Date.parse(b.updatedAt)-Date.parse(a.updatedAt) || Number(riskyAvailabilityStatus(b.status))-Number(riskyAvailabilityStatus(a.status)))[0];
    row.availability=injury ?? null;
    const injuryAge=now-Date.parse(injury?.updatedAt);
    const injuryStatus=injury?.status ?? "";
    // Game reports carry their own source timestamps. Keep them separate so a
    // positive roster listing cannot supersede a conflicting injury report.
    // Check related current evidence before narrowing to exact reports.
    // An exact adverse declaration also vetoes with an unknown source clock.
    const evidence={start:row.start,athleteId:row.playerId,player:offer.player,club};
    const relatedReports=(context.gameReports??[]).filter(report=>currentNBAGameReport(report,evidence,now)&&
      (String(report.id??"")===row.playerId || name(report.player)===name(offer.player)));
    const gameReports=relatedReports.filter(report=>String(report.id??"")===row.playerId &&
      team(report.team)===club && name(report.player)===name(offer.player));
    const reportIdentityConflict=relatedReports.length!==gameReports.length;
    const injuryHold=riskyAvailabilityStatus(injuryStatus) &&
      (injuryAge<=36*3600000 || (outAvailabilityStatus(injuryStatus) && Date.parse(injury.returnDate)>row.start && injuryAge<30*day));
    const held=reportIdentityConflict || injuryHold || injuries.some(r=>Date.parse(r.eventStart)===row.start &&
      fresh(r.updatedAt,now) && riskyAvailabilityStatus(r.status)) || gameReports.some(report=>riskyAvailabilityStatus(report.status));
    const clearanceTimes=gameReports.filter(report=>confirmsAvailability(report.status)&&
      qualifiedReportClock(report.eventStart)&&qualifiedReportClock(report.updatedAt))
      .map(report=>Date.parse(report.updatedAt)+ageLimit);
    const current=gamesBefore.slice(0,2), prior=gamesBefore.slice(2);
    const roleUncertain=prior.length<2 || average(current.map(item=>item.minutes))<18 ||
      Math.abs(average(current.map(item=>item.minutes))-average(prior.map(item=>item.minutes)))>=7 ||
      (starter!==undefined && current.some(item=>item.starter!==starter)) ||
      (starter===undefined && new Set(gamesBefore.map(item=>item.starter)).size>1);
    const directUntil=injuries.some(r=>riskyAvailabilityStatus(r.status))?0:
      directAvailabilityExpiry(offer,context.directAvailability,club,now);
    const availableUntil=Math.max(propAvailabilityExpiry(availability,offer.player,club,row.start,now),
      directUntil,...clearanceTimes,
      starter===true ? Date.parse(lineup.checkedAt)+ageLimit : 0);
    const sharedBlockers = [held ? "availability_hold" : !availableUntil ? "availability_unverified" : null,
      !model ? "insufficient_games" : roleUncertain ? "role_uncertain" : null, marketIssue].filter(Boolean);
    return {...row,availableUntil:held?0:availableUntil,decisions:offer.sides.map(side=>{
      const blockers = [...sharedBlockers];
      if (side.tier!=="standard") blockers.push("alternate_tier");
      if (baseline && baseline[side.side]<marketMinimum) blockers.push("market_below_threshold");
      if (model && model[side.side]<=.50) blockers.push("stats_opposes");
      if (baseline && model && Math.abs(baseline[side.side]-model[side.side])>.15) blockers.push("models_disagree");
      const reason = blockers[0] ?? null;
      return {...side,status:reason ? "pass" : "eligible",reason,expiresAt:reason ? null :
        Math.min(row.start,start,Date.parse(offer.observedAt)+ageLimit,baseline.expiresAt,availableUntil),
        ...(blockers.length>1 ? {blockers} : {})};
    })};
  });
}

export async function captureOffers(kv,board,scheduledAt,loadContext,now=Date.now()) {
  if (!board.lines.length) return [];
  const key=prefix+"capture/"+scheduledAt;
  const saved=await kv.get(key,"json");
  if (saved) return saved.rows;
  let context = {};
  try {context=await loadContext();} catch {}
  const assessedAt=Math.max(now,Date.now());
  const rows=assessOffers(board.lines,context,assessedAt);
  await kv.put(key,JSON.stringify({version,capturedAt:now,assessedAt,partial:board.partial,rows}),{expirationTtl:90*86400});
  return rows;
}

function outcome(row,games,now,{requireFinal=false}={}) {
  if (!row.start || now-row.start<4*3600000 || !row.eventId || !row.playerId) return null;
  const matching=games.filter(game=>String(game.id)===row.eventId &&
    Math.abs(Date.parse(game.start)-row.start)<=15*60000);
  if (matching.length!==1 || (requireFinal && matching[0].final!==true)) return null;
  const players=matching[0].players.filter(player=>String(player.id)===row.playerId && team(player.team)===team(row.team));
  if (players.length!==1) return null;
  const columns=markets.get(row.stat)?.[0];
  const values=players[0].values;
  if (!columns || !columns.every(column=>Number.isFinite(values?.[column]))) return null;
  const value=columns.reduce((sum,column)=>sum+values[column],0);
  return Number.isFinite(value) ? {value,result:value>row.line?"more":value<row.line?"less":"push"} : null;
}

// Freeze the first otherwise qualifying observation of each exact side.
// Measure only the extra sides a lower cutoff adds to the live baseline.
export function thresholdReview() {
  const first = new Map();
  function record(capture,row) {
    if (capture.version!==version || row.sport!=="NBA" || !row.eventId || !row.playerId ||
        !(capture.capturedAt<=capture.assessedAt && capture.assessedAt<row.start) ||
        row.line%1!==.5 || !(row.forecasts?.market?.books>=2)) return;
    for (const decision of row.decisions) {
      const {side,tier,status,reason,blockers} = decision;
      if (tier!=="standard" || !["more","less"].includes(side)) continue;
      const score=row.forecasts.market[side];
      const stats=row.forecasts.stats?.[side];
      if (!Number.isFinite(score) || score<.55 || score>1 || !Number.isFinite(stats) ||
          stats<=.5 || Math.abs(score-stats)>.15) continue;
      if (score>=marketMinimum) {
        if (status!=="eligible") continue;
      } else if (status!=="pass" || reason!=="market_below_threshold" ||
                 blockers?.some(b=>b!==reason)) continue;
      const key=JSON.stringify([row.eventId,row.playerId,row.stat,row.line,side]);
      const previous=first.get(key);
      if (previous && previous.time<=capture.assessedAt) continue;
      const result=row.outcome?.result;
      first.set(key,{time:capture.assessedAt,event:row.eventId,score,
        hit:["more","less"].includes(result) ? result===side : null});
    }
  }
  function summary() {
    const sides=[...first.values()];
    return [marketMinimum,.575,.55].map(cutoff=>{
      const baseline=cutoff===marketMinimum;
      const sample=sides.filter(s=>s.score>=cutoff && (baseline || s.score<marketMinimum));
      const graded=sample.filter(s=>s.hit!==null);
      const wins=graded.filter(s=>s.hit).length;
      return {cutoff,baseline,sides:sample.length,games:new Set(graded.map(s=>s.event)).size,
        wins,losses:graded.length-wins,ungraded:sample.length-graded.length,
        hitRate:graded.length ? wins/graded.length : null};
    });
  }
  return {record,summary};
}

export async function updateScorecard(kv,loadResults,now=Date.now()) {
  const groups=new Map(), seen=new Set(), days=new Map(), passReasons={};
  let cursor, archived=0, ungraded=0;
  const window=now-14*day;
  const holdout=propHoldout(now);
  const review=thresholdReview();
  const earliest=Math.min(window,holdout.earliestCapture);
  do {
    const listing=await kv.list({prefix:prefix+"capture/",cursor,limit:100});
    for (const {name:key} of listing.keys) {
      const capturedAt=Date.parse(key.slice((prefix+"capture/").length));
      if (capturedAt<earliest) continue;
      const capture=await kv.get(key,"json");
      if (!capture?.rows) continue;
      let dirty=false;
      for (const row of capture.rows) {
        if (!row.outcome && row.eventId && row.playerId && now-row.start>=4*3600000 && now-row.start<=14*day) {
          const date=dateKey(row.start);
          if (!days.has(date)) days.set(date,await loadResults(date).catch(()=>null));
          const results=days.get(date);
          if (typeof results?.partial==="boolean" && Array.isArray(results.results)) {
            // A missing box score elsewhere on the date does not invalidate
            // a uniquely matched, explicitly final game with verified stats.
            const result=outcome(row,results.results,now,{requireFinal:results.partial});
            if (result) {row.outcome=result; dirty=true;}
          }
        }
        holdout.record(capture,row);
        if (capturedAt<window) continue;
        review.record(capture,row);
        archived++;
        if (!row.outcome) ungraded++;
        for (const decision of row.decisions) {
          const key=[row.sport,row.id,row.line,decision.tier,decision.side];
          const id=JSON.stringify(key);
          if (seen.has(id)) continue;
          seen.add(id);
          const lane=[row.sport,row.stat,decision.side.toUpperCase()];
          const groupKey=JSON.stringify(lane);
          const group=groups.get(groupKey) ?? {sport:lane[0],market:lane[1],side:lane[2],seen:0,eligible:0,
            wins:0,losses:0,pushes:0,passed:0,passReasons:{},paired:0,marketBrier:0,statsBrier:0,challengerBrier:0,challengerPaired:0,challengerBaselineBrier:0,
            bins:Array.from({length:10},()=>({count:0,estimate:0,wins:0}))};
          group.seen++;
          if (decision.status==="eligible") group.eligible++;
          else {
            const reason=typeof decision.reason==="string" && /^[a-z_]+$/.test(decision.reason) &&
              !Object.hasOwn(Object.prototype,decision.reason) ? decision.reason : "unknown";
            group.passed++;
            group.passReasons[reason]=(group.passReasons[reason] ?? 0)+1;
            passReasons[reason]=(passReasons[reason] ?? 0)+1;
          }
          if (row.outcome) {
            const hit=Number(row.outcome.result===decision.side);
            if (decision.status==="eligible") {
              if (row.outcome.result==="push") group.pushes++;
              else group[hit ? "wins" : "losses"]++;
              const p=row.forecasts.market[decision.side];
              const bin=group.bins[Math.min(9,Math.floor(p*10))];
              bin.count++;bin.estimate+=p;bin.wins+=hit;
            }
            const {market,stats,roleChallenger}=row.forecasts ?? {};
            if (market && stats) {
              group.paired++;
              group.marketBrier+=(market[decision.side]-hit)**2;
              group.statsBrier+=(stats[decision.side]-hit)**2;
            }
            if (stats && roleChallenger) {
              group.challengerPaired++;
              group.challengerBaselineBrier+=(stats[decision.side]-hit)**2;
              group.challengerBrier+=(roleChallenger[decision.side]-hit)**2;
            }
          }
          groups.set(groupKey,group);
        }
      }
      if (dirty) await kv.put(key,JSON.stringify(capture),{expirationTtl:Math.max(86400,Math.ceil((capture.capturedAt+90*day-now)/1000))});
    }
    cursor=listing.list_complete ? undefined : listing.cursor;
  } while (cursor);
  const result={checkedAt:new Date(now).toISOString(),windowDays:14,archived,ungraded,passReasons,thresholds:review.summary(),groups:[...groups.values()],holdout:holdout.summary()};
  const previous=await kv.get(prefix+"scorecard","json");
  if (archived || result.holdout.groups.length || previous?.archived || previous?.holdout?.groups.length) {
    await kv.put(prefix+"scorecard",JSON.stringify(result));
  }
  return result;
}
