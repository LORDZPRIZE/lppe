// Prospective paper record for the scheduled free-board Top 10, not payouts.
// Never fetch results here. Reuse the existing tracker's final box only.
import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {mappedStat,validPropStat} from "./propline-markets.js";
const validP=p=>Number.isFinite(p)&&p>0&&p<1;
const key=r=>JSON.stringify([r.sport,String(r.eventId),Date.parse(r.eventStart),String(r.playerId),r.market,r.period,r.side,r.line,r.tier]);
export function captureTopTen(state,board,now) {
  const rows=state.topTenRows??=[];
  const seen=new Set(rows.map(key));
  for(const [i,o] of (board.topTen??[]).entries()) {
    // Other tiers, periods, unmapped markets and missing IDs are not
    // comparable to full-game standard half-line grading.
    const p=o.consensus?.probability;
    if(!validP(p)||!o.playerId||!o.player||!o.eventId||!o.league||
      !/^[a-z0-9_]+$/.test(o.sport??"")||!/^[a-z0-9_-]+$/i.test(o.eventId)||
      o.sport==="esports"||!mappedStat(o.sport,o.market)||o.period!=="Full game"||
      o.tier!=="standard"||o.line%1!==.5||!["MORE","LESS"].includes(o.side)||
      !(Date.parse(o.observedAt)<=now&&now<Date.parse(o.eventStart)&&o.quoteExpiry>now)) continue;
    const id=key(o);
    if(seen.has(id)) continue;
    seen.add(id);
    const {sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,tier}=o;
    const trial=o.history?.distributionTrial;
    const trialEstimate=trial?.version==="sport-distribution-v1"&&trial.scope==="retrospective_current_line"&&Number.isFinite(trial.estimate)&&trial.estimate>=0&&trial.estimate<=1?trial.estimate:null;
    rows.push({kind:"top_ten",sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,tier,
      consensus:p,...(trialEstimate!==null?{trialEstimate,trialKind:trial.kind,trialVersion:trial.version}:{}),books:o.consensus.n,verified:o.verified===true,rank:i+1,capturedAt:now,result:"pending"});
  }
}
// Raw hit count includes correlated props. Calibration uses one earliest
// prediction per game per group so a large slate does not inflate its sample.
export function topTenPerformance(rows,now) {
  const sets=new Map();
  for(const r of [...rows].sort((a,b)=>a.capturedAt-b.capturedAt||a.rank-b.rank)) {
    if(!validP(r.consensus)||!Number.isSafeInteger(r.capturedAt)||!(Date.parse(r.observedAt)<=r.capturedAt&&r.capturedAt<Date.parse(r.eventStart))||
      r.capturedAt>now||now-r.capturedAt>=30*86400000) continue;
    const band=Math.floor(r.consensus*10)*10;
    for(const label of ["All Top 10 recorded sides","Sport · "+r.league,"Market · "+r.league+" "+r.market,r.verified?"Verified at capture":"Unverified at capture",
      "Probability · "+band+"–"+(band+10)+"%"]) {
      const g=sets.get(label)??{label,recorded:0,wins:0,losses:0,void:0,pending:0,unresolved:0,push:0,events:new Map(),paired:new Map()};
      g.recorded++;
      const final=["win","loss"].includes(r.result)&&Number.isSafeInteger(r.gradedAt)&&
        validPropStat(r.sport,r.market,r.actual)&&Number.isFinite(r.line)&&r.actual!==r.line&&
        ["MORE","LESS"].includes(r.side)&&r.result===((r.actual>r.line)===(r.side==="MORE")?"win":"loss")&&
        Date.parse(r.eventStart)<r.gradedAt&&r.gradedAt<=now;
      const id=JSON.stringify([r.sport,String(r.eventId)]);
      const hit=Number(r.result==="win");
      // Freeze the first observed side, including unresolved or void first
      // sides; never replace it with a more convenient later graded pick.
      if(!g.events.has(id)) g.events.set(id,final?{p:r.consensus,hit}:null);
      if(!g.paired.has(id)&&r.trialVersion==="sport-distribution-v1"&&Number.isFinite(r.trialEstimate)&&r.trialEstimate>=0&&r.trialEstimate<=1)
        g.paired.set(id,final?{p:r.consensus,q:r.trialEstimate,hit}:null);
      if(final){if(hit) g.wins++;else g.losses++;}
      else if(["void","push","unresolved"].includes(r.result)) g[r.result]++;
      else g.pending++;
      sets.set(label,g);
    }
  }
  return [...sets.values()].map(({events,paired,...g})=>{
    const sample=[...events.values()].filter(Boolean),n=sample.length,wins=sample.reduce((s,r)=>s+r.hit,0);
    const trials=[...paired.values()].filter(Boolean);
    const trialScores=trials.length?{n:trials.length,marketBrier:trials.reduce((s,r)=>s+(r.p-r.hit)**2,0)/trials.length,
      modelBrier:trials.reduce((s,r)=>s+(r.q-r.hit)**2,0)/trials.length}:null;
    return {...g,eventCount:events.size,trialEventCount:paired.size,n,eventWins:wins,trialScores,expected:n?sample.reduce((s,r)=>s+r.p,0)/n:null,
      brier:n?sample.reduce((s,r)=>s+(r.p-r.hit)**2,0)/n:null,interval:n?wilsonInterval(wins,n):null};
  });
}
