import {contestHandle,easternLockLabel,finalizedField} from "./fanduel-contest-metrics.js";
import {csvRecords, profiles} from "./fanduel-optimizer.js";

const meta = ["entryid","contestid","contestname","entryfee"];
const fullId = /^\d+-\d+$/;
const normalize = value => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g,"");
const escapeCell = value => '"'+String(value).replaceAll('"','""')+'"';

function templateSlot(label,sport) {
  const value=normalize(label);
  if (sport==="NFL" && ["D","DST","DEFENSE"].includes(value)) return "DEF";
  if (sport==="CFB" && ["FLEX","SUPERFLEX","SUPERFLX"].includes(value)) return "SFLEX";
  if (sport==="CFB" && value==="WRTE") return "WR";
  return value.replace(/^(RB|WR|OF|UTIL)[123]$/,"$1");
}

export function readFanDuelEntries(source,sport) {
  if (!Object.hasOwn(profiles,sport)) throw new Error("Choose a supported FanDuel Classic sport.");
  const locations=[];
  const [header,...rows]=csvRecords(source,location=>locations.push(location));
  if (!meta.every((name,index)=>normalize(header?.[index]).toLowerCase()===name)) {
    throw new Error("Choose the FanDuel entries template from Upcoming → CSV Edit.");
  }
  const {roster,name}=profiles[sport];
  const end=meta.length+roster.length;
  if (roster.some(([slot],index)=>templateSlot(header[meta.length+index],sport)!==normalize(slot))) {
    throw new Error("The template roster columns do not match FanDuel "+name+" Classic.");
  }

  const contests=new Map();
  const entryIds=new Set();
  const entries=[];
  for (const [index,row] of rows.entries()) {
    const [entryId,contestId,contestName,fee]=row;
    if (!entryId) continue; // Help and salary-list rows have no entry ID.
    if (!/^\d+$/.test(entryId) || !fullId.test(contestId) || !contestName ||
        !/^\$?\d+(?:\.\d{1,2})?$/.test(fee) || entryIds.has(entryId)) {
      throw new Error("The template contains an invalid or duplicate FanDuel entry.");
    }
    entryIds.add(entryId);
    const contest=contests.get(contestId) ?? {id:contestId,name:contestName,entries:[]};
    if (contestName!==contest.name) throw new Error("The template gives conflicting names for a contest.");
    const cells=row.slice(meta.length,end);
    // FanDuel templates may contain either a bare ID or an ID followed by the player's name.
    const ids=cells.map(cell=>cell.split(":",1)[0].trim());
    const fixture=contestId.split("-")[0];
    const complete=ids.length===roster.length && new Set(ids).size===roster.length &&
      ids.every(id=>fullId.test(id) && id.split("-")[0]===fixture);
    const entry={meta:row.slice(0,meta.length),occupied:cells.some(Boolean),
      rosterKey:complete ? rosterKey(ids) : null,location:locations[index+1]};
    entries.push(entry);
    contest.entries.push(entry);
    contests.set(contestId,contest);
  }
  if (!contests.size) throw new Error("No existing contest entries were found in the template.");
  return {sport,header:header.slice(0,end),contests,source,entries};
}

function exportPlayerIds(lineup,roster,fixture) {
  const picks=[...lineup.picks].sort((a,b)=>a.slot-b.slot);
  if (picks.length!==roster.length || new Set(picks.map(({player})=>player.id)).size!==roster.length ||
      picks.some(({slot,player},i)=>slot!==i || !player.positions.some(position=>roster[i][1].includes(position)))) {
    throw new Error("A selected lineup has invalid roster slots. Rebuild in LPPE.");
  }
  const ids=picks.map(({player})=>player.id);
  if (ids.some(id=>!fullId.test(id) || id.split("-")[0]!==fixture)) {
    throw new Error("Selected lineups need exact FanDuel player IDs from this contest's slate. Load that live slate or its FanDuel player-list CSV.");
  }
  return ids;
}

const rosterKey = ids => [...ids].sort().join("|");

export function selectForEmptyFanDuelEntries(template,contestId,lineups) {
  const contest=template.contests.get(contestId);
  if (!contest) return [];
  const empty=contest.entries.filter(entry=>!entry.occupied).length;
  const {roster}=profiles[template.sport];
  const fixture=contest.id.split("-")[0];
  const selected=[];
  const existing=contest.entries.map(entry=>entry.rosterKey).filter(Boolean);
  const seen=new Set(existing);
  if (seen.size!==existing.length) return [];
  for (const lineup of lineups) {
    if (selected.length>=empty) break;
    try {
      const key=rosterKey(exportPlayerIds(lineup,roster,fixture));
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(lineup);
    } catch {
      // Other builds can remain visible while the selected template changes.
    }
  }
  return selected;
}

export function fillFanDuelEntries(template,contestId,lineups) {
  const contest=template.contests.get(contestId);
  if (!contest) throw new Error("Choose which FanDuel contest to fill.");
  if (!lineups.length) throw new Error("Check at least one LPPE lineup.");
  if (lineups.length>contest.entries.length) {
    throw new Error("This contest has "+contest.entries.length+" template entries. Select fewer lineups.");
  }
  const {roster}=profiles[template.sport];
  const fixture=contest.id.split("-")[0];
  const updates=new Map();
  const assignments=[];
  const targets=[...contest.entries.filter(e=>!e.occupied),...contest.entries.filter(e=>e.occupied)];
  const kept=targets.slice(lineups.length).map(entry=>entry.rosterKey).filter(Boolean);
  const keptKeys=new Set(kept);
  if (keptKeys.size!==kept.length) {
    throw new Error("The FanDuel template has duplicate rosters in entries this export leaves unchanged. Replace more existing entries or update them in FanDuel and download a new template.");
  }
  const seen=new Set();
  for (const [index,lineup] of lineups.entries()) {
    const ids=exportPlayerIds(lineup,roster,fixture);
    const key=rosterKey(ids);
    if (seen.has(key)) throw new Error("Two checked lineups contain the same players. Select one lineup per roster.");
    if (keptKeys.has(key)) throw new Error("A checked lineup duplicates an existing roster this export leaves unchanged. Choose a different lineup or replace the matching roster.");
    seen.add(key);
    const entry=targets[index].meta;
    updates.set(targets[index],ids);
    const players = [...lineup.picks].sort((a,b)=>a.slot-b.slot);
    assignments.push({entryId:entry[0],replacesOccupied:targets[index].occupied,
      slots:players.map(({player},slot)=>({slot,position:template.header[meta.length+slot],playerId:ids[slot],
        projection:Number.isFinite(player.points) ? player.points : null,
        projectionSource:typeof player.source==="string" ? player.source.slice(0,160) : null,
        projectionUpdatedAt:typeof player.projectionUpdatedAt==="string" ? player.projectionUpdatedAt.slice(0,64) : null
      }))});
  }
  return {filename:"UPLOAD-TO-FANDUEL-"+contest.id+".csv",
    csv:fillTemplateRows(template,contest,updates),count:assignments.length,assignments,
    replaced:assignments.filter(entry=>entry.replacesOccupied).length};
}

function fillTemplateRows({source,header,entries},contest,updates) {
  // Keep the template's instructions and player catalog in their original columns.
  // Put submitted entries first so omitted entries cannot leave a gap in the upload.
  const submitted=contest.entries.filter(entry=>updates.has(entry) || entry.rosterKey);
  let output="",cursor=0;
  for (const [index,{location}] of entries.entries()) {
    const entry=submitted[index];
    const ids=updates.get(entry);
    let leftEnd=location.fieldEnds[header.length-1] ?? location.end;
    if (entry===entries[index] && !ids) continue;
    let prefix;
    if (ids) {
      const [id,contestId,name,fee]=entry.meta;
      const safeName=/^[=+@\-\t\r]/.test(name) ? "'"+name : name;
      const trailing=location.fieldEnds.slice(header.length).map((end,index)=>{
        const raw=source.slice(location.fieldEnds[header.length+index-1]+1,end);
        return raw.startsWith('"') ? raw : escapeCell(raw);
      });
      prefix=[...[id,contestId,safeName,fee,...ids].map(escapeCell),...trailing].join(",");
      leftEnd=location.end;
    } else if (entry) {
      const from=entry.location;
      prefix=source.slice(from.start,from.fieldEnds[header.length-1] ?? from.end);
    } else {
      prefix=",".repeat(header.length-1);
    }
    output+=source.slice(cursor,location.start)+prefix;
    cursor=leftEnd;
  }
  return output+source.slice(cursor);
}

const exportHistoryKey = "lppe-fanduel-export-history-v1";
export function readFanDuelExportHistory(storage) {
  const entries=JSON.parse(storage.getItem(exportHistoryKey) ?? "[]");
  if (!Array.isArray(entries)) throw new Error("Saved FanDuel export history is unreadable.");
  return entries;
}

export function saveFanDuelExport(storage,template,contestId,result,now,lockAt) {
  const record={version:1,status:"exported_not_confirmed",sport:template.sport,
    slateId:contestId.split("-")[0],contestId,filename:result.filename,
    exportedAt:new Date(now).toISOString(),
    lockAt:Number.isFinite(lockAt) ? new Date(lockAt).toISOString() : null,
    entries:result.assignments.map(entry=>({...entry,slots:entry.slots.map(slot=>{
      const sourceTime=Date.parse(slot.projectionUpdatedAt);
      return {...slot,projectionUpdatedAt:Number.isFinite(sourceTime) && sourceTime<=now ?
        new Date(sourceTime).toISOString() : null};
    })}))};
  // Keep prior versions for the same contest, not just the latest build or export.
  const history=[record,...readFanDuelExportHistory(storage)].slice(0,25);
  storage.setItem(exportHistoryKey,JSON.stringify(history));
  return history;
}

export function leaderboardRosterKey(lineup) {
  return typeof lineup==="string" ? [...lineup.matchAll(/\((\d+-\d+)\)/g)]
    .map(match=>match[1]).sort().join(",") : "";
}

export function matchFanDuelExportReview(exports,leaderboardFilename,rows,{gradeFor} = {}) {
  const identity=/^(?:leaderboard_)?(\d+)-(\d+)(?:\s+\(\d+\))?\.csv$/i.exec(String(leaderboardFilename));
  if (!identity) return null;
  const [,slateId]=identity;
  const contestId=identity[1]+"-"+identity[2];
  const byId=new Map();
  const starts=rows.filter(row=>row.contestinfo==="Start Time").map(row=>String(row.contestvalue).trim());
  const contestStart=starts[0] && starts.every(start=>start===starts[0]) ? starts[0] : null;
  for (const record of exports) {
    if (record?.version!==1 || record.slateId!==slateId || record.contestId!==contestId ||
        !Object.hasOwn(profiles,record.sport) || !Array.isArray(record.entries)) continue;
    const size=profiles[record.sport].roster.length;
    const exportedAt=Date.parse(record.exportedAt), lockAt=Date.parse(record.lockAt);
    const prelock=Boolean(gradeFor && contestStart && exportedAt<lockAt &&
      easternLockLabel(record.lockAt)===contestStart);
    for (const entry of record.entries) {
      if (!/^\d+$/.test(entry?.entryId ?? "") || !Array.isArray(entry.slots) || entry.slots.length!==size) continue;
      const ids=entry.slots.map(slot=>slot?.playerId ?? "");
      if (new Set(ids).size!==size || ids.some(id=>!fullId.test(id) || id.split("-")[0]!==slateId)) continue;
      const versions=byId.get(entry.entryId) ?? [];
      versions.push({ids:ids.sort().join(","),slots:entry.slots,prelock,exportedAt});
      byId.set(entry.entryId,versions);
    }
  }
  if (!byId.size) return null;
  const finalEntries=gradeFor && contestStart ? finalizedField(rows) : null;
  const finalById=new Map((finalEntries ?? []).filter(row=>contestHandle(row.entryname)===gradeFor)
    .map(row=>[String(row.entryid).trim(),Number(row.points)]));
  const leaderboard=new Map();
  for (const row of rows) {
    const id=String(row.entryid ?? "").trim();
    if (byId.has(id)) leaderboard.set(id,leaderboard.has(id) ? null : row);
  }
  const report={contestId,compared:byId.size,matched:0,changed:0,unknown:0,ambiguousProjection:0,entries:[]};
  for (const [entryId,versions] of byId) {
    const row=leaderboard.get(entryId);
    const key=leaderboardRosterKey(row?.lineup);
    const ids=key ? key.split(",") : [];
    if (!versions.some(version=>version.slots.length===ids.length) || new Set(ids).size!==ids.length ||
        ids.some(id=>id.split("-")[0]!==slateId)) {
      report.unknown++;
      report.entries.push({entryId,status:"roster_unavailable",projectedPoints:null});
      continue;
    }
    const matched=versions.filter(version=>version.ids===key);
    if (!matched.length) {
      report.changed++;
      report.entries.push({entryId,status:"different_players",projectedPoints:null});
      continue;
    }
    report.matched++;
    const distinct=new Set(matched.map(projectionSignature));
    if (distinct.size>1) report.ambiguousProjection++;
    const slots=matched[0].slots;
    const projectedPoints=distinct.size===1 && slots.every(slot=>Number.isFinite(slot.projection)) ?
      slots.reduce((sum,slot)=>sum+slot.projection,0) : null;
    const result={entryId,status:"matched_players",projectedPoints,multipleProjectionVersions:distinct.size>1};
    if (finalById.has(entryId)) {
      const verified=matched.filter(version=>version.prelock && version.slots.every(slot=>
        !slot.projectionUpdatedAt || Date.parse(slot.projectionUpdatedAt)<=version.exportedAt));
      if (verified.length && new Set(verified.map(projectionSignature)).size===1 &&
          verified[0].slots.every(slot=>Number.isFinite(slot.projection))) {
        result.gradedProjection=verified[0].slots.reduce((sum,slot)=>sum+slot.projection,0);
        result.actualPoints=finalById.get(entryId);
        result.rosterKey=key;
      }
    }
    report.entries.push(result);
  }
  return report;
}

function projectionSignature({slots}) {
  return JSON.stringify(slots.map(slot=>[
    slot.playerId,slot.projection,slot.projectionSource,slot.projectionUpdatedAt
  ]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
}

// Exports are evidence of a download, not a confirmation from FanDuel.
// Use the newest assignment per entry. An occupied template supersedes it.
export function checkPriorExports(history,template,contestId,result) {
  const assigned=new Map(result.assignments.map(a=>[a.entryId,rosterKey(a.slots.map(s=>s.playerId))]));
  const keys=new Set(assigned.values());
  const prior=new Map();
  for (const record of history) {
    if (record.contestId!==contestId) continue;
    for (const entry of record.entries) {
      if (!prior.has(entry.entryId)) prior.set(entry.entryId,rosterKey(entry.slots.map(s=>s.playerId)));
    }
  }
  for (const e of template.contests.get(contestId).entries) {
    if (e.rosterKey) prior.set(e.meta[0],e.rosterKey);
  }
  for (const [id,key] of prior) {
    if (!assigned.has(id) && keys.has(key)) {
      throw new Error("A checked roster was already exported for entry "+id+". Choose a different roster or rebuild all entries together using a current CSV Edit template.");
    }
  }
}
