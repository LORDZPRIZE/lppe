import test from "node:test";
import assert from "node:assert/strict";
import {sideEstimate,pastRate,renderVerified} from "../verified-picks.js";
import {priceIndex,consensus} from "../worker/sport-checks.js";
import {marketStrength} from "../worker/prop-validation.js";
import {diagnose} from "../worker/board-review.js";

const now=Date.parse("2026-12-14T18:00:00Z");
const offer={league:"NBA",player:"Sample Player",market:"points",period:"game",eventId:"1",
  line:20.5,eventStart:"2026-12-14T20:00:00Z",observedAt:new Date(now).toISOString()};
const prices=priceIndex(["MORE","LESS"].map((side,i)=>({...offer,side,bookmakerKey:"example",
  americanOdds:i?-150:150,updatedAt:offer.observedAt})),now);

for(const side of ["MORE","LESS"]) test(side+" from two-sided odds to player search and daily board",()=>{
  const price=consensus({...offer,sides:[{side:side.toLowerCase()}]},prices,now);
  const row={...offer,side,quoteExpiry:price.until,consensus:marketStrength(price),history:{hits:3,games:5}};
  const [result]=diagnose({status:"current",offers:[row]},"sample",now);
  const expected=side==="MORE"?"MORE 40.0%":"LESS 60.0%";
  assert.ok(sideEstimate(result,now).startsWith(expected));
  assert.match(pastRate(result),/60.0% \(3\/5\)/);
  const element=()=>({children:[],replaceChildren(){this.children=[]},append(...nodes){this.children.push(...nodes)}});
  const list=element();
  renderVerified({createElement:element,getElementById:id=>id==="verifiedList"?list:element()},
    {status:"current",checkedAt:offer.observedAt,picks:[row],sports:[],unranked:[],missing:[]},now);
  assert.ok(list.children[0].children.some(n=>n.textContent?.startsWith(expected)));
});
test("whole lines and insufficient or expired evidence",()=>{
  const row={...offer,line:20,side:"LESS",consensus:{probability:.56,n:2},quoteExpiry:now+500};
  assert.match(sideEstimate(row,now),/56.0% if no tie/);
  for(const patch of [{quoteExpiry:now},{consensus:null,score:.9},{consensus:{n:1,probability:1.1}},
    {eventStart:offer.observedAt},{side:"PASS"},{observedAt:null}])
    assert.doesNotMatch(sideEstimate({...row,...patch},now),/%/);
  assert.equal(pastRate({history:{hits:0,games:0}}),"");
  assert.equal(diagnose({status:"current",offers:[row]},"sample",now+500)[0].consensus,undefined);
});
