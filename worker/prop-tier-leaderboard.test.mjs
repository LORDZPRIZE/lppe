import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import worker from "./lppe-api.js";
import {publishPicks} from "./prop-research-feed.js";
import {parseSport} from "./free-board.js";
import {renderTopTen,tierRows,entryPayoutEstimate} from "../verified-picks.js";

const now=Date.parse("2026-12-16T18:00:00Z"),iso=delta=>new Date(now+delta).toISOString();
const make=(tier,i,p,patch={})=>({tier,player:tier+i,playerId:tier+i,league:["NBA","NFL","NHL","CS2","MMA"][i%5],
  eventId:"game"+tier+i,market:"Points",period:"Full game",line:2.5,side:i%2?"LESS":"MORE",
  eventStart:iso(3600000),observedAt:iso(-60000),quoteExpiry:now+600000,
  consensus:{probability:p,n:2,agree:2,spread:.01},blockers:["history_unverified"],...patch});
const feed=offers=>({status:"current",checkedAt:iso(0),offers});
const groups=Object.fromEntries(["standard","goblin","demon"].map((tier,j)=>[tier,Array.from({length:13},(_,i)=>
  make(tier,i,[.65,.92,.42][j]-i*.01))]));

test("standard top ten is independent of higher Goblins and lower Demons, with all sports and both directions",()=>{
  const duplicate={...groups.standard[0],side:"LESS",consensus:{probability:.35,n:2}};
  const data=publishPicks(feed([...Object.values(groups).flat(),duplicate,make("unknown",0,.99),
    make("standard",99,.99,{quoteExpiry:now}),make("goblin",99,.99,{blockers:["availability_hold"]}),
    make("demon",99,.99,{playerId:"goblin99",player:"goblin99",league:["NBA","NFL","NHL","CS2","MMA"][99%5]})]),now);
  for(const [tier,rows] of Object.entries(data.topTenByTier)){
    assert.equal(rows.length,10);assert.ok(rows.every(r=>r.tier===tier));
    assert.deepEqual(rows.map(r=>r.player),groups[tier].slice(0,10).map(r=>r.player));
    assert.equal(new Set(rows.map(r=>r.league)).size,5);
    assert.ok(rows.some(r=>r.side==="LESS"));
    assert.ok(rows.every(r=>r.verified===false));
  }
  assert.deepEqual(data.topTen,data.topTenByTier.standard);
  const short=publishPicks(feed([...groups.standard.slice(0,2),...groups.goblin]),now);
  assert.equal(short.topTen.length,2);assert.equal(short.topTenByTier.goblin.length,10);
  assert.deepEqual(short.topTenByTier.demon,[]);
  assert.deepEqual(publishPicks({...feed(groups.goblin),status:"stale"},now).topTenByTier,{standard:[],goblin:[],demon:[]});
});
test("prioritize independent multi-book evidence within each tier and fill short lists honestly",()=>{
  const offers=["standard","goblin","demon"].flatMap(tier=>[
    ...Array.from({length:8},(_,i)=>make(tier,i,.52+i*.01,{consensus:{probability:.52+i*.01,n:3+i%4}})),
    make(tier,8,.92,{consensus:{probability:.92,n:2}}),
    make(tier,9,.98,{consensus:{probability:.98,n:1}}),
    make(tier,10,.99,{consensus:{probability:.99,n:1}}),
    make(tier,11,.99,{consensus:{probability:.99,n:9},quoteExpiry:now}),
    make(tier,12,.99,{consensus:{probability:.99,n:9},blockers:["availability_hold"]})
  ]);
  const data=publishPicks(feed(offers),now);
  assert.equal(data.topTenPolicy,"verified-consensus-v2");
  for(const [tier,rows] of Object.entries(data.topTenByTier)){
    if(tier==="standard"){
      assert.equal(rows.length,9);
      assert.equal(rows[0].consensus.n,2);
      assert.ok(rows.every(r=>r.consensus.n>=2));
      continue;
    }
    assert.equal(rows.length,10);
    assert.ok(rows.slice(0,8).every(r=>r.consensus.n>=3));
    assert.ok(rows.slice(0,7).every((r,i)=>r.consensus.probability>=rows[i+1].consensus.probability));
    assert.equal(rows[8].consensus.n,2);
    assert.equal(rows[9].consensus.n,1);
    assert.equal(rows[9].consensus.probability,.99);
    assert.ok(rows.every(r=>r.tier===tier&&!r.verified));
  }
  const standard=[...offers,make("standard",13,.51,{consensus:{probability:.51,n:2}})];
  assert.ok(publishPicks(feed(standard),now).topTen.every(r=>r.consensus.n>=2));
  const nodes={},node=()=>({children:[],append(n){this.children.push(n)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=node(),createElement:node};
  renderTopTen(doc,data,now,true);
  assert.match(nodes.probabilityTopTenStatus.textContent,/9 multi-book · 0 single-book/);
  assert.doesNotMatch(JSON.stringify(nodes.probabilityTopTen.children),/Single-book estimate/);
});
test("cached public Worker response delivers three distinct lists with no provider fetch",async t=>{
  t.mock.method(Date,"now",()=>now);
  const fetch=t.mock.method(globalThis,"fetch",async()=>{throw Error("unexpected network")});
  const data=await (await worker.fetch(new Request("https://worker.test/api/prizepicks/picks?cached=1"),{
    PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>key==="free-board/v1"?feed(Object.values(groups).flat()):null}
  })).json();
  assert.equal(data.topTen.length,10);
  for(const tier of Object.keys(groups)) assert.ok(data.topTenByTier[tier].every(row=>row.tier===tier));
  assert.equal(fetch.mock.callCount(),0);
});
test("UI renders each tier separately and filters old mixed payloads during deployment",()=>{
  const nodes={},node=()=>({children:[],append(n){this.children.push(n)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=node(),createElement:node};
  const data=publishPicks(feed(Object.values(groups).flat()),now);
  renderTopTen(doc,data,now,true);
  for(const [id,tier] of [["probabilityTopTen","standard"],["probabilityGoblin","goblin"],["probabilityDemon","demon"]]){
    assert.equal(nodes[id].children.length,10);
    assert.ok(nodes[id].children.every(r=>r.textContent.endsWith(tier)));
  }
  assert.deepEqual(tierRows({topTen:[groups.goblin[0],groups.standard[0]]},"standard"),[groups.standard[0]]);
  renderTopTen(doc,data,now+600000,true);
  for(const id of ["probabilityTopTen","probabilityGoblin","probabilityDemon"]) assert.equal(nodes[id].children.length,0);
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  for(const id of ["dailyTierView","dailyStandardPanel","dailyGoblinPanel","dailyDemonPanel","dailyPayoutMultiplier"])
    assert.ok(html.includes('id="'+id+'"'));
});
test("manual payout analysis distinguishes hit rate from return and rejects stale, same-event or push lines",()=>{
  const price=(over,under)=>({quotes:["fanduel","draftkings"].map(book=>({book,over,under,at:iso(-1000)}))});
  const a=make("standard",0,.6,price(-150,150)),b=make("goblin",1,.8,price(400,-400));
  const r=entryPayoutEstimate([a,b],2,now);
  assert.ok(Math.abs(r.probability-.48)<1e-12);
  assert.ok(Math.abs(r.breakEven-1/.48)<1e-12);
  assert.ok(Math.abs(r.net+.04)<1e-12);
  assert.equal(entryPayoutEstimate([a,b],NaN,now).net,undefined);
  for(const rows of [[a],[a,{...b,eventId:a.eventId,league:a.league}],[a,{...b,line:3}],
    [a,{...b,quoteExpiry:now}],[a,{...b,eventId:undefined}]]) assert.ok(entryPayoutEstimate(rows,3,now).error);
});
test("explicit alternate LESS sides are retained, ambiguous market-level alternate LESS is not",()=>{
  const outcome={description:"Player",point:2.5,name:"Under"};
  const market={key:"player_shots_on_goal",last_update:iso(-60000),dfs_odds_type:"goblin",outcomes:[
    {...outcome,dfs_odds_type:"goblin"},{...outcome,point:3.5,dfs_odds_type:"demon"},
    {...outcome,point:4.5},{...outcome,point:5.5,dfs_odds_type:"standard"},{...outcome,restricted:true,dfs_odds_type:"goblin"}]};
  const game={id:"1",sport_key:"hockey_nhl",commence_time:iso(3600000),bookmakers:[{key:"prizepicks",markets:[market]}]};
  const parsed=parseSport([game],"nhl",now);
  assert.deepEqual(parsed.lines.map(row=>[row.line,row.sides[0].tier,row.sides[0].side]),[[2.5,"goblin","less"],[3.5,"demon","less"],[5.5,"standard","less"]]);
  assert.equal(parsed.quotes.length,0);
});
