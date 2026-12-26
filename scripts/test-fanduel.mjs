import {useCurrentNBAProjection} from "../fanduel-optimizer.js";
import assert from "node:assert/strict";
import test from "node:test";
import { automaticSlateChoice, liveRefreshSeconds, availabilityHold, availabilityHoldIds, nbaReportHoldIds, applyPlayerProjections, buildLineups, importPlayers, inspectSalaryCSV, profiles } from "../fanduel-optimizer.js";
import { addNBAProjections, applyNBAInjuryReport, attachSlateGames, normalizeProviderPlayers, onRequestGet } from "../functions/api/nba/fanduel.js";
import { selectTournamentPortfolio, buildNFLTournament, rankNFLTournament, compareNFLPortfolios } from "../fanduel-nfl-tournament.js";

test("separates player and projection rows by cheatsheet contest", () => {
  const salary = [
    "Name,Position,Salary,Team,Opp,Game Date,Slate,PPG Projection",
    "Alex Smith Jr.,QB,7200,BUF,SEA,2026-11-22,Main,20",
    "Alex Smith Jr.,QB,7800,BUF,SEA,2026-11-22,Late,23"
  ].join("\n");
  const projections = [
    "Name,Team,Projection,Game Date,Slate",
    "Alex Smith,BUF,25,2026-11-22,Main",
    "Alex Smith,BUF,29,2026-11-22,Late"
  ].join("\n");

  assert.throws(() => importPlayers(salary,"","NFL"),/Choose a slate/);
  const inspection = inspectSalaryCSV(salary);
  const late = inspection.slates.find(slate => slate.name === "Late");
  const {players,matched} = importPlayers("",projections,"NFL",{inspection,slateKey:late.key});

  assert.equal(players.length,1);
  assert.equal(matched,1);
  assert.equal(players[0].salary,7800);
  assert.equal(players[0].points,29);
});

test("does not apply a missing suffix when two players share a name and team", () => {
  const salary = [
    "ID,Name,Position,Salary,Team,Projection",
    "1,Alex Smith Jr.,QB,7200,BUF,20",
    "2,Alex Smith Sr.,QB,7000,BUF,17",
    "3,James Jones,WR,6200,SEA,12"
  ].join("\n");
  const projections = "Name,Team,Projection\nAlex Smith,BUF,30\nJames Jones,SEA,16";
  const {players,matched} = importPlayers(salary,projections,"NFL");

  assert.equal(matched,1);
  assert.deepEqual(players.map(player => player.points),[20,17,16]);
});

test("matches normalized PropLine availability reports to FanDuel players by league, team, and name", () => {
  const players = [
    {id:"nba-1",name:"Jayson Tatum",team:"BOS"},
    {id:"nba-2",name:"Jalen Brunson",team:"NYK"},
    {id:"mlb-1",name:"Aaron Judge",team:"NYY"},
    {id:"nfl-1",name:"Patrick Mahomes",team:"KC"}
  ];
  const records = [
    {leagueKey:"nba",athlete:"Jayson Tatum",team:"BOS",statusCategory:"out"},
    {leagueKey:"nba",athlete:"Jalen Brunson",team:"NYK",statusCategory:"available"},
    {leagueKey:"mlb",athlete:"Aaron Judge",team:"NYY",statusCategory:"injured_list"},
    {leagueKey:"nfl",athlete:"Patrick Mahomes",team:"KC",statusCategory:"questionable"}
  ];
  assert.deepEqual([...availabilityHoldIds(players,records,"NBA")],["nba-1"]);
  assert.deepEqual([...availabilityHoldIds(players,records,"MLB")],["mlb-1"]);
  assert.deepEqual([...availabilityHoldIds(players,records,"NFL")],["nfl-1"]);
  assert.equal(availabilityHold("day_to_day"),true);
  assert.equal(availabilityHold("injured_reserve"),true);
});

test("an out report is retained when its normalized category says unknown",()=>{
  assert.deepEqual([...availabilityHoldIds([{id:"nfl-1",name:"Example Player",team:"JAC"}],[
    {leagueKey:"nfl",athlete:"Example Player",team:"JAX",statusCategory:"unknown",status:"Out"}
  ],"NFL")],["nfl-1"]);
});

test("fresh public NBA reports hold known absences even when a starter flag or a tied positive report is present",()=>{
  const now=Date.parse("2026-12-10T23:00:00Z");
  const iso=minutes=>new Date(now+minutes*60_000).toISOString();
  const players=[{id:"out",name:"Example One Jr.",team:"NYK",confirmedStarter:true},
    {id:"cleared",name:"Example Two",team:"NYK"},{id:"other",name:"Example One Jr.",team:"BOS"}];
  const row = (player,status,minutes,extra={}) => ({player,status,updatedAt:iso(minutes),team:"NY",...extra});
  const report = {checkedAt:iso(-2),reports:[row("Example One","Available",-4),row("Example One","Out",-4),
    row("Example Two","Out",-30),row("Example Two","Active",-3),
    row("Example Two","Out",1),row("Example One","Available",-3,{team:"LAL"})]};
  assert.deepEqual([...nbaReportHoldIds(players,report,{now,slateDate:"2026-12-10"})],["out"]);
  assert.equal(nbaReportHoldIds(players,{...report,checkedAt:iso(-11)},{now}),null);
  const expiredReturn = {...report,reports:[row("Example One","Out",-1600,{returnDate:"2026-12-09"})]};
  assert.deepEqual([...nbaReportHoldIds(players,expiredReturn,{now,slateDate:"2026-12-10"})],[]);
});

function sampleNFLPool() {
  const teams = ["BUF","SEA","KC","PHI","BAL","DEN"];
  const rows = ["ID,Name,Position,Salary,Team,Projection"];
  for (const position of ["QB","RB","WR","TE","DEF"]) {
    for (const [index,team] of teams.entries()) {
      rows.push([position+index,position+" Player "+index,position,5600+index*150,team,22-index].join(","));
    }
  }
  return importPlayers(rows.join("\n"),"","NFL").players;
}

test("finds the best stack while tracking progress and applying portfolio limits", () => {
  const players = sampleNFLPool();
  const completed = [];
  const result = buildLineups(players,4,2,Infinity,"NFL",{
    exactFirst:true,stack:2,exposure:75,onLineup:lineup => completed.push(lineup)
  });

  assert.equal(result.lineups.length,4);
  assert.deepEqual(completed,result.lineups);
  assert.equal(result.lineups[0].points,192);
  for (const [index,lineup] of result.lineups.entries()) {
    const qb = lineup.picks.find(pick => pick.slot === 0).player;
    assert.equal(lineup.ids.size,9);
    assert(lineup.salary <= 60000);
    assert(lineup.picks.filter(({player}) =>
      player.team === qb.team && player.positions.some(position => position === "WR" || position === "TE")).length >= 2);
    for (const earlier of result.lineups.slice(0,index)) {
      assert([...lineup.ids].filter(id => earlier.ids.has(id)).length <= 7);
    }
  }
  for (const player of players) {
    assert(result.lineups.filter(lineup => lineup.ids.has(player.id)).length <= 3);
  }
});

test("selects distinct simulated double stacks within portfolio limits", () => {
  const pool = sampleNFLPool();
  pool[0].selection = "lock";
  const result = buildNFLTournament(pool,4,2,160000,{stack:2});
  assert.equal(result.lineups.length,4);
  for (const [index,lineup] of result.lineups.entries()) {
    const qb = lineup.picks.find(({slot}) => slot === 0).player;
    assert(lineup.ids.has(pool[0].id));
    assert(lineup.picks.filter(({player}) =>
      player.team === qb.team && player.positions.some(position => position === "WR" || position === "TE")).length >= 2);
    assert(Number.isFinite(lineup.tournament.ceiling));
    for (const prior of result.lineups.slice(0,index)) {
      assert(prior.tournament.addedWinCoverage >= lineup.tournament.addedWinCoverage-1e-9);
      assert([...lineup.ids].filter(id => prior.ids.has(id)).length <= 7);
    }
  }
});

test("builds a two-entry tournament portfolio under exposure limits", () => {
  const pool = sampleNFLPool();
  const capped = pool.find(player => player.id === "WR0");
  capped.maxExposure = 50;

  const {lineups} = buildNFLTournament(pool,2,2,160000);
  assert.equal(lineups.length,2);
  assert(lineups.filter(lineup => lineup.ids.has(capped.id)).length <= 1);
  assert([...lineups[0].ids].filter(id => lineups[1].ids.has(id)).length <= 7);
  assert.equal(lineups[0].tournament.addedWinCoverage,lineups[0].tournament.win);
  assert(lineups[1].tournament.addedWinCoverage <= lineups[1].tournament.win);
});

test("uses projected ownership to shape the modeled NFL field", () => {
  const pool = sampleNFLPool();
  const {lineups} = buildLineups(pool,1,1,160000,"NFL");
  const baseline = rankNFLTournament(pool,lineups);
  const weighted = rankNFLTournament(pool.map(player => ({
    ...player,ownership:lineups[0].ids.has(player.id) ? 0.60 : 0
  })),lineups);
  assert.equal(baseline.ownershipPlayers,0);
  assert.equal(weighted.ownershipPlayers,pool.length);
  assert(weighted.lineups[0].tournament.duplicates > baseline.lineups[0].tournament.duplicates);
});

test("keeps tournament metrics stable when slate and candidate order changes", () => {
  const pool = sampleNFLPool();
  const {lineups} = buildLineups(pool,3,2,Infinity,"NFL");
  const first = rankNFLTournament(pool,lineups.slice(0,1));
  const second = rankNFLTournament([...pool].reverse(),[...lineups].reverse());
  const original = lineups[0];
  const sameRoster = second.lineups.find(lineup => [...lineup.ids].every(id => original.ids.has(id)));

  assert(sameRoster);
  assert.equal(first.opponents,second.opponents);
  assert.equal(first.scenarios,second.scenarios);
  assert.deepEqual(first.lineups[0].tournament,sameRoster.tournament);
});

test("keeps a player out when any duplicate salary row reports an unavailable status", () => {
  const csv = [
    "ID,Name,Position,Salary,Team,Projection,Injury Indicator",
    "1,Player One,PG,7200,DEN,20,",
    "1,Player One,SG,7200,DEN,20,Out"
  ].join("\n");
  const {players} = importPlayers(csv);
  assert.deepEqual(players[0].positions,["PG","SG"]);
  assert.equal(players[0].selection,"exclude");
});

test("adds fresh NBA projections only for unambiguous eligible players on the salary slate", () => {
  const date = "2026-11-22";
  const now = Date.parse(date+"T20:00:00Z");
  const lockAt = now+3600000;
  const player = {
    id:"1",name:"Nikola Jokić",team:"DEN",salary:11900,positions:["C"],points:55,selection:"available"
  };
  const opponent = {...player,id:"2",name:"Player Two",team:"CHI",salary:6000,selection:"exclude"};
  const fallback = {...player,id:"3",name:"Player Three Jr.",salary:4000};
  const games = [{
    competitions:[{competitors:[{team:{abbreviation:"DEN"}},{team:{abbreviation:"CHI"}}]}],
    date:new Date(lockAt).toISOString(),status:{type:{state:"pre"}}
  }];
  const raw = {date,lockAt,gameCount:1,players:[player,opponent,fallback]};
  assert.equal(attachSlateGames(raw,games,lockAt),raw);
  const pool = attachSlateGames(raw,games,now);
  assert(pool.players.every(player => player.game === "CHI/DEN"));

  const row = {date,name:"Nikola Jokic",team:"DEN",opponent:"CHI",salary:"11900",positions:"C",points:"61"};
  const projection = {rows:[row,{...row,name:"Player Two",team:"CHI",opponent:"DEN",salary:"6000"},
    {...row,name:"Player Three",salary:"4100"}],updatedAt:new Date(now).toISOString()};
  const enriched = addNBAProjections(pool,projection,now);
  assert.deepEqual(enriched.players.map(player => player.points),[61,55,61]);
  assert.equal(enriched.players[2].salary,4000);
  assert.equal(addNBAProjections(raw,{...projection,rows:projection.rows.slice(2)},now),raw);
  assert.equal(addNBAProjections(pool,{...projection,rows:[{...projection.rows[2],name:"Player Three Sr."}]},now),pool);
  const ambiguous = {...pool,players:[...pool.players,{...pool.players[2],id:"4",name:"Player Three Sr."}]};
  assert.equal(addNBAProjections(ambiguous,{...projection,rows:projection.rows.slice(2)},now),ambiguous);
  assert.equal(enriched.players[0].id,"1");
  assert.equal(enriched.players[0].source,"Daily Fantasy Fuel");
  assert.equal(useCurrentNBAProjection(enriched.players[0],now),enriched.players[0]);
  const expired = useCurrentNBAProjection(enriched.players[0],now+7200001);
  assert.equal(expired.points,55);
  assert.equal(expired.source,"FanDuel FPPG");
  assert.equal(expired.projectionUpdatedAt,null);
  assert.equal(useCurrentNBAProjection({...enriched.players[0],historicalPoints:null},now+7200001).selection,"exclude");
  assert.deepEqual(enriched.projectionCoverage,{matched:2,eligible:2,updatedAt:projection.updatedAt});
  assert.equal(addNBAProjections(pool,projection,now+7200001),pool);
  assert.equal(addNBAProjections(pool,{...projection,rows:[row,row]},now),pool);
  assert.equal(addNBAProjections(pool,{...projection,rows:[{...row,date:"2026-11-23"}]},now),pool);
  assert.equal(addNBAProjections(pool,{...projection,rows:[{...row,positions:"SG"}]},now),pool);
});

test("bounded search returns the exhaustive NBA optimum with flexible slots and uneven salaries", () => {
  const positions = ["PG","SG","SF","PF","C","PG/SG","SF/C","PG","PF","SG","C","SF"];
  const pool = positions.map((position,index) => ({
    id:String(index),name:"Player "+index,team:["DEN","LAL","CHI","ORL"][index%4],
    positions:position.split("/"),salary:4500+(index*337)%3900,points:10+(index*17)%39,
    selection:index === 6 ? "lock" : "available"
  }));
  const {roster,salaryCap,maxTeam} = profiles.NBA;
  const teams = new Map();
  const used = new Set();
  let optimum = -Infinity;
  function enumerate(index,salary,points) {
    if (salary > salaryCap) return;
    if (index === roster.length) {
      if (used.has("6") && [...teams.values()].filter(Boolean).length >= 3) optimum = Math.max(optimum,points);
      return;
    }
    for (const player of pool) {
      const teamCount = teams.get(player.team) || 0;
      if (used.has(player.id) || teamCount >= maxTeam ||
          !player.positions.some(position => roster[index][1].includes(position))) continue;
      used.add(player.id);
      teams.set(player.team,teamCount+1);
      enumerate(index+1,salary+player.salary,points+player.points);
      used.delete(player.id);
      teams.set(player.team,teamCount);
    }
  }
  pool[4].points = 99;
  enumerate(0,0,0);
  assert(Number.isFinite(optimum));
  const result = buildLineups(pool,1,1,Infinity,"NBA",{exactFirst:true});
  assert.equal(result.lineups[0].points,optimum);
  assert.equal(result.limited,false);
});

test("custom live projections preserve salary, selection and fallback estimates", () => {
  const baseline = [
    {id:"137-A",name:"Alex Smith Jr.",team:"BUF",salary:6500,points:11,source:"FanDuel FPPG",selection:"lock"},
    {id:"137-B",name:"Randy Jones",team:"BUF",salary:7000,points:14,source:"FanDuel FPPG",selection:"exclude"},
    {id:"137-C",name:"Peter James",team:"KC",salary:5400,points:16,source:"FanDuel FPPG",selection:"available"}
  ];
  const csv = [
    "ID,Name,Team,Projection,Ceiling,Ownership %,Game Date",
    ",Alex Smith,BUF,0,12,12.5%,2026-11-22",
    "137-B,,,30,36,20%,2026-11-23"
  ].join("\n");
  const result = applyPlayerProjections(baseline,csv,"NFL",{date:"2026-11-22"});
  assert.equal(result.matched,1);
  assert.deepEqual(result.players[0],{...baseline[0],source:"Projection CSV",projectionUpdatedAt:null,points:0,ceiling:12,ownership:0.125});
  assert.deepEqual(result.players.slice(1),baseline.slice(1));
  assert.equal(baseline[0].points,11);
  assert.throws(() => applyPlayerProjections(baseline,csv,"NFL",{date:"2026-11-24"}),/Projection CSV/);
});

test("a supplied NBA injury report can exclude confirmed absences without clearing provider statuses", () => {
  const now = Date.parse("2026-11-22T20:00:00Z");
  const entry = (displayName,status,returnDate,team = "CHI") => ({
    status,date:"2026-11-22T18:00:00Z",details:{returnDate},
    athlete:{displayName,team:{abbreviation:team}}
  });
  const players = ["Alex Smith","Jamie Jones","John Miller","Casey Cook"].map(name => ({
    name,team:"CHI",selection:name === "Jamie Jones" ? "exclude" : "available",
    status:name === "Jamie Jones" ? "Out" : ""
  }));
  const data = {date:"2026-11-22",players,updatedAt:"2026-11-22T12:00:00Z"};
  const injuries = {
    timestamp:new Date(now).toISOString(),
    injuries:[{injuries:[
      entry("Alex Smith","Out","2026-11-26"),
      entry("Jamie Jones","Day-To-Day","2026-11-22"),
      entry("John Miller","Out","2026-11-22"),
      entry("Casey Cook","Out","2026-11-26","BOS")
    ]}]
  };
  const result = applyNBAInjuryReport(data,injuries,now);
  assert.deepEqual(result.players.map(player => player.selection),["exclude","exclude","available","available"]);
  assert.equal(result.injuryCoverage.excluded,1);
  assert.equal(result.players[0].injurySource,"injury report");
  const current = {...data,updatedAt:"2026-11-22T19:59:00Z"};
  assert.equal(applyNBAInjuryReport(current,injuries,now),current);
  assert.equal(applyNBAInjuryReport(data,injuries,now+3600001),data);
});

test("refreshing NBA projections reuses the longer-lived salary cache", async context => {
  const responses = new Map();
  globalThis.caches = {default:{
    async match(request) { return responses.get(request.url)?.clone(); },
    async put(request,response) { responses.set(request.url,response.clone()); }
  }};
  context.after(() => { delete globalThis.caches; });

  const providerCalls = [];
  const publicCalls = [];
  const startsAt = new Date(Date.now()+3*3600000).toISOString();
  context.mock.method(globalThis,"fetch",async input => {
    const url = new URL(input);
    if (url.hostname !== "fanduelapi.com") {
      publicCalls.push(url.href);
      return new Response("",{status:503});
    }
    providerCalls.push(url.pathname);
    const data = url.pathname.endsWith("/players") ?
      Array.from({length:10},(_,index) => ({
        id:String(index),name:"Player "+index,team:["ORL","DEN","BOS"][index%3],position:"PG",salary:5500,fppg:20
      })) :
      [{id:"1",label:"Main",sport:"NBA",started:false,starts_at:startsAt,salary_cap:60000,games:2,players:10}];
    return Response.json({data});
  });

  const reply = () => onRequestGet({
    request:new Request("https://example.com/api/nba/fanduel?slate=1"),
    env:{FANDUEL_API_KEY:"fd_test_fixture"}
  });
  assert.equal((await reply()).status,200);
  assert.equal((await reply()).status,200);
  assert.equal(providerCalls.length,2);
  assert.equal(publicCalls.length,2);
  assert.equal(publicCalls.some(url => url.includes("/injuries")),false);
  for (const [url,response] of responses) {
    if (url.endsWith("/slates") || url.includes("/nba-salaries/")) {
      assert.equal(response.headers.get("cache-control"),"public, max-age=1800");
    }
  }
  for (const key of responses.keys()) {
    if (key.endsWith("/provider/1")) responses.delete(key);
  }
  assert.equal((await reply()).status,200);
  assert.equal(providerCalls.length,2);
  assert.equal(publicCalls.length,4);
  // Older response and salary caches predate the provider count check.
  for (const [key,response] of responses) {
    if (!key.includes("/provider/") && !key.includes("/nba-salaries/")) continue;
    const legacy = await response.clone().json();
    delete legacy.listedPlayerCount;
    responses.set(key,Response.json(legacy));
  }
  const refreshed = await (await reply()).json();
  assert.equal(refreshed.listedPlayerCount,10);
  assert.equal(providerCalls.length,3);
});

test("matches NFL schedule aliases and supports projections on a multi-day slate", () => {
  const lockAt = Date.parse("2026-11-22T21:05:00Z");
  const players = ["JAC","NYG","LAC","NYJ"].map((team,index) => ({
    id:"A-"+index,name:"Player "+index,team,points:12
  }));
  const pool = {date:"2026-11-22",lockAt,gameCount:2,players};
  const event = (teams,date) => ({
    competitions:[{competitors:teams.map(abbreviation => ({team:{abbreviation}}))}],
    date,status:{type:{state:"pre"}}
  });
  const first = event(["JAX","NYG"],"2026-11-22T21:05:00Z");
  const second = event(["LAC","NYJ"],"2026-11-24T01:20:00Z");
  assert.equal(attachSlateGames(pool,[first],lockAt-1,"NFL"),pool);
  const result = attachSlateGames(pool,[first,first,second],lockAt-1,"NFL");
  assert.deepEqual(result.players.map(player => [player.game,player.gameDate]),[
    ["JAC/NYG","2026-11-22"],["JAC/NYG","2026-11-22"],
    ["LAC/NYJ","2026-11-23"],["LAC/NYJ","2026-11-23"]
  ]);
  const projections = "ID,Projection,Game Date\nA-2,19,2026-11-23\nA-3,25,2026-11-26";
  const overlay = applyPlayerProjections(result.players,projections,"NFL",{date:pool.date});
  assert.equal(overlay.matched,1);
  assert.deepEqual(overlay.players.map(player => player.points),[12,12,19,12]);
});


test("credit-saving refresh switches at the final hour", () => {
  const now = 100000;
  assert.equal(liveRefreshSeconds(null,now),1800);
  assert.equal(liveRefreshSeconds(now+7200000,now),1800);
  assert.equal(liveRefreshSeconds(now+3900000,now),300);
  assert.equal(liveRefreshSeconds(now+3600000,now),600);
});

test("NBA simulation honors locks, caps and uniqueness and saves a projection comparison",async () => {
  const {buildNBATournament,addRotations}=await import("../fanduel-nba-tournament.js");
  const now=Date.now();
  const players=Array.from({length:40},(_,i)=>({id:"p"+i,name:"Player "+i,
    team:["A","B","C","D"][i%4],game:i%4<2?"A/B":"C/D",positions:[["PG","SG","SF","PF","C"][i%5]],
    salary:4200+i*60,points:22+i*.4,source:"FanDuel FPPG",selection:i===0?"lock":i===1?"exclude":"available",
    maxExposure:i===2?34:100,rotation:undefined}));
  const games=[30,28,26,22].map((minutes,i)=>({minutes,starter:true,date:new Date(now-(i+1)*86400000).toISOString()}));
  const joined=addRotations(players,[{player:"Player 0",team:"A",games}],now);
  assert.equal(joined[0].rotation.length,4);
  const result=buildNBATournament(joined,3,2,18000,{fieldSize:200,exposure:80});
  assert.equal(result.baseline.length,3);
  assert.equal(result.lineups.length,3);
  assert.equal(result.simulation.opponents,197);
  const comparison=result.simulation.comparison;
  assert.equal(comparison.scenarios,2048);
  assert.equal(comparison.batches.length,4);
  for(const metric of ["scenarios","tournamentHits","projectionHits","tournamentFirsts","projectionFirsts"]) {
    assert.equal(comparison[metric],comparison.batches.reduce((sum,b)=>sum+b[metric],0));
  }
  for (const hits of [comparison.tournamentHits,comparison.projectionHits]) {
    assert.ok(Number.isInteger(hits) && hits>=0 && hits<=comparison.scenarios);
  }
  // With fewer than 20 opponents both portfolios must always reach the target.
  const small=buildNBATournament(joined.map((p,i)=>i<8 ? {...p,ownership:.2} : p),
    3,2,18000,{fieldSize:20,exposure:80,target:"first"});
  assert.equal(result.simulation.target,"top20");
  assert.equal(small.simulation.target,"first");
  assert.equal(small.simulation.comparison.tournamentHits,2048);
  assert.equal(small.simulation.comparison.projectionHits,2048);
  for (const sample of [comparison,small.simulation.comparison]) {
    for (const mode of ["tournament","projection"]) {
      const firsts=sample[mode+"Firsts"];
      assert.ok(Number.isInteger(firsts) && firsts>=0 && firsts<=sample[mode+"Hits"]);
    }
  }
  // Every eligible lineup has exactly the same players, hence every simulated contest ties.
  const fixed=[...result.lineups[0].ids].map(id=>({...joined.find(p=>p.id===id),selection:"available",maxExposure:100}));
  const originalIds=[fixed.map(p=>p.id)];
  const simulations=buildNBATournament(fixed,1,1,18000,{fieldSize:3,originalIds}).simulation;
  assert.deepEqual(simulations.newsComparison,simulations.comparison);
  assert.equal(buildNBATournament(fixed,1,1,18000,{fieldSize:3,originalIds:[["missing"]]}).simulation.newsComparison,undefined);
  const tied=simulations.comparison;
  assert.equal(tied.tournamentFirsts,tied.scenarios);
  assert.equal(tied.projectionFirsts,tied.scenarios);
  assert.equal(small.ownershipForecast.filter(p=>p.input!==null).length,8);
  assert.ok(result.highestProjected.ids.has("p0") && !result.highestProjected.ids.has("p1"));
  assert.ok(result.lineups.every(lineup => lineup.points<=result.highestProjected.points+1e-8));
  const usage=new Map();
  for(const [i,l] of result.lineups.entries()) {
    assert.equal(l.ids.size,9);
    assert.ok(l.salary<=60000 && l.ids.has("p0") && !l.ids.has("p1"));
    assert.ok(l.tournament.win>=0 && l.tournament.win<=1);
    for(const id of l.ids)usage.set(id,(usage.get(id)||0)+1);
    for(const old of result.lineups.slice(0,i))assert.ok([...l.ids].filter(id=>!old.ids.has(id)).length>=2);
  }
  assert.ok((usage.get("p2")||0)<=1);
  assert.ok([...usage].every(([id,n])=>id==="p0" || n<=2));
});

test("late swap preserves the exact flexible slot of a started player and excludes other locked-game players",async()=>{
  const {lateSwapLineup,enteredNBAIds}=await import("../fanduel-nba-review.js");
  const positions=["PG","SG","SF","PF","C","PG","SF","SG","C"];
  const players=Array.from({length:27},(_,i)=>({id:"111-"+i,name:"Name "+i,team:["A","B","C","D"][i%4],
    positions:[positions[i%9]],salary:5500,points:i+12,status:"",selection:"available"}));
  const ids=players.slice(0,9).map(p=>p.id);
  const text="Entry ID,PG,SG,SF,PF,C,G/F,F/C,UTIL,UTIL\n1,"+ids.join(",");
  assert.deepEqual(enteredNBAIds(text),[ids]);
  const games=[{teams:["A","B"],state:"in",start:1},{teams:["C","D"],state:"pre",start:50000}];
  const result=lateSwapLineup({players,date:"2026-11-24"},ids,games,[],100);
  for(const p of result.picks) {
    if(["A","B"].includes(players[p.slot].team))assert.equal(p.id,ids[p.slot]);
    else assert.ok(["C","D"].includes(players.find(x=>x.id===p.id).team));
  }
  assert.ok(result.picks.some(p=>p.changed));
  assert.throws(()=>lateSwapLineup({players},ids,[],[],100),/time/);
});
test("ownership review requires a pre-lock timestamp and matches explicit zeros by exact ID",async()=>{
  const {ownershipReview}=await import("../fanduel-nba-review.js");
  const rows=[{player:"Test (123-456)",drafted:"0.00%"}];
  const snap={capturedAt:"2026-11-24T20:00Z",lockAt:"2026-11-25T00:00Z",
    ownershipForecast:[{id:"123-456",estimate:.12,name:"Test",salary:5500,role:"Recent bench"}]};
  assert.equal(ownershipReview(rows,snap).groups[0].mae,12);
  assert.equal(ownershipReview(rows,{...snap,capturedAt:snap.lockAt}),null);
});

test("replays a portable NBA build without an entered username and rejects incomplete fields",async()=>{
  const {readNBAArchive,pairHeldOut}=await import("../fanduel-nba-review.js");
  const {reviewContest,scoreSavedBuilds}=await import("../fanduel-optimizer.js");
  const players=Array.from({length:9},(_,i)=>({id:"123-"+i}));
  const build={sport:"NBA",slate:"Main",capturedAt:"2026-11-24T20:00Z",
    lockAt:"2026-11-25T00:00Z",requested:1,lineups:[players]};
  const read=build=>readNBAArchive(JSON.stringify([{initialTop100:build,initialComparison:build}]));
  const rows=Array.from({length:101},(_,i)=>({entryid:String(i+1),entryname:"Other",rank:String(i+1),points:String(144-i),
    ...(i<9 ? {player:"Player ("+players[i].id+")",fpts:"5"} : {})}));
  Object.entries({"Start Time":"2026-11-24 19:00:00 ET","Contest Name":"Example",Slate:"Main","Seats Filled":"101"})
    .forEach(([contestinfo,contestvalue],i)=>Object.assign(rows[i],{contestinfo,contestvalue}));
  assert.deepEqual(Object.keys(readNBAArchive(JSON.stringify([{newsBefore_123:build,newsAfter_123:build}]))[0]),["newsBefore_123","newsAfter_123"]);
  const field=reviewContest(rows);
  assert.equal(field.cutoff,125);
  assert.equal(field.winningScore,144);
  assert.equal(reviewContest(rows.slice(0,19)).cutoff,null);
  assert.equal(field.best,null);
  assert.equal(reviewContest(rows,"absent").userEntries,0);
  const replay=scoreSavedBuilds(rows,read(build),field.cutoff);
  assert.equal(pairHeldOut(rows,replay).tournament.bestRank,100);
  assert.equal(pairHeldOut(rows,replay).projection.hits,0);
  const modern=(changes={})=>({...build,slate:"NBA Main Slate · 2026-11-24",...changes});
  const pair=build=>({initialTournament:build,initialBaseline:build});
  const choose=records=>pairHeldOut(rows,scoreSavedBuilds(rows,records,field.cutoff));
  const early=modern(), late=modern({capturedAt:"2026-11-24T21:00Z"});
  const wrong=pair(modern({slate:"All Day"}));
  assert.equal(choose([wrong]),null);
  assert.equal(choose([wrong,pair(late),pair(early)]).tournament.capturedAt,early.capturedAt);
  assert.equal(choose([{initialTournament:early},{initialBaseline:early}]),null);
  assert.equal(choose([{initialTournament:early,initialBaseline:{...early,requested:2}}]),null);
  assert.equal(choose([pair(modern({lockAt:"2026-11-25T01:00Z"})),pair(late)]).projection.capturedAt,late.capturedAt);
  const extraScore=fpts=>({player:"Player ("+players[0].id+")",fpts});
  const score=extra=>scoreSavedBuilds(extra,read(build),field.cutoff);
  assert.equal(score([...rows,extraScore("5.00")])[0].best,45);
  assert.equal(score([...rows,extraScore("999"),extraScore("5")]).length,0);
  assert.equal(score([extraScore("999"),...rows]).length,0);
  assert.equal(score([{...rows[0],fpts:" "},...rows.slice(1)]).length,0);
  assert.equal(score([{...rows[0],fpts:0},...rows.slice(1)])[0].best,40);
  const emptySeat={...rows[100],points:"null",lineup:"",won:"$0.00",rank:"101"};
  assert.ok(pairHeldOut([...rows.slice(0,-1),emptySeat],replay));
  for (const invalid of [{lineup:"PG Player"}, {won:"$1.00"}, {rank:"100"}]) {
    assert.equal(pairHeldOut([...rows.slice(0,-1),{...emptySeat,...invalid}],replay),null);
  }
  assert.equal(pairHeldOut(rows.slice(0,-1),replay),null);
  assert.equal(pairHeldOut([...rows.slice(0,-1),rows[99]],replay),null);
  assert.equal(pairHeldOut([...rows.slice(0,-1),{...rows[100],points:""}],replay),null);
  assert.throws(()=>read({...build,capturedAt:build.lockAt}),/timestamp/);
  assert.throws(()=>read({...build,lineups:[players.map(()=>players[0])]}),/lineup/);
});

test("NBA team minutes cover regulation and overtime, preserve user exclusions and skip partial rotations",async()=>{
  const {teamRotations,balanceMinutes}=await import("../fanduel-nba-tournament.js");
  const players=[36,36,34,32,30,26,22,22,20].map(minutes=>({team:"A",minutes}));
  players[0].status="OUT";
  players[1].selection="exclude";
  players.push({team:"B",minutes:32});
  const groups=teamRotations(players);
  assert.deepEqual(groups,[[1,2,3,4,5,6,7,8]]);
  const weights=players.map(p=>p.minutes);
  for (const overtime of [false,true]) {
    const cap=overtime?53:48;
    const played=weights.slice();
    played[1]=cap;
    balanceMinutes(groups[0],played,weights,overtime);
    assert.ok(Math.abs(groups[0].reduce((sum,i)=>sum+played[i],0)-5*cap)<1e-8);
    assert.ok(groups[0].every(i=>played[i]>=0 && played[i]<=cap));
    assert.ok(played[8]>weights[8]);
  }
  players[2].minutes=undefined;
  assert.deepEqual(teamRotations(players),[]);
});

test("review export counts distinct player sets independent of slot order and counts sources once per player",async()=>{
  const {summarizeReviewExport}=await import("../fanduel-optimizer.js");
  const pick=(id,source)=>({player:{id,source}});
  const a=pick("1","Projection CSV"), b=pick("2","FanDuel FPPG"), c=pick("3",null);
  const summary=summarizeReviewExport([{picks:[a,b]},{picks:[b,a]},{picks:[a,c]}]);
  assert.equal(summary.distinct,2);
  assert.equal(summary.players,3);
  assert.deepEqual([...summary.sources],[["Projection CSV",1],["FanDuel FPPG",1],["Unknown source",1]]);
});

test("NBA import, tournament build and review export preserve matched projection times",async()=>{
  const {buildNBATournament}=await import("../fanduel-nba-tournament.js");
  const {parseCSV,reviewCSV,summarizeReviewExport}=await import("../fanduel-optimizer.js");
  const salary=["ID,Name,Position,Salary,Team,FPPG"];
  const custom=["ID,Projection,Projection Updated At"];
  for(let i=0;i<30;i++){
    salary.push(["123-"+i,"Player "+i,["PG","SG","SF","PF","C"][i%5],4800,["BOS","NYK","DEN","LAL"][i%4],25].join(","));
    custom.push(["123-"+i,30,i%2 ? "2025-01-01T09:30:00-08:00" : "2025-01-01"].join(","));
  }
  const {players}=importPlayers(salary.join("\n"),custom.join("\n"),"NBA");
  const utc="2025-01-01T17:30:00.000Z";
  assert.equal(players[0].projectionUpdatedAt,null);
  assert.equal(players[1].projectionUpdatedAt,utc);
  const {lineups}=buildNBATournament(players,2,1,18000,{fieldSize:30});
  const audit=summarizeReviewExport(lineups);
  assert.equal(audit.distinct,2);
  assert.equal(audit.sources.get("Projection CSV"),audit.players);
  const rows=parseCSV(reviewCSV(lineups));
  assert.equal(rows.length,18);
  const known=new Set();
  for(const row of rows){
    const expected=players.find(p=>p.id===row.playerid).projectionUpdatedAt;
    assert.equal(row.projectionupdatedatutc,expected || "");
    if(expected)known.add(row.playerid);
  }
  assert.equal(audit.datedBySource.get("Projection CSV").length,known.size);
  const revised=applyPlayerProjections(players,"ID,Projection,Projection Updated At\n123-1,31,2099-01-01T10:00:00Z");
  assert.equal(revised.players[1].projectionUpdatedAt,null);
});

test("FanDuel entered CSV reconciliation consumes roster copies across reordered slots",async()=>{
  const {enteredNBAIds,reconcileNBAEntries}=await import("../fanduel-nba-review.js");
  const ids=n=>Array.from({length:9},(_,i)=>"123-"+(n+i));
  const a=ids(1),b=ids(2),c=ids(3);
  const csv=["Entry ID,PG,SG,SF,PF,C,G/F,F/C,UTIL,UTIL",
    ...[a,[...a].reverse(),c].map((roster,i)=>[i+1,...roster].join(","))].join("\n");
  const entries=enteredNBAIds(csv);
  assert.deepEqual(reconcileNBAEntries([a,b],entries),{matched:1,missing:[2],extra:[2,3],repeated:[2],distinct:2});
  assert.equal(reconcileNBAEntries([a,a,c],entries).matched,3);
});

test("pre-lock player ceiling review counts exact-ID results, strict exceedances and missing scores",async()=>{
  const {reviewPlayerCeilings}=await import("../fanduel-nba-review.js");
  const forecast=[0,1,2,3,4].map(i=>({id:"12-"+i,p90:i,role:"Confirmed starter",salary:6000}));
  const snapshot={ownershipForecast:forecast,capturedAt:"2026-11-24T20:00Z",lockAt:"2026-11-25T00:00Z"};
  const rows=["0","2","","3","4"].map((fpts,i)=>({player:"Test (12-"+i+")",fpts}));
  rows.push({player:"Test (12-4)",fpts:"7"});
  const checked=reviewPlayerCeilings(rows,snapshot);
  assert.equal(checked.missing,2);
  for(const group of checked.groups){assert.equal(group.above,1);assert.equal(group.total,3)}
  assert.equal(reviewPlayerCeilings(rows,{...snapshot,capturedAt:snapshot.lockAt}),null);
});


test("one-button NBA loading requires one identifiable Main on the current contest day", () => {
  const now = Date.parse("2026-11-25T20:00:00Z");
  const lockAt = Date.parse("2026-11-26T00:00:00Z");
  const all = {id:"all",label:"All Day",lockAt};
  const main = {id:"main",label:"NBA Main Slate",lockAt};
  const next = {...main,id:"next",lockAt:lockAt+86400000};
  const preview = {id:"public",label:"NBA public preview"};
  const choose = (slates,selected="") => automaticSlateChoice(slates,"NBA",selected,now);
  assert.equal(choose([all,next,main]).slate,main);
  assert.equal(choose([all,next,main],"all").slate,all);
  assert.equal(choose([preview],"public").slate,preview);
  assert.equal(choose([all,main],"expired-id").slate,main);
  for (const invalid of [next,preview,{...main,lockAt:now},{...main,lockAt:null},{...main,label:"Main Late"}]) {
    assert.match(choose([all,invalid]).message,/could not be identified/);
  }
  assert.match(choose([main,{...main,id:"second"}]).message,/Multiple/);
  assert.equal(automaticSlateChoice([all,main],"NFL","",now).slate,all);
});

test("NBA salary delivery reconciles distinct normalized players to the provider count", () => {
  const rows = Array.from({length:11},(_,i) => ({
    id:String(i),name:"Player "+i,team:"BOS",position:"PG",salary:5000,fppg:i === 10 ? null : 25
  }));
  const slate = {players:11,starts_at:"2026-11-26T00:00Z",games:2};
  const valid = normalizeProviderPlayers(rows,slate);
  assert.equal(valid.listedPlayerCount,11);
  assert.equal(valid.players.length,11);
  assert.equal(valid.updatedAt,null);
  for (const badRow of [rows[0],{...rows[10],salary:0},{...rows[10],id:""}]) {
    assert.match(normalizeProviderPlayers([...rows.slice(0,10),badRow],slate).error,/10 distinct.*11 listed/);
  }
  assert.match(normalizeProviderPlayers(rows,{...slate,players:10}).error,/11 distinct.*10 listed/);
});

test("live salary pools exclude inactive players even when another status says active", () => {
  const rows = Array.from({length:12},(_,i) => ({
    id:String(i),name:"Player "+i,team:"SEA",position:"QB",salary:5000,fppg:25
  }));
  Object.assign(rows[0],{injury_status:"Active",roster_status:"practice_squad"});
  Object.assign(rows[1],{injury_status:"Available",injury_indicator:"O"});
  Object.assign(rows[2],{status:"Active",player_status:"waived"});
  const slate = {players:12,starts_at:"2026-12-13T21:00Z",games:2};
  const {players} = normalizeProviderPlayers(rows,slate,"NFL");

  assert.deepEqual(players.slice(0,4).map(player=>[player.status,player.selection]),[
    ["practice_squad","exclude"],["O","exclude"],["waived","exclude"],["","available"]
  ]);
});

test("salary provider preserves explicit inactive flags and alternate injury fields", () => {
  const cases = [
    {status:"Active",active:false},
    {injury_status:"Available",is_active:false},
    {status:"Active",isActive:false},
    {status:"Active",active:"false"},
    {status:"Active",is_active:0},
    {status:"Active",status_category:"injured_list"},
    {status:"Active",statusCategory:"out"},
    {status:"Active",injuryStatus:"Out"},
    {status:"Active",active:true,is_active:true},
    {status:"Active",active:null},
    {status:"Active"}
  ];
  const rows=Array.from({length:cases.length+10},(_,i)=>({
    id:String(i),name:"Player "+i,team:"SEA",position:"QB",salary:5000,fppg:25,...cases[i]
  }));
  const {players}=normalizeProviderPlayers(rows,{players:rows.length,starts_at:"2026-12-26T21:00Z",games:2},"NFL");
  assert.deepEqual(players.slice(0,cases.length).map(p=>p.selection),
    [...Array(8).fill("exclude"),...Array(3).fill("available")]);
});

test("requesting both a listing and a selected salary pool fails before provider access", async () => {
  const response = await onRequestGet({request:new Request("https://example.com/api/nba/fanduel?list=1&slate=main"),env:{}});
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/one slate ID/);
});

test("ownership diagnostics measure coverage and signed error without counting conflicting IDs",async()=>{
  const {ownershipReview}=await import("../fanduel-nba-review.js");
  const rows=[{contestinfo:"Start Time",contestvalue:"2026-11-24 19:00:00 ET"},
    ...["10","20","40","10"].map((value,i)=>({player:"P ("+["1-1","1-2","1-2","1-2"][i]+")",drafted:value+"%"})),
    {player:"P (1-3)",drafted:"50%"},{player:"P (1-4)",drafted:"0%"}];
  const forecast=[.3,.5,.4,.7,.8,.1].map((estimate,i)=>({id:["1-1","1-2","1-3","1-4","1-4","1-5"][i],estimate}));
  const snapshot={lockAt:"2026-11-25T00:00Z",capturedAt:"2026-11-24T22:00Z",ownershipForecast:forecast};
  const result=ownershipReview(rows,snapshot);
  assert.equal(result.lockMatched,true);
  assert.equal(result.forecastCount,5);
  assert.equal(result.groups[0].count,2);
  assert.equal(result.groups[0].mae,15);
  assert.equal(result.groups[0].bias,5);
  assert.equal(ownershipReview(rows,{...snapshot,lockAt:"2026-11-25T01:00Z"}),null);
  assert.equal(ownershipReview(rows.slice(1),snapshot).lockMatched,false);
});

test("saved Main lookup uses only the cached exact-ID pre-lock pool", async context => {
  const {onRequestGet:lookup} = await import("../functions/api/nba/saved-main.js");
  const cache = new Map();
  context.mock.method(globalThis,"fetch",async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/slates")) return Response.json({data:[{
      id:"provider123",label:"Main",sport:"NBA",started:false,starts_at:start,salary_cap:60000,games:2,players:12
    }]});
    if (url.pathname.endsWith("/players")) return Response.json({data:Array.from({length:12},(_,index) => ({
      id:"123-"+index,name:"Player "+index,team:teams[index%4],position:"PG",salary:5000,fppg:22
    }))});
    if (url.pathname.endsWith("/scoreboard")) return Response.json({events:[teams.slice(0,2),teams.slice(2)].map(pair => ({
      date:start,status:{type:{state:"pre"}},competitions:[{competitors:pair.map(abbreviation=>({team:{abbreviation}}))}]
    }))});
    return new Response("",{status:503});
  });
  globalThis.caches = {default:{
    async match(key) { return cache.get(key.url)?.clone(); },
    async put(key,response) { cache.set(key.url,response); }
  }};
  context.after(() => { delete globalThis.caches; });
  const start = new Date(Date.now()+7200000).toISOString();
  const teams = ["BOS","DEN","ORL","MIA"];
  const load = await onRequestGet({request:new Request("https://example.com/api/nba/fanduel?slate=provider123"),
    env:{FANDUEL_API_KEY:"fd_fixture"}});
  const pool = await load.json();
  assert.equal(load.status,200);
  const calls = fetch.mock.callCount();
  const get = date => lookup({request:new Request("https://example.com/api/nba/saved-main?date="+date)});
  const saved = await (await get(pool.date)).json();
  assert.equal(saved.slateId,"123");
  assert.equal(saved.providerSlateId,"provider123");
  assert.deepEqual(saved.players,pool.players);
  assert.equal((await get("2026-02-30")).status,400);
  assert.equal((await get("2000-01-01")).status,404);
  context.mock.method(Date,"now",()=>Date.parse(start));
  assert.equal((await get(pool.date)).status,404);
  assert.equal(fetch.mock.callCount(),calls);
});

test("NFL top-3% optimizes repeatable coverage with legal distinct entries", () => {
  const pool = sampleNFLPool();
  pool[0].selection = "lock";
  const build = () => buildNFLTournament(pool,2,2,60000,{target:"top3",stack:2});
  const result = build();
  assert.equal(result.simulation.target,"top3");
  assert.equal(result.simulation.top3Places,Math.floor((result.simulation.opponents+2)*3/100));
  assert.equal(result.lineups.length,2);
  assert.equal(result.lineups.every(l=>l.ids.has(pool[0].id)),true);
  assert.ok([...result.lineups[0].ids].filter(id=>!result.lineups[1].ids.has(id)).length>=2);
  const sum = result.lineups.reduce((value,lineup)=>value+lineup.tournament.addedWinCoverage,0);
  assert.equal(sum,result.simulation.top3Coverage);
  assert.deepEqual(build(),result);
});

test("NBA top-3% separates rank hits from tie shares and compares all seeded batches",async () => {
  const {buildNBATournament}=await import("../fanduel-nba-tournament.js");
  const players=["PG","SG","SF","PF","C","PG","SF","SG","C"].map((position,i)=>({
    id:"p"+i,name:"Player "+i,team:["A","B","C"][i%3],positions:[position],
    salary:5000,points:20+i,selection:"available"
  }));
  assert.throws(()=>buildNBATournament(players,1,1,18000,{fieldSize:33,target:"top3"}),/at least 34/);
  const result=buildNBATournament(players,1,1,18000,{fieldSize:34,target:"top3"});
  assert.equal(result.simulation.top3Places,1);
  assert.equal(result.simulation.top3Coverage,1);
  assert.ok(Math.abs(result.lineups[0].tournament.top3-1/34)<1e-12);
  const comparison=result.simulation.comparison;
  assert.equal(comparison.tournamentTop3,comparison.scenarios);
  assert.equal(comparison.projectionTop3,comparison.scenarios);
  assert.equal(comparison.batches.reduce((sum,b)=>sum+b.tournamentTop3,0),comparison.tournamentTop3);
});

test("external NFL simulator validates candidate slots and allocates ties across cutoff places",async () => {
  const {createContestSimulator}=await import("./nfl-contest-sim.mjs");
  const players=sampleNFLPool();
  const {lineups:[lineup]}=buildLineups(players,1,1,160000,"NFL");
  const row=[...lineup.picks].sort((a,b)=>a.slot-b.slot).map(p=>p.player.id).join(",");
  const scenarios="Scenario,ID,FPTS\n"+players.map(p=>"test,"+p.id+",0").join("\n");
  const field="QB,RB1,RB2,WR1,WR2,WR3,TE,FLEX,DEF\n"+Array(99).fill(row).join("\n");
  const evaluate=createContestSimulator(scenarios,field,players);
  const metrics=evaluate(lineup);
  assert.equal(metrics.top3Places,3);
  assert.equal(metrics.fieldDuplicates,99);
  assert.equal(metrics.top3Share,.03);
  assert.equal(metrics.top3HitRate,1);
  assert.throws(()=>evaluate({...lineup,picks:lineup.picks.slice(1)}),/candidate lineup/);
  assert.throws(()=>createContestSimulator(scenarios,field,[...players,players[0]]),/Duplicate salary/);
});

test("NFL benchmark validates holdout chronology and produces paired top-3% results",async () => {
  const {mkdtempSync,writeFileSync,rmSync}=await import("node:fs");
  const {spawnSync}=await import("node:child_process");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const root=mkdtempSync(join(tmpdir(),"lppe-nfl-test-"));
  try {
    const players=sampleNFLPool();
    const salary="ID,Name,Position,Salary,Team,Projection\n"+players.map(p=>
      [p.id,p.name,p.positions[0],p.salary,p.team,p.points].join(",")).join("\n");
    const actuals="ID,Actual FPTS\n"+players.map(p=>p.id+",10").join("\n");
    writeFileSync(join(root,"salary.csv"),salary);
    writeFileSync(join(root,"actuals.csv"),actuals);
    const manifest=join(root,"manifest.json");
    const slate={name:"Example",salary:"salary.csv",actuals:"actuals.csv",contestId:"test-1",holdout:true,
      topThreePercentScore:90,lockAt:"2026-11-22T18:00:00Z",salaryCapturedAt:"2026-11-22T17:59:00Z"};
    const run=slates=>{
      writeFileSync(manifest,JSON.stringify({count:1,slates}));
      return spawnSync(process.execPath,["scripts/benchmark-nfl.mjs",manifest],{encoding:"utf8"});
    };
    const response=run([slate]);
    assert.equal(response.status,0,response.stderr);
    const report=JSON.parse(response.stdout);
    assert.equal(report.holdout.paired,1);
    assert.equal(report.holdout.tournament,1);
    assert.equal(report.holdout.projection,1);
    assert.equal(report.results[0].provenance.preLockTimestampsVerified,true);
    assert.match(report.results[0].provenance.sha256.actuals,/^[a-f0-9]{64}$/);
    assert.match(run([{...slate,salaryCapturedAt:slate.lockAt}]).stderr,/pre-lock timestamps/);
    assert.match(run([slate,slate]).stderr,/Duplicate contest ID/);
    assert.match(run([slate,{...slate,contestId:"test-2",holdout:false}]).stderr,/periods overlap/);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});

test("NFL simulations validate budgets and compare equal portfolios on fresh shared scenarios",()=>{
  const pool=sampleNFLPool();
  const a=buildLineups(pool,1,1,160000,"NFL").lineups;
  const b=buildLineups(pool,1,1,160000,"NFL",{stack:2}).lineups;
  const options={seed:728,opponentCount:40,scenarioCount:128};
  const result=compareNFLPortfolios(pool,a,b,options);
  assert.equal(result.seed,728);
  assert.equal(result.scenarios,128);
  assert.equal(result.top3Places,Math.floor((result.opponents+1)*.03));
  assert.equal(result.tournament-result.projection,result.improved-result.regressed);
  assert.deepEqual(compareNFLPortfolios(pool,a,b,options),result);
  assert.throws(()=>compareNFLPortfolios(pool,a,[],options),/equal, nonempty/);
  assert.throws(()=>compareNFLPortfolios(pool,a,b,{...options,opponentCount:5}),/modeled opponents/);
  assert.throws(()=>rankNFLTournament([...pool,pool[0]],a),/Duplicate NFL player ID/);
});

test("interactive NBA worker builds a valid portfolio from a 316-player slate with mandatory injury exclusions", async t => {
  const positions = ["PG","SG","SF","PF","C"];
  const held = ["Out","Q","Doubtful","Inactive","Suspended","10-day IL"];
  const players = Array.from({length:316},(_,i) => ({
    id:"fixture-"+i,
    name:"Fixture "+i,
    positions:[positions[i%5]],
    team:"T"+(i%18),
    game:"G"+Math.floor((i%18)/2),
    salary:3900+(i*809)%5300,
    points:i%43<held.length ? 200 : 13+(i*31)%420/10,
    status:held[i%43] ?? "Active",
    selection:i%43<held.length ? "lock" : "available"
  }));
  let onMessage;
  const messages=[];
  globalThis.self = {
    addEventListener(type,handler) { onMessage=handler; },
    postMessage(message) { messages.push(message); }
  };
  t.after(() => { delete globalThis.self; });
  await import("../fanduel-worker.js");
  onMessage({data:{players,count:20,difference:2,sport:"NBA",options:{exactFirst:true}}});
  const result = messages.at(-1);
  assert.equal(result.lineups.length,20);
  assert.equal(result.exactFirst,false);
  assert.equal(messages.filter(message=>message.progress).length,20);
  for (const [index,lineup] of result.lineups.entries()) {
    assert.equal(lineup.ids.size,9);
    assert.ok(lineup.salary<=profiles.NBA.salaryCap);
    const teams = new Map();
    for (const {player,slot} of lineup.picks) {
      assert.equal(player.status,"Active");
      assert.ok(profiles.NBA.roster[slot][1].includes(player.positions[0]));
      teams.set(player.team,(teams.get(player.team) ?? 0)+1);
    }
    assert.ok(teams.size>=3 && Math.max(...teams.values())<=profiles.NBA.maxTeam);
    assert.ok(result.lineups.slice(0,index).every(other=>[...lineup.ids].filter(id=>other.ids.has(id)).length<=7));
  }
});

test("projection imports recognize FanDuel forecasts and respect the capture cutoff",()=>{
  const stamp="2026-12-10T12:30:00Z";
  const salary="ID,Name,Position,Team,Salary,FPPG,Projected FPTS,Projection Timestamp\n1,Test Player,PG,BOS,6000,10,24,"+stamp;
  const {players}=importPlayers(salary);
  assert.equal(players[0].points,24);
  assert.equal(Date.parse(players[0].projectionUpdatedAt),Date.parse(stamp));
  for (const header of ["FD Projection","Projected Fantasy Points"]) {
    const csv="ID,"+header+",Forecast Updated At\n1,27,"+stamp;
    const apply=asOf=>applyPlayerProjections(players,csv,"NBA",{asOf});
    assert.equal(apply(Date.parse(stamp)).players[0].points,27);
    assert.throws(()=>apply(Date.parse(stamp)-1),/Projection CSV needs/);
  }
});

test("portfolio reduces overlap on equal gains while preserving superior simulated coverage",()=>{
  const lineups=["ab","ac","de","fg"].map(ids=>({ids:new Set(ids)}));
  const shares=[[1,1,0],[0,0,0],[0,0,0],[0,0,1]];
  const ranked={lineups,scenarios:3,firstPlaceShares:new Map(lineups.map((l,i)=>[l.ids,shares[i]]))};
  const limits=new Map([..."abcdefg"].map(id=>[id,3]));
  const result=selectTournamentPortfolio(ranked,limits,3,1,false);
  assert.deepEqual(result.lineups.map(l=>[...l.ids].join("")),["ab","fg","de"]);
});

test("Adjacent NBA positions require exact salary, name and matchup and preserve FanDuel eligibility",()=>{
  const now=Date.now(),date="2026-12-18";
  const p={name:"Example Guard",team:"PHX",positions:["PG"],salary:7900,game:"MIL/PHX",points:35};
  const pool={date,players:[p,{...p,name:"Opponent",team:"MIL"}]};
  const run=(edits={})=>addNBAProjections(pool,{updatedAt:new Date(now).toISOString(),
    rows:[{...p,date,team:"PHO",opponent:"MIL",positions:"SG",points:40,...edits}]},now);
  assert.equal(run().players[0].points,40);
  assert.deepEqual(run().players[0].positions,["PG"]);
  for(const patch of [{salary:8000},{positions:"C"},{opponent:"NYK"},{name:"Example Guard Jr."}])
    assert.equal(run(patch),pool);
});

test("NBA matchup forecasts require current evidence and preserve overrides, eligibility and historical values",async()=>{
  const {matchupForecasts,projectionCoverageStatus,NBA_MODEL_SOURCE}=await import("../fanduel-optimizer.js");
  const now=Date.parse("2026-12-18T23:30Z"), iso=offset=>new Date(now+offset).toISOString();
  const player={id:"1",name:"Sample Player",team:"NYK",game:"NYK/WAS",gameStart:now+1800000,
    points:29,source:"FanDuel FPPG",selection:"available"};
  const games=[1,3].map(n=>({date:iso(-n*86400000),minutes:30,fd:35,starter:true}));
  const row={player:player.name,team:"NY",games};
  const event={teams:["NY","WSH"],start:iso(1800000),implied:{NYK:119,WAS:102}};
  const ctx={observedAt:iso(0),dfs:[row],schedule:[event]};
  const project=(patch={},p=player)=>matchupForecasts([p],{...ctx,...patch},now)[0];
  const f=project();
  assert.equal(f.source,NBA_MODEL_SOURCE);
  assert.equal(f.historicalPoints,29);
  assert(f.points>29 && f.points<35);
  assert.equal(f.projectionUpdatedAt,ctx.observedAt);
  assert.equal(projectionCoverageStatus([f,player],now).projected,1);
  assert.equal(projectionCoverageStatus([f],now+1800001).projected,0);
  assert.equal(useCurrentNBAProjection(f,now+1800001).points,29);
  for (const patch of [{observedAt:iso(-1800001)},{observedAt:iso(120001)},{dfs:[row,row]},
    {dfs:[{...row,games:[games[0],games[0]]}]},{dfs:[{...row,games:[games[0],{...games[1],date:iso(1000)}]}]},
    {schedule:[event,event]},{schedule:[{...event,start:iso(120000)}]},{schedule:[{...event,implied:null}]},
    {dfs:[{...row,team:"BOS"}]}]) assert.equal(project(patch),player);
  for (const patch of [{selection:"exclude"},{status:"out"},{source:"Daily Fantasy Fuel"},{source:"Projection CSV"}]) {
    const p={...player,...patch};
    assert.equal(project({},p),p);
  }
  assert.equal(matchupForecasts([player,{...player,id:"2"}],ctx,now)[0],player);
});

test("NBA rotation evidence respects availability, identities, distinct dates and expiry",async()=>{
  const {combineNBAHistory,matchupForecasts,NBA_ROTATION_SOURCE,projectionCoverageStatus}=await import("../fanduel-optimizer.js");
  const now=Date.parse("2026-12-18T23:30Z"),day=86400000;
  const p={id:"8",name:"Bench Guard",team:"NYK",game:"NYK/WAS",gameStart:now+600000,source:"FanDuel FPPG",points:15};
  const bench=n=>({id:"42",team:"NY",player:p.name,date:new Date(now-n*day).toISOString()});
  const ctx={observedAt:new Date(now).toISOString(),dfs:[],bench:[bench(1)],
    schedule:[{start:new Date(p.gameStart).toISOString(),teams:["NY","WSH"],implied:{NYK:110}}]};
  const project=(other,player=p)=>matchupForecasts([player],combineNBAHistory(ctx,other,now),now)[0];
  const additional={...ctx,bench:[bench(2),bench(3)]};
  const r=project(additional);
  assert.equal(r.source,NBA_ROTATION_SOURCE);
  assert.equal(r.modelGames,0);
  assert.equal(r.coachDecisions,3);
  assert(r.points>0 && r.points<5);
  assert.equal(useCurrentNBAProjection(r,now+1800001).points,15);
  assert.equal(projectionCoverageStatus([r],now+1800001).projected,0);
  assert.equal(project(undefined),p);
  assert.equal(project({...additional,observedAt:new Date(now-1800001).toISOString()}),p);
  assert.equal(project({...additional,bench:[bench(1),bench(1)]}),p);
  assert.equal(project({...additional,bench:additional.bench.map(x=>({...x,id:"99"}))}),p);
  for(const patch of [{selection:"exclude"},{status:"out"},{confirmedStarter:true},{source:"Daily Fantasy Fuel"}]){
    const player={...p,...patch}; assert.equal(project(additional,player),player);
  }
});
