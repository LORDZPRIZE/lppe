import {PROPLINE_SPORTS} from "./player-availability.js";
import {assessOffers,team} from "./prop-evidence.js";
import {readPropResearchFeed} from "./prop-research-feed.js";

const key="free-board/v1";
const basketball={player_points:"Points",player_rebounds:"Rebounds",player_assists:"Assists",player_threes:"Three-pointers",player_points_rebounds_assists:"Points + Rebounds + Assists"};
const football={player_pass_yds:"Passing yards",player_rush_yds:"Rushing yards",player_reception_yds:"Receiving yards",player_receptions:"Receptions"};
const hockey={player_shots_on_goal:"Shots on goal",player_points:"Points",player_assists:"Assists",player_goals:"Goals",player_saves:"Saves"};
const baseball={pitcher_strikeouts:"Pitcher strikeouts",batter_hits:"Hits",batter_total_bases:"Total bases"};
const markets={basketball,football,hockey,baseball};
const books=["draftkings","fanduel","betmgm","caesars","betrivers","pinnacle"];
const fresh=(at,now)=>typeof at==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(at) && Date.parse(at)<=now && now-Date.parse(at)<1800000;
const active=o=>o && !o.suspended && !o.is_suspended && !o.restricted && !o.is_restricted &&
  o.available!==false && !o.is_live && !o.started && (!o.status || ["active","scheduled","open","upcoming","pre"].includes(o.status));

export function parseSport(rows,leagueKey,now) {
  const sport=PROPLINE_SPORTS[leagueKey];
  const league=({ncaam:"CBB",ncaaw:"WCBB"})[leagueKey]??leagueKey.toUpperCase();
  const map=markets[sport.split("_")[0]];
  const lines=[],quotes=[];
  for(const game of rows) {
    if(!active(game) || game.sport_key!==sport || !game.id || !(Date.parse(game.commence_time)>now)) continue;
    for(const book of game.bookmakers??[]) {
      if(!active(book) || (book.key!=="prizepicks" && !books.includes(book.key))) continue;
      for(const m of book.markets??[]) {
        if(!active(m) || !Object.hasOwn(map,m.key) || !fresh(m.last_update,now)) continue;
        for(const o of m.outcomes??[]) {
          if(!active(o) || !["Over","Under"].includes(o.name) || !Number.isFinite(o.point) ||
            typeof o.description!=="string" || !o.description.trim()) continue;
          const side=o.name==="Over"?"more":"less";
          const row={league,player:o.description.trim(),market:map[m.key],line:o.point,
            eventStart:game.commence_time,period:"Full game"};
          if(book.key==="prizepicks") {
            const tier=o.dfs_odds_type??m.dfs_odds_type;
            if(!["standard","goblin","demon"].includes(tier) || (tier!=="standard" && side==="less")) continue;
            lines.push({...row,team:team(game.home_team),opponent:team(game.away_team),id:o.book_outcome_id,observedAt:m.last_update,sides:[{side,tier}]});
          } else if(league==="NBA" && Number.isFinite(o.price) && Math.abs(o.price)>=100) {
            quotes.push({...row,eventId:game.id,homeTeam:game.home_team,awayTeam:game.away_team,
              bookmakerKey:book.key,bookmaker:book.title,americanOdds:o.price,updatedAt:m.last_update,side:side.toUpperCase()});
          }
        }
      }
    }
  }
  return {lines,quotes};
}

export function flatten(lines,assessments,now) {
  const offers=[];
  for(const [i,line] of lines.entries()) {
    if(!fresh(line.observedAt,now) || !(Date.parse(line.eventStart)>now)) continue;
    const evidence=assessments[i];
    for(const {side,tier} of line.sides) {
      const offer={league:line.league,player:line.player,market:line.market,line:line.line,
        eventStart:line.eventStart,period:line.period,observedAt:line.observedAt,side:side.toUpperCase(),tier};
      const decision=evidence?.decisions?.find(d=>d.side===side && d.tier===tier);
      if(line.league==="NBA" && tier==="standard" && line.id && evidence?.id===line.id && evidence.line===line.line &&
        evidence.observedAt===line.observedAt && decision?.status==="eligible" && decision.expiresAt>now &&
        Number.isFinite(evidence.forecasts?.market?.[side]??evidence.marketScore?.[side])) {
        offer.score=evidence.forecasts?.market?.[side]??evidence.marketScore[side];
        offer.expiresAt=decision.expiresAt;
      }
      offers.push(offer);
    }
  }
  return offers;
}

// One coordinated poll per selected slot. Never use the synthetic DFS price
// as independent evidence. Store only the selections, not the book payload.
export async function collectFreeBoard(env,slot,loadContext,storage) {
  const reports={},offers=[];
  const checkedAt=new Date().toISOString();
  for(const [league,sport] of Object.entries(PROPLINE_SPORTS)) {
    const map=markets[sport.split("_")[0]];
    if(Date.now()<Number(await storage.get("propLineResume")??0)) {reports[league]="cooldown";continue;}
    let stage="request";
    try {
      const url=new URL("https://api.prop-line.com/v1/sports/"+sport+"/odds");
      url.search=new URLSearchParams({markets:Object.keys(map).join(","),max_age:"1500",includeBookIds:"true",
        bookmakers:league==="nba"?["prizepicks",...books].join(","):"prizepicks"}).toString();
      const response=await fetch(url.href,{headers:{Accept:"application/json","X-API-Key":env.PROPLINE_API_KEY},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(12000)});
      if(response.status===429 || response.status===503) {
        const retry=response.headers.get("Retry-After");
        await storage.put("propLineResume",Math.max(Date.now()+3600000,
          (/^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry))||Date.now()+3600000));
      }
      if(!response.ok) {reports[league]="HTTP "+response.status;continue;}
      stage="response";
      const body=await response.json();
      const rows=[body,body?.events,body?.data,body?.data?.events,body?.odds,body?.data?.odds,body?.results].find(Array.isArray);
      if(!rows) {reports[league]="unexpected odds format";continue;}
      stage="parse";
      const {lines,quotes}=parseSport(rows,league,Date.now());
      let assessed=[];
      if(league==="nba" && lines.length && quotes.length) {
        try {
          const context=await loadContext({lines},{cachedQuotesOnly:true});
          for(const row of lines) {
            const matches=(context.players??[]).filter(player=>
              player.player.trim().toLowerCase()===row.player.toLowerCase() &&
              [row.team,row.opponent].includes(team(player.team)));
            if(matches.length!==1) row.team=null;
            else if(team(matches[0].team)===row.opponent) [row.team,row.opponent]=[row.opponent,row.team];
          }
          assessed=assessOffers(lines,{...context,quotes},Date.now());
        } catch {reports[league]="evidence unavailable";}
      }
      offers.push(...flatten(lines,assessed,Date.now()));
      reports[league]??=lines.length?"current":rows.length?"no fresh matching lines":"no events";
    } catch (err) {reports[league]=stage+" "+(err?.name==="TimeoutError"?"timeout":"failed");}
  }
  const snapshot={checkedAt,offers,reports,slot};
  await env.PRIZEPICKS_BOARD.put(key,JSON.stringify(snapshot),{expirationTtl:7200});
  console.log("Free board",JSON.stringify({checkedAt,reports,sides:offers.length}));
}

export async function combinedFeed(env,readBoard,now=Date.now()) {
  const external=await readPropResearchFeed(env,now);
  if(external.status!=="not_connected" || !env.PRIZEPICKS_BOARD || !env.PRIZEPICKS_API_KEY && !env.PROPLINE_API_KEY) return external;
  const kv=env.PRIZEPICKS_BOARD;
  const snapshot=await kv.get(key,"json");
  const board=env.PRIZEPICKS_API_KEY ? await readBoard() : null;
  const rows=board?.connected && !board.savedBoard ? board.lines??[] : [];
  const evidence=new Map((board?.evidence??[]).map(row=>[row.id,row]));
  const native=flatten(rows,rows.map(row=>evidence.get(row.id)),now);
  const live=fresh(snapshot?.checkedAt,now);
  const supplemental=live?snapshot.offers.filter(o=>fresh(o.observedAt,now) && Date.parse(o.eventStart)>now):[];
  const offers=[...native,...supplemental];
  const checkedAt=[native.length?board.lastSuccessfulCheckAt:null,live?snapshot.checkedAt:null].filter(Boolean).sort().at(-1);
  const failed=live && Object.values(snapshot.reports??{}).length===8 &&
    Object.values(snapshot.reports).every(v=>["unavailable","request failed","request timeout","response failed","parse failed"].includes(v));
  return {retrySlot:failed?snapshot.slot:undefined,status:offers.length?"current":failed?"unavailable":live?"empty":snapshot||rows.length?"stale":"waiting",
    checkedAt,offers,reports:snapshot?.reports,partial:true};
}
