import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {auditFinalStarts} from "./audit-final-starts.mjs";

test("start audit groups only overdue unsettled forecasts with different retained starts",t=>{
 const db=new DatabaseSync(":memory:");
 t.after(()=>db.close());
 db.exec("CREATE TABLE pp_paper_latest_results(sport,event_id,event_start,result,period)");
 const now=Date.parse("2026-12-23T20:00:00Z"),old="2026-12-19T20:00:00.000Z",start=Date.parse(old);
 const put=db.prepare("INSERT INTO pp_paper_latest_results VALUES(?,?,?,?,?)");
 for(const id of ["later","later","multiple","exact","otherSport","absent","invalid"])
   put.run("hockey_nhl",id,old,null,"Full game");
 put.run("hockey_nhl","later",old,"win","Full game");
 put.run("hockey_nhl","later",old,null,"First period");
 put.run("hockey_nhl","later","2026-12-22T20:00:00.000Z",null,"Full game");
 const final=(eventId,delta,sport="hockey_nhl")=>({sport,eventId,start:start+delta,
   key:JSON.stringify([sport,eventId,start+delta]),observed:now-1,values:[["p","Skater","goals",1]]});
 const result=auditFinalStarts(db,[
   final("later",60000),final("multiple",60000),final("multiple",-120000),
   final("exact",0),final("exact",120000),final("otherSport",60000,"basketball_nba"),
   {...final("invalid",60000),values:[null]}
 ],now);
 assert.deepEqual(result.map(x=>[x.eventId,x.forecasts,x.retainedStarts.map(y=>y.deltaSeconds)]),
   [["later",2,[60]],["multiple",1,[-120,60]]]);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pp_paper_latest_results").get().n,10);
});
