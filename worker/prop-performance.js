import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {validCalibrationFinal} from "./prop-validation.js";
import {researchBookPairs} from "./research-quality.js";
export const scoreEvidenceVersion="pregame-first-exact-final-v1";
// Eligibility is determined without looking at eventual outcomes.
export function scoreForecasts(rows,now) {
  return rows.filter(r=>r?.sport&&r.league&&r.eventId&&r.playerId&&r.market&&
    ["MORE","LESS"].includes(r.side)&&Number.isFinite(r.line)&&
    Number.isFinite(r.consensus)&&r.consensus>0&&r.consensus<1&&
    Number.isSafeInteger(r.capturedAt)&&r.capturedAt<=now&&
    Date.parse(r.observedAt)<=r.capturedAt&&r.capturedAt<Date.parse(r.eventStart))
    .sort((a,b)=>a.capturedAt-b.capturedAt);
}
export const scoreEventKey=r=>JSON.stringify([r.sport,String(r.eventId)]);
export const thresholds=[.50,.52,.53,.54,.55,.56,.57,.58,.59,.60,.62,.65,.70];
const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const tier=p=>p>=.65?"Elite":p>=.60?"Strong":p>=.55?"Promising":p>=.52?"Lean":"Pass";
export function measurements(rows,now) {
  const forecasts=scoreForecasts(rows,now);
  const sets=new Map();
  function add(label,r,p=r.consensus) {
    if(!sets.has(label)) sets.set(label,[]);
    sets.get(label).push([r,p]);
  }
  const today=day.format(now);
  for(const r of forecasts) {
    const minutes=(Date.parse(r.eventStart)-r.capturedAt)/60000;
    const date=day.format(r.capturedAt);
    for(const label of ["All tracked sides","Sport · "+r.league,"Market · "+r.league+" "+r.market,"Side · "+r.side,
      "Selection · "+r.kind,"Research tier · "+tier(r.consensus),
      "Lead time · "+(minutes<=30?"≤30 min":minutes<=120?"30–120 min":">120 min")]) add(label,r);
    if(r.tier) add("Line type · "+r.tier,r);
    if(r.availability) add("Availability · "+r.availability,r);
    if(r.books) add("Books · "+r.books,r);
    if(Number.isFinite(r.disagreement)) add("Book spread · "+(r.disagreement<=.05?"≤5 pts":">5 pts"),r);
    if(Number.isFinite(r.modelGap)) add("Model gap · "+(r.modelGap<=.10?"≤10 pts":">10 pts"),r);
    if(date===today) add("Period · Today",r);
    if(now-r.capturedAt<=7*86400000) add("Period · Last 7 days",r);
    if(now-r.capturedAt<=30*86400000) add("Period · Last 30 days",r);
    for(const [book,p] of researchBookPairs(r.prices,r.side,r.capturedAt))
      add("Book · "+book,r,p);
  }
  if(!sets.size) sets.set("All tracked sides",[]);
  return [...sets].map(([label,rows])=>({label,results:thresholds.map(cutoff=>{
    const seen=new Set();
    let n=0,wins=0,expected=0,brier=0,loss=0;
    for(const [r,p] of rows) {
      const id=scoreEventKey(r);
      if(p<cutoff||seen.has(id)) continue;
      seen.add(id);
      if(!validCalibrationFinal(r,now)) continue;
      const y=Number(r.result==="win");
      n++;wins+=y;expected+=p;brier+=(p-y)**2;loss-=Math.log(y?p:1-p);
    }
    const recorded=seen.size;
    return n?{cutoff,n,recorded,wins,expected:expected/n,gap:(wins-expected)/n,brier:brier/n,logLoss:loss/n,interval:wilsonInterval(wins,n)}:{cutoff,n,recorded};
  })}));
}

// Keep the original observation for overall accuracy. Within each publication
// class score only its first appearance, even if the line is updated again.
export function firstPublications(rows) {
  const out=[];
  for(const parent of rows) {
    const seen=new Set(),start=Date.parse(parent.eventStart);
    for(const e of [parent,...(parent.editions??[])].sort((a,b)=>a.capturedAt-b.capturedAt)) {
      if(seen.has(e.kind)||!(Date.parse(e.observedAt)<=e.capturedAt&&e.capturedAt<start)) continue;
      seen.add(e.kind);
      if(e===parent) out.push(parent);
      else out.push({...e,league:parent.league,market:parent.market,player:parent.player,eventId:parent.eventId,
        eventStart:parent.eventStart,playerId:parent.playerId,sport:parent.sport,period:parent.period,gradedAt:parent.gradedAt,actual:["win","loss","push"].includes(parent.result)?parent.actual:undefined,consensus:e.probability,
        result:["win","loss","push"].includes(parent.result)&&Number.isFinite(parent.actual)?parent.actual===e.line?"push":(parent.actual>e.line)===(e.side==="MORE")?"win":"loss":parent.result});
    }
  }
  return out;
}

// Paired proper scores on identical pregame half-lines. Avoid counting correlated
// props repeatedly. Version each comparison so model changes start a new series.
export function pairedScores(rows,now) {
  const groups=new Map();
  for(const r of scoreForecasts(rows,now)) {
    if(!r.modelVersion||Math.abs(r.line%1)!==.5||
      !(Number.isFinite(r.simChance)&&r.simChance>=0&&r.simChance<=1)) continue;
    const name=r.league+" · "+r.modelVersion;
    const g=groups.get(name)??{name,seen:new Set(),n:0,market:0,scenario:0};
    const id=scoreEventKey(r);
    if(g.seen.has(id)) continue;
    g.seen.add(id);
    groups.set(name,g);
    if(!validCalibrationFinal(r,now)) continue;
    const y=Number(r.result==="win");
    g.n++;
    g.market+=(r.consensus-y)**2;
    g.scenario+=(r.simChance-y)**2;
  }
  return [...groups.values()].map(({name,seen,n,market,scenario})=>({name,n,recorded:seen.size,market:n?market/n:null,scenario:n?scenario/n:null}));
}
