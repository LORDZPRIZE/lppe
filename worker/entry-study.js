// Fixed paired protocol. Never feed results back into the selector.
import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {standardEntries} from "../verified-picks.js";
import {propModelVersion} from "./prop-validation.js";
const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const hour=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",hour:"2-digit",hourCycle:"h23"});
export const studyKey="entry-pairs/v1";
const sizes=[3,4,5,6],modes=["books","probability"];
export const identity=r=>JSON.stringify([r.sport,r.eventId,r.eventStart,r.playerId,r.player,r.period,r.market,r.side,r.line]);
export function freeze(pairs,data,now,replay=false) {
  const day=date.format(now);
  if(!replay&&Number(hour.format(now))<9)return [];
  const missing=sizes.filter(n=>!pairs.some(p=>p.day===day&&p.size===n));
  if(!missing.length)return [];
  const books=standardEntries(data,now,false,true).entries;
  const probability=standardEntries(data,now,false,false).entries;
  const balanced=replay?{}:standardEntries(data,now,false,"balanced").entries;
  const added=[];
  for(const size of missing) {
    if(!books[size]||!probability[size])continue;
    const pair={day,size,at:now,checkedAt:data.checkedAt};
    for(const mode of balanced[size]?[...modes,"balanced"]:modes){
      const entry=(mode==="balanced"?balanced:mode==="books"?books:probability)[size];
      pair[mode]=entry.rows.map(r=>{
        const {sport,league,eventId,eventStart,playerId,player,period,market,side,line}=r;
        return {sport,league,eventId,eventStart,playerId,player,period,market,side,line,
          capturedAt:now,p:r.consensus.probability,n:r.consensus.n,
          result:replay?r.outcome:"pending"};
      });
    }
    added.push(pair);
  }
  return added;
}
export async function daily(kv,read,now) {
  if(Number(hour.format(now))<9)return;
  const pairs=await kv.get(studyKey,"json")??[];
  if(pairs.filter(p=>p.day===date.format(now)).length===4)return;
  const data=await read();
  const added=freeze(pairs,data,Date.now());
  if(added.length)await kv.put(studyKey,JSON.stringify(pairs.concat(added)));
}
export function legs(pairs) {
  return [...new Map(pairs.flatMap(p=>p.books.concat(p.probability,p.balanced??[])).map(r=>[identity(r),r])).values()];
}
export function gradeStudy(rows,results,box,now,settle){
  for(const r of rows) {
    if(!r.playerId||r.period!=="Full game")continue;
    const row={...r,result:"pending"};
    settle(row,box,now);
    if(row.gradedAt===now&&["win","loss","push","void"].includes(row.result))
      results[identity(row)]=row.result;
  }
}
export function summary(pairs,results={}){
  return sizes.map(size=>{
    const rows=pairs.filter(p=>p.size===size);
    let n=0,books=0,probability=0,both=0,excluded=0,identical=0;
    for(const p of rows){
      const picks=modes.map(m=>p[m].map(r=>results[identity(r)]??r.result));
      const all=picks.flat();
      if(all.some(x=>["push","void"].includes(x))){excluded++;continue;}
      if(!all.every(x=>["win","loss"].includes(x)))continue;
      n++;
      const [b,h]=picks.map(a=>a.every(x=>x==="win"));
      books+=+b;probability+=+h;both+=+(b&&h);
      if(p.books.every(r=>p.probability.some(x=>identity(x)===identity(r))))identical++;
    }
    return {size,pairs:rows.length,n,books,probability,both,identical,pending:rows.length-n-excluded,excluded,
      coverage:rows.length?n/rows.length:null,booksInterval:wilsonInterval(books,n),probabilityInterval:wilsonInterval(probability,n)};
  });
}
// Only compare first observations archived in the SAME scan. No rolling
// together different snapshots and no selecting a slate based on settlements.
export function replay(rows) {
  const batches=new Map(),pairs=[];
  for(const r of rows){
    const t=r.captured_at;
    let quotes;
    try{quotes=JSON.parse(r.quotes_json);}catch{continue;}
    if(!Array.isArray(quotes)||!quotes.length||quotes.length!==r.books||
      !quotes.every(q=>q&&q.more>0&&q.more<1))continue;
    const prices=quotes.map(q=>r.side==="MORE"?q.more:1-q.more);
    if(!batches.has(t))batches.set(t,[]);
    batches.get(t).push({tier:"standard",league:r.league,sport:r.sport,player:r.player,playerId:r.player_id,
      eventId:r.event_id,eventStart:r.event_start,observedAt:r.observed_at,period:r.period,market:r.market,
      side:r.side,line:r.line,quotes,quoteExpiry:Date.parse(r.observed_at)+1800000,
      consensus:{n:r.books,probability:r.market_probability,agree:prices.filter(x=>x>.5).length,
        spread:Math.max(...prices)-Math.min(...prices)},outcome:r.result??"pending"});
  }
  for(const [t,entryPool] of [...batches].sort(([a],[b])=>a-b)){
    if(entryPool.length>=3)pairs.push(...freeze(pairs,{status:"current",checkedAt:new Date(t).toISOString(),entryPool},t,true));
  }
  return {records:rows.length,batches:batches.size,rows:summary(pairs)};
}
export async function report(env,state){
  const kv=env.PRIZEPICKS_BOARD;
  const pairs=await kv.get(studyKey,"json")??[];
  const results=state?.entryGrades??{};
  let historical=null;
  try{
    const {results:rows}=await env.PRIZEPICKS_HISTORY_DB.prepare(`SELECT sport,league,event_id,event_start,player_id,player,
      period,market,side,line,observed_at,captured_at,market_probability,books,quotes_json,result
      FROM pp_paper_latest_results WHERE model_version=? AND tier='standard' AND period='Full game'
      AND captured_at<? ORDER BY captured_at,rank,prediction_key LIMIT 10001`)
      .bind(propModelVersion,Date.parse("2026-12-19T03:20:00Z")).all();
    if(rows.length<=10000)historical=replay(rows);
  }catch{console.log("Entry replay unavailable");}
  return {contrasts:contrasts(pairs,results),dependence:dependence(pairs,results),historical,trial:threeWay(pairs,results),daily:summary(pairs,results),lastCapture:pairs.at(-1)?.at??null};
}
export function threeWay(pairs,results){
  return sizes.map(size=>{
    const counts={size,eligible:0,n:0,excluded:0,books:0,probability:0,balanced:0};
    for(const p of pairs){
      if(p.size!==size||!Array.isArray(p.balanced)||p.balanced.length!==size)continue;
      counts.eligible++;
      const outcomes=[...modes,"balanced"].map(m=>p[m].map(r=>results[identity(r)]??r.result));
      if(outcomes.flat().some(x=>x==="void"||x==="push")){counts.excluded++;continue;}
      if(outcomes.some(a=>a.length!==size||a.some(x=>x!=="win"&&x!=="loss")))continue;
      counts.n++;
      for(const [i,m] of [...modes,"balanced"].entries())if(outcomes[i].every(x=>x==="win"))counts[m]++;
    }
    return counts;
  });
}
// One observation per distinct leg pair, even across sizes or repeated boards.
// Residual products measure co-movement after accounting for published chances.
export function dependence(pairs,results={}){
  const seen=new Set(),groups=[true,false].map(same=>({same,n:0,pending:0,total:0,joint:0,expected:0}));
  for(const pair of pairs)for(const mode of [...modes,"balanced"]){
    const rows=pair[mode]??[];
    for(let i=0;i<rows.length;i++)for(const b of rows.slice(i+1)){
      const a=rows[i],ids=[identity(a),identity(b)].sort(),key=JSON.stringify(ids);
      if(ids[0]===ids[1]||seen.has(key)||![a,b].every(r=>r.sport&&r.eventId&&r.playerId&&
        Number.isFinite(r.p)&&r.p>0&&r.p<1&&r.capturedAt<Date.parse(r.eventStart)))continue;
      seen.add(key);
      const g=groups[Number(!(a.sport===b.sport&&String(a.eventId)===String(b.eventId)))];
      const grades=[a,b].map(r=>results[identity(r)]??r.result);
      if(grades.some(x=>x==="void"||x==="push"))continue;
      if(!grades.every(x=>x==="win"||x==="loss")){g.pending++;continue;}
      const [x,y]=grades.map(x=>Number(x==="win"));
      g.n++;g.total+=(x-a.p)*(y-b.p);g.joint+=x*y;g.expected+=a.p*b.p;
    }
  }
  return groups;
}
// Paired head-to-head record. Keep ties separate from decisive slates.
export function contrasts(pairs,results){
  const methods=[...modes,"balanced"];
  return sizes.flatMap(size=>{
    const games=pairs.filter(p=>p.size===size&&methods.every(m=>p[m]?.length===size))
      .map(p=>methods.map(m=>p[m].map(r=>results[identity(r)]??r.result)))
      .filter(g=>g.flat().every(x=>x==="win"||x==="loss"))
      .map(g=>g.map(a=>a.every(x=>x==="win")));
    return [[0,1],[0,2],[1,2]].map(([a,b])=>{
      const left=games.filter(g=>g[a]&&!g[b]).length,right=games.filter(g=>!g[a]&&g[b]).length;
      return {size,a:methods[a],b:methods[b],left,right,ties:games.length-left-right};
    });
  });
}
export function page(r){
  const rate=(w,n)=>n?w+"/"+n+" ("+(100*w/n).toFixed(1)+"%)":"—";
  const interval=x=>x?x.map(v=>(100*v).toFixed(1)+"%").join("–"):"—";
  const table=rows=>`<div style="overflow:auto"><table style="min-width:620px;width:100%;text-align:center"><tr><th>Picks</th><th>Coverage wins</th><th>Percentage wins</th><th>Comparable pairs</th><th>Pending pairs</th><th>Excluded</th><th>Same entry graded</th></tr>
    ${rows.map(x=>`<tr><td>${x.size}</td><td>${rate(x.books,x.n)}<br><small>${interval(x.booksInterval)}</small></td><td>${rate(x.probability,x.n)}<br><small>${interval(x.probabilityInterval)}</small></td><td>${x.n}/${x.pairs}</td><td>${x.pending}</td><td>${x.excluded}</td><td>${x.identical}</td></tr>`).join("")}</table></div>`;
  return `<section id="entry-study" style="overflow:auto"><h2>Daily paper entries · Coverage vs. percentage</h2><p>First eligible board per size from 9 am Pacific onward. Both rankings use the same standard props across sports, including unverified picks. Latest capture ${r.lastCapture?new Date(r.lastCapture).toLocaleString("en-US",{timeZone:"America/Los_Angeles"})+" PT":"pending"}.</p>
  ${table(r.daily)}<p>Every leg must hit. A day counts only when both entries have complete results. Pushes and voids exclude the pair. Missing finals stay pending. A dash means no graded pairs. Approximate 95% Wilson intervals accompany each rate; repeated players across dates and shared legs across sizes mean these intervals are descriptive, not independent tests. These are observed win rates, not profit or proof of an edge.</p>
  ${r.trial?`<h2>Three-way trial · shared boards</h2><p>Only days with all three entries on the same scan. Every leg must settle. Prior two-way records stay separate.</p><div style="overflow:auto"><table><tr><th>Picks</th><th>Coverage</th><th>Percentage</th><th>Balanced</th><th>Pending</th><th>Excluded</th></tr>
  ${r.trial.map(x=>`<tr><td>${x.size}</td><td>${rate(x.books,x.n)}</td><td>${rate(x.probability,x.n)}</td><td>${rate(x.balanced,x.n)}</td><td>${x.eligible-x.n-x.excluded}</td><td>${x.excluded}</td></tr>`).join("")}</table></div>`:""}
  ${r.contrasts?`<details><summary>Head-to-head results on the same board</summary><p>Only fully graded three-way days count. Ties include both entries missing.</p>
  ${r.contrasts.map(x=>`<p>${x.size} picks · ${x.a} vs ${x.b} · ${x.left}–${x.right} · ${x.ties} tied</p>`).join("")}</details>`:""}
  ${r.dependence?`<h2>Shared picks and game dependence</h2>
  <p>Distinct pairs across all sizes and rankings. Joint hit rate compared with the product of the two estimates. Positive residual products indicate picks tending to miss or hit together relative to forecasts. Pairs can share players.</p>
  ${r.dependence.map(g=>`<p>${g.same?"Same game":"Different games"} · ${g.n} settled · ${g.pending} pending · ${g.n?"Joint "+rate(g.joint,g.n)+" · independent estimate "+(100*g.expected/g.n).toFixed(1)+"% · mean residual product "+(g.total/g.n).toFixed(4):"Collecting results"}</p>`).join("")}`:""}
  <h2>Limited historical replay</h2>${r.historical?`<p>${r.historical.records} archived standard forecasts before Dec 18, 2026 at 7:20 pm Pacific. Only first-seen Top 10 lines from the same scan, earliest eligible pair per size per Pacific day at any hour. Full pools, team exclusions and eligibility flags were not archived. This sample cannot establish how the full buttons performed.</p>${table(r.historical.rows)}`:"Archive unavailable."}</section>`;
}
