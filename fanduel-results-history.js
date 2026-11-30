import {parseCSV} from "./fanduel-optimizer.js";

const STORAGE_KEY = "lppe.fanduel.contest-results.v1";
const MAX_HISTORY = 100;
const currency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const percent = new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
const money = value => {
  const text=String(value ?? "").trim();
  if (!text) return null;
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

function makeRecord(rows, reviewRows, username, leaderboardFile, reviewFile) {
  const entries=rows.filter(row=>String(row.entryid ?? "").trim());
  const own=entries.filter(row=>normalizeHandle(row.entryname)===username.toLowerCase());
  if (!own.length) throw new Error("No leaderboard entries matched the FanDuel username.");
  const ids=own.map(row=>String(row.entryid).trim()).sort();
  if (new Set(ids).size!==ids.length) throw new Error("The leaderboard repeats one of your entry IDs.");
  const contestName=String(rows.find(row=>row.contestinfo==="Contest Name")?.contestvalue || leaderboardFile.name).trim();
  const feeRows=rows.filter(row=>row.contestinfo==="Entry Fee").map(row=>money(row.contestvalue)).filter(Number.isFinite);
  const fee=feeRows.length && feeRows.every(value=>value===feeRows[0]) ? feeRows[0] : null;
  const entryResults=own.map(row=>({
    entryId:String(row.entryid).trim(),
    entryName:String(row.entryname ?? "").trim(),
    rank:/^\\d+$/.test(String(row.rank ?? "").trim()) ? Number(row.rank) : null,
    points:money(row.points),
    payout:money(row.won)
  }));
  const settled=entryResults.every(row=>Number.isFinite(row.points) && Number.isFinite(row.payout));
  const gross=entryResults.every(row=>Number.isFinite(row.payout)) ?
    entryResults.reduce((sum,row)=>sum+row.payout,0) : null;
  const entryFees=fee!==null ? fee*own.length : null;
  const net=settled && entryFees!==null && gross!==null ? gross-entryFees : null;
  const review=summarizeProjectionReview(reviewRows);
  const key=[contestName.toLowerCase(),username.toLowerCase(),ids.join(",")].join("|");
  const seatRow=rows.find(row=>row.contestinfo==="Seats Filled");
  const fieldSize=money(seatRow?.contestvalue);
  const rankValues=entryResults.map(row=>row.rank).filter(Number.isFinite);
  return {
    key,contestName,username,leaderboardFile:leaderboardFile.name,reviewFile:reviewFile?.name || null,
    importedAt:new Date().toISOString(),entryIds:ids,entries:entryResults,
    fieldSize:fieldSize ?? entries.length,userEntries:own.length,entryFee:fee,entryFeeSource:fee===null ? null : "FanDuel leaderboard metadata",
    totalEntryFees:entryFees,grossWinnings:gross,net,roi:net!==null && entryFees>0 ? net/entryFees : null,
    cashRate:entryResults.length ? entryResults.filter(row=>row.payout>0).length/entryResults.length : null,
    bestRank:rankValues.length ? Math.min(...rankValues) : null,settled,projectionReview:review
  };
}

function saveRecord(record) {
  const history=readHistory();
  const existing=history.find(item=>item.key===record.key);
  if (!record.projectionReview && existing?.projectionReview) {
    record.projectionReview=existing.projectionReview;
    record.reviewFile=existing.reviewFile;
  }
  localStorage.setItem(STORAGE_KEY,JSON.stringify([record,...history.filter(item=>item.key!==record.key)].slice(0,MAX_HISTORY)));
}

async function saveLeaderboard(file, reviewFile, username) {
  const rows=parseCSV(await file.text());
  const reviewRows=reviewFile ? parseCSV(await reviewFile.text()) : [];
  const record=makeRecord(rows,reviewRows,username,file,reviewFile);
  saveRecord(record);
  return record;
}

function renderHistory(container, exportButton, status) {
  const history=readHistory();
  container.replaceChildren();
  const settled=history.filter(row=>row.settled && Number.isFinite(row.totalEntryFees) && row.totalEntryFees>0 &&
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
  totals.textContent=settled.length+" settled contests · "+currency.format(fees)+" fees · "+
    currency.format(winnings)+" prizes · "+currency.format(winnings-fees)+" net"+
    (fees>0 ? " · "+percent.format((winnings-fees)/fees)+" ROI" : "");
  container.append(totals);
  const table=document.createElement("table");
  const header=table.createTHead().insertRow();
  for (const label of ["Contest","Entries","Fees","Prizes","Net","ROI","Projection source and time"]) {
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
      String(row.userEntries),
      row.totalEntryFees===null ? "Unknown" : currency.format(row.totalEntryFees),
      row.grossWinnings===null ? "Pending" : currency.format(row.grossWinnings),
      row.net===null ? "Pending" : currency.format(row.net),
      row.roi===null ? "—" : percent.format(row.roi),
      sourceText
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
      const merged=new Map(readHistory().map(row=>[row.key,row]));
      for (const row of valid) {
        const existing=merged.get(row.key);
        if (!row.projectionReview && existing?.projectionReview) {
          row.projectionReview=existing.projectionReview;
          row.reviewFile=existing.reviewFile;
        }
        merged.set(row.key,row);
      }
      const history=[...merged.values()].sort((a,b)=>String(b.importedAt).localeCompare(String(a.importedAt))).slice(0,MAX_HISTORY);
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
