import test from "node:test";
import assert from "node:assert/strict";
import {historyCheck,historyValue} from "./sport-checks.js";
import {settle} from "./pick-tracker.js";
import {retainFinal,cachedFinal,attachSettledHistory} from "./settled-history.js";

const now=Date.parse("2026-12-24T18:00:00Z"),iso=t=>new Date(t).toISOString(),hour=3600000;
const base={sport:"football_nfl",league:"NFL",playerId:"espn:42",player:"Test Player",market:"Receptions",
 period:"Full game",line:2.5,side:"MORE",sides:[{tier:"standard",side:"more"}],eventId:"future",eventStart:iso(now+hour)};
const game=(i,value,stat="receptions")=>({event_id:String(i),team_abbr:"HOU",commence_time:iso(now-i*24*hour),
 status:"final",season_type:"regular",stats:{[stat]:value}});
const sample=(games,line=base)=>historyCheck(line,{sport_key:line.sport,player_id:line.playerId,player_name:line.player,games},line.sport,now,"HOU");
const past={...base,eventId:"past",eventStart:iso(now-6*hour),capturedAt:now-7*hour,result:"pending"};
const final=(row,stats)=>({sport_key:row.sport,id:row.eventId,commence_time:row.eventStart,status:"final",stats});
const s=(id,name,kind,value)=>({player_id:id,player_name:name,stat_type:kind,stat_value:value});
test("impossible fractional receptions, rushing attempts and yardage never enter historical counts or recent rate windows",()=>{
 for(const [market,stat] of [["Receptions","receptions"],["Rush attempts","rushing_attempts"],["Rushing yards","rushing_yards"]]){
  const line={...base,market};
  const games=Array.from({length:8},(_,i)=>game(i+1,4,stat));
  assert.equal(sample(games,line).games,8);
  for(const invalid of [2.5,Number.MAX_SAFE_INTEGER+1]) {
   const bad=games.map((g,i)=>i===0?{...g,stats:{[stat]:invalid}}:g);
   const h=sample(bad,line);assert.equal(h.games,7);assert.deepEqual(h.rates,[]);assert.equal(h.reason,"insufficient_games");
  }
 }
});
test("a direct noninteger count cannot settle or enter retained evidence, while a teammate's valid stat stays usable",()=>{
 const r={...past};const b=final(r,[s(r.playerId,r.player,"receptions",2.5),s("espn:43","Teammate","receptions",4)]);
 settle(r,b,now);assert.equal(r.result,"pending");
 const state={};assert.equal(retainFinal(state,b,r,now),true);
 const cached=cachedFinal(state.settledHistory[0],now);
 assert.equal(cached.stats.length,1);assert.equal(cached.stats[0].player_id,"espn:43");
});
test("signed integer yardage and legitimate half sacks remain valid",()=>{
 for(const [market,stat,v] of [["Rushing yards","rushing_yards",-2],["Sacks","sacks",0.5],["Sacks","sacks",1.5]]){
  const line={...base,market};assert.equal(historyValue({stats:{[stat]:v}},line,line.sport),v);
  const r={...past,market,line:market==="Sacks"?0.5:0.5};settle(r,final(r,[s(r.playerId,r.player,stat,v)]),now);
  assert.notEqual(r.result,"pending");assert.equal(r.actual,v);
 }
 const line={...base,market:"Sacks"};assert.equal(historyValue({stats:{sacks:0.25}},line,line.sport),undefined);
});
test("legacy retained fractional count cannot be replayed or displayed as research",()=>{
 const r={...past};const state={settledHistory:[]};
 retainFinal(state,final(r,[s(r.playerId,r.player,"receptions",4),s("espn:43","Teammate","receptions",3)]),r,now-1000);
 state.settledHistory[0].values.find(v=>v[0]===r.playerId)[3]=2.5;
 const recovered=cachedFinal(state.settledHistory[0],now);
 assert.equal(recovered.stats.length,1);assert.equal(recovered.stats[0].player_id,"espn:43");
 const lines=[{...base,tier:"standard",observedAt:iso(now),side:"MORE"},{...base,playerId:"espn:43",player:"Teammate",tier:"standard",observedAt:iso(now)}];
 const report=attachSettledHistory(state,lines,now+2000);
 assert.equal(report.matchingSides,1);assert.equal(lines[0].settledHistory,undefined);assert.equal(lines[1].settledHistory.games,1);
});

import {report,start} from "./paper-test.js";
test("paper reports quarantine impossible historical actuals without rewriting or discarding legitimate half sacks",()=>{
 const clock=start+20*hour;
 const r={sport:"football_nfl",event_id:"e1",market:"Receptions",tier:"standard",captured_at:start,
  observed_at:iso(start-1),event_start:iso(start+1000),p:.6,side:"MORE",line:2.5,books:3,rank:1,verified:0,actual:3.5,result:"win",graded_at:clock-1};
 const cases=[r,{...r,event_id:"e2",actual:-1,result:"loss"},
  {...r,event_id:"e3",market:"Sacks",line:.5,actual:.5,result:"push"},
  {...r,event_id:"e4",market:"Rushing yards",actual:-2,result:"loss"}];
 const d=report(cases,clock);
 assert.equal(d.disputed,2);
 assert.equal(d.tiers.standard.forward.primary.pending,2);
 assert.equal(d.tiers.standard.forward.primary.pushes,1);
 assert.equal(d.tiers.standard.forward.primary.losses,1);
 assert.equal(cases[0].actual,3.5);
});

test("signed longest rush and reception preserve exact direct, retained and replayed football stat units",()=>{
 const controls=[["Longest rush","longest_rush",-3],["Longest reception","longest_reception",-1]];
 for(const [market,stat,value] of controls) {
  const r={...past,market,line:0.5};
  assert.equal(historyValue({stats:{[stat]:value}},r,r.sport),value);
  assert.equal(historyValue({stats:{[stat]:value-.5}},r,r.sport),undefined);
  settle(r,final(r,[s(r.playerId,r.player,stat,value)]),now);
  assert.equal(r.actual,value);assert.equal(r.result,"loss");
 }
 const r={...past}, stats=[
  s(r.playerId,r.player,"longest_rush",-3),s(r.playerId,r.player,"rushing_yards",-3),s(r.playerId,r.player,"rushing_attempts",1),
  s("espn:43","Receiver","longest_reception",-1),s("espn:43","Receiver","receiving_yards",-1),s("espn:43","Receiver","receptions",1),
  s("espn:44","Teammate","receptions",4)];
 const state={};assert.equal(retainFinal(state,final(r,stats),r,now-1000),true);
 assert.equal(cachedFinal(state.settledHistory[0],now).stats.length,7);
 // The legacy tuple representation must retain the complete legal row set.
 const legacy={...state.settledHistory[0],values:stats.map(x=>[x.player_id,x.player_name.toLowerCase(),x.stat_type,x.stat_value])};
 assert.equal(cachedFinal(legacy,now).stats.length,7);
 const bad={...legacy,values:legacy.values.map(x=>x[2]==="longest_rush"?[...x.slice(0,3),-3.5]:x)};
 assert.equal(cachedFinal(bad,now).stats.length,4);
 const clock=start+20*hour;
 const paper=controls.map(([market,stat,actual],i)=>({sport:r.sport,event_id:"long"+i,market,tier:"standard",captured_at:start,
  observed_at:iso(start-1),event_start:iso(start+1000),p:.6,side:"MORE",line:.5,books:3,rank:1,verified:0,actual,result:"loss",graded_at:clock-1}));
 assert.equal(report(paper,clock).disputed,0);
 assert.equal(report(paper,clock).tiers.standard.forward.primary.losses,2);
});

test("NFL negative longest completion preserves a valid one-completion passing line while rejecting fractional yards",()=>{
 const row={...past,market:"Longest completion",line:.5};
 const stats=[s(row.playerId,row.player,"longest_completion",-1),s(row.playerId,row.player,"passing_yards",-1),
  s(row.playerId,row.player,"passing_completions",1),s("espn:43","Teammate","receptions",3)];
 assert.equal(historyValue({stats:{longest_completion:-1}},row,row.sport),-1);
 assert.equal(historyValue({stats:{longest_completion:-1.5}},row,row.sport),undefined);
 settle(row,final(row,stats),now);assert.equal(row.actual,-1);assert.equal(row.result,"loss");
 const state={};assert.equal(retainFinal(state,final(row,stats),row,now-1000),true);
 const archived=state.settledHistory[0];
 assert.equal(cachedFinal(archived,now).stats.length,4);
 const bad={...archived,values:archived.values.map(v=>v[2]==="longest_completion"?[...v.slice(0,3),-1.5]:v)};
 assert.equal(cachedFinal(bad,now).stats.length,1);
 const clock=start+20*hour;
 const p={sport:row.sport,event_id:"longcompletion",market:row.market,tier:"standard",captured_at:start,
  observed_at:iso(start-1),event_start:iso(start+1000),p:.6,side:"MORE",line:.5,books:3,rank:1,verified:0,actual:-1,result:"loss",graded_at:clock-1};
 assert.equal(report([p],clock).disputed,0);
 assert.equal(report([p],clock).tiers.standard.forward.primary.losses,1);
 // No claim about unsigned CFB provider representation.
 assert.equal(historyValue({stats:{longest_completion:-1}}, {...row,sport:"football_ncaaf",league:"CFB"},"football_ncaaf"),undefined);
});

test("NHL scoring totals and related components must agree in logs, live boxes and retained research",()=>{
 const nhl={...past,sport:"hockey_nhl",league:"NHL",playerId:"nhl:42",line:.5};
 const markets=[["Points","points_nhl"],["Goals","goals"],["Assists","assists"]];
 for(const stats of [
  {points_nhl:1,goals:2,assists:1,shots_on_goal:4},
  {points_nhl:1,goals:2,shots_on_goal:4},
  {points_nhl:2,goals:.5,assists:2,shots_on_goal:4},
  {points_nhl:2,goals:null,assists:2,shots_on_goal:4},
  {points_nhl:2,goals:1,assists:2,shots_on_goal:4}
 ]) {
  const box=final(nhl,Object.entries(stats).map(([k,v])=>s(nhl.playerId,nhl.player,k,v)));
  for(const [market] of markets){
   const row={...nhl,market};
   assert.equal(historyValue({stats},row,row.sport),undefined,market+" "+JSON.stringify(stats));
   settle(row,box,now);assert.equal(row.result,"pending",market+" "+JSON.stringify(stats));
  }
  const shot={...nhl,market:"Shots on goal"};
  settle(shot,box,now);assert.equal(shot.actual,4);
  if(Object.values(stats).every(Number.isSafeInteger)){
   const state={};assert.equal(retainFinal(state,box,nhl,now-1000),true);
   const cached=cachedFinal(state.settledHistory[0],now);
   for(const [market] of markets){
    const row={...nhl,market};settle(row,cached,now);assert.equal(row.result,"pending");
   }
   const offers=[...markets.map(([market])=>market),"Shots on goal"].map(market=>({...nhl,market,
    eventId:"next",eventStart:iso(now+hour),observedAt:iso(now),tier:"standard"}));
   const research=attachSettledHistory(state,offers,now);
   assert.equal(research.matchingSides,1);
   assert.equal(offers.at(-1).settledHistory.games,1);
  }
 }
 for(const stats of [{points_nhl:2,goals:1,assists:1},{points_nhl:2,goals:1},{goals:1,assists:1},{assists:1}]){
  const box=final(nhl,Object.entries(stats).map(([k,v])=>s(nhl.playerId,nhl.player,k,v)));
  for(const [market,stat] of markets){
   const expected=stats[stat]??(stat==="points_nhl"&&stats.goals!=null&&stats.assists!=null?stats.goals+stats.assists:
    stat==="assists"&&stats.points_nhl!=null&&stats.goals!=null?stats.points_nhl-stats.goals:undefined);
   const row={...nhl,market};
   assert.equal(historyValue({stats},row,row.sport),expected);
   settle(row,box,now);assert.equal(row.actual,expected);
  }
 }
 const duplicate=final(nhl,[s(nhl.playerId,nhl.player,"points_nhl",2),s(nhl.playerId,nhl.player,"goals",1),
  s(nhl.playerId,nhl.player,"goals",2),s(nhl.playerId,nhl.player,"assists",1)]);
 for(const [market] of markets){const row={...nhl,market};settle(row,duplicate,now);assert.equal(row.result,"pending");}
});

test("NBA rebound and PRA totals cannot contradict known numeric components",()=>{
 const nba={...past,sport:"basketball_nba",league:"NBA",playerId:"nba:42",line:.5};
 const cases=[
  [{rebounds:1,offensive_rebounds:2,points:10},["Rebounds","Offensive rebounds"]],
  [{rebounds:3,offensive_rebounds:2,defensive_rebounds:2,points:10},["Rebounds","Offensive rebounds","Defensive rebounds"]],
  [{points_rebounds_assists:5,points:10,rebounds:2},["Points + Rebounds + Assists"]],
  [{points_rebounds_assists:20,points:10,rebounds:2,assists:3},["Points + Rebounds + Assists"]],
  [{points_rebounds_assists:20,points:10,rebounds:1,offensive_rebounds:2,assists:9},["Points + Rebounds + Assists","Rebounds","Offensive rebounds"]],
  [{points_rebounds_assists:10,points:8,assists:1,offensive_rebounds:2},["Points + Rebounds + Assists"]]
 ];
 for(const [stats,markets] of cases){
  const box=final(nba,Object.entries(stats).map(([k,v])=>s(nba.playerId,nba.player,k,v)));
  const state={};assert.equal(retainFinal(state,box,nba,now-1000),true);
  for(const market of markets){
   const row={...nba,market,expanded:true};
   assert.equal(historyValue({stats},row,row.sport),undefined,market+" "+JSON.stringify(stats));
   settle(row,box,now);assert.equal(row.result,"pending");
   const replay={...nba,market};settle(replay,cachedFinal(state.settledHistory[0],now),now);assert.equal(replay.result,"pending");
  }
  const offers=[...markets,"Points"].map(market=>({...nba,market,eventId:"next",eventStart:iso(now+hour),observedAt:iso(now),tier:"standard"}));
  assert.equal(attachSettledHistory(state,offers,now).matchingSides,1);
  assert.equal(offers.at(-1).settledHistory.games,1);
  const point={...nba,market:"Points"};settle(point,box,now);assert.equal(point.actual,stats.points);
 }
 for(const [stats,market,actual] of [
  [{rebounds:5,offensive_rebounds:2},"Rebounds",5],
  [{rebounds:5,offensive_rebounds:2},"Defensive rebounds",3],
  [{rebounds:5,offensive_rebounds:null,defensive_rebounds:3},"Defensive rebounds",3],
  [{points_rebounds_assists:15,points:10,rebounds:2},"Points + Rebounds + Assists",15],
  [{points:10,offensive_rebounds:2,defensive_rebounds:3,assists:2},"Points + Rebounds + Assists",17]
 ]){
  const row={...nba,market,expanded:true};
  assert.equal(historyValue({stats},row,row.sport),actual);
  settle(row,final(row,Object.entries(stats).map(([k,v])=>s(row.playerId,row.player,k,v))),now);
  assert.equal(row.actual,actual);
 }
 const duplicate=final(nba,[s(nba.playerId,nba.player,"rebounds",3),s(nba.playerId,nba.player,"offensive_rebounds",1),
  s(nba.playerId,nba.player,"offensive_rebounds",2)]);
 const row={...nba,market:"Rebounds"};settle(row,duplicate,now);assert.equal(row.result,"pending");
});
