export function splits(values,side,line) {
  const rates=[];
  for(const n of [5,10,15,20,30]) if(values.length>=n) {
    const sample=values.slice(-n);
    rates.push({n,hits:sample.filter(x=>side==="MORE"?x>line:x<line).length,
      pushes:sample.filter(x=>x===line).length});
  }
  return rates;
}

const key=o=>JSON.stringify([o.sport,o.eventId,o.eventStart,o.playerId||o.player,o.market,o.period,o.side]);
export function movement(offers,prior) {
  const index=rows=>{
    const map=new Map();
    for(const row of rows) if(row.tier==="standard" && row.eventId && row.sport && Number.isFinite(row.line)) {
      const k=key(row);
      map.set(k,map.has(k)?null:row);
    }
    return map;
  };
  const old=index(prior);
  for(const [k,row] of index(offers)) {
    const prev=old.get(k);
    if(!row||!prev||row.player!==prev.player) continue;
    if(row.line===prev.line && Date.parse(row.observedAt)>Date.parse(prev.observedAt) &&
       Number.isFinite(row.reference)&&Number.isFinite(prev.reference) &&
       prev.quoteExpiry>Date.parse(prev.observedAt) && row.quoteExpiry>Date.parse(row.observedAt)) {
      row.priceMove={at:prev.observedAt,from:prev.reference,delta:row.reference-prev.reference,
        oldAgree:prev.consensus?.directional||prev.reference>.5?prev.consensus?.agree:undefined,oldBooks:prev.books};
      row.firstPrice=prev.firstPrice??{at:prev.observedAt,p:prev.reference,n:prev.books};
    }
    if(row.line===prev.line) continue;
    const elapsed=Date.parse(row.observedAt)-Date.parse(prev.observedAt);
    if(elapsed>0 && elapsed<=7200000) {
      row.previous={line:prev.line,at:prev.observedAt};
      row.move={minutes:Math.round(elapsed/60000),change:(row.line-prev.line)*(row.side==="MORE"?1:-1)};
    }
  }
}

// Rank recent points conceded, using completed scoreboard games only.
export function defenses(events,now,code) {
  const teams=new Map(),seen=new Set();
  for(const g of events) {
    if(!g.id||seen.has(g.id)||!g.status?.type?.completed||![2,3].includes(g.season?.type)||
       !(Date.parse(g.date)<now && now-Date.parse(g.date)<=14*86400000)) continue;
    const pair=g.competitions?.[0]?.competitors;
    if(pair?.length!==2||pair.some(p=>!p.team?.abbreviation||!(Number(p.score)>0))) continue;
    seen.add(g.id);
    pair.forEach((p,i)=>{
      const k=code(p.team.abbreviation),a=teams.get(k)??[];
      a.push(Number(pair[1-i].score));
      teams.set(k,a);
    });
  }
  const rows=[...teams].filter(([,a])=>a.length>=3).map(([club,a])=>({club,n:a.length,
    allowed:a.reduce((x,y)=>x+y,0)/a.length})).sort((a,b)=>a.allowed-b.allowed);
  return rows.map(r=>({...r,rank:1+rows.findIndex(x=>x.allowed===r.allowed),total:rows.length}));
}

const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
// Research-only split using actual historical minutes in comparable roles.
// Require both a current absence and observed games with the teammate missing.
export function contextEstimate(games,values,start,home,absences) {
  if(games.length<4 || games.length!==values.length || !values.every(Number.isFinite)) return;
  const backToBack=(t,last)=>t>last && t-last<36*3600000;
  const short=backToBack(start,Date.parse(games[0].date));
  const venue=g=>g.home?g.club:g.opponent;
  const current=home?games[0].club:games[0].nextOpponent;
  const travel=current&&venue(games[0])?current!==venue(games[0]):null;
  const comparable=[],without=[],against=[];
  games.forEach((g,i)=>{
    const prev=games[i+1];
    if(g.nextOpponent && g.opponent===g.nextOpponent) against.push(values[i]);
    if(prev&&typeof home==="boolean"&&g.home===home&&typeof prev.home==="boolean"&&
       travel!==null&&venue(g)&&venue(prev)&&travel===(venue(g)!==venue(prev))&&
       short===backToBack(Date.parse(g.date),Date.parse(prev.date))) comparable.push(values[i]);
    if(absences.some(id=>g.inactive?.includes(id))) without.push(values[i]);
  });
  // Compare one cohort at a time. Missing box rows cannot establish participation.
  const impacts=[];
  for(const id of new Set(absences)) {
    const out=[],played=[];
    games.forEach((g,i)=>{
      if(!Number.isFinite(g.minutes)||g.minutes<=0) return;
      const active=g.played?.has(id),dnp=g.inactive?.includes(id);
      if(active && !dnp) played.push(i);
      if(dnp && !active) out.push(i);
    });
    if(Math.min(out.length,played.length)<2) continue;
    const difference=f=>avg(out.map(f))-avg(played.map(f));
    const n=Math.min(out.length,played.length);
    impacts.push({id,n,out:out.length,played:played.length,minutes:difference(i=>games[i].minutes),
      delta:difference(i=>values[i])*n/(n+6)});
  }
  const impact=impacts.sort((a,b)=>b.n-a.n||a.id.localeCompare(b.id))[0];
  const base=avg(values);
  const shrink=a=>a.length>=2?(avg(a)-base)*a.length/(a.length+6):0;
  return {home,short,travel,similar:comparable.length,without:without.length,outs:absences.length,
    against:against.length,matchupDelta:shrink(against),impact,absenceDelta:impact?.delta??0,
    estimate:Math.max(0,base+(impact?.delta??shrink(comparable))),base};
}

export function audit(rows) {
  const groups=new Map();
  for(const r of rows) {
    if(!["win","loss"].includes(r.result)||!(r.consensus>=0&&r.consensus<=1)||!Number.isFinite(r.consensus)) continue;
    const band=Math.floor(r.consensus*10)*10;
    for(const label of [r.kind+" "+band+"–"+(band+10)+"% book estimate",r.kind+" "+r.league+" "+r.market+" "+r.side]) {
      const a=groups.get(label)??{label,n:0,wins:0,expected:0,error:0};
      const win=Number(r.result==="win");
      a.n++;a.wins+=win;a.expected+=r.consensus;a.error+=(r.consensus-win)**2;
      groups.set(label,a);
    }
  }
  return [...groups.values()].filter(a=>a.n>=30).map(a=>{
    const {n,wins,expected,error}=a,p=wins/n,z=1.96;
    const upper=(p+z*z/(2*n)+z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n);
    return {label:a.label,n,wins,expected:expected/n,brier:error/n,review:upper<expected/n};
  }).sort((a,b)=>Number(b.review)-Number(a.review)||b.n-a.n);
}

export function assists(points,goals) {
  if(Number.isSafeInteger(points)&&Number.isSafeInteger(goals)&&points>=goals&&goals>=0) return points-goals;
}

// Reuse only prior completed samples for the same player and club. Keep
// verification on its original short window. No roster evidence is retained.
export async function rollingNBA(players,kv,now,code) {
  // v1 could union disjoint windows. Retain it for rollback/audit, but do
  // not assert that its accumulated sample represents consecutive games.
  // The new Pages schema proves the short source segment against the club
  // schedule. Keep it separate from older sampled boxes during rollout.
  const proven=players.some(p=>Array.isArray(p.researchGames));
  const key=proven?"nba/rolling-splits/v3":"nba/rolling-splits/v2";
  const saved=await kv.get(key,"json")??[];
  const recent=t=>t<now&&now-t<90*86400000;
  const index=new Map(saved.map(([id,rows])=>[id,new Map(rows.filter(([t])=>recent(t)))]).filter(([,m])=>m.size));
  for(const p of players) {
    p.rolling30=[];p.rolling=[];
    if(!p.id||!p.team) continue;
    const id=JSON.stringify([String(p.id),code(p.team)]),prior=index.get(id)??new Map(),rows=new Map();
    for(const g of (proven?p.researchGames:p.games)??[]) {
      const t=Date.parse(g.date);
      if(!recent(t)||!Number.isFinite(g.minutes)||!(g.minutes>0&&g.minutes<=68)||g.values?.length!==4||!g.values.every(Number.isFinite)) continue;
      if(rows.has(t)&&JSON.stringify(rows.get(t))!==JSON.stringify(g.values)) rows.set(t,null);
      else rows.set(t,g.values);
    }
    if(!rows.size) continue;
    if(proven && prior.size){
      const newest=Math.max(...rows.keys()),oldest=Math.min(...rows.keys());
      const priorNewest=Math.max(...prior.keys()),priorOldest=Math.min(...prior.keys());
      // An older fragment cannot vouch for newer appearances. Preserve
      // the newer cache without publishing a sample from the older shard.
      if(priorNewest>newest)continue;
      // A missing date inside either observed range is contradictory.
      // Stop before the newest gap just as for a disputed box score.
      for(const t of prior.keys())if(t>=oldest&&t<=newest&&!rows.has(t))rows.set(t,null);
      for(const t of rows.keys())if(t>=priorOldest&&t<=priorNewest&&!prior.has(t))rows.set(t,null);
    }
    const overlap=[...rows].filter(([t])=>prior.has(t));
    const conflict=[...rows.values()].some(v=>v===null);
    // Only extend a same-athlete/club sample with a positively matching
    // completed game and no conflicting overlapping values. Never bridge
    // an unobserved stretch of the season or refresh timestamps.
    if(!conflict&&overlap.length&&overlap.every(([t,v])=>v&&JSON.stringify(v)===JSON.stringify(prior.get(t)))) {
      for(const [t,v] of prior) if(!rows.has(t)&&v)rows.set(t,v);
    } else if(prior.size&&Math.max(...prior.keys())>Math.max(...rows.keys())) {
      // An older nonmatching shard cannot replace a newer observed sample.
      // Do not publish either chain for this pass without fresh agreement.
      p.rolling30=[];p.rolling=[];
      continue;
    }
    const latest=[...rows].sort(([a],[b])=>b-a).slice(0,30);
    // Do not label older rows beyond a conflicting game as the last N.
    const boundary=latest.findIndex(([,v])=>v===null);
    const usable=boundary<0?latest:latest.slice(0,boundary);
    index.set(id,new Map(usable));
    p.rolling30=usable.map(([,v])=>v).reverse();
    p.rolling=p.rolling30.slice(-20);
  }
  if(players.length) await kv.put(key,JSON.stringify([...index].map(([k,m])=>[k,[...m]])),{expirationTtl:90*86400});
}

export function gameReports(summary,game,now) {
  const zoned=value=>typeof value==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value));
  if(!game?.id||String(summary?.header?.id)!==String(game.id)||summary.header?.competitions?.[0]?.status?.type?.state!=="pre"||
     !zoned(game.date)||!(Date.parse(game.date)>now)||!Array.isArray(summary.injuries)) return [];
  const rows=[];
  for(const group of summary.injuries) {
    if(!group?.team?.abbreviation||!Array.isArray(group.injuries)) continue;
    for(const r of group.injuries) {
      if(!r?.athlete?.displayName||!r.athlete.id||typeof r.status!=="string"||!r.status.trim()) continue;
      // Keep exact adverse declarations with an unknown clock for the
      // downstream exact athlete/game veto only. Never infer their time or
      // allow them to establish positive availability. A known stale or
      // future clock still cannot describe the current pregame report.
      const known=zoned(r.date),t=known?Date.parse(r.date):NaN;
      const adverse=/^(?:out|inactive|suspended|doubtful|questionable|gtd|day[\s-]+to[\s-]+day|game[\s-]+time decision)\b/i.test(r.status.trim());
      if(known?!(t<=now&&now-t<1800000):!adverse) continue;
      rows.push({player:r.athlete.displayName,id:String(r.athlete.id),team:group.team.abbreviation,eventId:String(game.id),
        eventStart:game.date,status:r.status,updatedAt:typeof r.date==="string"?r.date:null});
    }
  }
  return rows;
}

// Distribution of previously completed games. Keep the approval sample unchanged.
export function distribution(values,line,side) {
  if(!values.length||!values.every(Number.isFinite)||!Number.isFinite(line)) return;
  const sorted=[...values].sort((a,b)=>a-b),n=values.length,mean=avg(values);
  const median=(sorted[(n-1)>>1]+sorted[n>>1])/2;
  const wins=values.filter(v=>side==="MORE"?v>line:v<line).length;
  const pushes=values.filter(v=>v===line).length;
  const sd=n>1?Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(n-1)):null;
  return {n,mean,median,sd,wins,pushes,losses:n-wins-pushes,
    trimmed:n>=5?avg(sorted.slice(1,-1)):null,
    trend:n>=10?avg(values.slice(-5))-avg(values.slice(-10,-5)):null,
    low:sorted[Math.floor((n-1)*.1)],high:sorted[Math.ceil((n-1)*.9)]};
}
export function roleSplits(games,values,offer) {
  if(games.length!==values.length||!games.length) return;
  const recent=games[0],out=[];
  for(const [label,match] of [
    ["Home",g=>g.home===true],["Away",g=>g.home===false],
    ["Opponent",g=>g.opponent && g.opponent===g.nextOpponent],
    ["Similar minutes",g=>Math.abs(g.minutes-recent.minutes)<=4],
    ["Same starting role",g=>typeof recent.starter==="boolean" && g.starter===recent.starter],
    ["Teammate missing",g=>g.missing]]) {
    const a=values.filter((_,i)=>match(games[i]));
    if(a.length>=2) out.push({label,n:a.length,mean:avg(a),hits:a.filter(v=>offer.side==="MORE"?v>offer.line:v<offer.line).length});
  }
  return out;
}
