import {normal,recordQuoteIdentity,freshQuoteIdentityIds} from "./sport-checks.js";
import {independentBookPairs} from "./prop-evidence.js";
import {retainedPairs,requiresRetainedPairs} from "./sport-views.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";
const minute=60000;
const market=o=>JSON.stringify([o.league,String(o.eventId),o.eventStart,normal(o.player),o.period,o.market]);
export function target(offers,slot,now=slot) {
  // Never carry a reserved request across the UTC budget reset.
  if(new Date(slot).getUTCDate()!==new Date(slot+15*minute).getUTCDate()) return;
  const candidates=offers.filter(o=>o.tier==="standard"&&o.sport&&o.books>=1&&o.reference>.5&&
    !o.blockers?.includes("availability_hold")&&Date.parse(o.eventStart)>slot+17*minute&&
    Date.parse(o.eventStart)<=slot+45*minute);
  // Use the existing review on a side that can still qualify once its
  // participation is confirmed. This is a scheduling hint, never clearance.
  const waitingForParticipation=candidates.filter(o=>
    o.playerId&&o.eventId&&o.line%1===.5&&o.consensus?.directional===true&&o.consensus.probability>=.60&&
    Number.isInteger(o.history?.games)&&o.history.games>=(o.league==="NBA"?4:8)&&!o.history.reason&&
    o.blockers?.length===1&&o.blockers[0]==="availability_unverified"&&
    !(o.confirmedUntil>now)&&retainedPairs(o,now).length>=2);
  const priority=waitingForParticipation.length?waitingForParticipation:candidates;
  return priority.sort((a,b)=>Date.parse(a.eventStart)-Date.parse(b.eventStart)||
    b.books-a.books||b.reference-a.reference)[0]?.sport;
}

export function comparisons(quotes,now) {
  const groups=new Map(),identityEvidence=new Map();
  for(const q of quotes) {
    const t=Date.parse(q.updatedAt);
    if(!Number.isFinite(q.line)||!(t<=now&&t+30*minute>now)) continue;
    recordQuoteIdentity(identityEvidence,q,t);
    const k=market(q);
    if(!groups.has(k)) groups.set(k,new Map());
    const books=groups.get(k);
    if(!books.has(q.bookmakerKey)||books.get(q.bookmakerKey).t<t)
      books.set(q.bookmakerKey,{t,lines:new Set(),ids:new Set(),sides:new Set(),identifiedSides:new Set()});
    const b=books.get(q.bookmakerKey);
    if(b.t===t) {
      b.lines.add(q.line);b.sides.add(q.side);
      if(q.playerId!=null&&String(q.playerId)){b.ids.add(String(q.playerId));b.identifiedSides.add(q.side);}
    }
  }
  return o=>{
    const ids=freshQuoteIdentityIds(identityEvidence,o,now),id=o.playerId==null?"":String(o.playerId);
    if(!id&&ids.size>1)return;
    const competing=!!id&&[...ids].some(other=>other!==id);
    const books=independentBookPairs([...(groups.get(market(o))?.entries()??[])].map(([book,b])=>({...b,book})).filter(b=>b.lines.size===1&&b.sides.has("MORE")&&
      b.sides.has("LESS")&&b.ids.size<=1&&(!b.ids.size||!id||b.ids.has(id))&&
      (!competing||b.ids.has(id)&&b.identifiedSides.has("MORE")&&b.identifiedSides.has("LESS"))),r=>r.book,r=>r.t);
    if(books.length<2||(!o.playerId&&new Set(books.flatMap(b=>[...b.ids])).size>1)) return;
    const lines=books.map(b=>[...b.lines][0]).sort((a,b)=>a-b);
    const median=(lines[Math.floor(lines.length/2)]+lines[Math.floor((lines.length-1)/2)])/2;
    const gap=(median-o.line)*(o.side==="MORE"?1:-1);
    if(gap) return {median,gap,count:lines.length,until:Math.min(...books.map(b=>b.t))+30*minute};
  };
}

const availabilityVetoes=new Set(["availability_hold","player_id_conflict","ambiguous_player"]);
export const hasAvailabilityVeto=o=>o.blockers?.some(reason=>availabilityVetoes.has(reason));
export function applyAvailabilityVetoes(offers) {
  const personKeys=o=>[JSON.stringify([prizePicksLeague(o.league),Date.parse(o.eventStart),normal(o.player)]),
    ...(o.playerId==null?[]:[JSON.stringify([prizePicksLeague(o.league),Date.parse(o.eventStart),"id:"+o.playerId])])];
  const held=new Set(offers.filter(hasAvailabilityVeto).flatMap(personKeys));
  if(!held.size)return offers;
  return offers.map(o=>{
    const vetoed=hasAvailabilityVeto(o);
    if(!vetoed&&!personKeys(o).some(key=>held.has(key)))return o;
    const {score,confirmedUntil,clearance,clearanceEvidenceAt,expiresAt,...row}=o;
    return vetoed?row:{...row,blockers:[...(o.blockers??[]),"availability_hold"]};
  });
}

export function diagnose(feed,query,now) {
  const search=normal(query.trim().slice(0,100));
  if(feed.status!=="current"||search.length<2) return [];
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
  const today=day.format(now);
  const offers=applyAvailabilityVetoes(feed.offers.filter(o=>Date.parse(o.eventStart)>now&&
    day.format(Date.parse(o.eventStart))===today&&Date.parse(o.observedAt)<=now&&Date.parse(o.observedAt)+30*minute>now));
  const key=o=>JSON.stringify([market(o),o.playerId??null,o.tier,o.line,o.observedAt,o.side]);
  const samples=new Map();
  for(const o of offers) if(o.eventId && o.history?.rates?.length && normal(o.player).includes(search)) {
    const k=key(o);
    samples.set(k,samples.has(k)?null:o.history);
  }
  return offers.filter(o=>normal(o.player).includes(search))
    .sort((a,b)=>Number(b.tier==="standard")-Number(a.tier==="standard")||Number(normal(b.player)===search)-Number(normal(a.player)===search))
    .filter((o,i)=>i<30 || normal(o.player)===search).map(o=>{
      const {league,player,market,period,side,line,tier,observedAt,eventStart}=o;
      const reasons=new Set(o.blockers??[]);
      const checkedPairs=requiresRetainedPairs(o)?retainedPairs(o,now):null;
      const invalidPrices=checkedPairs!==null&&!checkedPairs.length;
      if(invalidPrices) reasons.add("no_fresh_exact_quote");
      if(o.quoteExpiry<=now||o.expiresAt<=now||o.confirmedUntil<=now) reasons.add("evidence_expired");
      if(o.rosterIssue&&!(o.confirmedUntil>now)) reasons.add(o.rosterIssue);
      if(!Number.isFinite(o.score)&&!reasons.size) reasons.add("evidence_unavailable");
      const row={league,player,market,period,side,line,tier,observedAt,eventStart,reasons:[...reasons]};
      if(!invalidPrices && o.quoteExpiry>now && o.consensus) {
        const {n,probability}=o.consensus;
        row.consensus={n,probability};
        if((o.consensus.directional||probability>.5)&&Number.isInteger(o.consensus.agree))
          row.consensus.agree=o.consensus.agree;
        row.quoteExpiry=o.quoteExpiry;
        if(Array.isArray(o.quotes)) row.quotes=checkedPairs??o.quotes;
      }
      for(const k of ["team","opponent","priceMove","firstPrice","simulation","empirical","volume","splits","workload","context","rosterIssue"])
        if(o[k]!==undefined) row[k]=o[k];
      if(o.confirmedUntil>now){
        row.confirmedUntil=o.confirmedUntil;
        if(o.clearance)row.clearance=o.clearance;
      }
      if(!invalidPrices&&o.expiresAt>now)row.expiresAt=o.expiresAt;
      if(o.history) row.history={games:o.history.games,hits:o.history.hits,rates:o.history.rates,stats:o.history.stats,forecast:o.history.forecast};
      // Reuse only the opposite side's observed counts at this exact line.
      // Ties never count as hits. Never infer approval from a past rate.
      if(!row.history && o.eventId && ["MORE","LESS"].includes(side)) {
        const h=samples.get(key({...o,side:side==="MORE"?"LESS":"MORE"}));
        const rates=h?.rates?.filter(w=>[w.n,w.hits,w.pushes].every(Number.isSafeInteger) &&
          w.n>0&&w.hits>=0&&w.pushes>=0&&w.hits+w.pushes<=w.n)
          .map(w=>({...w,hits:w.n-w.hits-w.pushes}));
        if(rates?.length) {
          const last=rates.at(-1);
          row.history={games:last.n,hits:last.hits,rates};
        }
      }
      if(o.move) row.move=o.move;
      return row;
    });
}

export function relationships(rows) {
  return rows.map((o,i)=>{
    const notes=[];
    rows.forEach((p,j)=>{
      if(i===j||o.league!==p.league||!o.eventId||String(o.eventId)!==String(p.eventId)||o.period!==p.period) return;
      const same=normal(o.player)===normal(p.player);
      const conflict=same&&o.market===p.market&&o.side!==p.side&&
        (o.side==="MORE"?o.line>=p.line:p.line>=o.line);
      notes.push((conflict?"Conflicting lines":same?"Same player":"Same event")+" #"+(j+1));
    });
    return notes;
  });
}

// Regulation possessions and score margins are proxies.
// Omit partial boxes and unpaired scoreboards.
export function environment(games,club,start) {
  const rows=games.filter(g=>g.club===club&&Date.parse(g.date)<start&&Number.isFinite(g.margin)&&Number.isFinite(g.pace));
  if(rows.length<3) return;
  return {n:rows.length,pace:rows.reduce((s,r)=>s+r.pace,0)/rows.length,
    large:rows.filter(r=>Math.abs(r.margin)>=15).length};
}
export function gameProfile(summary,game,code) {
  const pair=summary.boxscore?.teams;
  if(!game.status?.type?.completed||pair?.length!==2) return [];
  const values=pair.map(t=>{
    const stat=name=>(t.statistics??[]).find(r=>r.name===name)?.displayValue;
    const attempts=name=>Number(stat(name)?.split("-")[1]);
    const count=name=>/^\d+$/.test(stat(name))?Number(stat(name)):NaN;
    return attempts("fieldGoalsMade-fieldGoalsAttempted")+.44*attempts("freeThrowsMade-freeThrowsAttempted")-
      count("offensiveRebounds")+count("turnovers");
  });
  if(!values.every(x=>x>50&&x<175)||game.status?.period!==4) return [];
  const clubs=game.competitions?.[0]?.competitors;
  if(clubs?.length!==2||clubs.some(c=>!c.team?.abbreviation||!(Number(c.score)>0))) return [];
  return clubs.map((c,i)=>({club:code(c.team.abbreviation),date:game.date,margin:c.score-clubs[1-i].score,
    pace:(values[0]+values[1])/2}));
}

// Evaluate separately until there are paired finals. Production probabilities stay unchanged.
export function roleWorkload(rows,indices,starter) {
  if(typeof starter!=="boolean")return;
  const games=rows.filter(g=>g.starter===starter && Number.isFinite(g.minutes) && g.minutes>0 && g.minutes<=48 &&
    indices.every(i=>Number.isFinite(g.values?.[i])));
  if(games.length<4)return;
  const sample=games.slice(0,6);
  const total=sample.reduce((s,g)=>s+g.minutes,0);
  const rate=sample.reduce((s,g)=>s+indices.reduce((n,i)=>n+g.values[i],0),0)/total;
  const minutes=sample.map(g=>g.minutes).sort((a,b)=>a-b);
  const median=(minutes[Math.floor(minutes.length/2)]+minutes[Math.floor((minutes.length-1)/2)])/2;
  return {starter,n:sample.length,minutes:median,per36:36*rate,forecast:median*rate};
}
export function workload(rows,indices) {
  const sample=rows.filter(g=>g.minutes>0&&indices.every(i=>Number.isFinite(g.values?.[i])));
  if(sample.length<4) return;
  const mins=sample.reduce((s,g)=>s+g.minutes,0);
  const minutes=.5*(sample[0].minutes+sample[1].minutes)/2+.5*mins/sample.length;
  return {minutes,forecast:minutes*sample.reduce((s,g)=>s+indices.reduce((n,i)=>n+g.values[i],0),0)/mins};
}

// Isolate side and tier. Multiple simultaneous lines do not establish movement.
export function lastLines(rows,offers,now) {
  const groups=new Map();
  const key=o=>JSON.stringify([market(o),o.side]);
  for(const o of offers) {
    if(o.tier!=="standard"||!o.eventId||!Number.isFinite(o.line)||!(Date.parse(o.eventStart)>now)) continue;
    const k=key(o);
    groups.set(k,groups.has(k)?null:o);
  }
  for(const row of rows) {
    if(row.result!=="pending") continue;
    const o=groups.get(key(row)),t=Date.parse(o?.observedAt);
    if(!o||row.playerId&&String(row.playerId)!==String(o.playerId)||!(t<=now&&now-t<30*minute&&t>Date.parse(row.lastAt??row.observedAt))) continue;
    row.lastLine=o.line;row.lastAt=o.observedAt;
    if(o.quoteExpiry>now&&Number.isFinite(o.reference)) {
      row.lastPrice={p:o.reference,at:o.observedAt,line:o.line,books:o.books,agree:o.consensus?.agree,
        prices:o.quotes?.map(q=>[q.book,q.over,q.under,q.at])};
    }
  }
}
export function compareModels(rows,now) {
  const settled=rows.filter(r=>["win","push","loss"].includes(r.result)&&
    [r.actual,r.base,r.adjusted,r.minutesForecast].every(Number.isFinite));
  const groups=new Map();
  for(const r of settled) {
    const name=r.league+" "+r.market;
    const a=groups.get(name)??{name,n:0,base:0,adjusted:0,minutesForecast:0};
    a.n++;
    for(const k of ["base","adjusted","minutesForecast"]) a[k]+=Math.abs(r.actual-r[k]);
    groups.set(name,a);
  }
  const final=rows.filter(r=>Date.parse(r.eventStart)<=now && Date.parse(r.lastAt)<Date.parse(r.eventStart)&&
    Date.parse(r.eventStart)-Date.parse(r.lastAt)<=30*minute&&Number.isFinite(r.lastLine));
  const prices=final.filter(r=>r.tier==="standard" && r.books>=2 && r.lastPrice?.books>=2 &&
    r.lastPrice.line===r.line && r.lastPrice.at===r.lastAt && r.lastLine===r.line &&
    Date.parse(r.lastAt)>r.capturedAt && [r.consensus,r.lastPrice.p].every(p=>Number.isFinite(p)&&p>0&&p<1));
  const closing={n:prices.length,points:prices.length?
    100*prices.reduce((s,r)=>s+r.lastPrice.p-r.consensus,0)/prices.length:null};
  const roleGroups=new Map();
  for(const r of settled)if(r.league==="NBA" && Number.isFinite(r.roleForecast)){
    const g=roleGroups.get(r.market)??{market:r.market,n:0,baseline:0,role:0};
    g.n++;g.baseline+=Math.abs(r.actual-r.minutesForecast);g.role+=Math.abs(r.actual-r.roleForecast);
    roleGroups.set(r.market,g);
  }
  return {closing,roles:[...roleGroups.values()].map(g=>({...g,baseline:g.baseline/g.n,role:g.role/g.n})),paired:[...groups.values()].map(a=>({...a,base:a.base/a.n,adjusted:a.adjusted/a.n,minutesForecast:a.minutesForecast/a.n})),
    late:final.length,better:final.filter(r=>(r.lastLine-(r.opening?.line??r.line))*(r.side==="MORE"?1:-1)>0).length,
    same:final.filter(r=>r.lastLine===(r.opening?.line??r.line)).length};
}

// Only explicit game roster declarations with a provider observation can supplement
// team reports. Do not interpret season-roster membership as game eligibility.
export function rosterReports(summary,game,now) {
  if(!game.id||String(summary.header?.id)!==String(game.id)||summary.header?.competitions?.[0]?.status?.type?.state!=="pre"||
     !(Date.parse(game.date)>now)||!Array.isArray(summary.rosters)) return [];
  const rows=[];
  for(const group of summary.rosters) {
    if(!group.team?.abbreviation||!Array.isArray(group.roster)) continue;
    for(const r of group.roster) {
      const status=r.status?.name??r.status,at=r.lastUpdated;
      if(!r.athlete?.id||!r.athlete.displayName||!["Active","Available","Inactive","Out","Suspended"].includes(status)||
        !/(Z|[+-]\d\d:\d\d)$/.test(at)||!(Date.parse(at)<=now&&now-Date.parse(at)<30*minute)) continue;
      rows.push({team:group.team.abbreviation,id:String(r.athlete.id),player:r.athlete.displayName,status,eventId:String(game.id),
        eventStart:game.date,updatedAt:at});
    }
  }
  return rows;
}

// First observed on LPPE, which can be later than the provider open.
export function openingLines(offers,prior) {
  const key=o=>JSON.stringify([market(o),o.side,o.playerId??null]);
  const first=new Map();
  for(const o of prior) if(o.tier==="standard"&&o.eventId) {
    const k=key(o);
    first.set(k,first.has(k)?null:o.opening??{at:o.observedAt,line:o.line});
  }
  for(const o of offers) if(o.tier==="standard"&&o.eventId) {
    const open=first.get(key(o));
    if(open&&Date.parse(open.at)<=Date.parse(o.observedAt)&&Number.isFinite(open.line)) o.opening=open;
  }
}
