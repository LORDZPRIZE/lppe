import {topTenPerformance} from "./top-ten-performance.js";
import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {propModelVersion} from "./prop-validation.js";

// Protocol fixed before inspecting outcomes. Only the first scheduled selection per
// game and tier enters the primary sample, including when it never settles.
export const start=Date.parse("2026-12-18T03:50:00Z");
export const query=`SELECT sport,event_id,event_start,market,tier,side,line,captured_at,
 observed_at,market_probability AS p,books,verified,rank,result,actual,graded_at
 FROM pp_paper_latest_results WHERE model_version=? AND period='Full game'
 ORDER BY captured_at,rank,prediction_key LIMIT 10001`;
function summarize(rows){
 const wins=rows.filter(r=>r.result==="win").length;
 const graded=rows.filter(r=>["win","loss"].includes(r.result));
 const n=graded.length;
 const mean=fn=>n?graded.reduce((s,r)=>s+fn(r),0)/n:null;
 return {total:rows.length,wins,losses:n-wins,graded:n,pending:rows.filter(r=>!r.result).length,
   pushes:rows.filter(r=>r.result==="push").length,voids:rows.filter(r=>r.result==="void").length,
   rate:n?wins/n:null,expected:mean(r=>r.p),brier:mean(r=>(r.p-Number(r.result==="win"))**2),
   logLoss:mean(r=>-Math.log(r.result==="win"?r.p:1-r.p))};
}
function breakdown(rows,key){
 const groups=new Map();
 for(const r of rows){const k=key(r);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([label,list])=>({label,...summarize(list)}));
}
function sample(rows,now){
 const games=new Map();
 for(const r of rows)if(!games.has(r.game))games.set(r.game,r);
 const primary=[...games.values()],s=summarize(primary);
 return {primary:{...s,interval:wilsonInterval(s.wins,s.graded)},all:summarize(rows),
   overdue:rows.filter(r=>!r.result&&now-Date.parse(r.event_start)>86400000).length,
   calibration:breakdown(primary,r=>r.p<.5?"<50%":r.p<.55?"50–<55%":r.p<.6?"55–<60%":r.p<.65?"60–<65%":r.p<.7?"65–<70%":"70%+"),
   directions:breakdown(primary,r=>r.side),
   marketDirections:breakdown(primary,r=>r.sport+" · "+r.market+" · "+r.side),
   sports:breakdown(rows,r=>r.sport),markets:breakdown(rows,r=>r.sport+" · "+r.market),
   books:breakdown(rows,r=>r.books>=3?"3+ books":r.books===2?"2 books":"1 book"),
   verification:breakdown(rows,r=>r.verified?"Verified":"Unverified")};
}
export function report(rows,now){
 if(!Array.isArray(rows)||rows.length>10000)throw Error("Archive outside reporting bounds");
 const prior=new Set(),valid=[];
 let rejected=0,disputed=0;
 for(const r of rows){
   const game=JSON.stringify([r.sport,r.event_id]),tip=Date.parse(r.event_start);
   if(r.captured_at<start)prior.add(game);
   if(!r.sport||!r.event_id||!Number.isSafeInteger(r.captured_at)||!(Date.parse(r.observed_at)<=r.captured_at&&r.captured_at<tip&&r.captured_at<=now)||
      !(Number.isFinite(r.p)&&r.p>0&&r.p<1)||!Number.isFinite(r.line)||!["MORE","LESS"].includes(r.side)){rejected++;continue;}
   let result=r.result;
   if(result!=null){
     const expected=r.actual===r.line?"push":(r.actual>r.line)===(r.side==="MORE")?"win":"loss";
     if(!(r.graded_at>=tip&&r.graded_at<=now)||result!=="void"&&(!Number.isFinite(r.actual)||result!==expected)){
       disputed++;result=null;
     }
   }
   valid.push({...r,game,result});
 }
 const tiers={};
 for(const tier of ["standard","goblin","demon"]){
   const subset=valid.filter(r=>r.tier===tier);
   const historical=subset.filter(r=>r.captured_at<start);
   const forward=subset.filter(r=>r.captured_at>=start&&!prior.has(r.game));
   tiers[tier]={historical:sample(historical,now),forward:sample(forward,now),overlap:subset.length-historical.length-forward.length};
 }
 return {model:propModelVersion,start,asOf:now,lastCapture:valid.at(-1)?.captured_at??null,rejected,disputed,tiers};
}
let cache;
export async function paperReport(db,now=Date.now(),kv=null){
 if(!db)throw Error("Missing archive");
 if(cache?.db===db&&cache.kv===kv&&now>=cache.time&&now-cache.time<60000)return cache.value;
 const {results}=await db.prepare(query).bind(propModelVersion).all();
 const value=report(results,now);
 if(kv)try{
   const state=await kv.get("prop-tracker/v1","json");
   const summary=topTenPerformance(state?.topTenRows??[],now)[0];
   if(summary)value.rollingStandard=summary;
 }catch{ /* D1 reports stay available if the rolling cache is down. */ }
 cache={db,kv,time:now,value};
 return value;
}
