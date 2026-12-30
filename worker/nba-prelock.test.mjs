import assert from "node:assert/strict";
import {test} from "node:test";
import worker from "./lppe-api.js";
import {archivedNBAProjections,captureNBAPrelock} from "./nba-prelock.js";

const date = "2026-12-03";
const checkedAt = Date.parse(date+"T22:00:00Z");
const lockAt = Date.parse("2026-12-04T00:00:00Z");
const example = "https://lppe.pages.dev";

function fixture() {
  const games = [["BOS","NYK"],["LAL","GSW"]];
  const events = games.map((teams,index)=>({
    date:new Date(lockAt+index*3600000).toISOString(),status:{type:{state:"pre"}},
    competitions:[{competitors:teams.map(abbreviation=>({team:{abbreviation}}))}]
  }));
  const rows = games.flatMap((teams,game)=>Array.from({length:5},(_,index)=>({
    date,id:String(game*5+index+1),name:"Player "+String.fromCharCode(65+game*5+index),
    positions:["PG","SG","SF","PF","C"][index],team:teams[index%2],opponent:teams[(index+1)%2],
    salary:"7000",points:String(25+index),injury:""
  })));
  const official = {
    date,lockAt,gameCount:games.length,listedPlayerCount:rows.length+1,poolType:"salary feed",label:"Main",
    players:[...rows,{...rows[0],id:"11",name:"Unmatched Player"}].map(row=>{
      const index=games.findIndex(game=>game.includes(row.team));
      return {id:"137600-"+row.id,name:row.name,positions:[row.positions],salary:Number(row.salary),
        team:row.team,gameStart:Date.parse(events[index].date),game:games[index].slice().sort().join("/"),gameDate:date,
        points:88,source:"FanDuel FPPG",selection:"available"};
    })
  };
  const options = {
    now:()=>checkedAt,
    projections:async()=>({rows,updatedAt:new Date(checkedAt-60000).toISOString()}),
    schedule:async (sport,day)=>{
      assert.equal(sport,"NBA");
      assert.equal(day,date);
      return events;
    },
    main:async (origin,day)=>{
      assert.equal(origin,example);
      assert.equal(day,date);
      return official;
    }
  };
  const data = new Map();
  const store = {
    get:async (key,type)=>type==="json" ? (data.get(key)?.json ?? null) : data.get(key)?.json,
    put:async (key,value,opts)=>{
      assert.equal(data.has(key),false,"A saved revision must not be overwritten");
      data.set(key,{json:JSON.parse(value),metadata:opts.metadata});
    },
    list:async ({prefix})=>({keys:[...data].filter(([name])=>name.startsWith(prefix))
      .map(([name,{metadata}])=>({name,metadata}))})
  };
  return {options,events,rows,data,store};
}

test("scheduled capture enriches verified FanDuel IDs and excludes unmatched FPPG",async () => {
  const {options,store,data} = fixture();
  options.schedule=async()=>assert.fail("Verified salary cache already has a schedule");
  await captureNBAPrelock(store,example,options);
  await captureNBAPrelock(store,example,options);
  assert.equal(data.size,1);
  const [item] = await archivedNBAProjections(store,date,null);
  assert.equal(item.scope,"verified-fanduel-main");
  const snapshot = await archivedNBAProjections(store,date,item.id);
  assert.equal(snapshot.slateId,"137600");
  assert.equal(snapshot.playerCount,11);
  assert.equal(snapshot.projectedCount,10);
  assert.equal(snapshot.players[0].projectedPoints,25);
  assert.equal(snapshot.players.at(-1).projectedPoints,null);
  assert.ok(Date.parse(snapshot.projectionUpdatedAt) < Date.parse(snapshot.capturedAt));
  assert.ok(Date.parse(snapshot.capturedAt) < Date.parse(snapshot.lockAt));
});

test("public feed is archived with a verified schedule even when no salary cache is available",async () => {
  const {options,store} = fixture();
  options.main=async()=>{throw Error("Cache unreachable");};
  await captureNBAPrelock(store,example,options);
  const [item] = await archivedNBAProjections(store,date,null);
  assert.equal(item.scope,"public-preview");
  const snapshot = await archivedNBAProjections(store,date,item.id);
  assert.equal(snapshot.slateId,null);
  assert.equal(snapshot.projectedCount,10);
  assert.equal(snapshot.players[0].gameStart,lockAt);
});

test("rejects stale, future and crossed-lock observations",async () => {
  const {options,rows,data,store} = fixture();
  for (const updatedAt of [checkedAt-7200001,checkedAt+1]) {
    await captureNBAPrelock(store,example,{
      ...options,projections:async()=>({rows,updatedAt:new Date(updatedAt).toISOString()})
    });
  }
  let current = lockAt-1000;
  await captureNBAPrelock(store,example,{
    ...options,now:()=>current,
    projections:async()=>({rows,updatedAt:new Date(current-60000).toISOString()}),
    main:async (...args)=>{
      current=lockAt;
      return options.main(...args);
    }
  });
  assert.equal(data.size,0);
});

test("rejects non-pregame or unmapped public schedules",async () => {
  const {options,events,data,store} = fixture();
  options.main=async()=>null;
  events[1].status.type.state="in";
  await captureNBAPrelock(store,example,options);
  assert.equal(data.size,0);
});

test("archive API validates calendar dates, lists captures and resolves only exact snapshot IDs",async () => {
  const {options,store} = fixture();
  await captureNBAPrelock(store,example,options);
  const api = search=>worker.fetch(new Request(example+"/api/dfs/prelock/nba?"+search),{PRIZEPICKS_BOARD:store});
  assert.equal((await api("date=2026-02-30")).status,400);
  const index = await (await api("date="+date)).json();
  assert.equal(index.snapshots.length,1);
  const snapshot = await (await api("date="+date+"&snapshot="+encodeURIComponent(index.snapshots[0].id))).json();
  assert.equal(snapshot.players.length,11);
  assert.equal((await api("date="+date+"&snapshot=../other")).status,404);
  assert.deepEqual(await (await api("date=2026-11-01")).json(),{date:"2026-11-01",snapshots:[]});
});

