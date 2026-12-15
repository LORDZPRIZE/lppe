import {pregameObservations} from "./nba-projection-research.js";
import {percentilePlaces, placeShare} from "./fanduel-contest-metrics.js";
import {buildLineups,profiles,unavailable,nameVariant,samePlayerName,teamCode} from "./fanduel-optimizer.js";
import {selectTournamentPortfolio} from "./fanduel-nfl-tournament.js";

const profile = profiles.NBA;
const key = ids => JSON.stringify([...ids].sort());
const identity = (name,team) => teamCode(team)+":"+nameVariant(name);
const bounded = (x,low,high) => Math.max(low,Math.min(high,x));

// Points, rebounds and assists are a volatility proxy only. Shrink small
// samples toward the original per-minute spread, keeping the mean fixed.
export function recentRateSpread(games) {
  const rates=[];
  for (const {minutes,values:v} of games) {
    if (minutes<12 || !Array.isArray(v) || v.length<3 ||
        !v.slice(0,3).every(x=>Number.isFinite(x)&&x>=0)) continue;
    rates.push((v[0]+1.2*v[1]+1.5*v[2])/minutes);
  }
  const n=rates.length;
  if (n<4) return null;
  const mean=rates.reduce((a,b)=>a+b,0)/n;
  if (!(mean>0)) return null;
  const cv2=rates.reduce((a,x)=>a+(x/mean-1)**2,0)/(n-1);
  const variance=bounded(Math.log1p(cv2)-.09**2,.14**2,.4**2);
  return Math.sqrt((12*.24**2+n*variance)/(12+n));
}

export function addRotations(players,history,now) {
  const byName = new Map();
  for (const row of history ?? []) {
    if (!row?.player || !row.team) continue;
    const id = identity(row.player,row.team);
    byName.set(id,byName.has(id) ? null : row);
  }
  const counts = new Map();
  for (const player of players) {
    const id=identity(player.name,player.team);
    counts.set(id,(counts.get(id) ?? 0)+1);
  }
  return players.map(player => {
    const id=identity(player.name,player.team);
    const row = byName.get(id);
    if (counts.get(id)!==1 || !row || !samePlayerName(player.name,row.player)) return player;
    const games = pregameObservations(row.games,now,{limit:6});
    if (!games || games.length<3) return player;
    return {...player,recentSpread:recentRateSpread(games),rotation:games.map(({minutes,starter}) => ({minutes,starter}))};
  });
}

function generator(seed) {
  return () => ((seed=(Math.imul(1664525,seed)+1013904223)>>>0)+0.5)/4294967296;
}
function normal(random) {
  return Math.sqrt(-2*Math.log(random()))*Math.cos(2*Math.PI*random());
}

export function nbaRoleProjections(players) {
  const absent = players.filter(p => unavailable(p.status) && p.rotation?.[0].starter);
  return players.map(p => {
    const games = p.rotation?.filter(g=>Number.isFinite(g.minutes) && g.minutes>0 && g.minutes<=68);
    if (!games || games.length<3) return p;
    const avg = games.reduce((n,g)=>n+g.minutes,0)/games.length;
    const recent = games.slice(0,3).reduce((n,g)=>n+g.minutes,0)/3;
    const starter = p.confirmedStarter ?? games[0].starter;
    const role = games.filter(g=>typeof starter==="boolean" && g.starter===starter);
    const roleMean = role.length>=2 ? role.reduce((n,g)=>n+g.minutes,0)/role.length : recent;
    const opening = absent.some(a=>a.team===p.team && a.positions.some(pos=>p.positions.includes(pos)));
    const minutes = bounded(.55*recent+.45*roleMean+(opening ? 1.5 : 0),1,44);
    const spread = Math.sqrt(games.reduce((n,g)=>n+(g.minutes-avg)**2,0)/games.length);
    // A current external projection can already reflect a rotation change.
    const points = p.source==="FanDuel FPPG" ? p.points*bounded(minutes/avg,.8,1.2) : p.points;
    return {...p,points,minutes,starter,minuteSpread:bounded(spread,2,12)};
  });
}

// Balance only rotations with enough observed playing time to represent a team.
export function teamRotations(players) {
  const groups=new Map();
  players.forEach((p,i)=>{
    if (!p.team || unavailable(p.status)) return;
    const indices=groups.get(p.team) || [];
    indices.push(i);
    groups.set(p.team,indices);
  });
  return [...groups.values()].filter(indices=>{
    if (indices.length<8 || !indices.every(i=>Number.isFinite(players[i].minutes) && players[i].minutes>0)) return false;
    const minutes=indices.reduce((sum,i)=>sum+players[i].minutes,0);
    return minutes>=200 && minutes<=280;
  });
}

export function balanceMinutes(indices,played,weights,overtime) {
  const cap=overtime ? 53 : 48;
  let remaining=5*cap;
  let open=indices;
  // Weighted redistribution preserves role differences when teammates lose minutes.
  while (open.length) {
    const delta=remaining-open.reduce((sum,i)=>sum+played[i],0);
    const totalWeight=open.reduce((sum,i)=>sum+weights[i],0);
    const next=[];
    for (const i of open) {
      const adjusted=played[i]+delta*weights[i]/totalWeight;
      played[i]=bounded(adjusted,0,cap);
      if (played[i]===adjusted) next.push(i);
      else remaining-=played[i];
    }
    if (next.length===open.length) break;
    open=next;
  }
}

function sampleScores(players,scenarioRandom,outcomes,rotations) {
  const games=new Map();
  const played=new Float64Array(players.length);
  const multiplier=new Float64Array(players.length);
  const weights=new Float64Array(players.length);
  players.forEach((p,i)=>{
    const id=p.game||p.team;
    if(!games.has(id)) games.set(id,{pace:normal(scenarioRandom),script:scenarioRandom()});
    const {pace,script}=games.get(id);
    const starter=p.confirmedStarter ?? p.starter ?? (p.minutes>=28 || (!p.minutes && p.points>=28));
    const minutes=p.minutes || (starter?32:20);
    const shift=script<.06 ? (starter?4:1) : script>.84 ? (starter?-5:3) : 0;
    played[i]=bounded(minutes+shift+(p.minuteSpread||5)*normal(scenarioRandom),0,script<.06?53:48);
    weights[i]=minutes;
    const sigma=p.rateSpread ?? .24;
    const rate=sigma*normal(scenarioRandom)+.09*pace;
    multiplier[i]=unavailable(p.status) ? 0 : Math.max(0,p.points||0)/minutes*Math.exp(rate-.033-(sigma**2-.24**2)/2);
  });
  for (const indices of rotations) {
    const p=players[indices[0]];
    balanceMinutes(indices,played,weights,games.get(p.game||p.team).script<.06);
  }
  for (let i=0;i<players.length;i++) outcomes[i]=Math.round(played[i]*multiplier[i]*10);
}

function opponentField(players,size,random,adjustments) {
  const eligible = players.map((p,i)=>({p,i})).filter(({p})=>p.points>0 && !unavailable(p.status));
  const slots = profile.roster.map(([,positions])=>{
    let sum=0;
    const options=eligible.filter(({p})=>p.positions.some(pos=>positions.includes(pos))).map(({p,i})=>{
      const weight = Number.isFinite(p.ownership) ? bounded(p.ownership,.002,.98) :
        bounded((p.points/32)**2*(p.points/Math.max(1,p.salary/1000)/5)**2,.01,8);
      sum+=weight*(adjustments?.[i] ?? 1);
      return {i,end:sum};
    });
    return {options,sum};
  }).sort((a,b)=>a.options.length-b.options.length);
  const field=[];
  for (let attempt=0;attempt<size*60 && field.length<size;attempt++) {
    const picks=[],teams=new Map();
    let salary=0;
    for (const {options,sum} of slots) {
      if (!options.length) break;
      let added=false;
      for (let retry=0;retry<12;retry++) {
        const target=random()*sum;
        const i=options.find(o=>o.end>=target).i;
        const p=players[i];
        if (picks.includes(i) || (teams.get(p.team)||0)>=4 || salary+p.salary>60000) continue;
        picks.push(i);salary+=p.salary;teams.set(p.team,(teams.get(p.team)||0)+1);added=true;break;
      }
      if (!added) break;
    }
    if (picks.length===9 && teams.size>=3) field.push(picks);
  }
  return field;
}

function ownershipFit(players) {
  const targets=players.map(p=>p.points>0 && !unavailable(p.status) && Number.isFinite(p.ownership) ? p.ownership : null);
  if (!targets.some(t=>t!==null)) return null;
  const factors=new Float64Array(players.length).fill(1);
  let bestError=Infinity;
  let best;
  // Iterate on small legal fields. Salary and roster constraints alter marginal selection rates.
  for (let pass=0;pass<5;pass++) {
    const field=opponentField(players,512,generator(33921),factors);
    if (field.length<512) break;
    const observed=new Uint32Array(players.length);
    for (const roster of field) for (const id of roster) observed[id]++;
    let error=0;
    for (const [i,target] of targets.entries()) {
      if (target!==null) error+=Math.abs(target-observed[i]/field.length);
    }
    if (error<bestError) {bestError=error;best=factors.slice();}
    for (const [i,target] of targets.entries()) {
      if (target===null) continue;
      const ratio=(target+.005)/(observed[i]/field.length+.005);
      factors[i]=bounded(factors[i]*bounded(Math.sqrt(ratio),.5,2),.05,20);
    }
  }
  return best;
}

function comparisonBatch(players,field,mapped,rotations,seed,top3Places) {
  const random=generator(seed);
  const outcomes=new Int32Array(players.length);
  const hits=[0,0], firsts=[0,0], top3=[0,0], scenarios=512;
  const needed=Math.max(20,top3Places);
  const score=indices=>indices.reduce((sum,i)=>sum+outcomes[i],0);
  for(let n=0;n<scenarios;n++) {
    sampleScores(players,random,outcomes,rotations);
    const best=mapped.map(rosters=>Math.max(...rosters.map(score)));
    const above=[0,0];
    for(const roster of field) {
      const value=score(roster);
      if (value>best[0]) above[0]++;
      if (value>best[1]) above[1]++;
      if (above[0]>=needed && above[1]>=needed) break;
    }
    for (const [i,higherScores] of above.entries()) {
      if (higherScores===0) firsts[i]++;
      if (higherScores<20) hits[i]++;
      if (higherScores<top3Places) top3[i]++;
    }
  }
  return {scenarios,tournamentHits:hits[0],projectionHits:hits[1],
    tournamentFirsts:firsts[0],projectionFirsts:firsts[1],tournamentTop3:top3[0],projectionTop3:top3[1]};
}

function comparePortfolios(players,index,field,portfolios,rotations,seedFor) {
  const mapped=portfolios.map(portfolio=>portfolio.map(lineup=>[...lineup.ids].map(id=>index.get(id))));
  const top3Places=percentilePlaces(field.length+mapped[0].length);
  const batches=[83713,591811,419431,793099].map(seed=>comparisonBatch(players,field,mapped,rotations,seedFor(seed),top3Places));
  const total={scenarios:0,tournamentHits:0,projectionHits:0,tournamentFirsts:0,projectionFirsts:0,tournamentTop3:0,projectionTop3:0};
  for (const batch of batches) {
    for (const key of Object.keys(total)) total[key]+=batch[key];
  }
  return {...total,top3Places,batches};
}

export function buildNBATournament(raw,count,difference,limit,options={}) {
  const seed=options.seed ?? 0;
  if (!Number.isInteger(seed) || seed<0 || seed>0xffffffff) throw new Error("NBA scenario seed must be an unsigned 32-bit integer.");
  const seedFor=base=>(base ^ seed)>>>0;
  const entries=Number(options.fieldSize ?? 1000);
  if (!Number.isInteger(entries)||entries<=count||entries>50000) throw new Error("Choose a field larger than your portfolio, up to 50,000 entries.");
  const target = ["first","top3"].includes(options.target) ? options.target : "top20";
  const top3Places = percentilePlaces(entries);
  if (target === "top3" && !top3Places) throw new Error("A top-3% target needs at least 34 total entries.");
  const projectedPlayers=nbaRoleProjections(raw).sort((a,b)=>a.id.localeCompare(b.id));
  const withSpread=recent=>projectedPlayers.map(p=>({...p,
    rateSpread:recent && Number.isFinite(p.recentSpread) ? bounded(p.recentSpread,.14,.4) : .24
  }));
  const players=withSpread(options.recentRate);
  const rotations=teamRotations(players);
  const alternative=withSpread(!options.recentRate);
  const searchOptions={...options,exactFirst:!options.bounded};
  const baseline=buildLineups(raw,count,difference,limit,"NBA",searchOptions);
  if (!baseline.lineups.length) return baseline;
  const index=new Map(players.map((p,i)=>[p.id,i]));
  const candidates=new Map();
  const add=lineup=>{
    const picks=lineup.picks.map(pick=>({...pick,player:players[index.get(pick.player.id)]}));
    candidates.set(key(lineup.ids),{...lineup,picks,points:picks.reduce((s,p)=>s+p.player.points,0)});
  };
  baseline.lineups.forEach(add);
  const adjusted = players.some(p=>p.rotation?.length && p.source==="FanDuel FPPG");
  const projected = adjusted ? buildLineups(players,count,difference,limit,"NBA",searchOptions) : baseline;
  projected.lineups.forEach(add);
  let limited=baseline.limited || projected.limited;
  const random=generator(seedFor(77419));
  for(let batch=0;batch<8;batch++) {
    const pool=players.map(p=>({...p,points:Number.isFinite(p.points) ? p.points*Math.exp(.22*normal(random)) : NaN,maxExposure:100}));
    const varied=buildLineups(pool,Math.min(6,count+1),1,Math.min(limit,40000),"NBA");
    limited ||= varied.limited;
    varied.lineups.forEach(add);
  }
  const sampled=new Int32Array(players.length);
  const gameRandom=generator(seedFor(43817));
  for(let batch=0;batch<4;batch++) {
    sampleScores(players,gameRandom,sampled,rotations);
    const pool=players.map((p,i)=>({...p,maxExposure:100,
      points:Number.isFinite(p.points) ? .55*p.points+.45*sampled[i]/10 : NaN}));
    const varied=buildLineups(pool,Math.min(5,count+1),1,Math.min(limit,40000),"NBA");
    limited ||= varied.limited;
    varied.lineups.forEach(add);
  }
  options.onPhase?.("Modeling opponent lineups…");
  let factors=ownershipFit(players);
  const size=entries-count;
  let field=opponentField(players,size,generator(seedFor(67211)),factors);
  if (field.length<size && factors) {
    factors=null;
    field=opponentField(players,size,generator(seedFor(67211)));
  }
  if (field.length<size) throw new Error("Insufficient eligible players to model the requested NBA field.");
  options.onPhase?.("Simulating finishes and ranking lineups…");
  const counts = new Uint32Array(players.length);
  const freq=new Map();
  for(const lineup of field) {
    for (const i of lineup) counts[i]++;
    const k=key(lineup.map(i=>players[i].id));
    freq.set(k,(freq.get(k)||0)+1);
  }
  const scenarios=512;
  const shares=new Map();
  const items=[...candidates.values()].map(lineup=>{
    const first=new Float64Array(scenarios);
    shares.set(lineup.ids,first);
    return {lineup,indices:[...lineup.ids].map(id=>index.get(id)),first,hits:new Uint8Array(scenarios),scores:[],wins:0,top:0,top20:0,top3:0};
  });
  const outcomes=new Int32Array(players.length), opponents=new Int32Array(field.length);
  const playerScores=players.map(()=>new Int32Array(scenarios));
  const scenarioRandom=generator(seedFor(78602));
  const pairedRandom=generator(seedFor(78602)),paired=new Int32Array(players.length);
  const pairedScores=players.map(p=>Number.isFinite(p.recentSpread)?new Int32Array(scenarios):null);
  const boundary = (value,inclusive) => {
    let low=0, high=opponents.length;
    while (low<high) {
      const mid=(low+high)>>>1;
      if (opponents[mid]<value || (inclusive && opponents[mid]===value)) low=mid+1;
      else high=mid;
    }
    return low;
  };
  const score=ids=>outcomes[ids[0]]+outcomes[ids[1]]+outcomes[ids[2]]+outcomes[ids[3]]+outcomes[ids[4]]+outcomes[ids[5]]+outcomes[ids[6]]+outcomes[ids[7]]+outcomes[ids[8]];
  for(let n=0;n<scenarios;n++) {
    sampleScores(players,scenarioRandom,outcomes,rotations);
    if (pairedScores.some(Boolean)) {
      sampleScores(alternative,pairedRandom,paired,rotations);
      pairedScores.forEach((scores,i)=>{if(scores)scores[n]=paired[i];});
    }
    for (let i=0;i<players.length;i++) playerScores[i][n]=outcomes[i];
    for(let i=0;i<field.length;i++) opponents[i]=score(field[i]);
    opponents.sort();
    const max=opponents.at(-1);
    const tied=field.length-boundary(max,false);
    const top=opponents[field.length-Math.max(1,percentilePlaces(entries,10))] ?? -Infinity;
    const cutoff3=top3Places ? opponents[field.length-top3Places] ?? -Infinity : Infinity;
    const cutoff20=field.length<20 ? -Infinity : opponents[field.length-20];
    for(const item of items) {
      const value=score(item.indices);
      item.scores.push(value/10);
      if(value>=top)item.top++;
      const share=value>max?1:value===max?1/(1+tied):0;
      const hit=Number(value>=cutoff20);
      const hit3=Number(value>=cutoff3);
      if (hit3) {
        const above=field.length-boundary(value,true);
        item.top3+=placeShare(above,field.length-boundary(value,false)-above+1,top3Places);
      }
      item.hits[n]=hit; item.top20+=hit; item.wins+=share;
      item.first[n]=target === "top3" ? hit3 : target === "first" ? share : hit;
    }
  }
  const ranked=items.map(({lineup,scores,wins,top,top20,top3})=>({...lineup,tournament:{
    win:wins/scenarios,top20:top20/scenarios,top3:top3/scenarios,top:top/scenarios,duplicates:freq.get(key(lineup.ids))||0,
    ceiling:scores.sort((a,b)=>a-b)[Math.ceil(.9*scenarios)-1]
  }})).sort((a,b)=>(target === "top3" ? b.tournament.top3-a.tournament.top3 : 0)||b.tournament.win-a.tournament.win||b.tournament.top-a.tournament.top||b.points-a.points);
  const limits=new Map(players.map(p=>[p.id,p.selection==="lock"?count:Math.floor(count*Math.min(options.exposure??100,p.maxExposure??100)/100)]));
  const pool={scenarios,target,top3Places,opponents:field.length,fieldPlayers:players.filter(p=>p.points>0&&!unavailable(p.status)).length,
    ownershipPlayers:players.filter(p=>p.points>0&&!unavailable(p.status)&&Number.isFinite(p.ownership)).length,
    firstPlaceShares:shares,lineups:ranked};
  let result=selectTournamentPortfolio(pool,limits,count,difference,limited);
  if(result.lineups.length<baseline.lineups.length) {
    const keys=new Set(baseline.lineups.map(l=>key(l.ids)));
    result=selectTournamentPortfolio({...pool,lineups:ranked.filter(l=>keys.has(key(l.ids)))},limits,count,difference,limited);
  }
  const ownershipForecast=players.map((p,i)=>({id:p.id,name:p.name,salary:p.salary,
    role:p.confirmedStarter===true ? "Confirmed starter" : p.confirmedStarter===false ? "Confirmed bench" :
      p.starter===true ? "Recent starter" : p.starter===false ? "Recent bench" : "Role unknown",
    rateModel:options.recentRate?"recent":"standard",
    alternateP90:pairedScores[i] && p.points>0 && !unavailable(p.status) ? pairedScores[i].sort()[Math.ceil(.9*scenarios)-1]/10 : null,
    p90:p.points>0 && !unavailable(p.status) ? playerScores[i].sort()[Math.ceil(.9*scenarios)-1]/10 : null,
    estimate:counts[i]/field.length,input:Number.isFinite(p.ownership)?p.ownership:null}));
  const covered = new Uint8Array(scenarios);
  for (const lineup of result.lineups) {
    const item=items.find(candidate=>candidate.lineup.ids===lineup.ids);
    item.hits.forEach((hit,i)=>{ if(hit)covered[i]=1; });
  }
  result.simulation.seed=seed;
  result.simulation.balancedTeams=rotations.length;
  result.simulation.coverage=covered.reduce((sum,v)=>sum+v,0)/scenarios;
  if (result.lineups.length && result.lineups.length===baseline.lineups.length) {
    const testField=opponentField(players,entries-result.lineups.length,generator(seedFor(92481)),factors);
    if (testField.length===entries-result.lineups.length) {
      const original=options.originalIds;
      if (Array.isArray(original) && original.length===result.lineups.length &&
          original.every(ids=>Array.isArray(ids) && ids.length===9 && new Set(ids).size===9 && ids.every(id=>index.has(id)))) {
        result.simulation.newsComparison=comparePortfolios(players,index,testField,
          [result.lineups,original.map(ids=>({ids}))],rotations,seedFor);
      }
      result.simulation.comparison=comparePortfolios(players,index,testField,[result.lineups,baseline.lineups],rotations,seedFor);
    }
  }
  return {...result,ownershipForecast,highestProjected:candidates.get(key((projected.lineups[0] ?? baseline.lineups[0]).ids)),baseline:baseline.lineups};
}
