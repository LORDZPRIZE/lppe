import {wilsonInterval} from "../fanduel-contest-metrics.js";
export const thresholds=[.50,.52,.53,.54,.55,.56,.57,.58,.59,.60,.62,.65,.70];
const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const tier=p=>p>=.65?"Elite":p>=.60?"Strong":p>=.55?"Promising":p>=.52?"Lean":"Pass";
export function measurements(rows,now) {
  const finals=rows.filter(r=>["win","loss"].includes(r.result) && r.eventId && r.league &&
    Number.isFinite(r.consensus)&&r.consensus>0&&r.consensus<1 &&
    Date.parse(r.observedAt)<=r.capturedAt && r.capturedAt<Date.parse(r.eventStart) &&
    Date.parse(r.eventStart)<r.gradedAt && r.gradedAt<=now)
    .sort((a,b)=>a.capturedAt-b.capturedAt);
  const sets=new Map();
  function add(label,r,p=r.consensus) {
    if(!sets.has(label)) sets.set(label,[]);
    sets.get(label).push([r.league+"/"+r.eventId,p,Number(r.result==="win")]);
  }
  const today=day.format(now);
  for(const r of finals) {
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
    for(const [book,p,,,at] of r.prices??[]) if(p>0&&p<1&&Number.isFinite(p)&&Date.parse(at)<=r.capturedAt)
      add("Book · "+book,r,p);
  }
  if(!sets.size) sets.set("All tracked sides",[]);
  return [...sets].map(([label,rows])=>({label,results:thresholds.map(cutoff=>{
    const seen=new Set();
    let wins=0,expected=0,brier=0,loss=0;
    for(const [id,p,y] of rows) {
      if(p<cutoff||seen.has(id)) continue;
      seen.add(id);
      wins+=y;expected+=p;brier+=(p-y)**2;loss-=Math.log(y?p:1-p);
    }
    const n=seen.size;
    return n?{cutoff,n,wins,expected:expected/n,gap:(wins-expected)/n,brier:brier/n,logLoss:loss/n,interval:wilsonInterval(wins,n)}:{cutoff,n};
  })}));
}
