import test from "node:test";
import assert from "node:assert/strict";
import {standardEntries} from "../verified-picks.js";
const now=Date.parse("2026-12-19T18:00Z"), at=new Date(now).toISOString();
function pick(i,n,agree,p=.56){
  return {league:i%2?"NBA":"NHL",eventId:i+1,eventStart:new Date(now+3600000).toISOString(),
    player:"Player "+i,market:"Points",period:"Full game",side:i%2?"MORE":"LESS",line:1.5,tier:"standard",
    observedAt:at,quoteExpiry:now+120000,consensus:{n,agree,probability:p,spread:.05},
    quotes:Array.from({length:n},(_,j)=>({book:"book"+j,at,over:-115,under:-105}))};
}
const board={status:"current",checkedAt:at,entryPool:[pick(0,1,1,.8),pick(1,2,2,.59),pick(2,5,3),pick(3,4,4),pick(4,4,4),pick(5,2,2),pick(6,2,2)]};
test("all sports rank by probability then agreeing books, excluding single sources",()=>{
  const r=standardEntries(board,now,false,"supported");
  for(let n=3;n<=6;n++)assert.equal(r.entries[n].rows.length,n);
  assert.deepEqual(r.entries[3].rows.map(x=>x.player),["Player 1","Player 3","Player 4"]);
  assert.equal(standardEntries(board,now).entries[3].rows[0].player,"Player 0");
  assert.equal(standardEntries(board,now,true,"supported").games,0);
});
test("held selections refresh prices but never replace a missing line",()=>{
  const keys=standardEntries(board,now,false,"supported").entries[3].rows.map(r=>
    JSON.stringify([r.league,r.eventId,r.playerId,r.player,r.market,r.period,r.side,r.line]));
  const changed={...board,entryPool:[...board.entryPool,pick(7,4,4,.65)]};
  changed.entryPool[1]=pick(1,2,2,.55);
  const run=()=>standardEntries(changed,now,false,"supported",keys);
  assert.equal(run().entries[3].rows[0].player,"Player 7");
  assert.equal(run().held.rows[0].consensus.probability,.55);
  changed.entryPool[1].line=2.5;
  assert.equal(run().held,undefined);
});