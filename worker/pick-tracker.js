import {wilsonInterval} from "../fanduel-contest-metrics.js";
import {validateHistory,attachValidation} from "./prop-validation.js";
// Keep pregame observations distinct from final box scores. Only track a
// selection's first publication. Never reconstruct past lines from results.
import {lastLines,compareModels} from "./board-review.js";
import {audit,assists} from "./prop-insights.js";
import {normal,statFor} from "./sport-checks.js";
import {publishPicks} from "./prop-research-feed.js";
const key="prop-tracker/v1",hour=3600000;
const id=o=>JSON.stringify([o.sport,String(o.eventId),o.period,normal(o.player),o.market]);
export function capture(state,snapshot,now) {
  const board=publishPicks({status:"current",...snapshot},now);
  const known=new Set(state.rows.map(id));
  for(const [kind,list] of [["verified",board.picks],["lean",board.research]]) for(const o of list) {
    if(!o.sport||!o.eventId||!o.player||!Number.isFinite(o.line)||known.has(id(o))||
       !/^[a-z0-9_]+$/.test(o.sport)||!/^[a-z0-9_-]+$/i.test(o.eventId)) continue;
    const {sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market}=o;
    state.rows.push({sport,eventId,playerId,player,eventStart,observedAt,league,side,line,period,market,
      modelVersion:"market-2026-12-14",books:o.books,tier:o.tier,
      availability:o.confirmedUntil>now?o.clearance??"confirmed":"unconfirmed",
      confirmedUntil:o.confirmedUntil,quoteExpiry:o.quoteExpiry,issues:o.blockers??[],
      projection:o.context?.estimate??o.history?.forecast,disagreement:o.consensus?.spread,
      prices:o.quotes?.map(q=>[q.book,o.side==="MORE"?q.more:1-q.more,q.over,q.under,q.at]),
      firstPrice:o.firstPrice,simChance:o.simulation?.scenarios?o.simulation.wins/o.simulation.scenarios:undefined,
      simulation:o.simulation?.mean,unadjusted:o.simulation?.baseline,opening:o.opening,base:o.context?.base,adjusted:o.context?.estimate,minutesForecast:o.workload?.forecast,
      kind,consensus:snapshot.offers.find(x=>id(x)===id(o)&&x.line===line&&x.side===side&&x.observedAt===observedAt)?.reference,
      capturedAt:now,result:"pending"});
    known.add(id(o));
  }
}
export function settle(row,box,now) {
  if(row.result!=="pending" || !(row.capturedAt<Date.parse(row.eventStart) && Date.parse(row.eventStart)<now) ||
     box?.status!=="final" || box.sport_key!==row.sport || String(box.id)!==String(row.eventId) ||
     Date.parse(box.commence_time)!==Date.parse(row.eventStart) || !Array.isArray(box.stats)) return;
  const matches=box.stats.filter(s=>s.stat_type===statFor(row) && normal(s.player_name)===normal(row.player) &&
    (!row.playerId || !s.player_id || String(s.player_id)===String(row.playerId)));
  let actual=matches.length===1?matches[0].stat_value:undefined;
  if(!matches.length && row.league==="NHL" && row.market==="Assists" && row.playerId) {
    const stat=type=>box.stats.filter(s=>s.stat_type===type && String(s.player_id)===String(row.playerId) &&
      normal(s.player_name)===normal(row.player));
    const pts=stat("points_nhl"),goals=stat("goals");
    if(pts.length===1 && goals.length===1) actual=assists(pts[0].stat_value,goals[0].stat_value);
  }
  // Derive full-game PRA only from a unique, complete final box.
  if(!matches.length && row.league==="NBA" && row.period==="Full game" &&
     row.market==="Points + Rebounds + Assists" && row.playerId) {
    const parts=["points","rebounds","assists"].map(type=>box.stats.filter(s=>
      s.stat_type===type && String(s.player_id)===String(row.playerId) && normal(s.player_name)===normal(row.player)));
    if(parts.every(a=>a.length===1 && Number.isSafeInteger(a[0].stat_value) && a[0].stat_value>=0))
      actual=parts.reduce((n,a)=>n+a[0].stat_value,0);
  }
  if(!Number.isFinite(actual)) return;
  row.actual=actual;
  row.result=actual===row.line?"push":(actual>row.line)===(row.side==="MORE")?"win":"loss";
  row.gradedAt=now;
}
export function summarize(rows) {
  const result={};
  for(const row of rows) {
    const group=result[row.kind]??={win:0,loss:0,push:0,pending:0,unresolved:0};
    group[row.result]++;
  }
  return result;
}
// Descriptive replay of published sides, never an approval rule. Take
// the first qualifying observation per game at each cutoff.
export function replayThresholds(rows,now) {
  const finals=rows.filter(r=>["win","loss"].includes(r.result) && r.eventId && r.league &&
    Number.isFinite(r.consensus) && r.consensus<1 && Date.parse(r.observedAt)<=r.capturedAt &&
    r.capturedAt<Date.parse(r.eventStart) && Date.parse(r.eventStart)<r.gradedAt && r.gradedAt<=now)
    .sort((a,b)=>a.capturedAt-b.capturedAt);
  const summary=[];
  for(const cutoff of [.52,.55,.60,.65]) {
    const seen=new Set();
    let wins=0,error=0;
    for(const r of finals) {
      const key=JSON.stringify([r.league,String(r.eventId)]);
      if(r.consensus<cutoff||seen.has(key)) continue;
      seen.add(key);
      const y=Number(r.result==="win");
      wins+=y;
      error+=(r.consensus-y)**2;
    }
    const n=seen.size;
    summary.push({cutoff,n,wins,interval:wilsonInterval(wins,n),brier:n?error/n:null});
  }
  return summary;
}
export async function track(kv,snapshot,lookup,now,grade=true) {
  const state=await kv.get(key,"json")??{rows:[]};
  // Preserve old segments separately before rolling the current sample.
  const archived=state.rows.filter(r=>now-r.capturedAt>=30*24*hour);
  if(archived.length) {
    await kv.put(key+"/archive/"+archived[0].capturedAt,JSON.stringify(archived));
    state.rows=state.rows.filter(r=>now-r.capturedAt<30*24*hour);
  }
  capture(state,snapshot,now);
  lastLines(state.rows,snapshot.offers,now);
  const due=state.rows.filter(r=>r.result==="pending" && Date.parse(r.eventStart)+5*hour<now &&
    (!r.lastCheck || now-r.lastCheck>=6*hour)).sort((a,b)=>(a.lastCheck??0)-(b.lastCheck??0));
  const first=due[0];
  if(grade && first) {
    const box=await lookup(first.sport+"/events/"+first.eventId+"/stats");
    // A single final can settle multiple rows, including ones on cooldown.
    for(const row of state.rows) if(row.result==="pending" && row.sport===first.sport &&
        String(row.eventId)===String(first.eventId) && row.eventStart===first.eventStart &&
        (due.includes(row)||box?.status==="final")) {
      settle(row,box,now);
      row.lastCheck=now;
      if(row.result==="pending" && now-Date.parse(row.eventStart)>72*hour) row.result="unresolved";
    }
  }
  snapshot.validation=state.validation=validateHistory(state.rows,now);
  attachValidation(snapshot.offers,snapshot.validation);
  state.summary=summarize(state.rows);
  state.audit=audit(state.rows);
  await kv.put(key,JSON.stringify(state));
  snapshot.models=compareModels(state.rows,now);
  snapshot.models.cutoffs=replayThresholds(state.rows,now);
  const matched=state.rows.filter(r=>["win","loss","push"].includes(r.result) &&
    [r.actual,r.unadjusted,r.simulation].every(Number.isFinite));
  if(matched.length) {
    const mae=k=>matched.reduce((n,r)=>n+Math.abs(r.actual-r[k]),0)/matched.length;
    snapshot.models.scenarios={n:matched.length,base:mae("unadjusted"),adjusted:mae("simulation")};
  }
  snapshot.audit=state.audit;
  return summarize(state.rows);
}
