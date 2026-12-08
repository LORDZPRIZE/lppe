import test from "node:test";
import assert from "node:assert/strict";
import {paperOffers,readPaperCents,freezePaperCard,paperTrialExport} from "../prop-paper-capture.js";
import {auditPaperProps} from "./benchmark-prop-paper.mjs";

const now=Date.parse("2026-12-08T23:40:00Z");
const observedAt="2026-12-08T23:32:00Z";
const start="2026-12-09T00:00:00Z";
const key=leg=>JSON.stringify([leg.offerId,leg.line,leg.observedAt,leg.side,leg.tier]);
const boards=()=>{
  const lines=["One","Two"].map((player,i)=>({id:"prop"+i,player,league:"NBA",market:"Points",period:"Full Game",line:10.5,
    eventStart:start,observedAt,sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}]}));
  return {connected:true,lines,evidence:lines.map((line,i)=>({id:line.id,line:line.line,observedAt,eventId:"401"+i,
    playerId:"800"+i,stat:"points",start:Date.parse(start)}))};
};
const cardArgs=board=>({board,keys:paperOffers(board,now).filter(x=>x.side==="MORE").map(key),policy:"LPPE-v1",stake:"5.40",
  payouts:["0","2.81","16.20"],payoutEvidence:"Provider quote, saved before lock",id:"frozen-1"});
test("only fresh exact board sides with an unambiguous canonical player and game are selectable",()=>{
  const board=boards();
  assert.equal(paperOffers(board,now).length,4);
  assert.equal(paperOffers({...board,savedBoard:true},now).length,0);
  assert.equal(paperOffers({...board,evidence:[]},now).length,0);
  assert.equal(paperOffers({...board,evidence:[...board.evidence,board.evidence[0]]},now).length,2);
  assert.equal(paperOffers({...board,lines:board.lines.map(x=>({...x,line:12.5}))},now).length,0);
  assert.equal(paperOffers(board,Date.parse(start)).length,0);
  board.evidence[0].start=now-1;
  assert.equal(paperOffers(board,now).length,2);
});
test("paper capture freezes the same exact sides into a compatible offline trial audit",()=>{
  const board=boards(),card=freezePaperCard(cardArgs(board),now);
  assert.equal(card.mode,"paper");
  assert.equal(card.stakeCents,540);
  assert.deepEqual(card.payoutCentsByHits,[0,281,1620]);
  assert.deepEqual(card.legs.map(l=>[l.eventId,l.playerId,l.market,l.period,l.startAt]),[
    ["4010","8000","points","full_game","2026-12-09T00:00:00.000Z"],
    ["4011","8001","points","full_game","2026-12-09T00:00:00.000Z"]
  ]);
  const upload=paperTrialExport([card]);
  assert.equal(auditPaperProps(upload).summary[0].ungraded,1);
  upload.results=card.legs.map((x,i)=>({...x,value:i?8:12,status:"final",evidence:"Final box score",settledAt:"2026-12-09T04:00:00Z"}));
  assert.equal(auditPaperProps(upload).rows[0].netCents,-259);
});
test("missing cents, guessed payout rows, altered sides, late quotes and duplicate markets fail closed",()=>{
  const board=boards(),args=cardArgs(board);
  assert.equal(readPaperCents("0.07"),7);
  for (const value of ["","1.123","-1","$2","1e3"]) assert.equal(readPaperCents(value),null);
  assert.throws(()=>freezePaperCard({...args,payouts:["","2.81","16.20"]},now),/quoted/);
  assert.throws(()=>freezePaperCard({...args,payoutEvidence:" "},now),/quote reference/);
  assert.throws(()=>freezePaperCard(args,Date.parse(start)),/expired/);
  const both=paperOffers(board,now).filter(x=>x.player==="One").map(key);
  assert.throws(()=>freezePaperCard({...args,keys:both},now),/one side/);
  assert.throws(()=>freezePaperCard({...args,keys:["wrong key",args.keys[1]]},now),/changed/);
});
