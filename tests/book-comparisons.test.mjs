import test from "node:test";
import assert from "node:assert/strict";
import {supplementNBA,nearbyBooks} from "../worker/free-board.js";
import {priceIndex,consensus} from "../worker/sport-checks.js";
import {renderTopTen} from "../verified-picks.js";
const now=Date.now(),iso=ms=>new Date(now+ms).toISOString();
const line={league:"NBA",team:"LAL",opponent:"BOS",eventStart:iso(3600000),eventId:"game",market:"Points",player:"A Player",line:24.5,period:"Full game",sides:[{side:"more"}]};
const pair=(bookmakerKey,point=24.5,extra={})=>["MORE","LESS"].map(side=>({...line,side,bookmakerKey,line:point,americanOdds:-110,updatedAt:iso(-1000),...extra}));
const cache=["draftkings","fanduel","betmgm","betrivers","bovada","hardrockbet","betonlineag","espnbet","betparx","ballybet"].flatMap(b=>pair(b,24.5,{eventId:"external",source:"sportsbook",homeTeam:"LAL",awayTeam:"BOS"}));
test("ten cached brands produce nine independent prices even without primary quotes",()=>{
 const rows=supplementNBA([line],[],cache,now);
 assert.equal(rows.length,20);
 assert.equal(consensus(line,priceIndex(rows,now),now).prices.length,9);
});
test("never mix incomplete pairs across feeds or use stale or wrong events",()=>{
 const primary=pair("draftkings").slice(0,1);
 assert.equal(supplementNBA([line],primary,cache.slice(0,2),now).length,0);
 for(const patch of [{updatedAt:iso(-1800000)},{awayTeam:"NYK"},{eventStart:iso(3700000)}])
   assert.equal(supplementNBA([line],[],cache.map(q=>({...q,...patch})),now).length,0);
});
const quotes=[...pair("draftkings"),...pair("fanduel",25.5),...pair("fanduel",26.5),...pair("draftkings",26.5),
 ...pair("betmgm",23.5),...pair("other",25.5,{market:"Assists"}),...pair("old",25.5,{updatedAt:iso(-1800000)}),
 ...pair("one",25.5).slice(0,1),...pair("wrong",23.5,{eventId:"other"})];
const index=priceIndex(quotes,now),exact=consensus(line,index,now),otherLines=nearbyBooks(quotes,index)(line,exact.prices,now);
test("nearest valid line per additional book does not change the exact estimate",()=>{
 assert.deepEqual(otherLines.map(p=>[p.book,p.line]),[["betmgm",23.5],["fanduel",25.5]]);
 assert.equal(exact.prices.length,1);
 assert.equal(exact.score,.5);
});
test("Top 10 shows different lines separately and expires them",()=>{
 const node=()=>({children:[],append(...v){this.children.push(...v)},replaceChildren(){this.children=[]}});
 const nodes={},doc={createElement:node,getElementById:id=>nodes[id]??=node()};
 const row={...line,side:"MORE",tier:"standard",observedAt:iso(0),quoteExpiry:now+1800000,quotes:exact.prices,otherLines,consensus:{n:1,probability:.5}};
 const render=t=>{renderTopTen(doc,{topTen:[row]},t,true);return JSON.stringify(nodes.probabilityTopTen)};
 const result=render(now);
 assert.match(result,/1 at 24.5 · 2 at other lines/);
 assert.match(result,/50.0%/);
 assert.match(result,/fanduel · 25.5/);
 assert.doesNotMatch(render(now+1799000),/fanduel/);
});
