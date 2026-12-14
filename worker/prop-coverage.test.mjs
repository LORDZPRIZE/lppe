import test from "node:test";
import assert from "node:assert/strict";
import {normalizePropLineInjuries} from "./player-availability.js";
import {confirmed} from "./sport-checks.js";
import {distribution,movement,roleSplits} from "./prop-insights.js";
import {parseSport} from "./free-board.js";
const now=Date.parse("2026-12-14T21:00Z"),iso=t=>new Date(now+t).toISOString();
const line={league:"NBA",player:"A Player",playerId:"nba:1",team:"MIA",opponent:"BOS",eventId:"e",eventStart:iso(1000000)};
test("game-scoped official availability, stale and conflicting reports",()=>{
 const check=(patch={})=>confirmed(line,null,{status:"ok",observedAt:iso(0),records:normalizePropLineInjuries({players:[{
   team_abbr:"BOS",player_name:"A Player",player_id:"nba:1",status:"Available",official_status:"Available",
   official_game_at:line.eventStart,official_report_at:iso(-5000),...patch}]},"nba",iso(0))},now);
 assert.equal(check().until,now+1795000);
 for(const patch of [{official_game_at:iso(2000000)},{official_report_at:iso(-1800000)},{team_abbr:"DEN"},
   {player_id:"nba:2"},{official_status:"Probable"},{status:"Out"},{official_status:"Out"}])
   assert.ok(!check(patch).until);
});
test("NHL saves need the starting goalie, not just a dressed skater",()=>{
 const check=role=>confirmed({...line,league:"NHL",market:"Saves"},{games:[{event_id:"e",teams:[{team_abbr:"BOS",
   updated_at:iso(0),status:"confirmed",players:[{player_name:line.player,player_id:line.playerId,status:"confirmed",role}]}]}]},
   {status:"ok",observedAt:iso(0),records:[]},now);
 assert.equal(check("active").detail,"starting_goalie_unconfirmed");
 assert.ok(check("starting_goalie").until>now);
});
test("new books are accepted through the existing odds response",()=>{
 const rows=[{id:1,commence_time:line.eventStart,sport_key:"basketball_nba",bookmakers:["hardrock","fanatics"].map(key=>({
   key,markets:[{key:"player_points",last_update:iso(0),outcomes:[{description:line.player,name:"Over",point:2.5,price:-110}]}]}))}];
 assert.deepEqual(parseSport(rows,"nba",now).quotes.map(q=>q.bookmakerKey),["hardrockbet","fanatics"]);
});
test("history separates pushes, extreme values, role and same-line drift",()=>{
 const d=distribution([0,1,2,3,100],2,"LESS");
 assert.equal(d.trimmed,2);assert.equal(d.median,2);assert.equal(d.wins,2);assert.equal(d.pushes,1);assert.equal(d.losses,2);
 assert.equal(roleSplits([{home:true},{home:true}],[2,3],{side:"MORE",line:2.5})[0].hits,1);
 const row={...line,sport:"basketball_nba",side:"MORE",tier:"standard",line:2.5,reference:.57,observedAt:iso(0),quoteExpiry:now+5000};
 movement([row],[{...row,reference:.55,observedAt:iso(-5000)}]);
 assert.equal(row.priceMove.from,.55);
});
