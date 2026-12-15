import {parseRoster,compareWinners,portfolioAudit,replayHistory} from "./fanduel-portfolio.js";
import {finalizedField} from "./fanduel-contest-metrics.js";
import {leaderboardRosterKey,matchFanDuelExportReview,readFanDuelExportHistory} from "./fanduel-entry-export.js";
import {parseCSV} from "./fanduel-optimizer.js";

const STORAGE_KEY = "lppe.fanduel.contest-results.v1";
const MAX_HISTORY = 100;
const currency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const percent = new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
const money = value => {
  const text=String(value ?? "").trim();
  if (!text || text.toLowerCase()==="null") return null;
  const number=Number(text.replace(/[$,]/g,""));
  return Number.isFinite(number) ? number : null;
};
const normalizeHandle = value => String(value ?? "").trim().replace(/\s*\(\d+\/\d+\)\s*$/,"").trim().toLowerCase();

function readHistory() {
  try {
    const value=JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value.filter(row=>row && typeof row.key==="string") : [];
  } catch {
    return [];
  }
}

function summarizeProjectionReview(rows) {
  if (!rows.length) return null;
  const players=new Map();
  const lineups=new Set();
  for (const row of rows) {
    if (row.lineup) lineups.add(String(row.lineup));
    const id=String(row["playerid"] ?? row["player id"] ?? "").trim();
    if (!id) continue;
    players.set(id,{
      source:String(row["projectionsource"] ?? row["projection source"] ?? "").trim() || "Unknown source",
      timestamp:String(row["projectionupdatedatutc"] ?? row["projection updated at (utc)"] ?? "").trim()
    });
  }
  const sourceCounts={};
  let timestampedPlayers=0;
  const timestamps=[];
  for (const player of players.values()) {
    sourceCounts[player.source]=(sourceCounts[player.source] || 0)+1;
    const time=Date.parse(player.timestamp);
    if (Number.isFinite(time)) { timestampedPlayers++; timestamps.push(time); }
  }
  return {
    reviewFilePlayers:players.size,
    reviewLineups:lineups.size,
    sourceCounts,
    timestampedPlayers,
    missingTimestampPlayers:Math.max(0,players.size-timestampedPlayers),
    oldestUpdate:timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : null,
    newestUpdate:timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null
  };
}

export function makeRecord(rows, reviewRows, username, leaderboardFile, reviewFile, savedExports=[], previousRecords=[]) {
  const entries=rows.filter(row=>String(row.entryid ?? "").trim());
  const own=entries.filter(row=>normalizeHandle(row.entryname)===username.toLowerCase());
  if (!own.length) throw new Error("No leaderboard entries matched the FanDuel username.");
  const ids=own.map(row=>String(row.entryid).trim()).sort();
  if (new Set(ids).size!==ids.length) throw new Error("The leaderboard repeats one of your entry IDs.");
  const contestName=String(rows.find(row=>row.contestinfo==="Contest Name")?.contestvalue || leaderboardFile.name).trim();
  const identity=/^(?:leaderboard_)?(\d+)-(\d+)(?:\s+\(\d+\))?\.csv$/i.exec(leaderboardFile.name);
  const metadata=Object.fromEntries(rows.filter(row=>row.contestinfo).map(row=>[row.contestinfo,row.contestvalue]));
  const feeRows=rows.filter(row=>row.contestinfo==="Entry Fee").map(row=>money(row.contestvalue)).filter(Number.isFinite);
  const fee=feeRows.length && feeRows.every(value=>value===feeRows[0]) ? feeRows[0] : null;
  const entryResults=own.map(row=>({
    entryId:String(row.entryid).trim(),
    entryName:String(row.entryname ?? "").trim(),
    rank:/^\d+$/.test(String(row.rank ?? "").trim()) ? Number(row.rank) : null,
    points:money(row.points),
    lineup:parseRoster(row.lineup),payout:money(row.won)
  }));
  const settled=entryResults.every(row=>Number.isFinite(row.points) && Number.isFinite(row.payout));
  const gross=entryResults.every(row=>Number.isFinite(row.payout)) ?
    entryResults.reduce((sum,row)=>sum+row.payout,0) : null;
  const entryFees=fee!==null ? fee*own.length : null;
  const net=settled && entryFees!==null && gross!==null ? gross-entryFees : null;
  const review=summarizeProjectionReview(reviewRows);
  const audit=matchFanDuelExportReview(savedExports,leaderboardFile.name,rows,{gradeFor:normalizeHandle(username)});
  const grades=(audit?.entries ?? []).filter(entry=>Number.isFinite(entry.gradedProjection))
    .map(({entryId,gradedProjection,actualPoints,rosterKey})=>({entryId,projectedPoints:gradedProjection,actualPoints,rosterKey}));
  // An identical reimport can retain its evidence when the original device
  // export has aged out. A new or conflicting export takes precedence.
  const previous=!audit && identity && metadata["Start Time"] && previousRecords.find(item=>
    item.contestId===identity[2] && item.slateId===identity[1] &&
    normalizeHandle(item.username)===normalizeHandle(username) && item.startsAt===metadata["Start Time"]);
  const savedGrades=previous?.exportProjectionAccuracy?.entries;
  if (Array.isArray(savedGrades) && finalizedField(rows)) {
    const ownById=new Map(own.map(row=>[String(row.entryid).trim(),row]));
    for (const grade of savedGrades) {
      const row=ownById.get(grade?.entryId);
      if (!row || !grade.rosterKey || grade.rosterKey!==leaderboardRosterKey(row.lineup) ||
          money(row.points)!==grade.actualPoints || !Number.isFinite(grade.projectedPoints)) continue;
      grades.push(grade);
      ownById.delete(grade.entryId);
    }
  }
  const exportProjectionAccuracy=grades.length ? {
    entries:grades,
    meanAbsoluteError:grades.reduce((sum,entry)=>sum+Math.abs(entry.projectedPoints-entry.actualPoints),0)/grades.length
  } : null;
  const key=[contestName.toLowerCase(),username.toLowerCase(),ids.join(",")].join("|");
  const seatRow=rows.find(row=>row.contestinfo==="Seats Filled");
  const fieldSize=money(seatRow?.contestvalue);
  const rankValues=entryResults.map(row=>row.rank).filter(Number.isFinite);
  return {
    winnerComparison:compareWinners(rows,username),key,contestName,username,contestId:identity?.[2] || null,slateId:identity?.[1] || null,
    sport:metadata.Sport || /\b(NBA|WNBA|NFL|CFB|CBB|MLB|NHL|PGA|NASCAR|MMA|UFC|MLS|EPL)\b/i.exec(contestName)?.[1]?.toUpperCase() || null,
    slate:metadata.Slate || null,startsAt:metadata["Start Time"] || null,leaderboardFile:leaderboardFile.name,reviewFile:reviewFile?.name || null,
    importedAt:new Date().toISOString(),entryIds:ids,entries:entryResults,
    fieldSize:fieldSize ?? entries.length,userEntries:own.length,entryFee:fee,entryFeeSource:fee===null ? null : "FanDuel leaderboard metadata",
    totalEntryFees:entryFees,grossWinnings:gross,net,roi:net!==null && entryFees>0 ? net/entryFees : null,
    cashRate:entryResults.length ? entryResults.filter(row=>row.payout>0).length/entryResults.length : null,
    bestRank:rankValues.length ? Math.min(...rankValues) : null,settled,projectionReview:review,exportProjectionAccuracy
  };
}

function mergeRecord(history, record) {
  const matches=history.filter(row=>row.key===record.key ||
    (record.contestId && row.contestId===record.contestId &&
      normalizeHandle(row.username)===normalizeHandle(record.username)));
  const previous=matches[0];
  if (previous) {
    for (const field of ["contestId","slateId","sport","slate","startsAt"]) {
      record[field] ??= previous[field];
    }
    if (!record.projectionReview) {
      record.projectionReview=previous.projectionReview;
      record.reviewFile=previous.reviewFile;
    }
    const priorEntries=new Map(previous.entries.map(entry=>[entry.entryId,entry]));
    record.entries=record.entries.map(entry=>({
      ...entry,lineup:entry.lineup ?? priorEntries.get(entry.entryId)?.lineup ?? null
    }));
  }
  return [record,...history.filter(row=>!matches.includes(row))];
}

function saveRecord(record) {
  localStorage.setItem(STORAGE_KEY,JSON.stringify(mergeRecord(readHistory(),record).slice(0,MAX_HISTORY)));
}

async function saveLeaderboard(file, reviewFile, username) {
  const rows=parseCSV(await file.text());
  const reviewRows=reviewFile ? parseCSV(await reviewFile.text()) : [];
  let savedExports=[];
  try { savedExports=readFanDuelExportHistory(localStorage); } catch {}
  const record=makeRecord(rows,reviewRows,username,file,reviewFile,savedExports,readHistory());
  saveRecord(record);
  return record;
}

function renderHistory(container, exportButton, status) {
  const history=readHistory();
  container.replaceChildren();
  const settled=history.filter(row=>row.settled && Number.isFinite(row.totalEntryFees) && row.totalEntryFees>=0 &&
    Number.isFinite(row.grossWinnings));
  if (!history.length) {
    container.textContent="No contest results saved yet. Review a finalized leaderboard to start the history.";
    exportButton.disabled=true;
    return;
  }
  exportButton.disabled=false;
  const fees=settled.reduce((sum,row)=>sum+row.totalEntryFees,0);
  const winnings=settled.reduce((sum,row)=>sum+row.grossWinnings,0);
  const totals=document.createElement("p");
  totals.textContent=settled.length+" of "+history.length+" contests with verified fees and payouts"+
    (settled.length ? " · "+currency.format(fees)+" fees · "+currency.format(winnings)+" prizes · "+
      currency.format(winnings-fees)+" net" : "")+
    (fees>0 ? " · "+percent.format((winnings-fees)/fees)+" ROI" : "");
  container.append(totals);
  const replay=replayHistory(history);
  if (replay.length) {
    const note=document.createElement("p");
    const sum=key=>replay.reduce((n,r)=>n+r[key],0);
    note.textContent="NBA historical check · "+replay.length+" contests · "+sum("repeated")+" repeated entries out of "+sum("entries")+
      " ("+currency.format(sum("repeatedFees"))+" fees, "+currency.format(sum("repeatedPrizes"))+" prizes). "+
      replay.filter(r=>r.aboveCap.length).length+" contests exceeded 60% exposure before lock exemptions. No replacement scores assumed.";
    container.append(note);
  }
  for (const row of history) {
    const c=row.winnerComparison;
    if (!Array.isArray(c?.winnerOnly) || !Array.isArray(c.bestOnly) || !Array.isArray(c.leaders)) continue;
    const detail=document.createElement("details"),label=document.createElement("summary");
    label.textContent=row.contestName+" · "+row.startsAt+" · first place vs your best";
    detail.append(label);
    const audit=row.sport==="NBA" && portfolioAudit(row.entries);
    for (const text of [
      (c.winners>1?"One of "+c.winners+" tied winners":"Winner")+" "+c.score+" vs "+c.best+" FPTS. Only on winning roster: "+(c.winnerOnly.join(", ")||"none")+
      ". Only on your best: "+(c.bestOnly.join(", ")||"none")+".",
      audit && audit.distinct+" distinct lineups. Highest exposure: "+audit.peak.name+" "+audit.peak.uses+"/"+row.entries.length+".",
      "Most common at ranks 1–20 including ties vs your entries: "+c.leaders.map(p=>p.name+" "+p.count+"/"+c.topSize+" vs "+p.ours+"/"+c.ownSize).join(" · ")
    ].filter(Boolean)) {
      const line=document.createElement("p");line.textContent=text;detail.append(line);
    }
    container.append(detail);
  }
  const table=document.createElement("table");
  const header=table.createTHead().insertRow();
  for (const label of ["Contest","Slate and start","Entries","Best rank","Fees","Prizes","Net","ROI","Projection source and time","Pre-lock projection error"]) {
    const cell=document.createElement("th");cell.scope="col";cell.textContent=label;header.append(cell);
  }
  const body=table.createTBody();
  for (const row of [...history].sort((a,b)=>String(b.importedAt).localeCompare(String(a.importedAt)))) {
    const tr=body.insertRow();
    const projection=row.projectionReview;
    const sourceText=projection ?
      Object.entries(projection.sourceCounts).map(([name,count])=>name+" ("+count+")").join(", ")+
        " · "+projection.timestampedPlayers+"/"+projection.reviewFilePlayers+" dated" :
      "Review CSV not attached";
    const values=[
      row.contestName+(row.settled ? "" : " · results pending"),
      [row.sport,row.slate,row.startsAt].filter(Boolean).join(" · ") || "—",
      String(row.userEntries),
      row.bestRank == null ? "—" : String(row.bestRank),
      row.totalEntryFees===null ? "Unknown" : currency.format(row.totalEntryFees),
      row.grossWinnings===null ? "Pending" : currency.format(row.grossWinnings),
      row.net===null ? "Pending" : currency.format(row.net),
      row.roi===null ? "—" : percent.format(row.roi),
      sourceText,
      Array.isArray(row.exportProjectionAccuracy?.entries) && Number.isFinite(row.exportProjectionAccuracy.meanAbsoluteError) ?
        row.exportProjectionAccuracy.meanAbsoluteError.toFixed(2)+" FPTS average error · "+
          row.exportProjectionAccuracy.entries.length+"/"+row.userEntries+" entries" : "No verified matches"
    ];
    for (const value of values) tr.insertCell().textContent=value;
  }
  container.append(table);
  status.textContent="History saved in this browser. Export the JSON to move or back it up. Results do not change projection weights.";
}

export function initializeContestResultsHistory() {
  const form=document.getElementById("fdContestReview");
  const leaderboard=document.getElementById("fdLeaderboard");
  const reviewFileInput=document.getElementById("fdProjectionReview");
  const usernameInput=document.getElementById("fdReviewUser");
  const container=document.getElementById("fdContestHistory");
  const exportButton=document.getElementById("fdContestHistoryExport");
  const status=document.getElementById("fdContestHistoryStatus");
  if (!form || !leaderboard || !usernameInput || !container || !exportButton || !status) return;
  renderHistory(container,exportButton,status);
  form.addEventListener("submit",async () => {
    const file=leaderboard.files[0];
    const username=normalizeHandle(usernameInput.value);
    if (!file || !username) return;
    try {
      if (!username) throw new Error("Enter your exact FanDuel username to save this result.");
      const reviewFile=reviewFileInput?.files[0] || null;
      await saveLeaderboard(file,reviewFile,username);
      renderHistory(container,exportButton,status);
    } catch (error) {
      status.textContent="Contest history was not saved: "+(error?.message || "check the uploaded files.");
    }
  });
  const importForm=document.getElementById("fdContestHistoryImport");
  const importFiles=document.getElementById("fdContestHistoryFiles");
  importForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    const files=[...(importFiles?.files || [])];
    const username=normalizeHandle(usernameInput.value);
    if (!files.length) { status.textContent="Choose at least one leaderboard CSV.";return; }
    if (!username) { status.textContent="Enter your exact FanDuel username above before importing results.";return; }
    let saved=0;
    const failures=[];
    for (const file of files) {
      try { await saveLeaderboard(file,null,username);saved++; }
      catch (error) { failures.push(file.name+": "+(error?.message || "could not read file")); }
    }
    renderHistory(container,exportButton,status);
    status.textContent="Imported "+saved+" leaderboard"+(saved===1?"":"s")+
      (failures.length ? "; skipped "+failures.length+": "+failures.join(" · ") : "")+
      " · records remain in this browser until exported.";
  });
  const restoreForm=document.getElementById("fdContestHistoryRestore");
  const archiveInput=document.getElementById("fdContestHistoryArchive");
  restoreForm?.addEventListener("submit",async event=>{
    event.preventDefault();
    try {
      const archive=JSON.parse(await archiveInput.files[0].text());
      if (archive?.format!=="lppe-fanduel-contest-history" || archive.version!==1 || !Array.isArray(archive.records)) {
        throw new Error("Choose an LPPE contest history JSON export.");
      }
      const valid=archive.records.filter(row=>row && typeof row.key==="string" &&
        typeof row.contestName==="string" && typeof row.username==="string" &&
        Number.isInteger(row.userEntries) && Array.isArray(row.entryIds) && Array.isArray(row.entries));
      if (!valid.length) throw new Error("The history file contains no valid contest records.");
      const history=valid.reduce(mergeRecord,readHistory())
        .sort((a,b)=>String(b.importedAt).localeCompare(String(a.importedAt))).slice(0,MAX_HISTORY);
      localStorage.setItem(STORAGE_KEY,JSON.stringify(history));
      renderHistory(container,exportButton,status);
      status.textContent="Restored "+valid.length+" contest record"+(valid.length===1?"":"s")+" into this browser.";
    } catch (error) {
      status.textContent="History was not restored: "+(error?.message || "check the JSON file.");
    }
  });
  exportButton.addEventListener("click",() => {
    const blob=new Blob([JSON.stringify({format:"lppe-fanduel-contest-history",version:1,records:readHistory()},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob);
    const link=document.createElement("a");
    link.href=url;link.download="lppe-fanduel-contest-history.json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
}
