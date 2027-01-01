import test from "node:test";
import assert from "node:assert/strict";
import {target,diagnose,comparisons,relationships,workload,gameProfile,environment,openingLines,lastLines,compareModels,rosterReports} from "./board-review.js";
import {confirmed} from "./sport-checks.js";
import {fieldSignals,replaySubsets} from "../fanduel-optimizer.js";
import {PrizePicksRefresh} from "./lppe-api.js";
import {enrich} from "./history-cache.js";
import {publishPicks} from "./prop-research-feed.js";
const now=Date.parse("2026-12-12T19:45Z"),iso=m=>new Date(now+m*60000).toISOString();
const row={eventId:1,sport:"hockey_nhl",league:"NHL",player:"José Test",playerId:"nhl:1",eventStart:iso(28),observedAt:iso(-1),tier:"standard",market:"Shots on goal",period:"Full game",side:"MORE",line:2.5,books:2,reference:.62,quoteExpiry:now+500000,blockers:["availability_unverified"],rosterIssue:"game_not_listed"};
test("diagnostics show lineup issue and retain no internal scores, stale data or expired offers",()=>{
  const feed={status:"current",offers:[row,{...row,observedAt:iso(-30)},{...row,eventStart:iso(0)}]};
  const result=diagnose(feed,"Jose",now);
  assert.equal(result.length,1);
  assert.deepEqual(result[0].reasons,["availability_unverified","game_not_listed"]);
  assert.equal(result[0].reference,undefined);
  assert.deepEqual(diagnose({...feed,status:"stale"},"Jose",now),[]);
  assert.equal(publishPicks(feed,now).research[0].watch,true);
});
test("one reserved late review, no paid endpoints, no duplicate, no new timestamps for other sports",async t=>{
  assert.equal(target([row],now),row.sport);
  const reset=Date.parse("2026-12-12T23:45Z");
  assert.equal(target([{...row,eventStart:new Date(reset+1800000).toISOString()}],reset),undefined);
  assert.equal(target([{...row,eventStart:iso(5)}],now),undefined);
  t.mock.method(Date,"now",()=>now+900000);
  const storage=new Map([["researchSlot",now],["closeReview",{slot:now+900000,sport:row.sport}]]);
  storage.put=storage.set;
  const db=new Map([["free-board/v1",{slot:now,offers:[{...row,sport:"basketball_nba",league:"NBA"},row],reports:{nba:"current"}}]]);
  const kv={get:async k=>db.get(k),put:async(k,v)=>db.set(k,JSON.parse(v))};
  const calls=[];
  t.mock.method(globalThis,"fetch",async url=>{
    calls.push(url);
    if(String(url).includes("/lineups")) return Response.json({games:[]});
    return Response.json([{sport_key:row.sport,id:1,commence_time:iso(28),bookmakers:[{key:"prizepicks",markets:[{
      key:"player_shots_on_goal",last_update:iso(14),outcomes:[{name:"Over",description:row.player,point:3.5,dfs_odds_type:"standard"}]}]}]}]);
  });
  const coord=new PrizePicksRefresh({storage},{PRIZEPICKS_BOARD:kv,PROPLINE_API_KEY:"fixture"});
  for(let i=0;i<2;i++) await coord.fetch(new Request("https://internal/close-review",{method:"POST",body:String(now+900000)}));
  assert.equal(calls.length,2);
  assert.ok(calls.every(u=>String(u).startsWith("https://api.prop-line.com/v1/sports/hockey_nhl/")));
  const fresh=db.get("free-board/v1");
  assert.equal(fresh.offers.find(o=>o.league==="NBA").observedAt,row.observedAt);
  assert.equal(fresh.offers.find(o=>o.league==="NHL").line,3.5);
});
test("free history requests rotate among sports under a reserved limit",async()=>{
  const candidates=["a","a","b","c","d"].map((sport,i)=>({sport,line:{...row,player:"P"+i},price:{score:.61,until:now+60000,spread:.02},availability:{},offer:{books:2}}));
  const got=[];
  for(let i=0;i<4;i++) {
    const at=now+i*1800000;
    for(const c of candidates){c.price.until=at+60000;c.line.eventStart=iso(180);}
    await enrich(candidates,{get:async()=>[],put:async()=>{}},async p=>{got.push(p[0]);},at,1);
  }
  assert.equal(new Set(got).size,4);
});
test("explicit event roster and official college IDs only, unknown is never active",()=>{
  const entry={athlete:{id:1,displayName:"José Test"},status:"Active",lastUpdated:iso(-1)};
  const s={header:{id:1,competitions:[{status:{type:{state:"pre"}}}]},rosters:[{team:{abbreviation:"NY"},roster:[entry]}]};
  const read=()=>rosterReports(s,{id:1,date:iso(28)},now);
  assert.equal(read().length,1);
  assert.equal(read()[0].eventId,"1");
  entry.status="Expected";assert.equal(read().length,0);
  entry.status="Active";entry.lastUpdated=iso(-31);assert.equal(read().length,0);
  const record={conference:true,athlete:row.player,athleteId:"1",eventId:"1",statusCategory:"active",status:"Active",team:"NY",sourceUpdatedAt:iso(-1)};
  const check=()=>confirmed({...row,league:"CFB",playerId:"espn:1"},null,{records:[record],status:"ok",observedAt:iso(-1)},now);
  assert.ok(check().until>now);
  record.conference=false;assert.equal(check().until,undefined);
});
test("line comparison rejects alternate ladders, conflicts and different events",()=>{
  const pair=(bookmakerKey,line)=>["MORE","LESS"].map(side=>({...row,side,bookmakerKey,line,updatedAt:iso(-2)}));
  const quotes=[...pair("a",3.5),...pair("b",3.5)];
  assert.equal(comparisons(quotes,now)(row).gap,1);
  assert.equal(comparisons([...quotes,...pair("a",2.5)],now)(row),undefined);
  assert.equal(comparisons(quotes,now)({...row,eventId:2}),undefined);
  assert.equal(comparisons(quotes,now)({...row,playerId:"other"}),undefined);
  assert.match(relationships([row,{...row,side:"LESS"}])[0][0],/Conflicting/);
});
test("workload and pace use completed regulation samples only",()=>{
  const stats={"fieldGoalsMade-fieldGoalsAttempted":"40-90","freeThrowsMade-freeThrowsAttempted":"15-20",offensiveRebounds:"10",turnovers:"12"};
  const team={statistics:Object.entries(stats).map(([name,displayValue])=>({name,displayValue}))};
  const game={status:{type:{completed:true},period:4},date:iso(-3000),competitions:[{competitors:["A","B"].map((abbreviation,i)=>({team:{abbreviation},score:100+20*i}))}]};
  const get=()=>gameProfile({boxscore:{teams:[team,team]}},game,String);
  const rows=get();
  assert.equal(environment([...rows,...rows,...rows],"A",now).large,3);
  game.status.period=5;assert.deepEqual(get(),[]);
  assert.deepEqual(workload(Array(4).fill({minutes:30,values:[12]}),[0]),{minutes:30,forecast:12});
});
test("opening, late observation and matched forecast errors stay distinct",()=>{
  const o={...row,result:"pending",observedAt:iso(-2)};
  openingLines([o],[{...row,observedAt:iso(-100),line:1.5}]);
  lastLines([o],[{...row,line:3.5}],now);
  assert.equal(o.opening.line,1.5);
  assert.equal(o.lastLine,3.5);
  const models=compareModels([{...o,result:"win",actual:4,base:3,adjusted:4,minutesForecast:2}],now+1800000);
  assert.equal(models.better,1);
  assert.equal(models.paired[0].minutesForecast,2);
  assert.equal(models.paired[0].adjusted,0);
});
test("DFS preview and replay skip partial fields and post-lock builds",()=>{
  const a=Array.from({length:9},(_,i)=>({id:"1-"+i,points:10,ownership:.3}));
  const b=a.map((p,i)=>({...p,id:"1-"+(i+10),points:5,ownership:.1}));
  const snapshot={lineups:[a,b],requested:2,capturedAt:iso(-1),lockAt:iso(0)};
  const rows=[{contestinfo:"Seats Filled",contestvalue:"1"},{entryid:"one",rank:"1",points:"50"},...[...a,...b].map(p=>({player:"P ("+p.id+")",fpts:p.points===10?"1":"9"}))];
  const results=replaySubsets(snapshot,rows);
  assert.deepEqual(results.map(r=>r.bestRank),[2,2,1]);
  assert.deepEqual(replaySubsets(snapshot,rows.slice(0,-1)),[]);
  assert.deepEqual(replaySubsets({...snapshot,capturedAt:iso(1)},rows),[]);
  const line={picks:a.map(player=>({player})),tournament:{duplicates:1}};
  const signal=fieldSignals(line,a.map(p=>({id:p.id,estimate:.2,input:.4})),50);
  assert.equal(signal.rate,.02);assert.ok(Math.abs(signal.average-.3)<.0001);
});

test("unavailable optional review metadata leaves only independently reserved coverage",async t=>{
 const slot=now+900000;
 t.mock.method(Date,"now",()=>slot);
 for(const failure of ["read","write"]){
   const storage=new Map([["researchSlot",now],["freeBoardPublishedSlot",now],["closeReview",{slot,sport:row.sport}]]);
   storage.get=k=>{
     if(k==="closeReview"&&failure==="read")throw Error("unavailable");
     return Map.prototype.get.call(storage,k);
   };
   storage.put=(k,v)=>{
     if(k==="closeReview"&&failure==="write")throw Error("unavailable");
     storage.set(k,v);
   };
   storage.transaction=fn=>fn(storage);
   const coord=new PrizePicksRefresh({storage},{PROPLINE_API_KEY:"fixture"});
   const calls=[];
   coord.refreshFreeBoard=async(env,at,context,db,focus)=>calls.push(focus);
   for(let i=0;i<2;i++)await coord.fetch(new Request("https://internal/close-review",{method:"POST",body:String(slot)}));
   assert.deepEqual(calls,["coverage"]);
   assert.equal(storage.get("coverageReads").count,1);
 }
});

test("a failed late review or recovery does not cancel the independently reserved coverage scan",async t=>{
  const slot=now+900000;
  t.mock.method(Date,"now",()=>slot);
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
  for(const failedFocus of [row.sport,null]){
    const storage=new Map([["researchSlot",now]]);
    if(failedFocus){
      storage.set("freeBoardPublishedSlot",now);
      storage.set("closeReview",{slot,sport:failedFocus});
    }
    storage.put=storage.set;
    storage.transaction=fn=>fn(storage);
    const kv={get:async()=>null};
    const coord=new PrizePicksRefresh({storage},{PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv});
    const attempts=[];
    coord.refreshFreeBoard=async(env,at,context,db,focus=null)=>{
      attempts.push({at,focus});
      if(focus===failedFocus)throw Error("fixture publication unavailable");
    };
    for(let i=0;i<2;i++){
      const result=await coord.fetch(new Request("https://internal/close-review",{method:"POST",body:String(slot)}));
      assert.equal(result.status,204);
    }
    assert.deepEqual(attempts,[{at:failedFocus?slot:now,focus:failedFocus},{at:slot,focus:"coverage"}]);
    assert.equal(storage.get("coverageReads").count,1);
    assert.equal(storage.get("boardRecovery")?.count,failedFocus?undefined:1);
  }
});

test("book line gaps cannot use anonymous pairs while a fresh competing same-name ID remains",()=>{
  const pair=(bookmakerKey,playerId,extra={})=>["MORE","LESS"].map(side=>({...row,bookmakerKey,
    playerId,side,line:3.5,updatedAt:iso(-1),...extra}));
  const anonymous=[...pair("a",undefined),...pair("b",undefined)];
  const rival=pair("a","nhl:2",{updatedAt:iso(-2),market:"Goals",line:.5});
  assert.equal(comparisons([...anonymous,...rival],now)(row),undefined);
  const exact=[...pair("a",row.playerId),...pair("b",row.playerId)];
  assert.equal(comparisons([...exact,...rival],now)(row).gap,1);
  assert.equal(comparisons([...exact,...rival],now)({...row,playerId:null}),undefined);
  assert.equal(comparisons([...anonymous,...pair("a","nhl:2",{updatedAt:iso(-30)})],now)(row).gap,1);
});

test("the reserved late review favors a strong exact line with one missing verification check", () => {
  const nextGame = {...row, eventStart:iso(34), sport:"basketball_nba", league:"NBA",
    line:24.5, history:{games:8}, blockers:["availability_unverified"]};
  // The full scan finishes after its nominal scheduler slot.
  const observed = now+60000;
  const priced = {...nextGame, observedAt:iso(1), consensus:{directional:true,n:2,probability:.625,agree:2,spread:0}, reference:.625,
    quotes:["fanduel","draftkings"].map(book=>({book,at:iso(1),over:-200,under:150,more:.625}))};
  const earlier = {...row,eventStart:iso(22),reference:.53};
  assert.equal(target([earlier,priced],now,observed),priced.sport);
  for (const invalid of [
    {...priced,reference:.59,consensus:{...priced.consensus,probability:.59}},
    {...priced,blockers:["availability_unverified","models_disagree"]},
    {...priced,blockers:["availability_unverified","history_unverified"]},
    {...priced,quotes:priced.quotes.slice(0,1)},
    {...priced,quoteExpiry:observed},
    {...priced,line:24}
  ]) assert.equal(target([earlier,invalid],now,observed),earlier.sport);
});
