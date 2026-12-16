import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {blockedPlayerIds,playerHeld,importPlayers,availabilityHold,availabilityHoldIds,useCurrentNBAProjection,profiles,csvRecords} from "../fanduel-optimizer.js";

import {readFanDuelEntries,fillFanDuelEntries,checkPriorExports,readFanDuelExportHistory,saveFanDuelExport} from "../fanduel-entry-export.js";

for (const status of ["D - ankle","SUSP (league)","Not Active (coach)","not_playing: injury","Unavailable (illness)","Practice Squad"]) {
  assert.equal(availabilityHold(status),true,status);
  const player={id:"1",team:"HOU",name:"Test Runner"};
  assert.deepEqual([...availabilityHoldIds([player],[{leagueKey:"nfl",team:"HOU",athlete:player.name,status}],"NFL")],["1"]);
}
for (const status of ["Active","Available","Probable","Day off pending"]) assert.equal(availabilityHold(status),false,status);

// Exercise the actual click handler with stubbed browser and download functions.
const ui=readFileSync(new URL("../fanduel-ui.js",import.meta.url),"utf8");
const start=ui.indexOf('bulkButton.addEventListener("click"');
const end=ui.indexOf("\n});",start);
assert.ok(start>=0 && end>start);
const handler=ui.slice(start,end+4);
const riskCode=ui.slice(ui.indexOf("function checkedRisk("),ui.indexOf("function updateBulkExport("));
const riskFor=value=>Function("sport","availabilityLabel",riskCode+";return checkedRisk")({value},()=>"Active");
for (const flag of [{active:false},{isActive:false},{rosterStatus:"Practice Squad"},{injuryIndicator:"O"},{injuryStatus:"IR"},{statusCategory:"Out"}]) {
  const held={id:"A",name:"One",team:"HOU",status:"Active",...flag};
  assert.equal(playerHeld(held),true);
  assert.deepEqual([...blockedPlayerIds([{id:"A",status:"Active"},held])],["A"]);
  assert.deepEqual([...availabilityHoldIds([held],[{...flag,leagueKey:"nfl",athlete:"One",team:"HOU"}],"NFL")],["A"]);
}
assert.equal(playerHeld({status:"Active",active:true}),false);
const pool=importPlayers("Id,Name,Position,Salary,Team,FPPG,Active\n1,One,RB,5000,HOU,9,false\n2,Two,RB,5100,HOU,10,true","", "NFL");
assert.deepEqual(pool.players.map(p=>p.selection),["exclude","available"]);
const row={picks:[{player:{name:"One",id:"1",source:"Projection CSV"}}]};
assert.match(riskFor("NBA")([row,row]),/2\/2.*unverified/);
row.picks[0].player.projectionUpdatedAt=new Date(0).toISOString();
assert.throws(()=>riskFor("NBA")([row]),/expired/);
assert.equal(riskFor("NFL")([row]),"");
// Use the real CSV and export-history functions, with only browser and network
// boundaries stubbed. Fresh templates represent a subsequent CSV Edit download.
const contestId="123-456";
const fixture=(sport,filled=[])=>{
  const roster=profiles[sport].roster;
  const header=["Entry ID","Contest ID","Contest Name","Entry Fee",...roster.map(r=>r[0]),"","Instructions"].join(",");
  const entry=(id,ids=[])=>[id,contestId,"Test Contest","1",...roster.map((_,i)=>ids[i]??""),"","Keep these instructions"].join(",");
  const catalog=",".repeat(header.split(",").length-1)+"123-999:Catalog player";
  return readFanDuelEntries([header,entry(100,filled),entry(101),catalog].join("\r\n")+"\r\n",sport);
};
const makeLineup=(sport,age,offset=0,historicalPoints=22)=>({
  picks:profiles[sport].roster.map(([,positions],slot)=>({slot,player:{
    id:"123-"+(offset+slot+1),name:"Test "+slot,positions:[positions[0]],
    source:"Daily Fantasy Fuel",points:25,historicalPoints,
    projectionUpdatedAt:age===null?null:new Date(Date.now()-age).toISOString()
  }}))
});
const memoryStorage=()=>{
  const data=new Map();
  return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};
};
async function run(lineups,bulkTemplate,localStorage=memoryStorage(),lockAt=Date.now()+3600000) {
  let click;
  const downloads=[],noop=()=>{};
  const sport=bulkTemplate.sport;
  const env={checkedRisk:riskFor(sport),bulkButton:{addEventListener:(_,fn)=>click=fn},lineups,checkedLineups:new Set(lineups),
    bulkTemplate,bulkContest:{value:contestId},updateBulkExport:noop,slateLockAt:lockAt,
    fillFanDuelEntries,availabilityLeagueForSport:{NBA:"nba",NFL:"nfl"},
    verifyCurrentAvailability:async()=>{},poolForBuild:()=>lineups.flatMap(l=>l.picks.map(({player})=>useCurrentNBAProjection(player))),
    useCurrentNBAProjection,downloadCSV:(csv,filename)=>downloads.push({csv,filename}),updateExactExportHistory:noop,
    readFanDuelExportHistory,checkPriorExports,saveFanDuelExport,localStorage,
    window:{open:()=>null},removeIneligibleLineups:noop,bulkUpcoming:{},bulkStatus:{}};
  Function(...Object.keys(env),'"use strict";let bulkBusy;'+handler)(...Object.values(env));
  await click();
  return {downloads,message:env.bulkStatus.textContent,history:readFanDuelExportHistory(localStorage)};
}
const assertBlocked=(result,reason)=>{
  assert.equal(result.downloads.length,0,result.message);
  assert.match(result.message,reason);
};
const storage=memoryStorage(), first=makeLineup("NBA",60000), second=makeLineup("NBA",60000,20);
const initial=await run([first],fixture("NBA"),storage);
assert.equal(initial.downloads.length,1,initial.message);
assert.equal(initial.history.length,1);
assert.equal(initial.history[0].status,"exported_not_confirmed");
assert.equal(initial.downloads[0].filename,"UPLOAD-TO-FANDUEL-123-456.csv");
const firstIds=first.picks.map(({player})=>player.id);
const refreshed=fixture("NBA",firstIds);
assertBlocked(await run([first],refreshed,storage),/duplicates an existing roster|already exported/);
const next=await run([second],refreshed,storage);
assert.equal(next.downloads.length,1,next.message);
assert.equal(next.history.length,2);
const [header,...rows]=csvRecords(next.downloads[0].csv);
assert.deepEqual(header,csvRecords(refreshed.source)[0]);
const submitted=rows.filter(r=>r[0]);
assert.deepEqual(submitted.map(r=>r[0]),["100","101"]);
assert.deepEqual(submitted[0].slice(4,13),firstIds);
assert.deepEqual(submitted[1].slice(4,13),second.picks.map(({player})=>player.id));
assert.ok(rows.some(r=>r.includes("123-999:Catalog player")));
assert.deepEqual(rows.map(r=>r.at(-1)).filter(Boolean),csvRecords(refreshed.source).slice(1).map(r=>r.at(-1)).filter(Boolean));
const priorOnly=memoryStorage();
saveFanDuelExport(priorOnly,refreshed,contestId,fillFanDuelEntries(refreshed,contestId,[second]),Date.now(),Infinity);
assertBlocked(await run([second],fixture("NBA"),priorOnly),/already exported/);
for (const age of [7200001,null,-180000]) assertBlocked(await run([makeLineup("NBA",age)],fixture("NBA")),/Projection expired|held out/);
assertBlocked(await run([makeLineup("NBA",7300000,0,null)],fixture("NBA")),/Projection expired|held out/);
assertBlocked(await run([first],fixture("NBA"),memoryStorage(),Date.now()-1),/slate has locked/);
assert.equal((await run([makeLineup("NFL",7300000)],fixture("NFL"))).downloads.length,1);

const refreshSource=ui.slice(ui.indexOf("async function refreshSavedProjections("),ui.indexOf("async function loadPublicPool("));
const refreshWith=fetch=>Function("fetch",refreshSource+";return refreshSavedProjections")(fetch);
const now=Date.now(),signal=new AbortController().signal;
const saved={poolType:"salary feed",label:"Main",date:"2026-12-14",lockAt:now+3600000,projectionCoverage:{updatedAt:new Date(now-8000000).toISOString()}};
const current={...saved,players:Array.from({length:9},(_,i)=>({id:"123-"+i})),listedPlayerCount:9,projectionCoverage:{matched:5,updatedAt:new Date(now-30000).toISOString()}};
const update=data=>refreshWith(async()=>({ok:true,json:async()=>data}))(saved,"123",signal,now);
assert.equal(await update(current),current);
for(const invalid of [{date:"2026-12-13"},{lockAt:now},{listedPlayerCount:10},{players:Array(9).fill({id:"124-1"})},{projectionCoverage:saved.projectionCoverage}])
  assert.equal(await update({...current,...invalid}),saved);
let calls=0;
const unavailable=refreshWith(async()=>{calls++;throw Error("offline")});
assert.equal(await unavailable(current,"123",signal,now),current);
assert.equal(calls,0);
assert.equal(await unavailable(saved,"123",signal,now),saved);
assert.equal(calls,1);

console.log("FanDuel export click recheck passed (offline, real CSV and history helpers).");
