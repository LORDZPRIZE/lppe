import test from 'node:test';
import assert from 'node:assert/strict';
import {assessOffers} from './prop-evidence.js';
const now=Date.parse('2026-12-26T19:00:00Z'), minute=60000;
const iso=delta=>new Date(now+delta).toISOString();
const offer={player:'Fixture Player',playerId:'odds-athlete',eventId:'odds-game',team:'BOS',opponent:'MIA',eventStart:iso(90*minute),observedAt:iso(-minute),market:'Points',period:'Full game',line:9.5,sides:[{side:'more',tier:'standard'}]};
const game={id:'nba-game',start:offer.eventStart,teams:['BOS','MIA']};
const athlete={id:'55',player:offer.player,team:'BOS',games:[]};
const positive={id:'55',player:offer.player,team:'BOS',eventStart:game.start,updatedAt:iso(-5*minute),status:'Available'};
const direct={playerId:offer.playerId,eventId:offer.eventId,eventStart:offer.eventStart,club:'BOS',source:'Confirmed active',until:now+25*minute};
const assess=(reports,proof)=>assessOffers([offer],{schedule:[game],players:[athlete],gameReports:reports,directAvailability:proof},now)[0];
test('only an unambiguous exact current NBA report provides clearance',()=>{
 assert.equal(assess([positive]).availableUntil,now+25*minute);
 for(const change of [{id:'99'},{player:'Different Player'},{team:'MIA'}]){
  const conflicting={...positive,...change};
  for(const evidence of [[positive,conflicting],[positive,{...conflicting,status:'Questionable'}]]){
   const result=assess(evidence);
   assert.equal(result.availableUntil,0);
   assert.equal(result.decisions[0].reason,'availability_hold');
  }
 }
});
test('current identity conflict also vetoes direct roster clearance',()=>{
 const result=assess([{...positive,id:'99'}],direct);
 assert.equal(result.availableUntil,0);
 assert.equal(result.decisions[0].reason,'availability_hold');
});
test('unrelated games and unrelated athletes do not veto genuine current proof',()=>{
 const result=assess([positive,{...positive,id:'99',player:'Someone Else',status:'Out'},
  {...positive,id:'99',eventStart:iso(180*minute),status:'Out'},
  {...positive,id:'99',updatedAt:iso(-30*minute),status:'Out'}]);
 assert.equal(result.availableUntil,now+25*minute);
});
