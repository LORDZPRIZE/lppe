import test from "node:test";
import assert from "node:assert/strict";
import {confirmed,priceIndex,consensus} from "./sport-checks.js";
import {paperForecastRows} from "./paper-history-d1.js";
import {settle,track} from "./pick-tracker.js";
import {roleWorkload,compareModels} from "./board-review.js";
import {report} from "./paper-test.js";
import {entryPayoutEstimate} from "../verified-picks.js";
const now=Date.parse("2026-12-18T20:00Z"),iso=dt=>new Date(now+dt).toISOString();
const a={sport:"basketball_nba",league:"NBA",player:"Test One",playerId:"1",eventId:"a",team:"BOS",opponent:"NYK",
 market:"Points",side:"MORE",line:11.5,period:"Full game",tier:"standard",observedAt:iso(-2000),eventStart:iso(600000),
 quoteExpiry:now+30000,confirmedUntil:now+20000,expiresAt:now+20000,verified:true,consensus:{n:2,probability:.6}};
const injury={status:"ok",observedAt:iso(-1000),records:[]};
const player={player_id:"1",player_name:a.player,role:"starter",status:"confirmed"};
const team={team_abbr:"BOS",updated_at:iso(-1000),status:"confirmed",players:[player]};
const roster=(patch={})=>({games:[{event_id:"a",teams:[{...team,...patch}]}]});
test("confirmed starters require matching club, no competing scratch and no explicit restriction",()=>{
 assert.ok(confirmed(a,roster(),injury,now).until>now);
 assert.equal(confirmed(a,roster({team_abbr:"LAL"}),injury,now).reason,"player_id_conflict");
 assert.equal(confirmed(a,roster({players:[player,{...player,player_id:null,status:"Out"}]}),injury,now).reason,"availability_hold");
 assert.equal(confirmed(a,roster(),{...injury,records:[{athlete:a.player,statusCategory:"active",details:"minutes restriction"}]},now).detail,"workload_restriction");
 assert.equal(confirmed(a,roster({status:"expected"}),injury,now).until,undefined);
});
test("late quote and clearance cannot resurrect stale pregame snapshots",()=>{
 const rows=patch=>paperForecastRows({topTen:[{...a,...patch}]},now);
 assert.equal(rows({observedAt:iso(-1800000)}).length,0);
 assert.equal(rows({confirmedUntil:now})[0][17],0);
 assert.equal(rows({blockers:["availability_hold"]})[0][17],0);
 assert.equal(rows({})[0][17],1);
});
test("archive outage is visible even when the rolling tracker succeeds",async()=>{
 const snapshot={offers:[a]},kv={get:async()=>null,put:async()=>{}};
 await track(kv,snapshot,()=>assert.fail(),now,false,{prepare(){throw Error("offline")}});
 assert.equal(snapshot.models.gradingQueue.archive.status,"error");
 assert.equal(snapshot.models.gradingQueue.archive.supported,1);
});
test("steals plus blocks requires a unique final for each component",()=>{
 const row={...a,market:"Steals + Blocks",line:2.5,capturedAt:now,result:"pending"};
 const stats=["steals","blocks"].map((stat_type,i)=>({stat_type,player_id:"1",player_name:a.player,stat_value:i+1}));
 const box={sport_key:a.sport,id:a.eventId,commence_time:a.eventStart,status:"final",stats};
 for(const subset of [[stats[0]],[...stats,stats[1]]]){
   settle(row,{...box,stats:subset},now+800000);
   assert.equal(row.result,"pending");
 }
 settle(row,box,now+800000);
 assert.equal(row.actual,3);assert.equal(row.result,"win");
});
test("equivalent timestamps match but event, period and athlete conflicts do not",()=>{
 const quotes=["MORE","LESS"].map(side=>({...a,side,eventStart:a.eventStart.replace(".000Z","+00:00"),updatedAt:iso(-1000),
 bookmakerKey:"fanduel",americanOdds:-110}));
 const check=patch=>consensus({...a,sides:[{side:"more"}],...patch},priceIndex(quotes,now),now).prices.length;
 assert.equal(check({}),1);
 for(const patch of [{eventId:"b"},{playerId:"2"},{period:"First half"},{line:12.5}])assert.equal(check(patch),0);
});
test("NBA role challenger separates bench usage, requires four prior observations",()=>{
 const games=[24,26,28,48].map(minutes=>({minutes,starter:true,values:[minutes/2]}));
 assert.equal(roleWorkload(games.slice(1),[0],true),undefined);
 const role=roleWorkload([...games,{minutes:12,starter:false,values:[1]}],[0],true);
 assert.equal(role.minutes,27);assert.equal(role.per36,18);assert.equal(role.forecast,13.5);
});
test("one first pick per game for direction and calibration",()=>{
 const r={sport:a.sport,event_id:"g",event_start:iso(600000),observed_at:a.observedAt,captured_at:now,side:"MORE",market:"Points",tier:"standard",line:11.5,p:.6,actual:12,result:"win",graded_at:now+700000};
 const s=report([r,{...r,market:"Assists"}],now+800000).tiers.standard.forward;
 assert.equal(s.directions[0].graded,1);assert.equal(s.marketDirections.length,1);
 assert.ok(Math.abs(s.marketDirections[0].brier-.16)<1e-9);
});
test("same-line movement uses a later pregame observation, not a different threshold",()=>{
 const r={...a,books:3,consensus:.55,capturedAt:now,lastAt:iso(500000),lastLine:a.line,lastPrice:{books:2,at:iso(500000),p:.58,line:a.line}};
 const c=compareModels([r,{...r,line:12.5},{...r,capturedAt:now+510000}],now+900000).closing;
 assert.equal(c.n,1);assert.ok(Math.abs(c.points-3)<1e-8);
});
test("entry estimates detect alias games, duplicated players and expired evidence",()=>{
 const b={...a,player:"Second",playerId:"2",team:"PHX",opponent:"SAC",eventId:"b"};
 const quotes=["fanduel","draftkings"].map(book=>({book,over:-150,under:150,at:iso(-1000)}));
 const result=patch=>entryPayoutEstimate([{...a,quotes},{...b,quotes,...patch}],3,now);
 assert.equal(result({}).required,1/3);assert.ok(Math.abs(result({}).net-.08)<1e-9);
 assert.equal(result({confirmedUntil:now}).research,true);
 for(const patch of [{playerId:"1"},{player:"TEST ONE"},{team:"NYK"},{blockers:["availability_hold"]}])assert.ok(result(patch).error);
});
import {publishPicks} from "./prop-research-feed.js";
test("a conflicting scratch suppresses the verified list and research across sources",()=>{
 const cleared={...a,score:.6,books:2,reference:.6};
 const held={...a,playerId:null,player:"TEST ONE",market:"Rebounds",blockers:["availability_hold"]};
 const data=publishPicks({status:"current",offers:[cleared,held]},now);
 assert.equal(data.picks.length+data.research.length+data.topTen.length,0);
 assert.equal(cleared.score,.6);
});
test("alias names cannot bypass a hold on the same player ID",()=>{
 const data=publishPicks({status:"current",offers:[{...a,score:.6,books:2,reference:.6},
   {...a,player:"Different Name",blockers:["availability_hold"]}]},now);
 assert.equal(data.picks.length+data.research.length+data.topTen.length,0);
});
