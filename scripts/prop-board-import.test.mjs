import assert from "node:assert/strict";
import test from "node:test";
import {readPropBoardCSV} from "../prop-board-import.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";

test("imports valid sides for any league without assigning eligibility",()=>{
  const csv = ["League,Player,Market,Line,Side,Observed At,Eligible",
    'MLB,"Name, Jr.",Hits,0.5,MORE,2026-12-10T22:00:00Z,true',
    'MLB,"Name, Jr.",Hits,0.5,MORE,2026-12-10T22:00:00Z,true',
    "New League,Player,Fantasy Score,22.5,LESS,,true",
    "NCAAF,Player,Rush Yards,0,MORE,,true",
    "CS2,Player,Kills,,MORE,,true",
    "CS2,Player,Kills,25,Invalid,,true",
    "<bad>,Player,Hits,0.5,MORE,,true"].join("\r\n");
  const {offers,skipped} = readPropBoardCSV(csv);
  assert.equal(skipped,3);
  assert.deepEqual(offers.map(row=>[row.league,row.player,row.line,row.side]),[
    ["MLB","Name, Jr.",0.5,"MORE"],["NEW LEAGUE","Player",22.5,"LESS"],["CFB","Player",0,"MORE"]
  ]);
  assert.equal(offers[0].observedAt,"2026-12-10T22:00:00Z");
  assert.ok(offers.every(row=>!("eligible" in row)));
  assert.throws(()=>readPropBoardCSV("Player,Line\na,2"),/unique CSV columns/);
  assert.equal(prizePicksLeague("CSGO"),"CS2");
  assert.equal(prizePicksLeague({league:"NBA"}),null);
});
