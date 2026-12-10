const minute=60000;
const mainLabel=/^(?:FanDuel\s+)?(?:NBA\s+)?Main(?:\s+Slate)?$/i;
export const PAPER_COUNT=20;

export function paperNBAReady({enabled,visible,slate,lockAt,now,busy}) {
  const timeLeft=lockAt-now;
  return Boolean(enabled && visible && !busy && slate?.completeSalaryPool &&
    /^\d+$/.test(slate.id) && mainLabel.test(slate.label) && timeLeft<=30*minute && timeLeft>=3*minute);
}

export function paperNBARetryDue(marker,now) {
  const attemptedAt=Number(marker);
  return !Number.isFinite(attemptedAt) || attemptedAt>now || now-attemptedAt>=5*minute;
}

export function paperNBARecord({data,slate,lockAt,startedAt,finishedAt,fieldSize}) {
  if (!(startedAt<=finishedAt && finishedAt<lockAt) || !data?.simulation) return null;
  const serialize=portfolio=>{
    if (!Array.isArray(portfolio) || portfolio.length!==PAPER_COUNT) return null;
    const rosters=[];
    for (const lineup of portfolio) {
      const picks=lineup?.picks;
      if (!Array.isArray(picks)||picks.length!==9 || new Set(picks.map(p=>p.slot)).size!==9 ||
          picks.some(p=>!Number.isInteger(p.slot) || p.slot<0 || p.slot>8)) return null;
      const roster=[...picks].sort((a,b)=>a.slot-b.slot).map(p=>p.player?.id);
      if (new Set(roster).size!==9 || roster.some(id=>typeof id!=="string" || !/^\d+-\d+$/.test(id))) return null;
      rosters.push(roster.map(id=>({id})));
    }
    return new Set(rosters.map(roster=>roster.map(p=>p.id).sort().join("|"))).size===PAPER_COUNT ? rosters : null;
  };
  const tournament=serialize(data.lineups), baseline=serialize(data.baseline);
  if (!tournament || !baseline) return null;
  const meta={sport:"NBA",slate:slate.name,lockAt:new Date(lockAt).toISOString(),capturedAt:new Date(finishedAt).toISOString(),
    startedAt:new Date(startedAt).toISOString(),requested:PAPER_COUNT,target:"top3",automation:"browser-paper",fieldSize};
  return {automaticTop3:{...meta,lineups:tournament},automaticTop3Baseline:{...meta,lineups:baseline}};
}

export function runPaperWorker(players,fieldSize) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker("/fanduel-worker.js",{type:"module"});
    const finish=(callback,value)=>{clearTimeout(deadline);worker.terminate();callback(value);};
    const deadline=setTimeout(()=>finish(reject,new Error("Paper simulation timed out.")),60000);
    worker.onmessage=({data})=>{
      if (data.phase) return;
      if (data.error) finish(reject,new Error(data.error));
      else finish(resolve,data);
    };
    worker.onerror=()=>finish(reject,new Error("Paper simulation could not be started."));
    worker.postMessage({players,count:PAPER_COUNT,difference:2,sport:"NBA",tournament:true,deep:false,
      options:{target:"top3",fieldSize,exposure:60}});
  });
}
