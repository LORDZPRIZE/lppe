// One first standard forecast per event. Never use a later grade to train
// a prediction on an earlier board, even after a retroactive correction.
const valid=p=>Number.isFinite(p)&&p>0&&p<1;
const time=Date.parse;
const average=a=>a.reduce((s,x)=>s+x,0)/a.length;
const rate=odds=>odds>0?100/(100+odds):-odds/(100-odds);
const score=(p,y)=>(p-y)**2;
export function auditEvidence(rows,now){
 const seen=new Set(),training=[],history=new Map(),groups=new Map(),pairs=[],moves=[],models=[],roles=[];
 let cursor=0,outliers=0,unknown=0,missing=0;
 const sample=rows.filter(r=>r.tier==="standard"&&r.period==="Full game"&&r.sport&&r.eventId&&
   ["MORE","LESS"].includes(r.side)&&r.capturedAt<=now&&time(r.observedAt)<=r.capturedAt&&
   r.capturedAt<time(r.eventStart)&&valid(r.consensus)).sort((a,b)=>a.capturedAt-b.capturedAt)
   .filter(r=>{const k=JSON.stringify([r.sport,r.eventId]);if(seen.has(k))return false;seen.add(k);return true});
 for(const r of sample){
   if(!(r.confirmedUntil>r.capturedAt))unknown++;
   const odds=new Map(),start=time(r.eventStart);
   for(const [book,p,,,at] of r.prices??[]){
     if(book&&valid(p)&&time(at)<=r.capturedAt&&r.capturedAt-time(at)<1800000)
       odds.set(book,odds.has(book)?null:p);
   }
   for(const [b,p] of odds)if(!valid(p))odds.delete(b);
   if(odds.size<2)missing++;
   if([...odds.values()].some(p=>Math.abs(p-r.consensus)>.05))outliers++;
   const late=r.lastPrice,match=[];
   if(start<=now&&late?.line===r.line&&time(late.at)<start&&time(late.at)>r.capturedAt){
     const unique=new Set();
     for(const [book,over,under,at] of late.prices??[]){
       if(unique.has(book)){match.length=0;break}
       unique.add(book);
       if(!odds.has(book)||![over,under].every(o=>Number.isFinite(o)&&Math.abs(o)>=100)||
         !(time(at)>r.capturedAt&&time(at)<=time(late.at)&&start-time(at)<=900000))continue;
       const total=rate(over)+rate(under);
       if(total<.98||total>1.25)continue;
       match.push(rate(r.side==="MORE"?over:under)/total-odds.get(book));
     }
   }
   if(match.length>=2)moves.push(average(match));
   if(!["win","loss"].includes(r.result)||!Number.isFinite(r.actual)||r.line===r.actual||
      !Number.isFinite(r.line)||!Number.isSafeInteger(r.gradedAt)||!(start<r.gradedAt&&r.gradedAt<=now))continue;
   const y=Number(r.result==="win");
   if(y!==Number((r.actual>r.line)===(r.side==="MORE")))continue;
   if(Number.isFinite(r.simChance)&&r.simChance>=0&&r.simChance<=1&&Math.abs(r.line%1)===.5)
     models.push(score(r.simChance,y)-score(r.consensus,y));
   const trial=r.side==="MORE"?r.trial?.more:r.trial?.less;
   if(Number.isFinite(trial)&&trial>=0&&trial<=1&&Math.abs(r.line%1)===.5)roles.push(score(trial,y)-score(r.consensus,y));
   if(odds.size>=2)training.push({r,odds,y});
 }
 const sorted=[...training].sort((a,b)=>a.r.gradedAt-b.r.gradedAt);
 const key=(r,b)=>JSON.stringify([r.sport,r.market,b]);
 const record=(r,b)=>history.get(key(r,b))??{sport:r.sport,market:r.market,book:b,n:0,total:0,delta:0};
 for(const {r,odds,y} of training){
   while(cursor<sorted.length&&sorted[cursor].r.gradedAt<r.capturedAt){
     const t=sorted[cursor++];
     for(const [b,p] of t.odds){
       const s=record(t.r,b);s.n++;s.total+=score(p,t.y);history.set(key(t.r,b),s);
     }
   }
   let sum=0,w=0,ready=0;
   for(const [b,p] of odds){
     const past=record(r,b);
     const weight=past.n>=30?(past.n+50)/(past.total+12.5):4;
     if(past.n>=30)ready++;
     sum+=weight*p;w+=weight;
     const g=groups.get(key(r,b))??{sport:r.sport,market:r.market,book:b,n:0,total:0,delta:0};
     g.n++;g.total+=score(p,y);g.delta+=score(p,y)-score(r.consensus,y);groups.set(key(r,b),g);
   }
   if(ready>=2)pairs.push(score(sum/w,y)-score(r.consensus,y));
 }
 const summarize=a=>({n:a.length,mean:a.length?average(a):null});
 return {events:sample.length,unknown,missing,outliers,late:summarize(moves),weighted:summarize(pairs),simulation:summarize(models),workload:summarize(roles),
   books:[...groups.values()].filter(g=>g.n>=30).map(g=>({...g,brier:g.total/g.n,gap:g.delta/g.n}))
     .sort((a,b)=>a.gap-b.gap).slice(0,50)};
}
