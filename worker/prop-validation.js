// Pure pregame research. No provider calls, and no writes to approval scores.
import {pregameClock,zonedTime} from "./pregame-clock.js";
import {validPropStat} from "./propline-markets.js";
const avg=a=>a.reduce((sum,n)=>sum+n,0)/a.length;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
export function marketStrength(price,side) {
  const n=price.prices.length;
  if(!n||!Number.isFinite(price.score)) return;
  const sides=price.prices.map(p=>p.more);
  const over=avg(sides.slice().sort((a,b)=>a-b).slice(Math.floor((n-1)/2),Math.floor(n/2)+1));
  const high=Math.max(...sides),low=Math.min(...sides);
  return {n,probability:price.score,spread:high-low,
    directional:side==="MORE"||side==="LESS",
    agree:sides.filter(p=>side==="MORE"?p>.5:side==="LESS"?p<.5:over>.5?p>.5:over<.5?p<.5:false).length};
}

// Enumerate all observed combinations of playing time and production rate.
// Recent games receive double weight. Percentiles are scenarios, not confidence intervals.
export function roleScenarios(games,indices,offer) {
  if(!Array.isArray(indices)||!indices.length||new Set(indices).size!==indices.length||
     !indices.every(i=>Number.isSafeInteger(i)&&i>=0))return;
  const workload=offer.workload;
  const pooled=Number.isFinite(workload?.minutes)&&workload.minutes>0&&workload.minutes<=65&&
    Number.isFinite(workload?.forecast)&&workload.forecast>=0?workload.forecast/workload.minutes:NaN;
  const sample=games.filter(g=>Number.isFinite(g.minutes)&&g.minutes>0&&g.minutes<=65&&
    indices.every(i=>Number.isFinite(g.values?.[i])&&g.values[i]>=0)).slice(0,20);
  if(sample.length<5) return;
  const mins=sample.map(g=>g.minutes),primary=avg(mins.slice(0,3));
  const target=.5*primary+.5*avg(mins);
  const env=offer.environment,opp=offer.opposingEnvironment;
  const pace=[env,opp].every(x=>x?.n>=3&&x.pace>50&&x.pace<175)?
    clamp((env.pace+opp.pace)/(2*env.pace),.94,1.06):1;
  const pool=[...sample,...sample.slice(0,3)],center=avg(pool.map(g=>g.minutes));
  // Research sensitivity only. Limit the combined adjustment when
  // opponent and teammate splits contain overlapping observations.
  const context=offer.context;
  const delta=clamp(context?.without>=2 && context.absenceDelta ? context.absenceDelta :
    (context?.against>=2?context.matchupDelta:0),-.1*(context?.base??0),.1*(context?.base??0));
  const shift=Number.isFinite(delta)?delta:0;
  const values=[],minutes=[],baseline=[],neutral=[];
  for(const role of pool) {
    const m=clamp(role.minutes-center+target,0,48);
    minutes.push(m);
    for(const g of pool) {
      const rate=indices.reduce((v,i)=>v+g.values[i],0)/g.minutes;
      const smoothed=Number.isFinite(pooled)?(rate*g.minutes+pooled*10)/(g.minutes+10):rate;
      neutral.push(Math.round(m*smoothed));
      baseline.push(Math.round(m*smoothed*pace));
      values.push(Math.max(0,Math.round(m*smoothed*pace+shift)));
    }
  }
  const quantiles=a=>{
    a.sort((x,y)=>x-y);
    return [.1,.5,.9].map(p=>a[Math.round((a.length-1)*p)]);
  };
  const wins=values.filter(v=>offer.side==="MORE"?v>offer.line:v<offer.line).length;
  const pushes=values.filter(v=>v===offer.line).length;
  return {games:sample.length,scenarios:values.length,pace,range:quantiles(values),minutes:quantiles(minutes),
    neutralChance:neutral.filter(v=>offer.side==="MORE"?v>offer.line:v<offer.line).length/neutral.length,
    wins,pushes,shift,more:values.filter(v=>v>offer.line).length/values.length,
    less:values.filter(v=>v<offer.line).length/values.length,push:pushes/values.length,
    floor:Math.min(...values),ceiling:Math.max(...values),baseline:avg(baseline),mean:avg(values)};
}

export const propModelVersion="pregame-v4";
export const calibrationEvidenceVersion="exact-final-v2";
const group=r=>JSON.stringify([r.league,r.market,r.period??"legacy",r.side,r.kind,r.modelVersion??"legacy"]);
// Establish the binary result from the retained exact numeric final, not
// from a legacy result label. Impossible counting stats and pushes cannot
// train a probability adjustment.
export function validCalibrationFinal(r,now){
  return ["win","loss"].includes(r.result)&&["MORE","LESS"].includes(r.side)&&
    Number.isFinite(r.line)&&validPropStat(r.sport,r.market,r.actual)&&r.actual!==r.line&&
    r.result===((r.actual>r.line)===(r.side==="MORE")?"win":"loss")&&
    Number.isSafeInteger(r.gradedAt)&&zonedTime(r.eventStart)<r.gradedAt&&r.gradedAt<=now;
}
const valid=(r,now)=>validCalibrationFinal(r,now)&&r.eventId&&
  pregameClock(r.observedAt,r.eventStart,r.capturedAt)&&
  Number.isFinite(r.consensus)&&r.consensus>0&&r.consensus<1;
const loss=(p,y)=>-Math.log(y?p:1-p);
const train=rows=>rows.length?rows.reduce((s,r)=>s+Number(r.result==="win")-r.consensus,0)/(rows.length+50):0;
const adjusted=(p,delta)=>clamp(p+clamp(delta,-.05,.05),.01,.99);

// Each prediction uses outcomes already graded before its original capture.
// One observation per event in each league/market/side/kind to limit correlation.
export function validateHistory(rows,now) {
  const sets=new Map();
  for(const r of rows.filter(r=>r.eventId&&Number.isSafeInteger(r.capturedAt)&&Number.isFinite(r.consensus)&&r.consensus>0&&r.consensus<1&&
    pregameClock(r.observedAt,r.eventStart,r.capturedAt)&&r.capturedAt<=now&&r.playerId&&["MORE","LESS"].includes(r.side)&&r.tier==="standard"&&Number.isFinite(r.line)&&r.line%1===.5&&r.period).sort((a,b)=>a.capturedAt-b.capturedAt)) {
    const k=group(r);
    if(!sets.has(k)) sets.set(k,new Map());
    const events=sets.get(k);
    if(!events.has(String(r.eventId))) events.set(String(r.eventId),r);
  }
  const summary=[];
  for(const events of sets.values()){
    // Reserve the first observation before filtering finals, including voids and pending games.
    const sample=[...events.values()].filter(r=>valid(r,now)),first=sample[0];
    if(!first)continue;
    let wins=0,brier=0,expected=0,n=0,base=0,model=0,logBase=0,logModel=0;
    const ready=sample.slice().sort((a,b)=>a.gradedAt-b.gradedAt);
    let count=0,residual=0;
    for(const r of sample) {
      const y=Number(r.result==="win"),p=r.consensus;
      wins+=y;expected+=p;brier+=(p-y)**2;
      while(count<ready.length && ready[count].gradedAt<r.capturedAt) {
        const prev=ready[count++];
        residual+=Number(prev.result==="win")-prev.consensus;
      }
      if(count<20) continue;
      const q=adjusted(p,residual/(count+50));
      base+=(p-y)**2;model+=(q-y)**2;logBase+=loss(p,y);logModel+=loss(q,y);n++;
    }
    const size=sample.length;
    // Reliability bins use the same independent event observations as the
    // walk-forward study, not duplicated sides from one game.
    const bins=Array.from({length:10},(_,i)=>({lower:i/10,upper:(i+1)/10,n:0,wins:0,sum:0}));
    for(const r of sample){
      const b=bins[Math.min(9,Math.floor(r.consensus*10))];
      b.n++;b.wins+=Number(r.result==="win");b.sum+=r.consensus;
    }
    const reliability=bins.filter(b=>b.n).map(({sum,...b})=>({...b,expected:sum/b.n,observed:b.wins/b.n}));
    const coverage=size/events.size;
    // A challenger must outperform BOTH market and a neutral probability on
    // the same held-out games; unresolved first selections cannot disappear.
    const eligible=first.modelVersion===propModelVersion&&n>=50&&coverage>=.9&&
      model<base&&logModel<logBase&&model/n<.25&&logModel/n<Math.log(2);
    summary.push({league:first.league,market:first.market,period:first.period,modelVersion:first.modelVersion,side:first.side,kind:first.kind,
      evidenceVersion:calibrationEvidenceVersion,size,recorded:events.size,coverage,wins,brier:brier/size,expected:expected/size,n,eligible,reliability,
      ...(n?{bookBrier:base/n,trialBrier:model/n,bookLogLoss:logBase/n,trialLogLoss:logModel/n}:{}),
      ...(eligible?{delta:clamp(train(sample),-.05,.05)}:{})});
  }
  return summary.sort((a,b)=>b.size-a.size);
}
export function attachValidation(offers,summary){
  const lookup=new Map(summary.map(r=>[group(r),r]));
  for(const o of offers) {
    delete o.calibrated;
    const row=lookup.get(group({...o,modelVersion:propModelVersion,kind:Number.isFinite(o.score)?"verified":"lean"}));
    if(row?.eligible===true && row.evidenceVersion===calibrationEvidenceVersion &&
      Number.isSafeInteger(row.recorded)&&Number.isSafeInteger(row.size)&&row.recorded>=row.size&&row.size>=row.n&&row.size/row.recorded>=.9&&
      [row.bookBrier,row.trialBrier,row.bookLogLoss,row.trialLogLoss].every(x=>Number.isFinite(x)&&x>=0)&&
      row.trialBrier<Math.min(row.bookBrier,.25)&&row.trialLogLoss<Math.min(row.bookLogLoss,Math.log(2))&&Number.isSafeInteger(row.n)&&row.n>=50&&Number.isFinite(row.delta)&&Math.abs(row.delta)<=.05&&
      o.tier==="standard" && o.line%1===.5 && o.playerId && Number.isFinite(o.reference)&&o.reference>0&&o.reference<1) o.calibrated={estimate:adjusted(o.reference,row.delta),n:row.n,evidenceVersion:calibrationEvidenceVersion};
  }
}
