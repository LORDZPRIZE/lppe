import assert from "node:assert/strict";
import test from "node:test";
import worker from "./lppe-api.js";
import {refreshPropResearchFeed,readPropResearchFeed} from "./prop-research-feed.js";

const now = Date.parse("2026-12-10T23:45:00Z");
const offer = {league:"NEW LEAGUE",player:"Example",market:"Points",period:"Full game",tier:"standard",
  side:"MORE",line:12.5,eventStart:"2026-12-11T00:00:00Z",observedAt:"2026-12-10T23:40:00Z"};

test("automatically loads authorized research without provider calls or approvals",async t=>{
  t.mock.method(Date,"now",()=>now);
  const kv = new Map();
  const env = {PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
  const url = "https://research.example/props";
  const request = new Request("https://worker.example/api/prizepicks/research-feed");
  const fetchMock = t.mock.method(globalThis,"fetch",async(endpoint,options)=>{
    assert.equal(endpoint.href,url);
    assert.equal(options.redirect,"error");
    assert.equal(options.headers.Authorization,"Bearer fixture");
    return Response.json({offers:[{...offer,status:"eligible"},offer,
      {...offer,league:"MLB",side:"LESS",market:"Hits"},
      {...offer,observedAt:"2026-12-10T23:00:00Z"},
      {...offer,eventStart:offer.observedAt},
      {...offer,observedAt:offer.eventStart}]});
  });
  assert.equal((await (await worker.fetch(request,env)).json()).status,"not_connected");
  await refreshPropResearchFeed(env);
  assert.equal(fetchMock.mock.callCount(),0);
  env.PROP_RESEARCH_FEED_URL = url;
  env.PROP_RESEARCH_FEED_TOKEN = "fixture";
  assert.equal((await (await worker.fetch(request,env)).json()).status,"waiting");
  await worker.scheduled({scheduledTime:now},env);
  const result = await (await worker.fetch(request,env)).json();
  assert.deepEqual(result.offers.map(row=>row.league),["NEW LEAGUE","MLB"]);
  assert.equal(result.skipped,3);
  assert.equal(result.status,"current");
  assert.ok(result.offers.every(row=>!Object.hasOwn(row,"status")));
  assert.equal((await readPropResearchFeed(env,Date.parse(offer.eventStart))).status,"stale");
  assert.equal(fetchMock.mock.callCount(),1);
  env.PROP_RESEARCH_FEED_URL="https://prizepicksapi.com/api/v1/projections";
  await refreshPropResearchFeed(env);
  assert.equal((await readPropResearchFeed(env)).status,"unavailable");
  assert.equal(fetchMock.mock.callCount(),1);
});

import {publishPicks} from "./prop-research-feed.js";
import {entryPool} from "./sport-views.js";
import {renderTopTen} from "../verified-picks.js";
test("daily top ten requires agreement and verification takes priority and keeps genuine exclusions",()=>{
  const make=(player,p,patch={})=>({...offer,league:"NBA",player,playerId:player,
    reference:p,quoteExpiry:now+600000,books:2,consensus:{probability:p,n:2,agree:2,spread:.01},...patch});
  const verified=make("Verified",.63,{score:.63,expiresAt:now+1000,confirmedUntil:now+1000});
  const unverified=make("Higher",.81,{league:"NHL",side:"LESS",books:1,consensus:{probability:.81,n:1,agree:1,spread:0},blockers:["need_two_exact_books","models_disagree"]});
  const weak=make("Weak",.48,{blockers:["below_market_threshold"]});
  const rows=[verified,unverified,weak,make("Research",.71,{blockers:["history_unverified"]}),...Array.from({length:7},(_,i)=>make("Player "+i,.62-i*.01,{blockers:["books_disagree"]})),
    make("Out",.99,{blockers:["availability_hold"]}),make("Out",.98,{market:"Assists"}),
    make("Stale",.95,{quoteExpiry:now}),make("Future",.95,{observedAt:new Date(now+1).toISOString()}),
    make("Started",.94,{eventStart:new Date(now-1).toISOString()}),make("No quote",.96,{consensus:undefined})];
  const data=publishPicks({status:"current",checkedAt:new Date(now).toISOString(),offers:rows},now);
  assert.equal(data.topTen.length,2);
  assert.equal(data.topTen[0].player,"Verified");
  assert.equal(data.topTen[0].verified,true);
  assert.equal(data.topTen.at(-1).player,"Research");
  assert.equal(data.topTen.at(-1).verified,false);
  assert.equal(data.picks.length,1);
  const nodes={},node=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=node(),createElement:node};
  renderTopTen(doc,data,now,true);
  assert.equal(nodes.probabilityTopTen.children.length,2);
  assert.match(JSON.stringify(nodes.probabilityTopTen.children.at(-1)),/71.0%/);
  assert.match(JSON.stringify(nodes.probabilityTopTen.children.at(-1)),/Unverified/);
  renderTopTen(doc,data,now+1001,true);
  assert.match(JSON.stringify(nodes.probabilityTopTen.children[0]),/Unverified/);
  renderTopTen(doc,data,now+600000,true);
  assert.equal(nodes.probabilityTopTen.children.length,0);
});

test("directional verified publication requires two exact prices, matching score and timed clearance", () => {
  const quotes = ["draftkings","fanduel"].map(book => ({
    book, at:offer.observedAt, over:-200, under:150, more:.625
  }));
  const valid = {...offer, league:"NBA", playerId:"p1", eventId:"e1", team:"BOS",
    books:2, quotes, quoteExpiry:now+600000, score:.625, reference:.625,
    consensus:{directional:true,n:2,probability:.625,agree:2,spread:0},
    clearance:"Confirmed starter", confirmedUntil:now+120000, expiresAt:now+120000};
  const pickBoard = row => publishPicks({status:"current",offers:[row]},now);
  assert.equal(pickBoard(valid).picks.length,1);
  const entryChoices = row => entryPool({status:"current",offers:[row]},now);
  assert.equal(entryChoices(valid)[0].verified,true);
  for (const row of [
    {...valid,books:1,quotes:quotes.slice(0,1),consensus:{...valid.consensus,n:1,agree:1}},
    {...valid,score:.70},
    {...valid,clearance:undefined},
    {...valid,confirmedUntil:undefined},
    {...valid,expiresAt:undefined}
  ]) {
    const result=pickBoard(row);
    assert.equal(result.picks.length,0);
    assert.ok(entryChoices(row).every(item=>item.verified===false));
    assert.ok(result.topTen.every(item=>item.verified===false));
  }
});
