import assert from "node:assert/strict";
import test from "node:test";
import {rankDailyProps} from "./prop-consensus.mjs";

const now = Date.parse("2026-12-03T18:00:00Z");
const ts = ms=>new Date(now+ms).toISOString();
const offers = [
  {player:"José Example",team:"BOS",opponent:"NYK",eventStart:ts(4*3600000)},
  {player:"A Second",team:"NYK",opponent:"BOS",eventStart:ts(4*3600000)},
  {player:"B Third",team:"POR",opponent:"UTA",eventStart:ts(5*3600000)},
  {player:"C Fourth",team:"CLE",opponent:"CHI",eventStart:ts(6*3600000)}
].map(row=>({...row,line:20.5,market:"Points",period:"Full Game",observedAt:ts(-60000),
  sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}]}));
const pair = (offer,book,extra={})=>["MORE","LESS"].map(side=>({
  player:offer.player,market:"points",line:offer.line,homeTeam:offer.team,awayTeam:offer.opponent,
  eventStart:offer.eventStart,updatedAt:ts(-30000),bookmaker:book,side,
  americanOdds:side==="MORE" ? -180 : 140,...extra
}));
const board = {lines:offers};
const availability = {checkedAt:ts(-1500),reports:[]};
const sources = ["FanDuel","DraftKings"].map(book=>({id:book,lines:offers.flatMap(offer=>pair(offer,book))}));
const rank = (extra={})=>rankDailyProps({board,sources,availability,now,...extra});

test("lineups use separate NBA games and report margin-adjusted single-leg estimates",()=>{
  const result=rank();
  assert.equal(result.eligiblePrizePicksOffers,4);
  assert.deepEqual(result.lineups.map(items=>items.length),[2,3]);
  assert.equal(new Set(result.lineups[1].map(row=>row.matchup)).size,3);
  assert.equal(result.picks[0].side,"MORE");
  assert.equal(result.picks[0].estimate,(180/280)/((180/280)+(100/240)));
});

test("one sportsbook mirrored across sites counts once, and moved or stale prices are excluded",()=>{
  const [offer]=offers;
  const result=rank({board:{lines:[offer]},sources:[
    {id:"first",lines:pair(offer,"FanDuel")},
    {id:"mirror",lines:pair(offer,"FanDuel Sportsbook")},
    {id:"moved",lines:pair(offer,"DraftKings",{line:21.5})},
    {id:"old",lines:pair(offer,"Caesars",{updatedAt:ts(-31*60000)})},
    {id:"single",lines:pair(offer,"BetMGM").slice(0,1)},
    {id:"wrong teams",lines:pair(offer,"BetRivers",{awayTeam:"CHI"})}
  ]});
  assert.equal(result.picks.length,0);
  assert.equal(result.lineups.length,0);
});

test("malformed board rows and null availability or quote rows are ignored",()=>{
  assert.deepEqual(rank({board:{lines:[null,{...offers[0],period:null}]}}).picks,[]);
  assert.ok(rank({availability:{checkedAt:ts(-1500),reports:[null]}}).picks.length>0);
  const [offer]=offers;
  const result=rank({board:{lines:[offer]},sources:[{id:"null-quote",lines:[null]}, ...sources]});
  assert.equal(result.picks.length,1);
});

test("questionable players, unavailable injury checks and stale boards cannot feed lineups",()=>{
  const held=rank({availability:{checkedAt:ts(-1500),reports:[{player:"Jose Example",team:"BOS",status:"Questionable"}]}});
  assert.ok(held.picks.every(pick=>pick.player!=="José Example"));
  for (const status of ["Questionable (ankle)","Out — injury","Doubtful: knee","Day-to-day (wrist)","GTD"] ) {
    const checked=rank({availability:{checkedAt:ts(-1500),reports:[{player:"Jose Example",team:"BOS",status}]}});
    assert.ok(checked.picks.every(pick=>pick.player!=="José Example"),status);
  }
  assert.deepEqual(rank({availability:null}).lineups,[]);
  assert.deepEqual(rank({board:{...board,savedBoard:true}}).picks,[]);
  assert.deepEqual(rank({board:{lines:offers.map(offer=>({...offer,observedAt:ts(-31*60000)}))}}).lineups,[]);
});
