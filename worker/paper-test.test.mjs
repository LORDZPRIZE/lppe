import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {start,report,paperReport} from "./paper-test.js";
import {archivePaperForecasts} from "./paper-history-d1.js";
import worker from "./lppe-api.js";
const iso=n=>new Date(start+n).toISOString(),now=start+100000;
const row={sport:"hockey_nhl",event_id:"e1",market:"Shots on goal",tier:"standard",captured_at:start,observed_at:iso(-1),event_start:iso(5000),p:.65,side:"MORE",line:2.5,books:2,verified:0,rank:1,result:"win",actual:3,graded_at:now};
test("first pick remains pending even when a later pick wins, with overlapping games excluded",()=>{
 const d=report([{...row,captured_at:start-1},row,{...row,event_id:"e2",result:null},{...row,event_id:"e2",rank:2}],now).tiers.standard;
 assert.equal(d.overlap,1);assert.equal(d.historical.primary.wins,1);assert.equal(d.forward.primary.pending,1);
 assert.equal(d.forward.primary.rate,null);assert.equal(d.forward.all.wins,1);
});
test("audits outcomes, timing, ties, tiers and scoring on graded games",()=>{
 const d=report([row,{...row,event_id:"b",side:"LESS",result:"loss"},{...row,event_id:"c",actual:1},{...row,event_id:"d",line:3,result:"push"},{...row,event_id:"e",result:"void",actual:null},{...row,tier:"demon"},{...row,captured_at:start+6000}],now);
 const p=d.tiers.standard.forward.primary;
 assert.equal(p.rate,.5);assert.equal(p.pending,1);assert.equal(p.voids,1);assert.equal(p.pushes,1);
 assert.equal(d.rejected,1);assert.equal(d.disputed,1);assert.equal(d.tiers.demon.forward.primary.wins,1);
 assert.ok(Math.abs(p.brier-.2725)<1e-9);assert.ok(p.interval[0]<.5&&p.interval[1]>.5);
 assert.equal(d.tiers.standard.forward.calibration[0].graded,2);
});
test("real archive migration, first capture, grade corrections, public routes and no provider access",async t=>{
 const sqlite=new DatabaseSync(":memory:");t.after(()=>sqlite.close());
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const offer={...row,player:"Private fixture",playerId:"id1",eventId:"e1",league:"NHL",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,period:"Full game",consensus:{n:2,probability:.65}};
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider access"));
 t.mock.method(Date,"now",()=>now);
 assert.equal(await archivePaperForecasts(db,{topTen:[offer]},start),1);
 assert.equal(await archivePaperForecasts(db,{topTen:[offer]},start+1),0);
 const grade=sqlite.prepare("INSERT INTO pp_paper_settlements SELECT prediction_key,?,?,?,NULL FROM pp_paper_forecasts");
 grade.run(now-1,1,"loss");grade.run(now,3,"win");
 const env={PRIZEPICKS_HISTORY_DB:db};
 const get=path=>worker.fetch(new Request("https://fixture.example"+path),env);
 const page=await get("/paper-test");assert.equal(page.status,200);
 assert.match(await page.text(),/100.0%/);
 const body=await (await get("/api/paper-test")).text();assert.doesNotMatch(body,/Private fixture|prediction_key|player_id/);
 assert.equal(JSON.parse(body).tiers.standard.forward.primary.wins,1);
 assert.equal((await paperReport(db,now)).tiers.standard.forward.primary.losses,0);
 assert.equal((await worker.fetch(new Request("https://fixture.example/api/paper-test"),{})).status,503);
});
import {track} from "./pick-tracker.js";
test("D1-only alternate games share one scheduled free lookup, cooldown and final grading",async()=>{
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const offer={...row,tier:"demon",player:"Test Player",playerId:"id1",eventId:"e1",league:"NHL",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,period:"Full game",consensus:{n:2,probability:.65}};
 await archivePaperForecasts(db,{topTenByTier:{demon:[offer]}},start);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[],time=start+7*3600000;
 const lookup=async path=>{calls.push(path);return calls.length===1?null:{id:"e1",sport_key:row.sport,commence_time:row.event_start,status:"final",stats:[{player_id:"id1",player_name:"Test Player",stat_type:"shots_on_goal",stat_value:4}]}};
 const run=(at,free)=>track(kv,{offers:[],checkedAt:new Date(at).toISOString()},lookup,at,true,db,free);
 await run(time,false);assert.equal(calls.length,0);
 await run(time,true);await run(time+900000,true);assert.equal(calls.length,1);
 await run(time+7*3600000,true);assert.equal(calls.length,2);
 assert.equal(sqlite.prepare("SELECT result FROM pp_paper_latest_results").get().result,"win");
 sqlite.close();
});
test("Worker renders the independent rolling sample even with an empty D1 cohort",async t=>{
 t.mock.method(Date,"now",()=>now);
 const env={PRIZEPICKS_HISTORY_DB:{prepare:()=>({bind:()=>({all:()=>({results:[]})})})},
 PRIZEPICKS_BOARD:{get:k=>k==="prop-tracker/v1"?{topTenRows:[{sport:"hockey_nhl",eventId:"x",league:"NHL",consensus:.65,capturedAt:start,eventStart:iso(5000),observedAt:iso(-1),result:"win",actual:3,gradedAt:now}]}:null}};
 const page=await worker.fetch(new Request("https://fixture.example/paper-test"),env);
 const html=await page.text();
 assert.match(html,/Separate 30-day Standard tracker/);
 assert.match(html,/1 wins · 0 losses/);
 assert.match(html,/Awaiting first capture/);
});
