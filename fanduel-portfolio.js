import {contestHandle,finalizedField} from "./fanduel-contest-metrics.js";

export function parseRoster(value) {
  const picks=String(value||"").split(/,\s*(?=[A-Z/0-9]+ )/).map(part=>{
    const m=/^([A-Z/0-9]+) (.+) \((\d+-\d+)\)$/.exec(part.trim());
    return m && {slot:m[1],name:m[2],playerId:m[3]};
  });
  return picks.every(Boolean) && new Set(picks.map(p=>p.playerId)).size===picks.length ? picks : null;
}

export function portfolioAudit(entries,limit=60) {
  const unique=new Map(),counts=new Map();
  for (const entry of entries) {
    const picks=entry.lineup;
    if (!Array.isArray(picks)||picks.length!==9||picks.some(p=>!p?.playerId) ||
        new Set(picks.map(p=>p.playerId)).size!==9) return null;
    const key=picks.map(p=>p.playerId).sort().join("|");
    if (!unique.has(key)) unique.set(key,entry);
    for (const p of picks) {
      const row=counts.get(p.playerId) || {name:p.name,uses:0};
      row.uses++;
      counts.set(p.playerId,row);
    }
  }
  if (!unique.size) return null;
  const players=[...counts.values()].sort((a,b)=>b.uses-a.uses);
  return {distinct:unique.size,repeated:entries.length-unique.size,peak:players[0],
    aboveCap:entries.length<2?[]:players.filter(p=>100*p.uses>limit*entries.length),
    retainedPayout:[...unique.values()].reduce((s,e)=>s+e.payout,0)};
}

export function compareWinners(rows,username) {
  const field=finalizedField(rows);
  if (!field?.length || !username) return null;
  const own=field.filter(r=>contestHandle(r.entryname)===contestHandle(username));
  const best=parseRoster(own[0]?.lineup);
  const winning=parseRoster(field[0].lineup);
  if (!best || !winning || best.length!==winning.length) return null;
  const others=players=>p=>!players.some(q=>q.playerId===p.playerId);
  const top=field.filter(r=>+r.rank<=20).map(r=>parseRoster(r.lineup));
  if(top.some(p=>p?.length!==best.length)) return null;
  const counts=new Map();
  for(const lineup of top) for(const p of lineup) {
    const row=counts.get(p.playerId)||{name:p.name,count:0,ours:own.filter(r=>r.lineup.includes("("+p.playerId+")")).length};
    row.count++;
    counts.set(p.playerId,row);
  }
  return {score:+field[0].points,best:+own[0].points,winners:field.filter(r=>+r.rank===1).length,
    winnerOnly:winning.filter(others(best)).map(p=>p.name),bestOnly:best.filter(others(winning)).map(p=>p.name),
    topSize:top.length,ownSize:own.length,leaders:[...counts.values()].sort((a,b)=>b.count-a.count).slice(0,5)};
}

export function replayHistory(history) {
  const results=[];
  for(const row of history) {
    if (row.sport!=="NBA" || !row.settled || !Number.isFinite(row.entryFee) ||
        !row.entries?.length || !row.entries.every(e=>Number.isFinite(e.payout))) continue;
    const audit=portfolioAudit(row.entries);
    if (audit) results.push({contestId:row.contestId,...audit,entries:row.entries.length,
      repeatedFees:audit.repeated*row.entryFee,repeatedPrizes:row.grossWinnings-audit.retainedPayout});
  }
  return results;
}
