import test from "node:test";
import assert from "node:assert/strict";
import {onRequestGet} from "../functions/api/nba/fanduel.js";
import {profiles} from "../fanduel-optimizer.js";

const now=Date.parse("2026-12-25T21:00:00Z"),lockAt=now+3600000;
const origin="https://example.test";
const root="/lppe-internal/fanduel-v9/";
const listRow={id:"slate-1",label:"Main",starts_at:new Date(lockAt).toISOString(),games:2,players:12};
function pool(sport){
  return {date:"2026-12-25",lockAt,gameCount:2,label:"Main",poolType:"salary feed",
    ...(sport==="NBA"?{listedPlayerCount:12}:{}),
    players:Array.from({length:12},(_,i)=>({id:"123-"+i,name:"Player "+i,team:"BOS",
      positions:[profiles[sport].roster[i%profiles[sport].roster.length][1][0]],salary:5000,points:20}))};
}
test("cache-only DFS listing and selected slate never fetch or write provider data",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const calls=[],cache=new Map();
  const put=(sport,suffix,data,headers={})=>cache.set(origin+root+sport+"/"+suffix,Response.json(data,{headers}));
  const old=globalThis.caches;
  globalThis.caches={default:{match:async key=>{calls.push(key.url);return cache.get(key.url)?.clone()},
    put:()=>assert.fail("cache-only read attempted write")}};
  t.after(()=>{globalThis.caches=old;});
  const network=t.mock.method(globalThis,"fetch",()=>assert.fail("cache-only read attempted network"));
  const read=(sport,query)=>onRequestGet({request:new Request(origin+"/api/nba/fanduel?cached=1&sport="+sport+"&"+query),
    env:{FANDUEL_API_KEY:"fd_fixture"}});
  for(const sport of ["NBA","NFL","CFB","MLB"]){
    assert.equal((await read(sport,"list=1")).status,404);
    assert.equal((await read(sport,"slate=slate-1")).status,404);
    assert.equal((await read(sport,"")).status,400);
    assert.equal((await read(sport,"list=1&slate=slate-1")).status,400);
    put(sport,"slates",[listRow],sport==="NBA"?{"X-LPPE-Slate-List":"nba-two-days"}:{});
    const listing=await read(sport,"list=1");
    assert.equal(listing.status,200);
    assert.deepEqual((await listing.json()).slates,[{id:"slate-1",label:"Main",lockAt,games:2}]);
    put(sport,"provider/slate-1",pool(sport));
    const response=await read(sport,"slate=slate-1");
    assert.equal(response.status,200);
    const saved=await response.json();
    assert.equal(saved.cacheOnly,true);
    assert.equal(saved.listedPlayerCount,12);
    assert.equal(saved.players.length,12);
    assert.equal((await read(sport,"slate=other")).status,404);
    for(const invalid of [{...pool(sport),lockAt:now},{...pool(sport),poolType:"public preview"},
      {...pool(sport),players:pool(sport).players.slice(0,11)},
      {...pool(sport),players:Array(12).fill(pool(sport).players[0])}]){
      put(sport,"provider/slate-1",invalid);
      assert.equal((await read(sport,"slate=slate-1")).status,404);
    }
    put(sport,"slates",[{...listRow,starts_at:new Date(now-1).toISOString()}],
      sport==="NBA"?{"X-LPPE-Slate-List":"nba-two-days"}:{});
    assert.equal((await read(sport,"list=1")).status,404);
  }
  assert.equal(network.mock.callCount(),0);
  assert.ok(calls.every(key=>key.startsWith(origin+root)));
});
