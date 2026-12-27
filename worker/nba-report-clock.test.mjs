import test from 'node:test';
import assert from 'node:assert/strict';
import {assessOffers,nbaExplicitGameClearance,propAvailabilityExpiry} from './prop-evidence.js';
const now=Date.parse('2026-12-26T19:00:00Z'),m=60000,iso=delta=>new Date(now+delta).toISOString();
const offer={player:'Fixture Player',playerId:'odds-athlete',eventId:'odds-game',team:'BOS',opponent:'MIA',eventStart:iso(90*m),observedAt:iso(-m),market:'Points',period:'Full game',line:9.5,sides:[{side:'more',tier:'standard'}]};
const game={id:'nba-game',start:offer.eventStart,teams:['BOS','MIA']},athlete={id:'55',player:offer.player,team:'BOS',games:[]};
const report={id:'55',player:offer.player,team:'BOS',eventStart:game.start,updatedAt:iso(-5*m),status:'Available'};
const assessment=gameReports=>assessOffers([offer],{schedule:[game],players:[athlete],gameReports},now)[0];
const naive=x=>x.replace(/Z$/,'');
test('supported NBA game report needs explicit instants for event and source observation',()=>{
 assert.equal(assessment([report]).availableUntil,now+25*m);
 assert.equal(assessment([{...report,updatedAt:'2026-12-26T10:55:00-08:00',eventStart:'2026-12-26T12:30:00-08:00'}]).availableUntil,now+25*m);
 for(const field of ['eventStart','updatedAt']){
  const row=assessment([{...report,[field]:naive(report[field])}]);
  assert.equal(row.availableUntil,0);assert.equal(row.decisions[0].reason,'availability_unverified');
 }
 // A malformed clock cannot manufacture positive proof or erase the hold.
 assert.equal(assessment([report,{...report,updatedAt:naive(report.updatedAt),status:'Out'}]).availableUntil,0);
});
test('only a current or undated adverse report for the exact NBA game can veto clearance',()=>{
 const check=changes=>{
  const gameReports=[report,{...report,status:'Out',...changes}];
  const model=assessment(gameReports);
  const independent=nbaExplicitGameClearance(offer,{schedule:[game],players:[athlete],gameReports},now);
  return [model.availableUntil,independent?.until??0];
 };
 for(const updatedAt of [undefined,'invalid',naive(report.updatedAt),report.updatedAt]){
  assert.deepEqual(check({updatedAt}),[0,0]);
 }
 for(const changes of [
  {updatedAt:iso(-30*m)}, {updatedAt:iso(m)}, {eventStart:iso(91*m)},
  {eventStart:naive(game.start)}, {eventStart:undefined},
  {updatedAt:'invalid',id:'different'}, {updatedAt:'invalid',player:'Different Player'},
  {updatedAt:'invalid',team:'MIA'}
 ]){
  assert.deepEqual(check(changes),[now+25*m,now+25*m],JSON.stringify(changes));
 }
});
test('general availability source and row clocks must all carry explicit timezone',()=>{
 const check=(report,checkedAt)=>propAvailabilityExpiry({checkedAt,reports:[report]},offer.player,'BOS',Date.parse(game.start),now);
 assert.equal(check(report,iso(-m)),now+25*m);
 assert.equal(check(report,naive(iso(-m))),0);
 for(const field of ['eventStart','updatedAt'])assert.equal(check({...report,[field]:naive(report[field])},iso(-m)),0);
});
