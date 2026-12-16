// Prospective paper record for the scheduled free-board Top 10, not payouts.
// Never fetch results here. Reuse the existing tracker's final box only.
import {wilsonInterval} from "../fanduel-contest-metrics.js";
const supported={
  basketball:new Set(["Points","Rebounds","Assists","Three-pointers","Points + Rebounds + Assists"]),
  football:new Set(["Passing yards","Rushing yards","Receiving yards","Receptions"]),
  hockey:new Set(["Shots on goal","Points","Assists","Goals","Saves"]),
  baseball:new Set(["Pitcher strikeouts","Hits","Total bases"])
};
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
      !Object.hasOwn(supported,o.sport.split("_")[0])||!supported[o.sport.split("_")[0]].has(o.market)||o.period!=="Full game"||
      o.tier!=="standard"||o.line%1!==.5||!["MORE","LESS"].includes(o.side)||
      !(Date.parse(o.observedAt)<=now&&now<Date.parse(o.eventStart)&&o.quoteExpiry>now)) continue;
    const id=key(o);
    if(seen.has(id)) continue;
    seen.add(id);
    const {sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,tier}=o;
    rows.push({kind:"top_ten",sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,tier,
      consensus:p,books:o.consensus.n,verified:o.verified===true,rank:i+1,capturedAt:now,result:"pending"});
  }
}
// Raw hit count includes correlated props. Calibration uses one earliest
// prediction per game per group so a large slate does not inflate its sample.
export function topTenPerformance(rows,now) {
  const sets=new Map();
  for(const r of [...rows].sort((a,b)=>a.capturedAt-b.capturedAt||a.rank-b.rank)) {
    if(!validP(r.consensus)||!(Date.parse(r.observedAt)<=r.capturedAt&&r.capturedAt<Date.parse(r.eventStart))||
      r.capturedAt>now||now-r.capturedAt>=30*86400000) continue;
    const band=Math.floor(r.consensus*10)*10;
    for(const label of ["All Top 10 recorded sides","Sport · "+r.league,r.verified?"Verified at capture":"Unverified at capture",
      "Probability · "+band+"–"+(band+10)+"%"]) {
      const g=sets.get(label)??{label,recorded:0,wins:0,losses:0,void:0,pending:0,unresolved:0,push:0,events:new Map()};
      g.recorded++;
      const final=["win","loss"].includes(r.result)&&Number.isFinite(r.actual)&&
        Date.parse(r.eventStart)<r.gradedAt&&r.gradedAt<=now;
      if(final){
        const hit=Number(r.result==="win");
        if(hit) g.wins++;else g.losses++;
        const id=JSON.stringify([r.sport,String(r.eventId)]);
        if(!g.events.has(id)) g.events.set(id,{p:r.consensus,hit});
      } else if(["void","push","unresolved"].includes(r.result)) g[r.result]++;
      else g.pending++;
      sets.set(label,g);
    }
  }
  return [...sets.values()].map(({events,...g})=>{
    const n=events.size,sample=[...events.values()],wins=sample.reduce((s,r)=>s+r.hit,0);
    return {...g,n,eventWins:wins,expected:n?sample.reduce((s,r)=>s+r.p,0)/n:null,
      brier:n?sample.reduce((s,r)=>s+(r.p-r.hit)**2,0)/n:null,interval:n?wilsonInterval(wins,n):null};
  });
}
