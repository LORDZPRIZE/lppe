import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

import worker, {PrizePicksRefresh,nbaOddsPlan,pregameWindows} from "../worker/lppe-api.js";
import {onRequestGet as getNBAModel} from "../functions/api/nba/model.js";

const now = Date.parse("2026-11-22T20:20:00Z");
const observedAt = new Date(now-60000).toISOString();
const firstSlot = Date.parse("2026-11-22T18:00:00Z");
const eventStart = "2026-11-22T22:00:00Z";
const compactOffer = {
  id:"pp_1",league:"NBA",player:"José Smith",team:"BOS",stat:"Points",period:"Full Game",
  line:20.5,tier:"standard",sides:["more","less"],observed_at:observedAt,
  starts_at:eventStart,opponent:"NYK",opening_line:19.5
};

function mockKV() {
  const entries = new Map();
  return {
    async get(key) { return entries.get(key)?.value ?? null; },
    async getWithMetadata(key) { return entries.get(key) ?? {value:null,metadata:null}; },
    async put(key,value,{metadata} = {}) {
      entries.set(key,{value:JSON.parse(value),metadata});
    }
  };
}

test("scheduled refresh saves compact live offers and reuses the validator without refreshing observation time", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const request = new Request("https://worker.example/api/prizepicks");
  assert.equal((await (await worker.fetch(request,env)).json()).scheduled,true);
  const provider = t.mock.method(globalThis,"fetch",async (url,options) => {
    assert.equal(new URL(url).searchParams.get("league"),null);
    assert.equal(new URL(url).searchParams.get("view"),"compact");
    assert.equal(new URL(url).searchParams.get("limit"),"100");
    if (options.headers["If-None-Match"]) {
      assert.equal(options.headers["If-None-Match"],'"1"');
      return new Response(null,{status:304});
    }
    return Response.json({data:[compactOffer,{...compactOffer,id:"no-sides",sides:[]}],meta:{
      mode:"live",source_status:"partial",observed_at:observedAt
    }},{headers:{ETag:'"1"'}});
  });
  await worker.scheduled({scheduledTime:firstSlot},env);
  const first = await (await worker.fetch(request,env)).json();
  assert.equal(first.partial,true);
  assert.deepEqual(first.lines,[{id:"pp_1",league:"NBA",player:"José Smith",team:"BOS",market:"Points",
    period:"Full Game",line:20.5,sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}],
    eventStart,opponent:"NYK",openingLine:19.5,observedAt}]);
  assert.equal(first.lastRefresh.outcome,"saved");
  assert.equal(first.lastSuccessfulCheckAt,new Date(firstSlot).toISOString());

  await worker.scheduled({scheduledTime:firstSlot},env);
  assert.equal(provider.mock.callCount(),1);
  await worker.scheduled({scheduledTime:firstSlot+5*3600000},env);
  const second = await (await worker.fetch(request,env)).json();
  assert.equal(second.lastRefresh.outcome,"unchanged");
  assert.equal(second.lines[0].observedAt,observedAt);

  provider.mock.mockImplementation(async () => new Response(null,{status:401}));
  await worker.scheduled({scheduledTime:firstSlot+8*3600000},env);
  const failed = await (await worker.fetch(request,env)).json();
  assert.deepEqual(failed.lines,first.lines);
  assert.equal(failed.lastRefresh.providerStatus,401);
  assert.equal(failed.lastSuccessfulCheckAt,second.lastRefresh.scheduledAt);
  const calls = provider.mock.callCount();
  await worker.fetch(request,env);
  assert.equal(provider.mock.callCount(),calls);
});

test("scheduled refresh never paginates a one-credit compact board or reuses a previous query validator", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const request = new Request("https://worker.example/api/prizepicks");
  const rows = Array.from({length:100},(_,index)=>({...compactOffer,
    id:"pp_full_"+index,player:"Player "+index
  }));
  assert.equal((await (await worker.fetch(request,env)).json()).scheduled,true);
  await env.PRIZEPICKS_BOARD.put("board",JSON.stringify({lines:[]}),{metadata:{etag:'"old-large-page"'}});
  const provider = t.mock.method(globalThis,"fetch",async (url,options) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("limit"),"100");
    assert.equal(parsed.searchParams.get("cursor"),null);
    assert.equal(options.headers["If-None-Match"],undefined);
    return Response.json({data:rows,meta:{
      mode:"live",source_status:"fresh",next_cursor:"pp_next_page",observed_at:observedAt
    }},{headers:{"X-Credits-Cost":"1","X-Credits-Remaining":"96"}});
  });

  await worker.scheduled({scheduledTime:firstSlot},env);

  const board = await (await worker.fetch(request,env)).json();
  assert.equal(provider.mock.callCount(),1);
  assert.equal(board.lastRefresh.outcome,"saved");
  assert.equal(board.lines.length,100);
  assert.equal(board.partial,true);
  assert.equal(board.scanStatus,"page_limit");
  assert.equal(board.quotaRemaining,96);
  assert.equal(board.quotaUnit,"credits");
});

test("one shared PrizePicks page retains new leagues and keeps verification NBA-only", async t => {
  const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const request=new Request("https://worker.example/api/prizepicks");
  const provider=t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(new URL(url).searchParams.get("league"),null);
    return Response.json({data:[compactOffer,
      {...compactOffer,id:"nfl_1",league:"NFL",stat:"Pass Yards"},
      {...compactOffer,id:"mlb_1",league:"MLB",stat:"Hits"},
      {...compactOffer,id:"ncaa_1",league:"NCAAM"},
      {...compactOffer,id:"esports_1",league:"Valorant",stat:"Kills"},
      {...compactOffer,id:"future_1",league:"NEW LEAGUE"},
      {...compactOffer,id:"bad_1",league:"<tag>"}],
      meta:{mode:"live",source_status:"fresh",observed_at:observedAt}});
  });
  await worker.scheduled({scheduledTime:firstSlot},env);
  const board=await (await worker.fetch(request,env)).json();
  assert.equal(provider.mock.callCount(),1);
  assert.deepEqual(board.lines.map(line=>[line.id,line.league]),[
    ["pp_1","NBA"],["nfl_1","NFL"],["mlb_1","MLB"],["ncaa_1","CBB"],
    ["esports_1","VALORANT"],["future_1","NEW LEAGUE"]
  ]);
  assert.ok(board.evidence.every(row=>row.id==="pp_1"));
});

test("scheduled refresh keeps a compact page with a continuation cursor marked partial", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const request = new Request("https://worker.example/api/prizepicks");
  assert.equal((await (await worker.fetch(request,env)).json()).scheduled,true);
  const provider = t.mock.method(globalThis,"fetch",async url => {
    assert.equal(new URL(url).searchParams.get("limit"),"100");
    return Response.json({data:[compactOffer],meta:{
      mode:"live",source_status:"partial",next_cursor:"pp_next_page",observed_at:observedAt
    }});
  });

  await worker.scheduled({scheduledTime:firstSlot},env);

  const board = await (await worker.fetch(request,env)).json();
  assert.equal(provider.mock.callCount(),1);
  assert.equal(board.partial,true);
  assert.equal(board.scanStatus,"page_limit");
});

test("scheduled refresh exposes provider limits and rejects demo data", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const request = new Request("https://worker.example/api/prizepicks/scan");
  const provider = t.mock.method(globalThis,"fetch",async () => Response.json({
    data:[compactOffer],meta:{mode:"demo"}
  }));
  await worker.scheduled({scheduledTime:firstSlot},env);
  const demo = await (await worker.fetch(request,env)).json();
  assert.equal(demo.scheduled,true);
  assert.equal(demo.lines.length,0);
  assert.equal(demo.lastRefresh.outcome,"refresh_failed");

  provider.mock.mockImplementation(async () => Response.json({error:{code:"RATE_LIMIT_EXCEEDED"}},
    {status:429,headers:{"Retry-After":"120"}}));
  await worker.scheduled({scheduledTime:firstSlot+5*3600000},env);
  const limited = await worker.fetch(request,env);
  assert.equal(limited.status,429);
  assert.equal((await limited.json()).providerCode,"RATE_LIMIT_EXCEEDED");
});

test("an empty board recovers before tipoff while concurrent scans and cron share the provider cap", async t => {
  let time = Date.parse("2026-12-01T20:20:00Z");
  t.mock.method(Date,"now",() => time);
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
  const values = new Map();
  const storage = {get:async key => values.get(key),put:async (key,value) => values.set(key,value)};
  const coordinator = new PrizePicksRefresh({storage},env);
  env.PRIZEPICKS_REFRESH = {getByName:() => ({
    fetch:(url,options) => coordinator.fetch(new Request(url,options))
  })};
  const reads = [];
  t.mock.method(globalThis,"fetch",async (url,options) => {
    if (url.includes("espn.com")) return Response.json({events:[21,22,23].map(hour => ({
      id:String(hour),date:"2026-12-01T"+hour+":30:00Z",season:{type:2}
    }))});
    assert.match(url,/^https:\/\/prizepicksapi\.com\//);
    assert.equal(options.headers["If-None-Match"],undefined);
    reads.push(time);
    return Response.json({data:[{...compactOffer,starts_at:"2026-12-01T23:30:00Z",
      observed_at:new Date(time).toISOString(),line:20}],meta:{mode:"live"}},{headers:{ETag:'"board"'}});
  });

  const boardRequest = new Request("https://worker.example/api/prizepicks");
  const scanRequest = new Request("https://worker.example/api/prizepicks/scan");
  const recovery = [];
  const ctx = {waitUntil:task => recovery.push(task)};
  assert.equal((await (await worker.fetch(boardRequest,env,ctx)).json()).scheduled,true);
  assert.equal(recovery.length,0);
  await Promise.all(Array.from({length:10},() => worker.fetch(scanRequest,env,ctx)));
  await Promise.all(recovery);
  assert.equal(reads.length,1);
  assert.equal((await (await worker.fetch(boardRequest,env,ctx)).json()).lines[0].id,compactOffer.id);
  await worker.fetch(scanRequest,env,ctx);
  assert.equal(recovery.length,10);

  for (const slot of ["21:15","22:15"]) {
    time = Date.parse("2026-12-01T"+slot+":00Z");
    await worker.scheduled({scheduledTime:time},env);
  }
  assert.equal(reads.length,3);
});

for (const {day,earlyHour,gameHour} of [
  {day:"2026-12-10",earlyHour:22,gameHour:23},
  {day:"2026-07-15",earlyHour:21,gameHour:22}
]) {
  test("2 p.m. Pacific refresh shares the NBA board budget and leaves pretip windows available on "+day, async t => {
    const at = (hour,minute=0) => Date.parse(day+"T"+String(hour).padStart(2,"0")+":"+String(minute).padStart(2,"0")+":00Z");
    let now = at(earlyHour,0);
    t.mock.method(Date,"now",() => now);
    const store = new Map();
    const env = {PRIZEPICKS_API_KEY:"fixture",PRIZEPICKS_BOARD:mockKV(),
      PRIZEPICKS_PREGAME_REFRESH:"1",THE_ODDS_API_KEY:"fixture"};
    const coordinator = new PrizePicksRefresh({storage:{
      get:async key=>store.get(key), put:async (key,value)=>store.set(key,value)
    }},env);
    env.PRIZEPICKS_REFRESH = {getByName:()=>({
      fetch:(url,options)=>coordinator.fetch(new Request(url,options))
    })};
    const teams = [["BOS","NYK"],["SAC","LAL"],["ATL","MIA"]];
    let events = [at(earlyHour,45),at(gameHour,15),at(gameHour,45)].map((start,index)=>({
      id:String(index),date:new Date(start).toISOString(),season:{type:2},
      competitions:[{competitors:teams[index].map(abbreviation=>({team:{abbreviation}}))}]
    }));
    const reads=[], oddsReads=[];
    t.mock.method(globalThis,"fetch",async url => {
      if (url.includes("espn.com")) return Response.json({events});
      if (url.includes("prizepicksapi.com")) {
        reads.push(now);
        const offers=events.filter(event=>Date.parse(event.date)>now).map(event=>{
          const [team,opponent]=teams[Number(event.id)];
          return {...compactOffer,id:"afternoon-"+event.id,team,opponent,starts_at:event.date,
            observed_at:new Date(now).toISOString(),line:20.5};
        });
        return Response.json({data:offers,meta:{mode:"live",observed_at:new Date(now).toISOString()}});
      }
      if (url.includes("the-odds-api.com")) oddsReads.push(now);
      return Response.json({events:[]});
    });
    const read = async () => (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
    const tick = async (hour,minute) => {
      now=at(hour,minute);
      await worker.scheduled({scheduledTime:now},env);
    };
    const slate=events;
    events=slate.map(event=>({...event,status:{type:{name:"STATUS_POSTPONED"}}}));
    await tick(earlyHour,0);
    assert.deepEqual(reads,[]);
    events=slate;
    await tick(earlyHour,0);
    await tick(earlyHour,0);
    assert.deepEqual(reads,[at(earlyHour,0)]);
    assert.deepEqual(oddsReads,[]);
    assert.equal((await read()).lines.length,3);
    await tick(earlyHour,30);
    await tick(gameHour,0);
    await tick(gameHour,30);
    assert.deepEqual(reads,[at(earlyHour,0),at(earlyHour,30),at(gameHour,0)]);
    assert.equal((await read()).lastSchedule.outcome,"budget_or_duplicate");
  });
}

test("scan recovery respects an active provider cooldown and skips game-free windows", async t => {
  let time = Date.parse("2026-12-01T20:20:00Z");
  t.mock.method(Date,"now",() => time);
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
  const coordinator = new PrizePicksRefresh({storage:{get:async () => null,put:async () => {}}},env);
  const recover = () => coordinator.fetch(new Request("https://refresh.internal/recover",{method:"POST"}));
  const upstream = t.mock.method(globalThis,"fetch",async url => {
    assert.match(url,/espn\.com/);
    return Response.json({events:[]});
  });
  await env.PRIZEPICKS_BOARD.put("cooldown",JSON.stringify({retryAt:"2026-12-01T21:00:00Z"}));
  await recover();
  assert.equal(upstream.mock.callCount(),0);
  time += 3600000;
  await recover();
  assert.equal(upstream.mock.callCount(),2);
});

test("NBA odds prioritize matching games and combo lines within the existing market budget", () => {
  const current = Date.parse("2026-12-01T20:00:00Z");
  const events = Array.from({length:6},(_,index) => ({
    id:String(index),commence_time:new Date(current+(index+1)*3600000).toISOString(),
    home_team:index===5 ? "Boston Celtics" : "Phoenix Suns",away_team:"New York Knicks"
  }));
  const offers = [{team:"BOS",opponent:"NY",eventStart:events[5].commence_time,
    market:"Pts+Rebs+Asts",sides:[{tier:"standard"}]}];
  const plan = nbaOddsPlan(events,offers,current);
  assert.equal(plan[0].event.id,"5");
  assert.equal(plan[0].markets[0],"player_points_rebounds_assists");
  assert.equal(plan.flatMap(game=>game.markets).length,16);
  assert.deepEqual(plan.slice(1).map(game=>game.event.id),["0","1","2"]);
  assert.equal(nbaOddsPlan(events,offers,Date.parse(events[5].commence_time)).length,0);
});

test("NBA odds request ten selected books and normalize new two-sided quotes", async t => {
  const time = Date.parse("2026-12-01T20:00:00Z");
  t.mock.method(Date,"now",()=>time);
  const env={THE_ODDS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const cached = {};
  const previous = Object.getOwnPropertyDescriptor(globalThis,"caches");
  Object.defineProperty(globalThis,"caches",{configurable:true,value:{default:{
    match:async()=>cached.response?.clone(),put:async (key,value)=>{cached.response=value;}
  }}});
  t.after(()=>previous ? Object.defineProperty(globalThis,"caches",previous) : delete globalThis.caches);
  const event={id:"test",commence_time:"2026-12-01T21:00:00Z",home_team:"Boston Celtics",away_team:"New York Knicks"};
  await env.PRIZEPICKS_BOARD.put("board",JSON.stringify({lines:[{team:"BOS",opponent:"NYK",eventStart:event.commence_time,
    observedAt:new Date(time).toISOString(),market:"Points + Assists",line:24.5,period:"Full Game",sides:[{tier:"standard"}]}]}));
  const api = t.mock.method(globalThis,"fetch",async url => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/events")) return Response.json([event]);
    const books = parsed.searchParams.get("bookmakers").split(",");
    assert.equal(new Set(books).size,10);
    for (const id of ["hardrockbet","espnbet","ballybet","betparx"]) assert(books.includes(id));
    assert.equal(parsed.searchParams.get("markets").split(",")[0],"player_points_assists");
    const markets = [{key:"player_points_assists",last_update:new Date(time).toISOString(),outcomes:[
      {description:"José Smith",name:"Over",point:24.5,price:-110},
      {description:"José Smith",name:"Under",point:24.5,price:-104}
    ]}];
    return Response.json({bookmakers:[{key:"hardrockbet",title:"Hard Rock Bet",markets},
      {key:"prizepicks",title:"PrizePicks",markets}]});
  });
  const response = await worker.fetch(new Request("https://worker.example/api/lines"),env);
  const data = await response.json();
  assert.deepEqual(data.lines.map(quote=>[quote.bookmakerKey,quote.market,quote.side]),[
    ["hardrockbet","Points + Assists","MORE"],["hardrockbet","Points + Assists","LESS"]
  ]);
  await worker.fetch(new Request("https://worker.example/api/lines"),env);
  assert.equal(api.mock.callCount(),2);
});

test("today ranks up to ten distinct upcoming props without automatic approval", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const day = Date.parse("2026-12-02T20:00:00Z");
  const startAt = "2026-12-03T00:00:00Z";
  const prop = (i,extra={})=>({
    id:String(i),player:"Player "+i,market:"Points",period:"Full Game",line:15.5,side:"MORE",
    eventStart:startAt,observedAt:"2026-12-02T19:55:00Z",chance:.59-i/100,books:2,...extra
  });
  const build = vm.runInNewContext(
    source("function pickResearchCandidates","function automaticEvidence")+
    source("function dailySportsbookResearch","function dailyBuilderButton")+"\ndailyPropCandidates",{
      pacificDay:new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles"}),
      supportedMarkets:new Map([["points","points"]]),
      rankMarketProps:lines=>lines,
      estimateNBAProps:(_, {lines})=>({sides:lines}),
      availabilityHold:pick=>pick.id==="1",
      offerEvidenceDecision:pick=>({reason:pick.id==="2"?"availability_hold":"market_below_threshold"}),
      comparisonIssue:pick=>pick.stale,
      modelPlayerKey:name=>name.toLowerCase(),pickKey:pick=>pick.id
    }
  );
  const lines = Array.from({length:18},(_,i)=>prop(i));
  lines.unshift(prop(0,{id:"duplicate",chance:.55,side:"LESS"}),
    prop(20,{chance:.8,eventStart:"2026-12-02T14:30:00Z"}));
  const rows = build({lines},[],null,null,day);
  assert.equal(rows.length,7);
  assert.equal(rows[0].pick.id,"0");
  assert.ok(rows.every(row=>row.pick.chance<.6));
  assert.ok(rows.every(row=>!["duplicate","1","2","20"].includes(row.pick.id)));

  const book = prop(24,{chance:null,side:"LESS",books:1,estimates:[{more:.45}]});
  const saved = prop(25,{stale:true,chance:.95});
  const reporter = (i,extra={})=>({player:"Report "+i,market:"Points",line:10.5,side:"LESS",
    startAt,verification:"external",...extra});
  const props = [reporter(0,{player:"Player 24"}),reporter(1,{side:"PASS"}),
    reporter(2,{startAt:"2026-12-02T16:00:00Z"}),...Array.from({length:11},(_,i)=>reporter(i+3))];
  const report = {researchedAt:"2026-12-02T19:30:00Z",props};
  const filled = build({lines:[book,saved]},[],{},report,day);
  assert.equal(filled.length,10);
  assert.equal(filled[0].pick.chance,.55);
  assert.equal(filled[0].source,"One sportsbook");
  assert.ok(filled.every(row=>row.pick.id !== "25"));
  assert.ok(filled.slice(1).every(row=>row.saved));
  assert.equal(filled[1].pick.player,"Report 3");
  assert.equal(build(null,[],null,{...report,researchedAt:"2026-12-01T19:30:00Z"},day).length,0);
});

test("market ranks the median of fresh and complete exact-line sportsbook quotes", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const engine = html.slice(html.indexOf("const supportedMarkets"),html.indexOf("function hitDistribution"));
  const names = html.slice(html.indexOf("const modelPlayerKey"),html.indexOf("const modelTeamKey"));
  const rank = vm.runInNewContext(names+engine+"\nrankMarketProps");
  const prop = {player:compactOffer.player,market:compactOffer.stat,period:compactOffer.period,
    line:compactOffer.line,eventStart,observedAt,sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}]};
  const quote = (bookmaker,side,americanOdds,details = {}) => ({
    player:"Jose Smith",market:"Points",line:20.5,eventStart,eventId:"game1",updatedAt:observedAt,
    bookmaker,side,americanOdds,...details
  });
  const older = new Date(now-120000).toISOString();
  const odds = [
    quote("Book A","MORE",-150),quote("Book A","LESS",150),
    quote("Book A","MORE",-110,{updatedAt:older}),quote("Book A","LESS",-110,{updatedAt:older}),
    quote("Book B","MORE",-180),quote("Book B","LESS",180),
    quote("Book C","MORE",900),quote("Book C","LESS",-900),
    quote("Book D","MORE",-900),quote("Book D","LESS",900,{updatedAt:older}),
    quote("Book E","MORE",-900,{line:21.5}),quote("Book E","LESS",900,{line:21.5})
  ];
  const ranked = rank([prop],odds,now);
  assert.equal(ranked[0].side,"MORE");
  assert.equal(ranked[0].chance,0.6);
  assert.equal(ranked[0].books,3);
  assert.equal(ranked[1].chance,0.4);
  const nonBasketball = rank([{...prop,league:"NFL"}],odds,now);
  assert.equal(nonBasketball[0].chance,null);
  assert.match(nonBasketball[0].unavailable,/not validated for this league/);
  assert.equal(rank([prop],odds,Date.parse(observedAt)+1800000)[0].chance,null);
  assert.equal(rank([prop],[...odds,quote("Book F","MORE",-100,{eventId:"ambiguous"})],now)[0].chance,null);
});

test("outside research uses only an unambiguous upcoming game and retains push counts", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const inspect = vm.runInNewContext([
    source("const modelMarketColumns","function nbaStatValue"),
    source("function nbaStatValue","let nbaAvailability"),
    source("function recentModelGames","function estimateNBAProps"),
    source("const outsideDate","const outsideCompareBooks ="),
    "researchOutsidePick"
  ].join("\n"),{dayMillis:86400000});
  const pick = {date:"2026-11-22",player:"Jose Smith",market:"points",line:20,side:"MORE"};
  const player = {player:"José Smith",team:"BOS",games:[24,22,20,18,25].map((points,index) => ({
    date:new Date(now-(index+1)*86400000).toISOString(),minutes:30,values:[points,0,0,0]
  }))};
  const data = {players:[player],schedule:[{start:eventStart,teams:["BOS","NYK"]}]};
  const result = inspect(data,pick,now);
  assert.equal(result.hits,3);
  assert.equal(result.count,5);
  assert.equal(result.ties,1);
  assert.equal(result.chance,0.625);
  assert.equal(inspect(data,pick,Date.parse(eventStart)),null);
  assert.equal(inspect({...data,players:[player,{...player,team:"NYK"}]},pick,now),null);
});

test("NBA slate partitions include today and the next slate without overlap", async () => {
  const code = await readFile(new URL("../functions/api/nba/model.js",import.meta.url),"utf8");
  const schedule = code.slice(code.indexOf("function slateGames"),code.indexOf("async function recentNBA"));
  const split = vm.runInNewContext(schedule+"\nslateGames",{
    pacificSlate:new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",dateStyle:"short"})
  });
  const game = (id,date) => ({id,date,season:{type:2}});
  const first = game("1","2026-11-22T23:00Z");
  const second = game("2","2026-11-23T00:00Z");
  const third = game("3","2026-11-23T00:00Z");
  const tomorrow = game("4","2026-11-24T00:00Z");
  const events = [third,first,tomorrow,second,second];
  const date = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",dateStyle:"short"}).format(now);
  const through = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",dateStyle:"short"})
    .format(Date.parse("2026-11-24T12:00:00Z"));
  assert.deepEqual(Array.from(split(events,date,through,0),game => game.id),["1","3"]);
  assert.deepEqual(Array.from(split(events,date,through,1),game => game.id),["2","4"]);
});

test("NBA history budget includes a team whose games are older than the busiest teams", async () => {
  const code = await readFile(new URL("../functions/api/nba/model.js",import.meta.url),"utf8");
  const sample = vm.runInNewContext(code.slice(code.indexOf("function sampleCompletedGames"),
    code.indexOf("async function recentNBA"))+"\nsampleCompletedGames");
  const game = (id,date,clubs) => ({id,date,competitions:[{competitors:clubs.map(abbreviation => ({team:{abbreviation}}))}]});
  const recent = Array.from({length:6},(_,i) => game("busy-"+i,Date.UTC(2026,11,10-i),["BOS","NYK"]));
  const older = Array.from({length:4},(_,i) => game("older-"+i,Date.UTC(2026,10,30-i),["CHA","LAL"]));
  const result = Array.from(sample([...recent,...older],new Set(["BOS","NYK","CHA"]),7),row=>row.id);
  assert.deepEqual(result.filter(id=>id.startsWith("older")),["older-0","older-1","older-2"]);
  assert.equal(result.length,7);
});

test("matchup history reads only the selected upcoming teams and includes four completed games",async t=>{
  t.mock.method(Date,"now",()=>now);
  const oldCaches = globalThis.caches;
  globalThis.caches = {default:{match:async()=>null,put:async()=>{}}};
  try {
    const game=(id,date,teams,completed=false)=>({id,date,season:{type:2},
      status:{type:{completed,state:completed ? "post" : "pre"}},
      competitions:[{competitors:teams.map(abbreviation=>({team:{abbreviation}}))}]});
    const events=[game("future",eventStart,["BOS","NY"]),game("unrelated",eventStart,["MIA","CHI"]),
      ...[1,2,3,4].map(i=>game(String(i),new Date(now-i*86_400_000).toISOString(),["BOS","NY"],true)),
      game("past-other",new Date(now-86_400_000).toISOString(),["MIA","CHI"],true)];
    const summaries=[];
    t.mock.method(globalThis,"fetch",async url=>{
      const parsed=new URL(url), id=parsed.searchParams.get("event");
      if (!id) return Response.json({events});
      summaries.push(id);
      return Response.json({header:{id,competitions:[{status:{type:{completed:true}}}]},boxscore:{players:[{team:{abbreviation:"BOS"},statistics:[{
        keys:["minutes","points","rebounds","assists","threePointFieldGoalsMade-threePointFieldGoalsAttempted"],
        athletes:[{starter:true,athlete:{id:"123",displayName:"Player"},stats:["30","27","4","3","1-4"]}]
      }]}]}});
    });
    const url="https://lppe.pages.dev/api/nba/model?matchup=";
    assert.equal((await getNBAModel({request:new Request(url+"BOS-BOS")})).status,400);
    const response=await getNBAModel({request:new Request(url+"NYK-BOS")});
    const data=await response.json();
    assert.equal(response.status,200);
    assert.deepEqual(data.schedule.map(game=>game.id),["future"]);
    assert.deepEqual(summaries.sort(),["1","2","3","4"]);
    assert.equal(data.players[0].games.length,4);
  } finally {
    if (oldCaches===undefined) delete globalThis.caches;
    else globalThis.caches=oldCaches;
  }
});

test("half-point estimates react to the spread and sum to one across sides", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const probability = html.slice(html.indexOf("function normalCDF"),html.indexOf("function grade("));
  const model = html.slice(html.indexOf("const modelSpreadFloor"),html.indexOf("function estimateNBAProps"));
  const estimate = vm.runInNewContext(probability+model+"\nlineHitEstimate");
  const values = [25,18,25,30,31];
  const more = estimate(values,20.5,"MORE","points");
  const less = estimate(values,20.5,"LESS","points");
  assert.equal(more.hits,4);
  assert.equal(more.method,"Hit rate + spread");
  assert(Math.abs(more.chance+less.chance-1) < 1e-12);
  assert(more.chance > estimate(values,21.5,"MORE","points").chance);
  const push = estimate([25,18,20,30,31],20,"MORE","points");
  assert.equal(push.ties,1);
  assert.equal(push.chance,0.625);
});

test("pregame scheduling checks closer to tip and retains the daily limit", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
  const day = "2026-11-22";
  const game = hour => ({id:String(hour),date:day+"T"+hour+":30:00Z",season:{type:2}});
  let upcoming = [game(18),game(20),game(22),game(23)];
  let requests = 0;
  t.mock.method(globalThis,"fetch",async url => {
    if (url.includes("espn.com")) return Response.json({events:upcoming});
    requests++;
    return Response.json({data:[compactOffer],meta:{mode:"live",source_status:"fresh",observed_at:observedAt}});
  });
  async function tick(slot) {
    await worker.scheduled({scheduledTime:Date.parse(day+"T"+slot+":00Z")},env);
  }
  await tick("17:15");
  assert.equal(requests,0);
  await tick("18:00");
  assert.equal(requests,0);
  await tick("18:15");
  await tick("18:15");
  assert.equal(requests,1);
  await tick("20:15");
  await tick("22:15");
  assert.equal(requests,3);
  upcoming = [game(23)];
  await tick("23:15");
  assert.equal(requests,3);
  const request = new Request("https://worker.example/api/prizepicks");
  const board = await (await worker.fetch(request,env)).json();
  assert.equal(board.refreshPolicy,"pregame");
  assert.equal(board.lastRefresh.outcome,"saved");
});

test("duplicate offers and accent variants do not crowd out distinct GREEN entries", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const names = html.slice(html.indexOf("const modelPlayerKey"),html.indexOf("const modelTeamKey"));
  const markets = html.slice(html.indexOf("const supportedMarkets"),html.indexOf("function indexMarketQuotes"));
  const engine = html.slice(html.indexOf("function entryLegIdentity"),html.indexOf("const findEntries"));
  const suggest = vm.runInNewContext(names+markets+engine+"\nsuggestEntries");
  const offer = (player,gameId,chance) => ({
    player,gameId,chance,market:"Points",line:24.5,side:"MORE",tier:"standard",expiresAt:Date.now()+300000
  });
  const first = offer("José Smith","game-1",0.8);
  const duplicates = Array.from({length:40},() => ({...first}));
  const ranked = suggest([...duplicates,offer("Jose Smith","game-2",0.75),
    offer("Mike Jones","game-2",0.7),offer("Sam Young","game-1",0.65)],2,30);
  assert.equal(ranked.length,3);
  assert.deepEqual(Array.from(ranked[0].indices),[0,41]);
  assert.equal(ranked[0].chance,0.8*0.7);
});

test("automatic research fills missing market coverage without overriding an available price", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = html.slice(html.indexOf("function pickResearchCandidates"),html.indexOf("function renderTodayPicks"));
  const candidates = vm.runInNewContext(source+"\npickResearchCandidates");
  const market = {id:"priced",chance:0.48};
  const stats = [{id:"priced",chance:0.7},{id:"unpriced",chance:0.63}];
  const [priced,fallback] = candidates([market],stats,true,offer => offer.id);
  assert.equal(priced.pick,market);
  assert.equal(priced.source,"Market estimate");
  assert.equal(fallback.pick,stats[1]);
  assert.equal(fallback.source,"Stats model");
  assert.equal(candidates([market],stats,false,offer => offer.id)[0].pick,stats[0]);
});

test("nearby lines count ties separately and use up to five valid games", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = html.slice(html.indexOf("function lineSensitivity"),html.indexOf("function renderLineSensitivity"));
  const sensitivity = vm.runInNewContext(source+"\nlineSensitivity");
  const games = [NaN,9,10,11,12,13,30].map(value => ({value}));
  const more = sensitivity(games,"MORE",10);
  assert.deepEqual(Array.from(more,row => [row.line,row.hits,row.pushes,row.count]),
    [[9,4,1,5],[10,3,1,5],[11,2,1,5]]);
  assert.deepEqual(Array.from(sensitivity(games,"LESS",0.5),row => row.line),[0.5,1.5]);
});

test("recent minutes compares disjoint windows and requires four games", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = html.slice(html.indexOf("function recentMinutesChange"),html.indexOf("function formatMinutesChange"));
  const change = vm.runInNewContext(source+"\nrecentMinutesChange");
  const games = [30,34,22,26,28,20,40].map(minutes => ({minutes}));
  assert.equal(change(games.slice(0,3)),null);
  const {recent,previous,previousCount} = change(games);
  assert.deepEqual([recent,previous,previousCount],[32,24,4]);
});

test("bulk import previews valid, duplicate and malformed lines without changing saved picks", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const section = (start,end) => html.slice(html.indexOf(start),html.indexOf(end));
  const preview = vm.runInNewContext([
    section("const supportedMarkets","const pacificDay"),
    section("const modelPlayerKey","const modelTeamKey"),
    section("function parseOutsidePicks","let outsidePicks"),
    section("function outsidePickIdentity","function recordOutsideNBAEstimates"),
    "previewOutsideImport"
  ].join("\n"));
  const rows = preview([
    "José Smith | Points | 20.5 | more",
    "Jose Smith | points | 20.5 | MORE",
    "Invalid row",
    "2026-11-23 | Other | Jane Brown | assists | 4.5 | LESS"
  ].join("\n"),"2026-11-22","PrizePicks",[]);
  assert.deepEqual(Array.from(rows,row => row.pick?.date ?? row.message),
    ["2026-11-22","Duplicate pick","Check the player, market, line and side","2026-11-23"]);
});

test("entered predictions keep the first model estimate across imports from different sources", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = html.slice(html.indexOf("function recordOutsideNBAEstimates"),html.indexOf("function researchOutsidePick"));
  const record = vm.runInNewContext(source+"\nrecordOutsideNBAEstimates",{
    modelPlayerKey: player => player.toLowerCase(),
    researchOutsidePick: (model,pick) => model && {...model,player:pick.player,team:"BOS",eventStart}
  });
  const ledger = {entries:{}};
  const pick = {player:"Jose Smith",market:"points",line:20.5,side:"MORE",source:"PrizePicks"};
  record(ledger,[pick],{chance:.62},now);
  record(ledger,[{...pick,source:"Other"}],{chance:.55},now+60000);
  const [entry] = Object.values(ledger.entries);
  assert.equal(Object.keys(ledger.entries).length,1);
  assert.equal(entry.chance,.62);
  assert.equal(entry.saved,now);
});

test("pregame refresh skips a monthly limit and reclocks a still-upcoming game after reset", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
  const reset = Date.parse("2026-12-01T00:00:00Z");
  t.mock.method(Date,"now",()=>reset);
  const events = [
    {id:"at-reset",date:"2026-12-01T00:00:00Z",season:{type:2}},
    {id:"after-reset",date:"2026-12-01T00:05:00Z",season:{type:2}}
  ];
  await env.PRIZEPICKS_BOARD.put("cooldown",JSON.stringify({
    providerCode:"MONTHLY_QUOTA_EXCEEDED",retryAt:new Date(reset).toISOString()
  }));
  let scheduleReads = 0, providerReads = 0;
  t.mock.method(globalThis,"fetch",async url => {
    if (url.includes("espn.com")) {
      scheduleReads++;
      return Response.json({events});
    }
    providerReads++;
    return Response.json({data:[compactOffer],meta:{mode:"live",observed_at:observedAt}},
      {headers:{"X-Credits-Remaining":"42"}});
  });
  await worker.scheduled({scheduledTime:reset-900000},env);
  assert.equal(scheduleReads,0);
  await worker.scheduled({scheduledTime:reset},env);
  await worker.scheduled({scheduledTime:reset},env);
  await worker.scheduled({scheduledTime:reset+900000},env);
  assert.equal(providerReads,1);
  const board = await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
  assert.equal(board.quotaRemaining,42);
  assert.equal(board.quotaUnit,"credits");
});

test("daily props switch to the next Pacific slate when today's games are over", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const now = Date.parse("2026-12-03T05:00:00Z");
  const start = "2026-12-03T10:00:00Z";
  const prop = {id:"next",player:"Next Slate Player",market:"Points",period:"Full Game",line:19.5,
    side:"MORE",tier:"standard",eventStart:start,observedAt:new Date(now-5*60000).toISOString(),chance:.68};
  let options;
  const build = vm.runInNewContext(
    source("function pickResearchCandidates","function automaticEvidence")+
    source("function dailySportsbookResearch","function dailyBuilderButton")+"\ndailyPropCandidates",{
      pacificDay:new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles"}),
      supportedMarkets:new Map([["points","points"]]),
      rankMarketProps:(_lines,_books,_now,opts)=>{options=opts;return [prop];},
      estimateNBAProps:()=>({sides:[]}),availabilityHold:()=>false,
      offerEvidenceDecision:()=>({reason:"market_below_threshold"}),
      comparisonIssue:()=>"",modelPlayerKey:name=>name.toLowerCase(),pickKey:row=>row.id
    });
  const rows=build({lines:[prop]},[],{players:[],schedule:[{start,teams:["BOS","NYK"]}]},null,now);
  assert.equal(rows.length,1);
  assert.equal(rows[0].pick.id,"next");
  assert.equal(options.slateDate,new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles"}).format(Date.parse(start)));
});

test("NBA stats estimates require the correct game, verified team and compatible opponent", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const matchup = vm.runInNewContext([
    source("const modelTeamKey","let nbaAvailability"),
    source("const maxTipoffDifference","function comparisonIssue"),
    source("function modelGameForOffer","function estimateNBAProps"),
    "modelGameForOffer"
  ].join("\n"));
  const game = {start:eventStart,teams:["BOS","NY"]};
  const offer = {team:"bos",opponent:"NYK",eventStart};
  assert.equal(matchup([game],offer,now),game);
  assert.equal(matchup([game],{...offer,opponent:""},now),game);
  assert.equal(matchup([game],{...offer,opponent:"CLE"},now),null);
  assert.equal(matchup([game],{...offer,team:"LAL"},now),null);
  assert.equal(matchup([game],{...offer,eventStart:"2026-11-22T22:16:00Z"},now),null);
  assert.equal(matchup([game],offer,Date.parse(eventStart)),null);
  assert.equal(matchup([game,{...game,teams:["BOS","CLE"]}],offer,now),null);
});

test("manual analysis separates whole-number ties from wins across sports", async () => {
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const probabilities = vm.runInNewContext(source("function normalCDF","function grade(")+
    source("function manualPropProbabilities","function analyze()")+"\nmanualPropProbabilities");
  const whole = probabilities(5,5,2,true);
  assert(whole.push > .19 && whole.push < .21);
  assert(Math.abs(whole.more - whole.less) < 1e-12);
  assert(Math.abs(whole.more + whole.less + whole.push - 1) < 1e-12);
  const half = probabilities(5.5,5,2,true);
  assert.equal(half.push,0);
  assert.equal(half.more,whole.more);
  assert.equal(probabilities(-1,-1,2,true).push,whole.push);
  assert.equal(probabilities(5,5,2,false).push,0);
});

test("sportsbook opportunities require fresh matching markets and independent prices", async () => {
 const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
 const engine = html.slice(html.indexOf("const supportedMarkets"),html.indexOf("let marketToolExpiry"));
 const analyze = vm.runInNewContext(engine+"\nsportsbookOpportunities",{modelPlayerKey:name=>name.toLowerCase()});
 const now = Date.parse("2026-12-02T20:00:00Z");
 const pair = (bookmaker,line,more,less,options={}) => [["MORE",more],["LESS",less]].map(([side,americanOdds])=>({
  player:"Example Player",market:"Points",line,bookmaker,side,americanOdds,eventId:"game",
  eventStart:"2026-12-03T02:00:00Z",updatedAt:"2026-12-02T19:55:00Z",...options
 }));
 const lines = [
  ...pair("A",20.5,120,-140),...pair("B",20.5,-140,120),...pair("C",20.5,-110,-110),
  ...pair("B",22.5,130,-150),...pair("Stale",20.5,300,-350,{updatedAt:"2026-12-02T19:00:00Z"}),
  ...pair("Other game",20.5,300,-350,{player:"Different Player",eventId:"different"})
 ];
 const sameBooks = [
  ...pair("Shared brand",20.5,120,-140,{bookmakerKey:"book-a"}),
  ...pair("Shared brand",20.5,-140,120,{bookmakerKey:"book-b"})
 ];
 assert.equal(analyze(sameBooks,now).arb.length,1);
 assert.equal(analyze(sameBooks.map(quote=>({...quote,bookmakerKey:"book-a"})),now).arb.length,0);
 const results = analyze(lines,now);
 assert.equal(results.arb.length,1);
 assert.ok(Math.abs(results.arb[0].returnOutside-.1)<1e-10);
 assert.equal(results.middle.length,1);
 assert.equal(results.middle[0].less.line,22.5);
 assert.equal(results.ev.length,2);
 assert.ok(results.ev.every(row=>row.books===2 && row.edge>0));
 assert.equal(analyze(pair("A",20.5,120,120),now).arb.length,0);
 assert.equal(analyze([...lines,...pair("Conflicting game",20.5,300,-350,{eventId:"different"})],now).arb.length,0);
});

test("research windows disclose missing history and pushes", async () => {
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const start=html.indexOf("function recentPropResearch(");
 const end=html.indexOf("function recentMinutesChange(",start);
 const research=vm.runInNewContext(html.slice(start,end)+"\nrecentPropResearch");
 const rows=research([{value:20},{value:21},{value:19},{value:null}],"MORE",20);
 assert.equal(rows.length,4);
 for(const row of rows){assert.equal(row.count,3);assert.equal(row.hits,1);assert.equal(row.pushes,1);}
 assert.ok(research([],"LESS",20).every(row=>row.count===0 && row.hits===0));
});
test("NBA research view has no added provider requests", async () => {
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function buildNBAResearch("),html.indexOf("let marketToolExpiry;"));
 assert.ok(source.includes("function renderNBAResearch("));
 assert.doesNotMatch(source,/\b(fetch|XMLHttpRequest|WebSocket|setInterval|setTimeout)\s*\(/);
 let requests=0;
 const build=vm.runInNewContext(source+"\nbuildNBAResearch",{
  rankMarketProps:()=>[],fetch:()=>{requests++;throw Error("unexpected request");}
 });
 assert.equal(build(null,null,0).length,0);
 assert.equal(requests,0);
});

test("research retains 20 verified game dates from existing scans without counting duplicates", async () => {
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const start=html.indexOf("function mergeNBAResearchHistory(");
 const end=html.indexOf("function retainNBAResearchHistory(",start);
 const source=html.slice(start,end);
 assert.doesNotMatch(source,/\b(fetch|XMLHttpRequest|WebSocket|setInterval|setTimeout)\s*\(/);
 const merge=vm.runInNewContext(source+"\nmergeNBAResearchHistory");
 const now=Date.parse("2026-12-02T20:00:00Z");
 const day=86400000;
 const games=Array.from({length:24},(_,i)=>({
  date:new Date(now-(i+1)*day).toISOString(),minutes:32,values:[20,5,5,2],opponent:"BOS"
 }));
 const first=merge({},[{id:"123",games:games.slice(10)}],now);
 const second=merge(first,[{id:"123",games:[...games.slice(0,13),
  {...games[0],values:[22,5,5,2]},
  {...games[0],date:new Date(now+day).toISOString()},
  {...games[0],date:new Date(now-91*day).toISOString()}
 ]}],now);
 assert.equal(second["123"].length,20);
 assert.equal(second["123"][0].values[0],22);
 assert.equal(second["123"][19].date,games[19].date);
 assert.equal(new Set(second["123"].map(game=>game.date)).size,20);
});

test("read-only sportsbook research never calls a paid feed and expires cached data",async t=>{
  const store = mockKV();
  const env = {PRIZEPICKS_BOARD:store,THE_ODDS_API_KEY:"test-key"};
  t.mock.method(Date,"now",()=>now);
  const upstream = t.mock.method(globalThis,"fetch",()=>assert.fail("Cache lookup called an upstream provider"));
  const request = new Request("https://worker.example/api/lines/cached");
  const get = async()=> (await worker.fetch(request,env)).json();
  assert.deepEqual((await get()).lines,[]);
  const line = {homeTeam:"Cleveland Cavaliers",awayTeam:"Chicago Bulls"};
  await store.put("prop-evidence/odds-v2",JSON.stringify({connected:true,observedAt:now-10000,lines:[line]}));
  assert.deepEqual((await get()).lines,[{...line,teams:["CLE","CHI"]}]);
  await store.put("prop-evidence/odds-v2",JSON.stringify({connected:true,observedAt:now-30*60000,lines:[line]}));
  assert.deepEqual((await get()).lines,[]);
  assert.equal(upstream.mock.callCount(),0);
});

test("cached sportsbook leads require two exact-line books and a matching upcoming game",async ()=>{
  const html = await readFile(new URL("../index.html",import.meta.url),"utf8");
  const source = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
  const build = vm.runInNewContext(
    source("const modelPlayerKey","const modelTeamKey")+
    source("const supportedMarkets","function rankMarketProps")+
    source("function dailySportsbookResearch","function dailyPropCandidates")+"\ndailySportsbookResearch",
    {modelTeamKey:team=>team}
  );
  const quote = (bookmaker,side,americanOdds,extra={})=>({
    player:"Jose Smith",bookmaker,side,americanOdds,eventStart,eventId:"game",
    updatedAt:observedAt,market:"Points",line:20.5,teams:["BOS","NYK"],...extra
  });
  const book = name=>[quote(name,"MORE",-160),quote(name,"LESS",130)];
  const quotes = [...book("A"),...book("B")];
  const model = {schedule:[{start:eventStart,teams:["NYK","BOS"]}],
    players:[{player:"José Smith",team:"BOS"}]};
  const upcoming = start=>Date.parse(start)>now;
  const [result] = build(quotes,model,now,upcoming);
  assert.equal(result.pick.side,"MORE");
  assert.equal(result.pick.team,"BOS");
  assert.ok(result.saved);
  assert.equal(build(book("A"),model,now,upcoming).length,0);
  assert.equal(build(quotes,{...model,schedule:[{start:eventStart,teams:["CHI","BOS"]}]},now,upcoming).length,0);
  assert.equal(build(quotes,model,now+30*60000,upcoming).length,0);
});

test("Picks shows a near-tip NBA game with missing coverage even when a later game has fresh lines",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const rules=html.slice(html.indexOf("const supportedMarkets"),html.indexOf("function marketQuoteKey"));
 const source=html.slice(html.indexOf("function todayGameCoverage"),html.indexOf("let dailyResearch"));
 assert.doesNotMatch(source,/\b(fetch|XMLHttpRequest|WebSocket|setInterval)\s*\(/);
 const coverage=vm.runInNewContext(rules+source+"\ntodayGameCoverage",{modelTeamKey:code=>code});
 const slate=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",dateStyle:"short"}).format(now);
 const early={start:new Date(now+10*60000).toISOString(),teams:["ATL","CHI"]};
 const late={start:eventStart,teams:["BOS","NYK"]};
 const games=[early,late,{...late,teams:[...late.teams].reverse()}];
 const line={league:"NBA",team:"BOS",opponent:"NYK",eventStart,period:"Full game",market:"Points",observedAt};
 const board={lines:[line,{...line,league:"NFL",team:"ATL",opponent:"CHI",eventStart:early.start},
  {...line,team:"ATL",opponent:"BOS",eventStart:early.start}]};
 const current=coverage(games,board,now,slate);
 assert.equal(current.games.length,2);
 assert.equal(current.games[0].offers,0);
 assert.equal(current.games[1].freshOffers,1);
 assert.equal(current.expiresAt,Date.parse(early.start));
 assert.equal(coverage(games,{...board,savedBoard:true},now,slate).games[1].freshOffers,0);
 assert.equal(coverage(games,board,now+30*60000,slate).games[0].freshOffers,0);
 assert.equal(coverage(games,{lines:[{...line,period:"First half"}]},now,slate).games[1].freshOffers,0);
 assert.equal(coverage([],board,now,slate).games.length,0);
});

test("pregame scheduling skips only the specific NBA matchups a recent board covered",()=>{
 const before = Date.parse("2026-12-07T23:30:00Z");
 const event=(id,time,teams)=>({id,date:"2026-12-"+time,season:{type:2},
  competitions:[{competitors:teams.map(abbreviation=>({team:{abbreviation}}))}]});
 const events=[event("a","07T23:58:00Z",["BOS","NY"]),event("b","08T00:04:00Z",["ATL","CHI"]),
  event("c","08T00:04:00Z",["GS","SAS"]),event("d","08T01:00:00Z",["ORL","MIA"])];
 const saved = Date.parse("2026-12-07T23:45:00Z");
 const midnight = Date.parse("2026-12-08T00:00:00Z");
 const later = Date.parse("2026-12-08T00:45:00Z");
 const offer=(game,team,opponent,extra={})=>({league:"NBA",team,opponent,eventStart:game.date,
  observedAt:new Date(saved).toISOString(),sides:[{side:"more",tier:"standard"}],...extra});
 const atl=offer(events[1],"CHI","ATL");
 const gs=offer(events[2],"GSW","SA");

 assert.deepEqual(pregameWindows(events,before,0),[saved]);
 assert.deepEqual(pregameWindows(events,midnight,0,{lines:[atl,gs]}),[later]);
 for (const lines of [[],[{...atl,league:"NFL"}],[atl],[gs],
   [atl,{...gs,eventStart:events[3].date}],[atl,{...gs,sides:[]}],
   [atl,{...gs,observedAt:"2026-12-07T23:00:00Z"}],[atl,{...gs,observedAt:"2026-12-08T00:02:00Z"}]]) {
  assert.deepEqual(pregameWindows(events,midnight,0,{lines}),[midnight,later]);
 }
});

test("a recently saved NFL-only snapshot does not suppress a due NBA refresh",async t=>{
 const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
 const previous="2026-12-07T23:45:00.000Z",start="2026-12-08T00:04:00.000Z";
 const slot=Date.parse("2026-12-08T00:00:00.000Z");
 await env.PRIZEPICKS_BOARD.put("board",JSON.stringify({lines:[{league:"NFL",team:"BOS",opponent:"NYK",
  eventStart:start,observedAt:previous,sides:[{side:"more"}]}]}),{metadata:{scheduledAt:previous}});
 const matchup={id:"nba",date:start,season:{type:2},competitions:[{competitors:
  ["BOS","NY"].map(abbreviation=>({team:{abbreviation}}))}]};
 let paid=0;
 t.mock.method(globalThis,"fetch",async url=>{
  if(url.includes("espn.com"))return Response.json({events:[matchup]});
  assert.match(url,/[&?]league=NBA/);
  paid++;
  return Response.json({data:[{...compactOffer,starts_at:start,observed_at:new Date(slot).toISOString()}],
   meta:{mode:"live",source_status:"fresh",observed_at:new Date(slot).toISOString()}});
 });
 await worker.scheduled({scheduledTime:slot},env);
 await worker.scheduled({scheduledTime:slot},env);
 assert.equal(paid,1);
 const latest=await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
 assert.equal(latest.lines[0].league,"NBA");
});

test("automatic Picks scans only use cached sportsbook odds",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const scan=html.slice(html.indexOf("async function scanAndRankProps("),html.indexOf("let updateLivePropLeagues"));
 assert.match(scan,/const researchQuotes = await researchRequest/);
 assert.doesNotMatch(scan,/await loadSportsbookLines\(/);
 assert.match(html,/onclick="loadSportsbookLines\(\)"/);
});

test("NBA pick cards show only fresh paired cash prices for the exact offer",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const cut=(from,to)=>html.slice(html.indexOf(from),html.indexOf(to));
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};}
  append(...items){this.children.push(...items);}
  setAttribute(key,value){this.attributes[key]=value;}
  add(tag){const el=new Element(tag);this.append(el);return el;}
  createTHead(){return this.add("thead");}
  createTBody(){return this.add("tbody");}
  insertRow(){return this.add("tr");}
  insertCell(){return this.add("td");}
  get text(){return [this.textContent,...this.children.map(x=>x.text)].filter(Boolean).join(" ");}
 }
 const helpers=cut("function compareExactMarketQuotes(","function rankMarketProps(")+
  cut("function passReasonLabel(","function rankedPassReasons(")+
  cut("function pickCardQuoteEvidence(","function dailySportsbookResearch(");
 assert(!helpers.includes("fetch("));
 const {evidence,render}=vm.runInNewContext(helpers+"\n({evidence:pickCardQuoteEvidence,render:renderPickCardEvidence})",{
  document:{createElement:tag=>new Element(tag)},
  maxQuoteAge:30*60000,maxTipoffDifference:15*60000,supportedMarkets:new Map([["points","points"]]),
  modelTeamKey:team=>({NY:"NYK"})[team]??team,modelPlayerKey:player=>player.toLowerCase(),
  pacificCheckTime:new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hour:"numeric",minute:"2-digit",timeZoneName:"short"})
 });
 const now=Date.parse("2026-12-07T23:40:00Z");
 const iso=value=>new Date(value).toISOString();
 const pick={id:"pp-id",player:"Example",league:"NBA",market:"Points",period:"Full Game",line:20.5,
  team:"BOS",opponent:"NY",eventStart:iso(now+20*60000),observedAt:iso(now-2*60000),
  side:"MORE",tier:"standard",sides:[{side:"more",tier:"standard"}]};
 const board={connected:true,lines:[pick]};
 const common={player:pick.player,source:"sportsbook",market:"Points",line:20.5,teams:["NYK","BOS"],
  eventId:"books-id",eventStart:pick.eventStart,updatedAt:iso(now-12*60000)};
 const book=(name,bookmakerKey)=>[{...common,bookmaker:name,bookmakerKey,side:"MORE",americanOdds:-125},
  {...common,bookmaker:name,bookmakerKey,side:"LESS",americanOdds:105}];
 const fan=book("FanDuel","fanduel"), draft=book("DraftKings","draftkings");
 const prices=[...fan,...draft,...book("FanDuel Sportsbook","fanduel_us")];
 const paired=evidence(pick,board,prices,now);
 assert.equal(paired.pairs.length,2);
 assert.equal(paired.expiresAt,now+18*60000);
 assert.equal(evidence({...pick,line:21.5},board,prices,now).pairs.length,0);
 assert.equal(evidence({...pick,side:"LESS"},board,prices,now).pairs.length,0);
 assert.equal(evidence({...pick,tier:"demon"},board,prices,now).pairs.length,0);
 assert.equal(evidence(pick,{...board,savedBoard:true},prices,now).pairs.length,0);
 assert.equal(evidence(pick,board,prices.map(x=>({...x,teams:["BOS","LAL"]})),now).pairs.length,0);
 assert.equal(evidence(pick,board,prices.map(x=>({...x,period:"First Half"})),now).pairs.length,0);
 assert.equal(evidence(pick,board,prices.map(x=>({...x,updatedAt:iso(now-30*60000)})),now).pairs.length,0);
 assert.equal(evidence(pick,board,prices.map(x=>({...x,updatedAt:iso(now+1)})),now).pairs.length,0);
 assert.equal(evidence(pick,board,[...fan,...draft.map(x=>({...x,eventId:"wrong-event"}))],now).pairs.length,0);
 assert.equal(evidence(pick,board,[...fan,{...fan[0],americanOdds:-130}],now).pairs.length,0);
 assert.equal(evidence(pick,board,[...fan,{...draft[1],updatedAt:iso(now-60000)},draft[0]],now).pairs.length,1);
 const held=render(pick,{status:"pass",reason:"availability_unverified"},false,prices,board,now).panel.text;
 assert.match(held,/Cash|Cached sportsbook prices/);
 assert.match(held,/DraftKings -125 \+105/);
 assert.match(held,/Updated \(Pacific\)/);
 const incomplete=render(pick,{reason:"too_few_two_sided_books"},false,fan,board,now).panel.text;
 assert.match(incomplete,/Only one book has both sides/);
 assert.match(html,/renderPickCardEvidence\(pick,evidenceDecision,verifiedPick,latestBoard\?\.researchQuotes,board,now\)/);
});

test("published daily NBA research validates sources, removes started games, and ages out",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const cut=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b));
 const parse=vm.runInNewContext(cut("function dailyPublishedResearch(","function renderDailyPublishedResearch(")+
  "\ndailyPublishedResearch",{
   URL, supportedMarkets:new Map([["assists","assists"]]),
   modelPlayerKey:x=>x.trim().toLowerCase(), modelTeamKey:x=>x,
   outsideSlateDate:now=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",
     year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).map(p=>[p.type,p.value]));
    return [parts.year,parts.month,parts.day].join("-");
   }
  });
 const now=Date.parse("2026-12-07T20:00:00Z"), next="2026-12-08T01:00:00Z";
 const row={player:"Example A",team:"BOS",opponent:"NYK",market:"Assists",line:5.5,side:"LESS",startAt:next,
  verification:"external",reason:"Confirm the current line and availability.",recentResults:{hits:8,games:10},
  sources:[{label:"Example",url:"https://example.com/report"}],hitProbability:.99};
 const bad=[
  {...row,player:"Started",startAt:"2026-12-07T19:00:00Z"},
  {...row,player:"Script URL",sources:[{label:"Other",url:"javascript:alert(1)"}]},
  {...row,player:"Invalid verification",verification:"guessed"},
  {...row,player:"Missing reason",reason:""},
  {...row,player:"Next slate",startAt:"2026-12-09T01:00:00Z"}
 ];
 const report={researchedAt:"2026-12-07T18:00:00Z",
  props:[row,{...row},{...row,player:"Example B",market:"Blocks"},...bad]};
 const got=parse(report,now,prop=>prop.player==="Held");
 assert.equal(got.rows.map(x=>x.player).join(","),"Example A,Example B");
 assert.equal(got.rows[0].line,5.5);
 assert.equal(got.rows[0].probability,null);
 assert.equal(got.rows[0].history.hits,8);
 assert.equal(got.rows[0].sources[0].url,"https://example.com/report");
 assert.equal(got.expiresAt,Date.parse(next));
 assert.equal(parse(report,Date.parse(next),()=>false).rows.length,0);
 assert.equal(parse(report,Date.parse("2026-12-08T09:00:00Z"),()=>false),null);
 assert.equal(parse({...report,researchedAt:"2026-12-07T20:01:00Z"},now,()=>false),null);
 assert.equal(parse({...report,props:Array(21).fill(row)},now,()=>false),null);
 assert.match(html,/dailyPropCandidates\(board,latestBoard\?\.sportsbook,latestModel,null,now/);
 const loader=cut("async function loadDailyPropResearch()","setInterval(refreshVisibleBoard");
 assert.match(loader,/setInterval\(loadDailyPropResearch,scanInterval\)/);
 assert.match(loader,/fetch\(dailyResearchFeed,/);
 assert.doesNotMatch(loader,/api\/lines|prizepicks/i);
});


test("a rejected query preserves the last successful check and does not expose the provider body", async t => {
  const env = {PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
  const savedAt=new Date(firstSlot).toISOString();
  await env.PRIZEPICKS_BOARD.put("board",JSON.stringify({connected:true,lines:[],partial:true}),{
    metadata:{scheduledAt:savedAt}
  });
  const fetchMock=t.mock.method(globalThis,"fetch",async () => Response.json({
    error:{code:"invalid_query",message:"untrusted provider details"}
  },{status:400}));
  await worker.scheduled({scheduledTime:firstSlot+5*3600000},env);
  const result=await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
  assert.equal(result.lastSuccessfulCheckAt,savedAt);
  assert.equal(result.lastRefresh.outcome,"refresh_failed");
  assert.equal(result.lastRefresh.providerStatus,400);
  assert.equal(result.lastRefresh.providerCode,"INVALID_QUERY");
  assert.doesNotMatch(JSON.stringify(result),/untrusted provider details/);
  assert.equal(fetchMock.mock.callCount(),1);
});

test("opening Picks and background polling use the cache-only board route", async () => {
  const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
  const scan=html.slice(html.indexOf("async function scanAndRankProps("),html.indexOf("let updateLivePropLeagues"));
  assert.match(scan,/scanAndRankProps\(\{recover = false\} = \{\}\)/);
  assert.match(scan,/loadPrizePicksLines\(recover\)/);

  const requests=[];
  const polling=html.slice(html.indexOf("updatePrizePicksHealth();\ncheckNBAResults();"),html.indexOf("let researchLoading"));
  const refresh=vm.runInNewContext(polling+"\nrefreshVisibleBoard",{
    updatePrizePicksHealth(){},checkNBAResults(){},
    scanAndRankProps:options=>requests.push(options?.recover ?? false),
    document:{hidden:false},Date:{now:()=>now},lastScanStartedAt:now-300000,scanInterval:300000,
    entrySelections:{querySelector:()=>null},sizeComparison:[]
  });
  refresh();
  assert.deepEqual(requests,[false,false]);
  assert.match(html,/rankButton.addEventListener\("click",\(\) => scanAndRankProps\(\{recover:true\}\)\);/);
});

test("Picks and Board distinguish fresh, empty, stale, limited and unavailable feeds", async () => {
  const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
  const statuses=Object.fromEntries(["todayFeedHealth","boardFeedHealth"].map(id=>[id,{}]));
  const source=html.slice(html.indexOf("function prizePicksLimitReason"),html.indexOf("function updatePrizePicksHealth"));
  const render=vm.runInNewContext(source+"\nrenderFeedRefresh",{
    document:{getElementById:id=>statuses[id]},maxQuoteAge:30*60000,
    pacificCheckTime:{format:time=>new Date(time).toISOString()}
  });
  const board={lines:[{league:"NBA",eventStart,observedAt}],partial:true,scanStatus:"page_limit",observedAt,
    lastSuccessfulCheckAt:new Date(firstSlot).toISOString(),
    lastRefresh:{scheduledAt:new Date(now).toISOString(),outcome:"refresh_failed",providerStatus:400}};
  render(board,now);
  assert.match(statuses.todayFeedHealth.textContent,/Fresh upcoming NBA offers/);
  assert.match(statuses.todayFeedHealth.textContent,/Partial coverage: one capped page/);
  assert.match(statuses.todayFeedHealth.textContent,/provider rejected the request \(HTTP 400\)/);
  assert.match(statuses.todayFeedHealth.textContent,/Last successful check/);
  render(board,now+30*60000);
  assert.match(statuses.todayFeedHealth.textContent,/No fresh upcoming NBA offers/);
  assert.deepEqual(statuses.todayFeedHealth,statuses.boardFeedHealth);
  render({connected:true,lines:[]},now);
  assert.match(statuses.todayFeedHealth.textContent,/No NBA offers in the latest feed page/);
  const retryAt=new Date(now+120000).toISOString();
  render({...board,savedBoard:true,providerCode:"RATE_LIMIT_EXCEEDED",retryAt},now);
  assert.match(statuses.todayFeedHealth.textContent,/rate-limited.*Saved lines are for reference only/);
  assert.doesNotMatch(statuses.todayFeedHealth.textContent,/Fresh upcoming/);
  render({providerCode:"MONTHLY_QUOTA_EXCEEDED",retryAt},now);
  assert.match(statuses.todayFeedHealth.textContent,/monthly quota used.*No current offers verified/);
  render({...board,readFailed:true},now);
  assert.match(statuses.todayFeedHealth.textContent,/Cannot check/);
  assert.doesNotMatch(statuses.todayFeedHealth.textContent,/Fresh upcoming/);
});

test("pass explanations distinguish old lines, unavailable players, roles, and missing exact-line prices",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function passReasonLabel("),html.indexOf("// Display-only comparison"));
 const {explain,summary}=vm.runInNewContext(source+"\n({explain:propPassExplanation,summary:summarizePropPasses})",{
  maxQuoteAge:30*60000,pacificDay:{format:()=>"today"}
 });
 const side={side:"more",tier:"standard"};
 const pick={id:"pp-test",league:"NBA",line:20.5,eventStart,observedAt,sides:[side,side]};
 const fresh=code=>explain(pick,{reason:code},now).message;
 assert.match(fresh("availability_unverified"),/same-game availability/);
 assert.match(explain(pick,{status:"pass",reason:"availability_unverified",
  blockers:["availability_unverified","no_fresh_exact_quote"]},now).message,/Also blocked by No fresh sportsbook quote at the exact line/);
 assert.match(fresh("role_uncertain"),/minutes or starting role/);
 assert.match(fresh("too_few_two_sided_books"),/two distinct books had both MORE and LESS/);
 assert.match(explain(pick,{},now,{held:true}).message,/flags this player/);
 assert.match(explain({...pick,eventStart:new Date(now).toISOString()}, {},now).message,/already started/);
 assert.match(explain(pick,{reason:"no_fresh_exact_quote"},now+30*60000).message,/30 minutes ago/);
 const board={partial:true,lines:[pick]};
 const rejected=()=>({status:"pass",reason:"role_uncertain"});
 const approved=()=>({status:"eligible",expiresAt:now+1000});
 assert.match(summary(board,now,"today",rejected,()=>false),/None of 1 fresh NBA offer sides.*Recent role/);
 assert.equal(summary({...board,savedBoard:true},now,"today",rejected,()=>false),"");
 assert.equal(summary(board,now,"today",approved,()=>false),"");
 assert.match(html,/explanation.textContent="Why LPPE passed:/);
});


test("daily review fills ten distinct current props without treating a pass as a pick",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function passReasonLabel("),html.indexOf("// Display-only comparison"));
 const review=vm.runInNewContext(source+"\nbuildDailyReview",{
  maxQuoteAge:30*60000,pacificDay:{format:()=>"today"},modelPlayerKey:name=>name.toLowerCase(),
  supportedMarkets:new Map([["points","points"]])
 });
 const make=(i,extra={})=>({id:String(i),league:"NBA",player:"Player "+i,market:"Points",period:"Full Game",
  line:20.5,eventStart,observedAt,sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}],...extra});
 const rows=Array.from({length:14},(_,i)=>make(i));
 rows.push(make(20,{player:"Player 1"}),make(21,{league:"NFL"}),make(22,{observedAt:new Date(now-31*60000).toISOString()}),
  make(23,{eventStart:new Date(now).toISOString()}));
 const decide=({id,side})=>id==="3" && side==="less" ? {status:"eligible",expiresAt:now+1000} :
  {status:"pass",reason:"availability_unverified"};
 const board={connected:true,lines:rows};
 const got=review(board,now,"today",decide,p=>p.id==="4");
 assert.equal(got.length,10);
 assert.equal(new Set(got.map(row=>row.offer.player)).size,10);
 assert.equal(got[0].offer.id,"3");
 assert.equal(got[0].expiresAt,now+1000);
 assert.equal(got.filter(row=>row.eligible).length,1);
 assert.equal(got[0].sides.find(x=>x.name==="MORE").decision.status,"pass");
 assert.ok(got.every(row=>!["20","21","22","23"].includes(row.offer.id)));
 assert.equal(review({...board,lines:rows.slice(0,4)},now,"today",decide,()=>false).length,4);
 assert.equal(review({...board,savedBoard:true},now,"today",decide,()=>false).length,0);
 assert.ok(review(board,now,"today",decide,()=>true).every(row=>!row.eligible));
 assert.doesNotMatch(source,/fetch\(/);
});


test("a working scoreboard date still triggers a refresh when the neighboring date fails",async t=>{
 const slot=Date.parse("2026-12-08T00:45:00Z");
 t.mock.method(Date,"now",()=>slot);
 const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
 let providerReads=0;
 t.mock.method(globalThis,"fetch",async url=>{
  if (url.includes("espn.com")) return url.endsWith("20261207") ?
   Response.json({events:[{id:"current",date:"2026-12-08T01:00:00Z",season:{type:2}}]}) :
   new Response(null,{status:503});
  assert.match(url,/^https:\/\/prizepicksapi\.com/);
  assert.equal(new URL(url).searchParams.get("league"),"NBA");
  assert.equal(new URL(url).searchParams.get("limit"),"100");
  providerReads++;
  return Response.json({data:[{...compactOffer,observed_at:new Date(slot).toISOString(),starts_at:"2026-12-08T01:00:00Z",line:20}],meta:{mode:"live"}});
 });
 await worker.scheduled({scheduledTime:slot},env);
 const snapshot=await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
 assert.equal(snapshot.lastSchedule.outcome,"attempted");
 assert.equal(snapshot.lastRefresh.outcome,"saved");
 assert.equal(snapshot.scope,"nba");
 assert.equal(providerReads,1);
});

test("board snapshot is readable before evidence enrichment finishes",async t=>{
 const kv=mockKV(),slot=Date.parse("2026-12-01T18:00:00Z");
 t.mock.method(Date,"now",()=>slot);
 let unlock,arrived;
 const pending=new Promise(resolve=>unlock=resolve);
 const reached=new Promise(resolve=>arrived=resolve);
 const get=kv.get.bind(kv);
 t.mock.method(kv,"get",async key=>{
  if (key.startsWith("prop-evidence/capture/")) {arrived();await pending;}
  return get(key);
 });
 const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:kv};
 const provider=t.mock.method(globalThis,"fetch",async url=>{
  if (!url.includes("prizepicksapi.com")) return Response.json({players:[],schedule:[]});
  return Response.json({data:[{...compactOffer,observed_at:new Date(slot).toISOString(),
    starts_at:"2026-12-01T18:15:00Z",line:20}],meta:{mode:"live"}});
 });
 const job=worker.scheduled({scheduledTime:slot},env);
 const request=new Request("https://worker.example/api/prizepicks");
 try {
  await reached;
  const raw=await (await worker.fetch(request,env)).json();
  assert.equal(raw.lines.length,1);
  assert.equal(raw.lastRefresh.outcome,"saved");
  assert.deepEqual(raw.evidence,[]);
  await kv.put("boardEvidence",JSON.stringify({scheduledAt:"2026-12-01T17:00:00Z",rows:["stale"]}));
  assert.deepEqual((await (await worker.fetch(request,env)).json()).evidence,[]);
 } finally {unlock();await job;}
 assert.equal(provider.mock.calls.filter(call=>call.arguments[0].includes("prizepicksapi.com")).length,1);
 assert.equal((await (await worker.fetch(request,env)).json()).evidence.length,1);
});


test("delayed cron timestamps use the nominal prop slot and never spend twice",async t=>{
 const scheduledAt="2026-12-08T23:45:00.000Z";
 const slot=Date.parse(scheduledAt);
 t.mock.method(Date,"now",()=>slot+15000);
 const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV(),PRIZEPICKS_PREGAME_REFRESH:"1"};
 const entries=new Map();
 const coordinator=new PrizePicksRefresh({storage:{get:async k=>entries.get(k),put:async(k,v)=>entries.set(k,v)}},env);
 env.PRIZEPICKS_REFRESH={getByName:()=>({fetch:(url,opts)=>coordinator.fetch(new Request(url,opts))})};
 let providerReads=0;
 t.mock.method(globalThis,"fetch",async url=>{
  if (url.includes("espn.com")) return Response.json({events:[{id:"tip",date:"2026-12-09T00:00:00Z",season:{type:2}}]});
  assert.equal(new URL(url).searchParams.get("league"),"NBA");
  providerReads++;
  return Response.json({data:[{...compactOffer,starts_at:"2026-12-09T00:00:00Z",
    line:20,observed_at:new Date(slot+15000).toISOString()}],meta:{mode:"live"}});
 });
 await worker.scheduled({scheduledTime:slot+15000},env);
 await worker.scheduled({scheduledTime:slot+24000},env);
 const board=await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
 assert.equal(board.lastSuccessfulCheckAt,scheduledAt);
 assert.equal(board.lastRefresh.outcome,"saved");
 assert.equal(providerReads,1);
 assert.deepEqual(entries.get("budget").slots,[scheduledAt]);
});

test("board evidence exposes canonical IDs and source-time start for a paper capture, without player history",async t=>{
 const slot=Date.parse("2026-12-01T18:00:00Z");
 const start="2026-12-01T18:15:00Z";
 t.mock.method(Date,"now",()=>slot);
 const env={PRIZEPICKS_API_KEY:"test-key",PRIZEPICKS_BOARD:mockKV()};
 t.mock.method(globalThis,"fetch",async url=>{
  if (url.includes("prizepicksapi.com")) return Response.json({
   data:[{...compactOffer,line:20,starts_at:start,observed_at:new Date(slot).toISOString()}],meta:{mode:"live"}
  });
  return Response.json({players:[{player:"José Smith",id:"13",team:"BOS",games:[]}],
   schedule:[{id:"game-10",start,teams:["BOS","NYK"]}]});
 });
 await worker.scheduled({scheduledTime:slot},env);
 const board=await (await worker.fetch(new Request("https://worker.example/api/prizepicks"),env)).json();
 const [row]=board.evidence;
 assert.equal(row.eventId,"game-10");
 assert.equal(row.playerId,"13");
 assert.equal(row.stat,"points");
 assert.equal(row.start,Date.parse(start));
 assert.equal(row.history,undefined);
 assert.equal(row.forecasts,undefined);
});
