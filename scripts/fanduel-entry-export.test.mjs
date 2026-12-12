import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {readFanDuelEntries,fillFanDuelEntries,selectForEmptyFanDuelEntries,readFanDuelExportHistory,saveFanDuelExport,matchFanDuelExportReview,leaderboardRosterKey} from "../fanduel-entry-export.js";
import {csvRecords,profiles} from "../fanduel-optimizer.js";

const metadata="entry_id,contest_id,contest_name,entry_fee";
const slots={
  NBA:"PG,SG,SF,PF,C,G/F,F/C,UTIL,UTIL",
  NFL:"QB,RB1,RB2,WR1,WR2,WR3,TE,FLEX,D/ST",
  MLB:"P,C/1B,2B,3B,SS,OF,OF,OF,UTIL",
  CFB:"QB,RB,RB,WR/TE,WR,WR,SUPER FLEX"
};
function makeLineup(sport,offset=0,fixture="137134") {
  return {picks:profiles[sport].roster.map(([,positions],slot)=>({
    slot,player:{id:fixture+"-"+(offset+slot+1),positions}
  })).reverse()};
}
function template(sport) {
  return "\ufeff"+metadata+","+slots[sport]+',,"Instructions"\r\n'+
    '101,137134-11,"Contest, Saturday",0.25,"137134-501:Existing"\r\n'+
    '102,137134-11,"Contest, Saturday",0.25\r\n'+
    '103,137134-12,Another contest,0.10\r\n'+
    ',,,,,,,,,,137134-503:Catalog player\r\n';
}

for (const sport of Object.keys(slots)) test("exports checked "+sport+" Classic rosters in FanDuel slot order",()=>{
  const data=readFanDuelEntries(template(sport),sport);
  assert.equal(data.contests.size,2);
  const lineup=makeLineup(sport,100);
  const output=fillFanDuelEntries(data,"137134-11",[lineup]);
  assert.equal(output.replaced,0);
  assert.equal(output.count,1);
  assert.equal(output.filename,"UPLOAD-TO-FANDUEL-137134-11.csv");
  const [header,...rows]=csvRecords(output.csv);
  const submitted=rows.filter(row=>row[0]);
  assert.deepEqual(header.join(","),metadata+","+slots[sport]+",,Instructions");
  assert.equal(submitted.length,1);
  const [row]=submitted;
  assert.deepEqual(row.slice(0,4),["102","137134-11","Contest, Saturday","0.25"]);
  assert.deepEqual(row.slice(4),[...lineup.picks].reverse().map(pick=>pick.player.id));
  assert.equal(rows.at(-1).at(-1),"137134-503:Catalog player");
});

test("preserves template instructions and original lineup while omitting unused entries",()=>{
  const initial=makeLineup("NBA",100).picks.reverse().map(pick=>pick.player.id);
  const header=metadata+","+slots.NBA+',,"Instructions"\n';
  const other=["100","137134-12","Other contest","0",...initial,"",'"Instructions, part 1"'].join(",")+"\n";
  const kept=["101","137134-11","Selected contest","0",...initial].join(",");
  const notes=',,"Instructions with a\nline break"\n';
  const empty=["102","137134-11","Selected contest","0",...Array(9).fill('""')].join(",")+notes;
  const unused="103,137134-11,Selected contest,0\n";
  const catalog=",".repeat(14)+'"137134-200:Catalog player"\n';
  const source=header+other+kept+"\n"+empty+unused+catalog;
  const result=fillFanDuelEntries(readFanDuelEntries(source,"NBA"),"137134-11",[makeLineup("NBA")]);
  const [, ...rows]=csvRecords(result.csv);
  assert.deepEqual(rows.filter(row=>row[0]).map(row=>row[0]),["101","102"]);
  assert.deepEqual(rows[0].slice(4,13),initial);
  assert.deepEqual(rows.map(row=>row[14]).filter(Boolean),csvRecords(source).slice(1).map(row=>row[14]).filter(Boolean));
  assert.ok(result.csv.startsWith(header));
  assert.ok(result.csv.includes(notes));
  assert.ok(result.csv.endsWith(catalog));
});

test("the controlled export rejects a different sport, different slate, or invalid lineup",()=>{
  assert.throws(()=>readFanDuelEntries(template("CFB"),"NFL"),/roster columns/);
  assert.throws(()=>readFanDuelEntries("ID,Name,Position,Salary\n1,Test,QB,7000","CFB"),/entries template/);
  const data=readFanDuelEntries(template("CFB"),"CFB");
  assert.throws(()=>fillFanDuelEntries(data,"137134-11",[makeLineup("CFB",0,"999")]),/this contest's slate/);
  assert.throws(()=>fillFanDuelEntries(data,"137134-11",[{picks:makeLineup("CFB").picks.slice(1)}]),/roster slots/);
  assert.throws(()=>fillFanDuelEntries(data,"137134-12",[makeLineup("CFB"),makeLineup("CFB",10)]),/1 template entries/);
  assert.throws(()=>readFanDuelEntries(template("CFB")+'102,137134-11,"Contest, Saturday",0.25\r\n',"CFB"),/duplicate/);
});

test("prefers empty entries and reports when another checked lineup replaces an existing one",()=>{
  const result=fillFanDuelEntries(readFanDuelEntries(template("NFL"),"NFL"),"137134-11",
    [makeLineup("NFL",10),makeLineup("NFL",50)]);
  assert.equal(result.replaced,1);
  assert.deepEqual(csvRecords(result.csv).slice(1).filter(row=>row[0]).map(row=>row[0]),["101","102"]);
  assert.deepEqual(result.assignments.map(entry=>entry.entryId),["102","101"]);
});

test("quick selection follows build order and fills only empty rows on the exact slate",()=>{
  for (const sport of Object.keys(slots)) {
    const data=readFanDuelEntries(template(sport),sport);
    const wrongSlate=makeLineup(sport,0,"999");
    const first=makeLineup(sport,100);
    const invalid={picks:first.picks.slice(1)};
    const later=makeLineup(sport,200);
    const selected=selectForEmptyFanDuelEntries(data,"137134-11",[wrongSlate,invalid,first,later]);
    assert.deepEqual(selected,[first]);
    assert.equal(fillFanDuelEntries(data,"137134-11",selected).replaced,0);
    assert.equal(selectForEmptyFanDuelEntries(data,"", [first]).length,0);
    assert.equal(selectForEmptyFanDuelEntries(data,"137134-12",[wrongSlate]).length,0);
    data.contests.get("137134-12").entries[0].occupied=true;
    assert.deepEqual(selectForEmptyFanDuelEntries(data,"137134-12",[first]),[]);
  }
});

test("keeps exact checked assignments and input provenance across rebuilds and exports",()=>{
 const templateText=metadata+","+slots.NBA+"\n"+
  ["101,137134-11,A,0.25,137134-501","102,137134-11,A,0.25","103,137134-11,A,0.25",
   "210,137134-12,B,0.25"].join("\n");
 const template=readFanDuelEntries(templateText,"NBA");
 const now=Date.parse("2026-12-07T20:00:00Z"),lock=now+60000;
 const builds=Array.from({length:20},(_,i)=>makeLineup("NBA",i*10));
 const chosen=[builds[1],builds[7],builds[19]];
 const firstPlayer=chosen[0].picks.find(p=>p.slot===0).player;
 Object.assign(firstPlayer,{points:42.25,source:"Custom CSV",projectionUpdatedAt:"2026-12-07T19:45:00Z"});
 chosen[0].picks.find(p=>p.slot===1).player.projectionUpdatedAt="2026-12-07T20:45:00Z";
 const output=fillFanDuelEntries(template,"137134-11",chosen);
 const records=new Map();
 const storage={getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value)};
 assert.deepEqual(readFanDuelExportHistory(storage),[]);
 saveFanDuelExport(storage,template,"137134-11",output,now,lock);
 firstPlayer.points=999;
 const newResult=fillFanDuelEntries(template,"137134-11",[makeLineup("NBA",900)]);
 saveFanDuelExport(storage,template,"137134-11",newResult,now+1000,lock);
 const [latest,initial]=readFanDuelExportHistory(storage);
 assert.equal(latest.entries.length,1);
 assert.equal(initial.entries.length,3);
 assert.equal(initial.status,"exported_not_confirmed");
 assert.equal(initial.contestId,"137134-11");
 assert.equal(initial.lockAt,"2026-12-07T20:01:00.000Z");
 assert.deepEqual(initial.entries.map(x=>x.entryId),["102","103","101"]);
 assert.deepEqual(initial.entries.map(x=>x.replacesOccupied),[false,false,true]);
 const uploaded=new Map(csvRecords(output.csv).slice(1).map(row=>[row[0],row.slice(4)]));
 assert.deepEqual(initial.entries.map(e=>e.slots.map(p=>p.playerId)),initial.entries.map(e=>uploaded.get(e.entryId)));
 assert.equal(initial.entries[0].slots[0].projection,42.25);
 assert.equal(initial.entries[0].slots[0].projectionSource,"Custom CSV");
 assert.equal(initial.entries[0].slots[0].projectionUpdatedAt,"2026-12-07T19:45:00.000Z");
 assert.equal(initial.entries[0].slots[1].projectionUpdatedAt,null);
});
test("real bulk export saves evidence only after guards and Review can retrieve it after lock",async ()=>{
 const ui=await readFile(new URL("../fanduel-ui.js",import.meta.url),"utf8");
 const bulk=ui.slice(ui.indexOf('bulkButton.addEventListener("click"'),ui.indexOf('exportButton.addEventListener("click"'));
 assert.match(bulk,/verifyCurrentAvailability[\s\S]*if \(built!==lineups[\s\S]*removeIneligibleLineups[\s\S]*downloadCSV\(result.csv,result.filename\)[\s\S]*saveFanDuelExport/);
 const review=ui.slice(ui.indexOf("exactExportDownload?.addEventListener"),ui.indexOf("function quickSelection"));
 assert.match(review,/readFanDuelExportHistory\(localStorage\)/);
 assert.doesNotMatch(review,/slateLockAt|fetch\(/);
});

test("automatically matches only exact FanDuel contest, Entry ID and same-player rosters",()=>{
 const data=readFanDuelEntries(template("NBA")+"104,137134-11,\"Contest, Saturday\",0.25\n","NBA");
 const chosen=[makeLineup("NBA",10),makeLineup("NBA",30),makeLineup("NBA",50)];
 for (const {player} of chosen[0].picks) Object.assign(player,{points:20,source:"Manual CSV"});
 const out=fillFanDuelEntries(data,"137134-11",chosen);
 const history=saveFanDuelExport({getItem:()=>null,setItem:()=>{}},data,"137134-11",out,Date.parse("2026-12-07T20:00:00Z"),null);
 const lineup=slots=>slots.map(slot=>`P Name (${slot.playerId})`).join(" ");
 const [first,second,third]=history[0].entries;
 const rows=[
  {entryid:first.entryId,lineup:lineup([...first.slots].reverse())},
  {entryid:second.entryId,lineup:lineup(chosen[0].picks.map(({player})=>({playerId:player.id})))},
  {entryid:third.entryId,lineup:""}
 ];
 const report=matchFanDuelExportReview(history,"leaderboard_137134-11 (1).csv",rows);
 assert.deepEqual([report.matched,report.changed,report.unknown],[1,1,1]);
 assert.equal(report.entries[0].projectedPoints,180);
 assert.equal(matchFanDuelExportReview(history,"leaderboard_137134-12.csv",rows),null);
 assert.equal(matchFanDuelExportReview(history,"renamed.csv",rows),null);
 assert.equal(matchFanDuelExportReview(history,"137134-11.csv",[...rows,rows[0]]).matched,0);
 const alternate=structuredClone(history[0]);
 alternate.entries[0].slots[0].projection=25;
 const ambiguous=matchFanDuelExportReview([alternate,...history],"137134-11.csv",rows);
 assert.equal(ambiguous.matched,1);
 assert.equal(ambiguous.ambiguousProjection,1);
 assert.equal(ambiguous.entries[0].projectedPoints,null);
});
test("Review automatically reads current-device export history on leaderboard import",async ()=>{
 const ui=await readFile(new URL("../fanduel-ui.js",import.meta.url),"utf8");
 assert.match(ui,/const savedExports=readFanDuelExportHistory\(localStorage\);\s+const audit=matchFanDuelExportReview\(savedExports,file.name,rows\)/);
});

test("the export rejects duplicate rosters even when eligible players swap slots", () => {
  const text=metadata+","+slots.NBA+"\n"+
    ["101,137134-11,Fixture,0","102,137134-11,Fixture,0"].join("\n");
  const data=readFanDuelEntries(text,"NBA");
  const first=makeLineup("NBA");
  first.picks.find(pick=>pick.slot===7).player.positions=["PG"];
  const duplicate={picks:first.picks.map(({slot,player})=>({
    slot:slot===0 ? 7 : slot===7 ? 0 : slot,player
  }))};
  const next=makeLineup("NBA",20);

  assert.deepEqual(selectForEmptyFanDuelEntries(data,"137134-11",[first,duplicate,next]),[first,next]);
  assert.throws(()=>fillFanDuelEntries(data,"137134-11",[first,duplicate]),/same players/);
  assert.equal(fillFanDuelEntries(data,"137134-11",[first,next]).count,2);
});

test("checks the full resulting portfolio for duplicates while allowing roster replacements", () => {
  const first=makeLineup("NBA");
  const different=makeLineup("NBA",20);
  const ids=[...first.picks].reverse().map(({player})=>player.id+":Player");
  const header=metadata+","+slots.NBA;
  const occupied=id=>[id,"137134-11","Fixture","0",...ids].join(",");
  const empty="102,137134-11,Fixture,0";
  const data=readFanDuelEntries([header,occupied(101),empty].join("\n"),"NBA");

  assert.deepEqual(selectForEmptyFanDuelEntries(data,"137134-11",[first,different]),[different]);
  assert.throws(()=>fillFanDuelEntries(data,"137134-11",[first]),/duplicates an existing roster/);
  assert.equal(fillFanDuelEntries(data,"137134-11",[first,different]).replaced,1);

  const repeated=readFanDuelEntries([header,occupied(101),empty,occupied(103)].join("\n"),"NBA");
  assert.deepEqual(selectForEmptyFanDuelEntries(repeated,"137134-11",[different]),[]);
  assert.throws(()=>fillFanDuelEntries(repeated,"137134-11",[different]),/duplicate rosters in entries/);
  assert.equal(fillFanDuelEntries(repeated,"137134-11",[different,makeLineup("NBA",40)]).replaced,1);
});

test("contest history grades exact pre-lock exports against finalized personal results", async () => {
  const {makeRecord}=await import("../fanduel-results-history.js");
  const data=readFanDuelEntries(template("NBA"),"NBA");
  const chosen=makeLineup("NBA");
  for (const {player} of chosen.picks) Object.assign(player,{points:20,source:"Manual CSV"});
  const output=fillFanDuelEntries(data,"137134-11",[chosen]);
  const exportedAt=Date.parse("2026-12-07T20:00:00Z");
  const lockAt=Date.parse("2026-12-07T20:01:00Z");
  const [saved]=saveFanDuelExport({getItem:()=>null,setItem:()=>{}},data,"137134-11",output,exportedAt,lockAt);
  const grades=[
    {contestinfo:"Seats Filled",contestvalue:"2"},
    {contestinfo:"Start Time",contestvalue:"2026-12-07 15:01:00 ET"},
    {entryid:output.assignments[0].entryId,entryname:"Example (1/1)",rank:"2",points:"166",won:"$0.00",
      lineup:output.assignments[0].slots.map(slot=>`PG Player (${slot.playerId})`).join(" ")},
    {entryid:"111",entryname:"Other",rank:"1",points:"200",won:"$1.00"}
  ];
  const record=(rows,records,previous)=>makeRecord(rows,[],"example",{name:"leaderboard_137134-11 (1).csv"},null,records,previous);
  const grade=record(grades,[saved]);
  assert.equal(grade.contestId,"11");
  assert.deepEqual(grade.exportProjectionAccuracy,{
    entries:[{entryId:output.assignments[0].entryId,projectedPoints:180,actualPoints:166,rosterKey:leaderboardRosterKey(grades[2].lineup)}],
    meanAbsoluteError:14
  });

  const late={...saved,exportedAt:saved.lockAt};
  const wrongLock={...saved,lockAt:"2026-12-07T20:03:00Z"};
  const future=structuredClone(saved);
  future.entries[0].slots[0].projectionUpdatedAt=saved.lockAt;
  const different=structuredClone(saved);
  different.entries[0].slots[0].projection=42;
  const changed=grades.map(row=>row.entryid===output.assignments[0].entryId ?
    {...row,lineup:row.lineup.replace("137134-1)","137134-999)")} : row);
  const unfinalized=grades.slice(0,-1);
  for (const records of [[late],[wrongLock],[future],[saved,different]]) {
    assert.equal(record(grades,records).exportProjectionAccuracy,null);
  }
  assert.deepEqual(record(grades,[],[grade]).exportProjectionAccuracy,grade.exportProjectionAccuracy);
  assert.equal(record(changed,[],[grade]).exportProjectionAccuracy,null);
  assert.equal(record(changed,[saved]).exportProjectionAccuracy,null);
  assert.equal(record(unfinalized,[saved]).exportProjectionAccuracy,null);
});
