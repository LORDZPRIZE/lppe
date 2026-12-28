// Cache-only research diagnostics. A missing league is not proof that no props exist.
import {measuredClearance,measuredHistory} from "./prop-audit.js";
import {commonPrizePicksLeagues,prizePicksLeague} from "../prizepicks-leagues.js";

const scheduled = Object.freeze({
  NBA:"nba",NFL:"nfl",MLB:"mlb",NHL:"nhl",WNBA:"wnba",CFB:"cfb",CBB:"ncaam",WCBB:"ncaaw",
  SOCCER:"soccer",TENNIS:"tennis",MMA:"mma",UFC:"mma",PGA:"pga",F1:"motorsport",NASCAR:"motorsport",CRICKET:"cricket",CS2:"esports",LOL:"esports",VALORANT:"esports",DOTA2:"esports",COD:"esports"
});
const priceReady=(o,now)=>Number.isFinite(o.consensus?.probability)&&o.consensus.probability>0&&
  o.consensus.probability<1&&Number.isInteger(o.consensus.n)&&o.consensus.n>0&&o.quoteExpiry>now;
const identity=o=>JSON.stringify([o.eventId??o.eventStart,o.playerId??o.player,o.market,o.period,o.tier,o.line,o.side]);
export function coverageInventory(offers,reports,now,eligible,topTen) {
  const groups=new Map(commonPrizePicksLeagues.map(s=>[s,new Map()]));
  for(const o of offers) {
    const league=prizePicksLeague(o.league);
    if(!league) continue;
    if(!groups.has(league)) groups.set(league,new Map());
    const rows=groups.get(league),id=identity(o),prior=rows.get(id);
    if(!prior || Number(priceReady(o,now))>Number(priceReady(prior,now)) ||
      priceReady(o,now)===priceReady(prior,now)&&Date.parse(o.observedAt)>Date.parse(prior.observedAt)) rows.set(id,o);
  }
  const count=rows=>{
    const out={sides:rows.length,more:0,less:0,priced:0,twoBooks:0,history:0,history8Plus:0,confirmed:0,verified:0};
    for(const o of rows) {
      if(o.side==="MORE")out.more++;
      if(o.side==="LESS")out.less++;
      if(priceReady(o,now)){out.priced++;if(o.consensus.n>=2)out.twoBooks++;}
      if(measuredHistory(o))out.history++;
      if(measuredHistory(o,8))out.history8Plus++;
      if(measuredClearance(o,now))out.confirmed++;
      if(eligible(o))out.verified++;
    }
    return out;
  };
  return [...groups].map(([league,items])=>{
    const rows=[...items.values()],marketGroups=new Map();
    for(const o of rows) {
      const key=JSON.stringify([o.market,o.period,o.tier]);
      if(!marketGroups.has(key))marketGroups.set(key,[]);
      marketGroups.get(key).push(o);
    }
    const source=scheduled[league],report=source?reports?.[source]:null;
    return {league,source:source??null,report:report??null,
      status:rows.length?"observed":!source?"not_configured":report?"no_current_rows":"not_observed",
      ...count(rows),topTen:topTen.filter(o=>prizePicksLeague(o.league)===league).length,
      markets:[...marketGroups.values()].map(rows=>({market:rows[0].market,period:rows[0].period,tier:rows[0].tier,...count(rows)}))
        .sort((a,b)=>b.sides-a.sides||a.market.localeCompare(b.market))};
  });
}

// Retrospective current-line probability research, never an approval score.
// Each prediction uses only earlier observations; a historical sportsbook line
// is NOT inferred from today's line. Report both baselines, no automatic promotion.
export function historicalLineResearch(values,line,side) {
  if(!Number.isFinite(line)||Math.abs(line%1)!==.5||!["more","less"].includes(side)||
    !Array.isArray(values)||values.length<8||!values.every(Number.isFinite))return null;
  const outcomes=values.map(v=>Number(side==="more"?v>line:v<line));
  const smooth=ys=>(ys.reduce((a,b)=>a+b,0)+2)/(ys.length+4);
  let full=0,recent=0,n=0;
  for(let i=5;i<outcomes.length;i++){
    const y=outcomes[i],past=outcomes.slice(0,i);
    full+=(smooth(past)-y)**2;
    recent+=(smooth(past.slice(-5))-y)**2;
    n++;
  }
  return {version:"current-line-history-v1",n:values.length,windows:n,
    fullProbability:smooth(outcomes),recentProbability:smooth(outcomes.slice(-5)),
    fullBrier:full/n,recentBrier:recent/n,scope:"retrospective_current_line"};
}
