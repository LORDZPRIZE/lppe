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
