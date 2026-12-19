import test from "node:test";
import assert from "node:assert/strict";
import {confirmed} from "./sport-checks.js";
import {normalizePropLineInjuries} from "./player-availability.js";
import {settle} from "./pick-tracker.js";
import {report} from "./paper-test.js";
const now=Date.parse("2026-12-19T13:00:00Z"),iso=d=>new Date(now+d).toISOString();
const line={league:"NFL",sport:"football_nfl",playerId:"p1",player:"Test Player",market:"Passing + rushing yards",side:"MORE",line:200.5,eventId:"g",eventStart:iso(3600000),period:"Full game"};
const player={player_id:"p1",player_name:line.player,team_abbr:"NYG",source_updated_at:iso(-1000),event_id:"g",status:"Available"};
const evidence=players=>({status:"ok",observedAt:iso(-500),records:normalizePropLineInjuries({players},"nfl",iso(-500))});
test("game-specific clearance preserves conflicts and separates other events",()=>{
 const out={...player,status:"Out"};
 for(const rows of [[out,player],[player,out]])assert.equal(confirmed(line,null,evidence(rows),now).reason,"availability_hold");
 assert.equal(confirmed(line,null,evidence([player,{...out,event_id:"other"}]),now).source,"Game report available");
 assert.equal(confirmed(line,null,evidence([{...player,event_id:"other"}]),now).until,undefined);
});
test("normalize starter labels but never accept restricted, projected or rescheduled starters",()=>{
 const check=(p={},start=line.eventStart)=>confirmed(line,{games:[{event_id:"g",commence_time:start,teams:[
 {team_abbr:"NYG",updated_at:iso(-500),status:"Confirmed",players:[{...player,status:"Confirmed",role:"Starter",...p}]}]}]},evidence([]),now);
 assert.equal(check().source,"Confirmed starter");
 assert.equal(check({status:"Expected"}).until,undefined);
 assert.equal(check({minutes_limit:22}).reason,"availability_hold");
 assert.equal(check({},iso(4200000)).until,undefined);
});
function grade(stats){
 const row={...line,eventStart:iso(-1000),capturedAt:now-5000,result:"pending"};
 settle(row,{status:"final",sport_key:row.sport,id:"g",commence_time:row.eventStart,stats:stats.map(s=>({...player,...s}))},now);
 return row;
}
test("football compound yardage needs unique exact components and supports negative rushing",()=>{
 const pass={stat_type:"passing_yards",stat_value:205},rush={stat_type:"rushing_yards",stat_value:-6};
 assert.equal(grade([pass,rush]).actual,199);
 for(const list of [[pass],[pass,pass,rush],[pass,{...rush,player_id:"other"}]])assert.equal(grade(list).result,"pending");
});
test("explicit non-participation voids and contradictions stay pending",()=>{
 assert.equal(grade([{played:false}]).result,"void");
 assert.equal(grade([{played:false},{played:true}]).result,"pending");
 assert.equal(grade([{played:false,stat_value:-1}]).result,"pending");
});
test("grading denominator excludes recent starts and keeps old disputed rows pending",()=>{
 const r={...line,event_id:"g",event_start:iso(-80*3600000),p:.52,observed_at:iso(-90*3600000),captured_at:now-89*3600000,tier:"standard",rank:1};
 const a=report([r,{...r,event_id:"x",event_start:iso(-500)},{...r,event_id:"y",actual:5,result:"win",graded_at:now},{...r,event_id:"z",result:"void",graded_at:now}],now);
 assert.equal(a.grading.due,3);assert.equal(a.grading.graded,1);assert.equal(a.grading.overdue,2);
});
