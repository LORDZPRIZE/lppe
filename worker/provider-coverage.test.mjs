import test from "node:test";
import assert from "node:assert/strict";
import {providerObservation,mergeCoverage,oddsObservation} from "./provider-coverage.js";
import {parseSport,collectFreeBoard} from "./free-board.js";
import {explorationSlot} from "./propline-markets.js";
import worker from "./lppe-api.js";
const now=Date.parse("2026-12-15T17:00Z"),iso=t=>new Date(t).toISOString();
const inventory={sport_key:"golf",events:3,bookmakers:[{key:"prizepicks",props:[{market:"fixture_golf_round_market",period:"r1",events:2,markets:12,last_update:iso(now-1000)}]}]};
test("provider discovery separates aggregate counts, empty results and unavailable evidence",()=>{
  const check=providerObservation("golf",inventory,now);
  assert.equal(check.status,"prizepicks_markets_reported");assert.equal(check.markets[0].period,"r1");
  assert.equal(check.markets[0].markets,12);
  assert.equal(providerObservation("golf",{...inventory,bookmakers:[]},now).status,"no_prizepicks_props_reported");
  assert.equal(providerObservation("golf",null,now).status,"unavailable");
  assert.equal(providerObservation("golf",{...inventory,bookmakers:[{key:"prizepicks",props:[null]}]},now).status,"unavailable");
  const k="golf:provider_inventory",ledger=mergeCoverage(mergeCoverage({},[check]),[providerObservation("golf",null,now+1)]);
  assert.equal(ledger[k].lastObserved.checkedAt,iso(now));assert.equal(ledger[k].latest.status,"unavailable");
});
test("exact side evidence deduplicates, separates priced and independent book sides",()=>{
  const a={sport:"mma_ufc",eventId:"bout",player:"Fighter A",market:"Takedowns",period:"Full game",tier:"standard",line:2.5,side:"MORE",consensus:{n:2},quoteExpiry:now+1000};
  const check=oddsObservation("mma_ufc",[a,a,{...a,side:"LESS",quoteExpiry:now}], "current",now);
  assert.equal(check.sides,2);assert.equal(check.priced,1);assert.equal(check.multiBook,1);assert.equal(check.playerIds,0);
});
test("MMA only accepts named bout participants and documented active full-fight props",()=>{
  const market={key:"player_takedowns",period:null,last_update:iso(now-3000),outcomes:[
    {name:"Over",description:"Fighter A",point:2.5,dfs_odds_type:"standard"},
    {name:"Under",description:"Fighter B",point:2.5,dfs_odds_type:"standard",suspended_at:iso(now-1000)},
    {name:"Over",description:"Unknown Fighter",point:2.5,dfs_odds_type:"standard"},
    {name:"Under",description:"Fighter A",point:2.5,dfs_odds_type:"standard",last_seen_at:iso(now-4000)}
  ]};
  const game={id:"bout",sport_key:"mma_ufc",home_team:"Fighter A",away_team:"Fighter B",commence_time:iso(now+3600000),
    bookmakers:[{key:"prizepicks",markets:[market,{...market,period:"r1"},{...market,key:"total_takedowns"}]}]};
  const {lines}=parseSport([game],"mma_ufc",now);
  assert.equal(lines.length,1);assert.equal(lines[0].market,"Takedowns");assert.equal(lines[0].expanded,true);
});
test("golf discovery replaces one existing request and persists safe cache-only evidence",async t=>{
  const slot=Array.from({length:7},(_,i)=>now+i*3600000).find(t=>explorationSlot(t)==="golf");
  t.mock.method(Date,"now",()=>slot);
  const headers=new Headers({"X-Daily-Limit":"1000","X-Daily-Remaining":"200"});
  const calls=[],mem=new Map(),storage=new Map();storage.put=storage.set;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  t.mock.method(globalThis,"fetch",async url=>{
    const u=new URL(url);calls.push(u);
    if(u.pathname==="/v1/coverage/markets"){
      assert.equal(u.searchParams.get("sport"),"golf");assert.equal(u.searchParams.get("periods"),"true");
      return Response.json(inventory,{headers});
    }
    return Response.json([],{headers});
  });
  await collectFreeBoard(env,slot,()=>assert.fail(),storage);
  assert.equal(calls.length,10);assert.equal(mem.get("free-board/v1").offers.length,0);
  const count=calls.length;
  const response=await worker.fetch(new Request("https://fixture.example/api/prizepicks/coverage"),env);
  const data=await response.json();
  assert.equal(data.checks["golf:provider_inventory"].latest.markets[0].markets,12);assert.equal(calls.length,count);
});
