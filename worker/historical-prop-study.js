// Retained publication evidence only, not a live board or a recreated historical slate.
const days=30*86400000;
const validP=p=>Number.isFinite(p)&&p>0&&p<1;
const captured=(r,now)=>!!(r.league&&r.sport&&r.eventId&&r.player&&r.market&&
  Number.isFinite(r.line)&&["MORE","LESS"].includes(r.side)&&Number.isFinite(r.capturedAt)&&
  Date.parse(r.observedAt)<=r.capturedAt&&r.capturedAt<Date.parse(r.eventStart)&&r.capturedAt<=now&&now-r.capturedAt<days);
const graded=(r,now)=>["win","loss"].includes(r.result)&&Number.isFinite(r.actual)&&
  Date.parse(r.eventStart)<r.gradedAt&&r.gradedAt<=now&&
  (r.actual!==r.line)&&((r.actual>r.line)===(r.side==="MORE"))===(r.result==="win");
const key=r=>JSON.stringify([r.sport,String(r.eventId),Date.parse(r.eventStart),r.playerId??r.player,r.market,r.period,r.tier,r.line,r.side]);
const event=r=>JSON.stringify([r.sport,String(r.eventId),Date.parse(r.eventStart)]);
const sort=(a,b)=>a.capturedAt-b.capturedAt||key(a).localeCompare(key(b));
export function historicalCoverage(rows,now) {
  const groups=new Map();
  for(const r of [...rows].filter(r=>captured(r,now)).sort(sort)){
    const g=groups.get(r.league)??{league:r.league,firstObserved:r.observedAt,lastObserved:r.observedAt,rows:new Map()};
    if(Date.parse(r.observedAt)<Date.parse(g.firstObserved))g.firstObserved=r.observedAt;
    if(Date.parse(r.observedAt)>Date.parse(g.lastObserved))g.lastObserved=r.observedAt;
    const id=key(r),prev=g.rows.get(id);
    if(!prev||!graded(prev,now)&&graded(r,now))g.rows.set(id,r);
    groups.set(r.league,g);
  }
  return [...groups.values()].map(({rows,...g})=>{
    const values=[...rows.values()];
    return {...g,exactSides:values.length,events:new Set(values.map(event)).size,
      settled:values.filter(r=>graded(r,now)).length,priced:values.filter(r=>validP(r.consensus)).length,
      markets:[...new Set(values.map(r=>r.market))].sort()};
  }).sort((a,b)=>a.league.localeCompare(b.league));
}
// Fixed, versioned shadow study. Each market/side group keeps the first
// recorded qualifying forecast per event even if its result is missing.
// Earlier settled independent events supply a shrunk residual correction;
// a separate 50% no-information baseline checks whether either beats chance.
export function walkForwardResearch(rows,now) {
  const groups=new Map();
  for(const r of [...rows].filter(r=>captured(r,now)&&r.playerId&&r.modelVersion&&
      r.kind&&r.period==="Full game"&&r.tier==="standard"&&r.line%1===.5&&validP(r.consensus)).sort(sort)){
    const k=JSON.stringify([r.sport,r.league,r.market,r.side,r.kind,r.modelVersion]);
    const g=groups.get(k)??new Map();
    if(!g.has(event(r)))g.set(event(r),r);
    groups.set(k,g);
  }
  const out=[];
  for(const g of groups.values()){
    const sample=[...g.values()],first=sample[0],finals=sample.filter(r=>graded(r,now));
    const ready=[...finals].sort((a,b)=>a.gradedAt-b.gradedAt);
    let prior=0,residual=0,n=0,market=0,trial=0,chance=0,marketLog=0,trialLog=0;
    const loss=(p,y)=>-Math.log(y?p:1-p);
    for(const r of sample){
      while(prior<ready.length&&ready[prior].gradedAt<r.capturedAt){
        const p=ready[prior++];residual+=Number(p.result==="win")-p.consensus;
      }
      if(prior<10||!graded(r,now))continue;
      const p=r.consensus,y=Number(r.result==="win"),delta=Math.max(-.05,Math.min(.05,residual/(prior+50)));
      const q=Math.max(.01,Math.min(.99,p+delta));
      n++;market+=(p-y)**2;trial+=(q-y)**2;chance+=.25;
      marketLog+=loss(p,y);trialLog+=loss(q,y);
    }
    out.push({league:first.league,market:first.market,side:first.side,kind:first.kind,modelVersion:first.modelVersion,
      version:"walk-forward-residual-v1",recorded:sample.length,settled:finals.length,n,
      marketBrier:n?market/n:null,trialBrier:n?trial/n:null,chanceBrier:n?chance/n:null,
      marketLogLoss:n?marketLog/n:null,trialLogLoss:n?trialLog/n:null,
      status:n<50?"collecting":trial<market&&trial<chance&&trialLog<marketLog?"candidate_for_review":"baseline_preferred"});
  }
  return out.sort((a,b)=>b.recorded-a.recorded||a.league.localeCompare(b.league)).slice(0,100);
}
