import {gameProfile,rosterReports} from "../../../worker/board-review.js";
import {defenses,gameReports} from "../../../worker/prop-insights.js";
import {pregameObservations} from "../../../nba-projection-research.js";
import {team as nbaTeamCode,name as athleteName} from "../../../worker/prop-evidence.js";
import {onRequestGet as serveNBAInjuryReport} from "./injury-report.js";
const json = body => Response.json(body,{headers:{"Cache-Control":"no-store"}});

async function getJson(url) {
  const response = await fetch(url,{headers:{Accept:"application/json"}});
  if (!response.ok) throw new Error("ESPN HTTP " + response.status);
  return response.json();
}

const espnNBA = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const pacificSlate = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",dateStyle:"short"});
const easternDate = new Intl.DateTimeFormat("en-US", {
  timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit"
});

function nbaDate(time) {
  const parts = Object.fromEntries(easternDate.formatToParts(time).map(({type,value}) => [type,value]));
  return parts.year + parts.month + parts.day;
}

async function cachedNBA(request, path, seconds, load) {
  const key = new Request(new URL("/lppe-nba-cache/" + path,request.url));
  const cached = await caches.default.match(key);
  if (cached) return cached.json();
  const data = await load();
  const response = json(data);
  response.headers.set("Cache-Control","public, max-age=" + seconds);
  try { await caches.default.put(key,response); } catch {}
  return data;
}

function playerBoxScores(summary,includeFantasy=false) {
  if (!Array.isArray(summary.boxscore?.players)) throw new Error("Missing NBA box scores");
  const results = [];
  for (const team of summary.boxscore.players) {
    for (const group of team.statistics || []) {
      const columns = ["minutes","points","rebounds","assists","threePointFieldGoalsMade-threePointFieldGoalsAttempted"]
        .map(key => group.keys?.indexOf(key) ?? -1);
      if (columns.includes(-1)) continue;
      for (const row of group.athletes || []) {
        if (row.didNotPlay || !row.athlete?.id || !row.athlete.displayName) continue;
        const [rawMinutes,points,rebounds,assists,threePointers] = columns.map(index => row.stats?.[index]);
        const [minutes,seconds = 0] = String(rawMinutes).split(":").map(Number);
        const played = minutes + seconds / 60;
        const counts = [points,rebounds,assists,String(threePointers).split("-")[0]];
        if (!(played > 0 && played <= 68) || seconds < 0 || seconds >= 60 || counts.some(value => !/^\d+$/.test(value))) continue;
        const extra=["steals","blocks","turnovers"].map(k=>row.stats?.[group.keys.indexOf(k)]);
        const fd=extra.every(v=>/^\d+$/.test(v)) ?
          Number(points)+1.2*rebounds+1.5*assists+3*(Number(extra[0])+Number(extra[1]))-extra[2] : null;
        results.push({...(includeFantasy?{fd}:{}),id:row.athlete.id,player:row.athlete.displayName,
          team:team.team.abbreviation,minutes:played,starter:row.starter,values:counts.map(Number)});
      }
    }
  }
  if (!results.length) throw new Error("Missing NBA player stats");
  return results;
}

// The ordinary six-game model deliberately samples a bounded number of
// summaries. For longer research windows, use only the contiguous sequence
// of completed club games whose exact player participation is documented.
// No request is made here and a missing summary/athlete is not a DNP.
function researchGame(summary,game,rows) {
  if(String(summary.header?.id)!==String(game.id)||
     summary.header?.competitions?.[0]?.status?.type?.completed!==true)return null;
  const observations=new Map();
  const add=(club,id,value)=>{
    const key=JSON.stringify([nbaTeamCode(club),String(id)]);
    if(observations.has(key)&&JSON.stringify(observations.get(key))!==JSON.stringify(value))observations.set(key,null);
    else observations.set(key,value);
  };
  for(const r of rows)add(r.team,r.id,{name:athleteName(r.player),date:game.date,minutes:r.minutes,values:r.values});
  for(const club of summary.boxscore.players??[])for(const group of club.statistics??[])for(const r of group.athletes??[])
    if(r.didNotPlay===true&&r.athlete?.id&&r.athlete.displayName)
      add(club.team?.abbreviation,r.athlete.id,{name:athleteName(r.athlete.displayName),dnp:true});
  return observations;
}

function contiguousResearch(player,finished,observed,missingDate) {
  const club=nbaTeamCode(player.team),name=athleteName(player.player);
  const recent=[...finished.values()].filter(g=>g.competitions?.[0]?.competitors?.some(x=>nbaTeamCode(x.team?.abbreviation)===club))
    .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const games=[];
  for(const game of recent){
    if(missingDate&&nbaDate(Date.parse(game.date))<=missingDate)break;
    const row=observed.get(game.id)?.get(JSON.stringify([club,String(player.id)]));
    if(!row||row.name!==name)break;
    if(!row.dnp)games.push({date:row.date,minutes:row.minutes,values:row.values});
    if(games.length===30)break;
  }
  return games;
}

function impliedPoints(game) {
  const competition=game.competitions?.[0];
  const line=competition?.odds?.[0];
  if (!Number.isFinite(line?.overUnder) || line.overUnder<150 || line.overUnder>320 ||
      !Number.isFinite(line.spread) || Math.abs(line.spread)>40) return null;
  const result={};
  for (const side of competition.competitors) {
    if (!["home","away"].includes(side.homeAway)) return null;
    result[nbaTeamCode(side.team?.abbreviation)]=(line.overUnder+(side.homeAway==="home"?-1:1)*line.spread)/2;
  }
  return result;
}

function slateGames(events,today,through,part) {
  const games = [...new Map(events.filter(game =>
    [2,3].includes(game.season?.type) && Number.isFinite(Date.parse(game.date)) &&
    pacificSlate.format(Date.parse(game.date)) >= today &&
    pacificSlate.format(Date.parse(game.date)) <= through).map(game => [game.id,game])).values()];
  games.sort((a,b) => Date.parse(a.date)-Date.parse(b.date) || a.id.localeCompare(b.id));
  return part === null ? games : games.filter((_,index) => index % 2 === part);
}

function sampleCompletedGames(events, teams, limit, normalize = code => code) {
  const candidates = [...events].sort((a,b) => Date.parse(b.date) - Date.parse(a.date))
    .map(game => ({game, clubs:(game.competitions?.[0]?.competitors ?? [])
      .map(entry => normalize(entry.team?.abbreviation)).filter(club => teams.has(club))}));
  const counts = new Map([...teams].map(club => [club,0]));
  const selected = [];
  while (candidates.length && selected.length < limit) {
    // Prefer games that fill gaps for the upcoming teams. Newer games win ties.
    let best = 0;
    let bestScore = -1;
    for (const [index,{clubs}] of candidates.entries()) {
      const score = clubs.reduce((sum,club) => sum + 1 / (1 + counts.get(club)) ** 2,0);
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    }
    const [{game,clubs}] = candidates.splice(best,1);
    selected.push(game);
    for (const club of clubs) counts.set(club,counts.get(club)+1);
  }
  return selected;
}

const matchupKey = teams => teams.map(nbaTeamCode).sort().join("-");

async function recentNBA(request, now, part, matchup = null) {
  // Keep targeted calls at 40 requests and the full slate at 15 + 33.
  // Reserve the oldest two schedule reads for sparse matchups only.
  const dates = [...new Set(Array.from({length:matchup?22:15},(_,day) => nbaDate(now + (1-day) * 86400000)))];
  const today = pacificSlate.format(now);
  const through = pacificSlate.format(now + 36*3600000);
  const batch=new URL(request.url).searchParams.get("dfs");
  const dfs=!matchup && part===null && ["1","2"].includes(batch);
  const older=dfs && batch==="2";
  const target=new URL(request.url).searchParams.get("slateDate");
  const day=dfs && [nbaDate(now),nbaDate(now+86400000)].includes(target) ? target : null;
  const scope = dfs ? (older?"dfs-history-v2-":"dfs-v3-")+(day??"all") : matchup ? "matchup/"+matchup : part ?? "all";
  const cachePath = (dfs?"model-v17/":"model-v18/") + nbaDate(now) + "/" + encodeURIComponent(today) + "/" + encodeURIComponent(through) + "/" + scope;
  return cachedNBA(request,cachePath,900,async () => {
    const scoreboards = batch => Promise.allSettled(batch.map(date => getJson(espnNBA + "/scoreboard?dates=" + date)));
    const boards = await scoreboards(matchup ? dates.slice(0,20) : dates);
    if (boards[1].status !== "fulfilled" || !Array.isArray(boards[1].value.events)) {
      throw new Error("NBA schedule unavailable");
    }
    const valid = board => board.status === "fulfilled" && Array.isArray(board.value.events);
    const days = boards.filter(valid);
    const regular = game => [2,3].includes(game.season?.type);
    const schedule = slateGames(days.flatMap(board => board.value.events),today,through,part)
      .filter(game => (!day || nbaDate(Date.parse(game.date))===day) && Date.parse(game.date) > now && game.status?.type?.state === "pre")
      .map(game => ({
        id:game.id,start:game.date,
        ...(dfs ? {implied:impliedPoints(game)} : {}),
        teams:(game.competitions?.[0]?.competitors || []).map(entry => entry.team?.abbreviation).filter(Boolean)
      })).filter(game => game.teams.length === 2 && (!matchup || matchupKey(game.teams)===matchup));
    const teams = new Set(schedule.flatMap(game => game.teams.map(nbaTeamCode)));
    if (!teams.size) return {players:[],schedule,part,partial:days.length < boards.length};
    const finished = new Map();
    const addFinals = selected => {
      for (const game of selected.flatMap(board => board.value.events)) {
        if (regular(game) && game.status?.type?.completed && Date.parse(game.date) < now &&
            (game.competitions?.[0]?.competitors || []).some(entry => teams.has(nbaTeamCode(entry.team?.abbreviation)))) {
          finished.set(game.id,game);
        }
      }
    };
    addFinals(days);
    // Eighteen summaries normally split 9/9 when opponents are distinct.
    // Trade the two oldest dates for research-only finals if both clubs
    // already have ten games. Keep the full calendar during sparse weeks.
    const dense = matchup && finished.size>18 && boards.every(valid) && [...teams].every(club =>
      [...finished.values()].filter(game=>game.competitions[0].competitors.some(
        entry=>nbaTeamCode(entry.team?.abbreviation)===club)).length>=10);
    if(matchup && !dense){
      const tail=await scoreboards(dates.slice(20));
      boards.push(...tail);
      const additional=tail.filter(valid);
      days.push(...additional);
      addFinals(additional);
    }
    const missingDate=dates.slice(0,boards.length).filter((date,i)=>date<=nbaDate(now)&&!valid(boards[i])).sort().at(-1);
    const limit = matchup ? (dense ? 20 : 18) : (older ? 66 : 33);
    const games = sampleCompletedGames(finished.values(),teams,limit,nbaTeamCode).slice(older?33:0);
    const profiles=[];
    const bench=[];
    const players = new Map();
    const research = new Map();
    let partial = games.length < finished.size || days.length < boards.length;
    for (let offset = 0; offset < games.length; offset += 6) {
      await Promise.all(games.slice(offset,offset+6).map(async (game,index) => {
        try {
          const summary=await getJson(espnNBA + "/summary?event=" + encodeURIComponent(game.id));
          // Validate before any model, research, profile or DFS ingestion.
          // A provider can successfully return the wrong game or an unfinished
          // summary; the scoreboard label alone does not establish its identity.
          if(String(summary.header?.id)!==String(game.id)||
             summary.header?.competitions?.[0]?.status?.type?.completed!==true){
            partial=true;return;
          }
          const rows = playerBoxScores(summary,dfs);
          if(!dfs)research.set(game.id,researchGame(summary,game,rows));
          if(matchup && offset+index>=18)return; // No research extension enters the model or profiles.
          profiles.push(...gameProfile(summary,game,nbaTeamCode));
          const absent=new Map(summary.boxscore.players.map(group=>[nbaTeamCode(group.team.abbreviation),
            (group.statistics??[]).flatMap(stat=>(stat.athletes??[]).filter(a=>a.didNotPlay===true&&a.athlete?.displayName).map(a=>a.athlete.displayName))]));
          if (dfs) for (const club of summary.boxscore.players) {
            const team=nbaTeamCode(club.team?.abbreviation);
            if (!teams.has(team)) continue;
            for (const stat of club.statistics??[]) for (const a of stat.athletes??[]) {
              if (a.didNotPlay===true && a.reason==="COACH'S DECISION" && a.athlete?.id && a.athlete.displayName)
                bench.push({id:String(a.athlete.id),player:a.athlete.displayName,team,date:game.date});
            }
          }
          for (const {id,player,team,minutes,starter,values,fd} of rows) {
            if (!teams.has(nbaTeamCode(team))) continue;
            const key = id + ":" + nbaTeamCode(team);
            if (!players.has(key)) players.set(key,{id:String(id),player,team,games:[]});
            const opponent = game.competitions?.[0]?.competitors?.find(entry => nbaTeamCode(entry.team?.abbreviation) !== nbaTeamCode(team));
            players.get(key).games.push({date:game.date,minutes,starter,values,...(dfs?{fd}:{}),opponent:opponent?.team?.abbreviation,
              inactive:absent.get(nbaTeamCode(team)),home:opponent?.homeAway==="away"?true:opponent?.homeAway==="home"?false:undefined});
          }
        } catch {
          partial = true;
        }
      }));
    }
    // Keep the four-game threshold for prop research. The DFS model shrinks sparse samples separately.
    const detail=dfs ? {observedAt:new Date(now).toISOString(),bench,dfs:[...players.values()].map(({id,player,team,games})=>({
      id,player,team,games:pregameObservations(games,now,{limit:6}).filter(g=>Number.isFinite(g.fd))
        .map(({date,minutes,starter,fd})=>({date,minutes,starter,fd}))
    })).filter(p=>p.games.length)} : {};
    return {...detail,...(matchup?{researchBudget:{scheduleReads:boards.length,summaryReads:games.length,
      researchOnly:Math.max(0,games.length-18)}}:{}),profiles,defenses:defenses(days.flatMap(board=>board.value.events),now,nbaTeamCode),players:[...players.values()].map(player => ({
      ...player,games:pregameObservations(player.games,now,{limit:6,windowDays:matchup?21:14}),
      ...(!dfs?{researchGames:contiguousResearch(player,finished,research,missingDate)}:{})
    })).filter(player => player.games.length >= 4 && (!matchup || pregameObservations(player.games,now).length>=2)),schedule,part,partial};
  });
}

async function completedNBA(request, date) {
  const days = await cachedNBA(request,"results-schedule-v1/" + date,900,() =>
    getJson(espnNBA + "/scoreboard?dates=" + date));
  if (!Array.isArray(days.events)) throw new Error("Missing NBA results schedule");
  const final = [...new Map(days.events.filter(game => game.status?.type?.name === "STATUS_FINAL" &&
    /^\d+$/.test(game.id) && Number.isFinite(Date.parse(game.date))).map(game=>[game.id,game])).values()];
  final.sort((a,b)=>Date.parse(a.date)-Date.parse(b.date) || a.id.localeCompare(b.id));
  const games = final.slice(0,16);
  const results = [];
  for (let offset = 0; offset < games.length; offset += 6) {
    const batch = await Promise.allSettled(games.slice(offset,offset+6).map(async game => ({
      id:game.id,start:game.date,final:true,
      players:await cachedNBA(request,"box-v1/" + game.id,86400,async () =>
        playerBoxScores(await getJson(espnNBA + "/summary?event=" + encodeURIComponent(game.id))))
    })));
    results.push(...batch.filter(item => item.status === "fulfilled").map(item => item.value));
  }
  return {results,partial:results.length < final.length};
}

function normalizeNBAAvailability(data) {
  if (data.status !== "success" || !Array.isArray(data.injuries)) throw new Error("Missing NBA injury report");
  return data.injuries.flatMap(team => Array.isArray(team.injuries) ? team.injuries : [])
    .map(row => ({player:row.athlete?.displayName,team:row.athlete?.team?.abbreviation,
      status:row.status,updatedAt:row.date,returnDate:row.details?.returnDate}))
    .filter(row => typeof row.player === "string" && typeof row.team === "string" &&
      typeof row.status === "string" && Number.isFinite(Date.parse(row.updatedAt)));
}

async function pregameStarters(request) {
  const now=Date.now();
  const day=nbaDate(now);
  return cachedNBA(request,"starters-v5/"+day,300,async () => {
    const board=await getJson(espnNBA+"/scoreboard?dates="+day);
    if(!Array.isArray(board?.events))throw new Error("Invalid NBA pregame scoreboard");
    const games=board.events.filter(game => game?.status?.type?.state==="pre" &&
      Date.parse(game.date)>now && Date.parse(game.date)-now<=3*3600000);
    const teams=[],reports=[];
    // Retain only aggregate acquisition outcomes for the existing reads.
    // A successfully matched summary with no declarations is not the same
    // as a failed summary or mismatched identity; none is affirmative proof.
    const summaries=await Promise.allSettled(games.map(async game => {
      if(!game.id)return "eventMismatch";
      const summary=await getJson(espnNBA+"/summary?event="+encodeURIComponent(game.id));
      if(String(summary?.header?.id)!==String(game.id))return "eventMismatch";
      if(summary.header?.competitions?.[0]?.status?.type?.state!=="pre")return "notPregame";
      reports.push(...gameReports(summary,game,now),...rosterReports(summary,game,now));
      const clubs=(game.competitions?.[0]?.competitors??[]).map(c=>nbaTeamCode(c.team?.abbreviation));
      if(clubs.length!==2||clubs.some(c=>!c)||new Set(clubs).size!==2)return "eventMismatch";
      const groups=summary.boxscore?.players??[];
      for (const group of groups) {
        const club=nbaTeamCode(group.team?.abbreviation);
        if(!clubs.includes(club)||groups.filter(g=>nbaTeamCode(g.team?.abbreviation)===club).length!==1)continue;
        const rows=(group.statistics??[]).flatMap(block=>block.athletes??[]);
        const declared=rows.filter(row=>row.starter===true);
        if(declared.some(row=>!row.athlete?.id||!athleteName(row.athlete.displayName)||
          row.didNotPlay===true||row.active===false||row.inactive===true||row.ejected===true||
          /^(?:out|inactive|suspended|doubtful|questionable|expected|projected|day[ -]to[ -]day|gtd|game[ -]time decision)\b/i.test(String(row.status?.name??row.status??"").trim())))continue;
        const unique=new Map(declared.map(row=>[String(row.athlete.id),row.athlete.displayName]));
        if(unique.size!==5||new Set([...unique.values()].map(athleteName)).size!==5||
          declared.some(row=>unique.get(String(row.athlete.id))!==row.athlete.displayName)||
          rows.some(row=>unique.has(String(row.athlete?.id))&&(row.starter!==true||
            unique.get(String(row.athlete.id))!==row.athlete.displayName)))continue;
        teams.push({team:club,eventId:String(game.id),start:game.date,checkedAt:new Date(now).toISOString(),
          starters:[...unique.values()],starterIds:[...unique].map(([id,player])=>({id,player}))});
      }
      return "matched";
    }));
    // `attempted` is the eligible schedule cohort; `requested` excludes
    // malformed games without an ID, which must not consume a summary call.
    const summaryCoverage={checkedAt:new Date(now).toISOString(),attempted:games.length,requested:games.filter(game=>game.id).length,matched:0,failed:0,eventMismatch:0,notPregame:0};
    for(const result of summaries)summaryCoverage[result.status==="fulfilled"?result.value:"failed"]++;
    return {teams,reports,summaryCoverage};
  });
}

export async function onRequestGet({request}) {
  // Reuse the existing deployed Pages function. An older model rejects
  // this unsupported part before contacting ESPN; the new handler returns
  // its version marker even for an invalid edition, with no upstream read.
  if(new URL(request.url).searchParams.get("part")==="injury-report")return serveNBAInjuryReport({request});
  const swapDay=new URL(request.url).searchParams.get("swapGames");
  if (swapDay!==null) {
    if (!/^\d{8}$/.test(swapDay) || ![-1,0,1].some(offset=>nbaDate(Date.now()+offset*86400000)===swapDay)) {
      return Response.json({error:"Choose a current NBA slate date."},{status:400});
    }
    try {
      return json(await cachedNBA(request,"swap-games/"+swapDay,30,async () => {
        const board=await getJson(espnNBA+"/scoreboard?dates="+swapDay);
        return {checkedAt:Date.now(),games:(board.events||[]).map(game=>({
          start:Date.parse(game.date),state:game.status?.type?.state,status:game.status?.type?.name,
          teams:(game.competitions?.[0]?.competitors||[]).map(c=>c.team?.abbreviation)
        }))};
      }));
    } catch { return Response.json({error:"NBA game times unavailable"},{status:502}); }
  }
  if (new URL(request.url).searchParams.has("starters")) {
    try { return json(await pregameStarters(request)); }
    catch { return Response.json({error:"Pregame starters unavailable"},{status:502}); }
  }
  if (new URL(request.url).searchParams.has("availability")) {
    try {
      return json(await cachedNBA(request,"availability-v1",300,async () => ({
        reports:normalizeNBAAvailability(await getJson(espnNBA + "/injuries")),checkedAt:new Date().toISOString()
      })));
    } catch {
      return Response.json({error:"NBA availability is temporarily unavailable"},{status:502});
    }
  }
  const params = new URL(request.url).searchParams;
  const date = params.get("results");
  const part = params.get("part");
  const matchup = params.get("matchup");
  const now = Date.now();
  if (part !== null && !["0","1"].includes(part)) {
    return Response.json({error:"NBA slate part must be 0 or 1"},{status:400});
  }
  if (matchup!==null && (date!==null || part!==null || !/^[A-Z]{2,3}-[A-Z]{2,3}$/.test(matchup) ||
      new Set(matchup.split("-").map(nbaTeamCode)).size!==2)) {
    return Response.json({error:"Choose two distinct NBA teams without a date or slate part."},{status:400});
  }
  if (date !== null && (!/^\d{8}$/.test(date) || date < nbaDate(now - 15*86400000) || date > nbaDate(now))) {
    return Response.json({error:"Results are available for the past 15 days"},{status:400});
  }
  try { return json(date ? await completedNBA(request,date) : await recentNBA(request,now,
    part === null ? null : Number(part),matchup && matchupKey(matchup.split("-")))); }
  catch {
    return Response.json({error:"NBA results are temporarily unavailable"},{
      status:502,headers:{"Cache-Control":"no-store"}
    });
  }
}

