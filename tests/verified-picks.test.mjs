import test from "node:test";
import assert from "node:assert/strict";
import {scheduledBoardDue,PrizePicksRefresh} from "../worker/lppe-api.js";
import {normalizeResearchFeed,readPropResearchFeed,publishPicks} from "../worker/prop-research-feed.js";
import {renderVerified} from "../verified-picks.js";

for(const stamp of ["2026-03-08T15:45Z","2026-11-01T16:45Z","2026-12-12T16:45Z"]) {
  test("Pacific morning "+stamp,()=>{
    const now=Date.parse(stamp),events=[{id:1,date:new Date(now+8*3600000).toISOString(),season:{type:2}}];
    assert.equal(scheduledBoardDue(events,now),true);
    assert.equal(scheduledBoardDue(events,now+900000),false);
    assert.equal(scheduledBoardDue(events,now+315*60000),true);
  });
}
test("one fetch per slot and respect Retry-After",async t=>{
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response("",{status:429,headers:{"Retry-After":"3600"}}));
  const storage=new Map();
  storage.put=storage.set;
  const coordinator=new PrizePicksRefresh({storage},{PROP_RESEARCH_FEED_URL:"https://example.org",PRIZEPICKS_BOARD:{put(){}}});
  for(const slot of [1,1,2]) await coordinator.fetch(new Request("https://refresh.internal/research",{method:"POST",body:String(slot)}));
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(storage.get("researchSlot"),2);
});
test("partial slate, display and expiry",async()=>{
  const now=Date.parse("2026-12-12T17:00Z"),iso=delta=>new Date(now+delta).toISOString();
  const row={provider:"PrizePicks",verified:true,status:"active",available:true,player:"A",league:"NHL",line:2.5,
    market:"Shots",period:"Full game",side:"MORE",observedAt:iso(-60000),eventStart:iso(3600000),
    recommendation:{verified:true,side:"MORE",line:2.5,score:3}};
  const feed={status:"current",checkedAt:iso(0),...normalizeResearchFeed({offers:[row,row,
    {...row,league:"CS2",player:"B"},{...row,league:"NBA",line:3.5},
    {...row,league:"NFL",suspended:true},{...row,league:"MLB",eventStart:iso(0)},
    {...row,league:"CFB",observedAt:iso(-1800000)}]},now)};
  const data=publishPicks(feed,now);
  assert.equal(data.offerCount,3);
  assert.deepEqual(data.unranked,["NBA"]);
  assert.deepEqual(data.picks.map(o=>o.league),["NHL","CS2"]);
  const nodes={},make=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=make(),createElement:make};
  renderVerified(doc,data,now);
  assert.match(nodes.verifiedList.children[1].textContent,/CS2.*MORE 2.5/);
  assert.match(nodes.verifiedList.children[0].children[0].textContent,/Observed/);
  renderVerified(doc,data,now+1800000);
  assert.equal(nodes.verifiedList.children.length,0);
  assert.equal((await readPropResearchFeed({},now)).status,"not_connected");
  assert.equal(publishPicks({...feed,status:"stale"},now).picks.length,0);
  const many=Array.from({length:16},(_,score)=>({...row,score,player:String(score)}));
  assert.deepEqual(publishPicks({...feed,offers:many},now).picks.map(o=>o.score),[15,14,13,12,11,10,9,8,7,6]);
});
