// Use paired observations from final logs. Resampling each row 10,000
// times would leave this finite empirical distribution unchanged.
export function matchup(rows,line) {
  if(rows.length<5) return;
  const side=line.sides[0].side;
  const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const values=rows.map(g=>g.value),mean=avg(values),latest=rows.at(-1);
  const club=latest.playerTeam;
  const opponent=club && club===line.homeName?line.awayName:club && club===line.awayName?line.homeName:null;
  const labels=[
    ["Home",g=>g.home===true],["Away",g=>g.home===false],
    ["Opponent",g=>opponent && g.opponent===opponent],
    ["Season sample",g=>latest.season&&g.season===latest.season],
    ["Starting pitcher",g=>g.pitcher===1],["Relief",g=>g.pitcher===0]];
  const splits=[];
  for(const [label,match] of labels) {
    const sample=rows.filter(match).map(g=>g.value);
    if(sample.length>=2) splits.push({label,n:sample.length,mean:avg(sample),
      hits:sample.filter(v=>side==="more"?v>line.line:v<line.line).length});
  }
  const usage=latest.unit;
  const volumes=rows.filter(g=>g.unit===usage&&g.volume>0);
  let volume;
  if(usage&&volumes.length>=5) {
    const recent=avg(volumes.slice(-3).map(g=>g.volume)),base=avg(volumes.map(g=>g.volume));
    volume={usage,recent,base};
  }
  // Weight observations once even where opponent and venue overlap.
  const atHome=opponent?club===line.homeName:null;
  const pool=rows.map(g=>{
    const same=opponent && g.opponent===opponent && splits.some(s=>s.label==="Opponent");
    const venue=atHome!==null && g.home===atHome;
    const comparable=volume && g.unit===usage && Math.abs(g.volume-volume.recent)<=.2*volume.recent;
    return {v:g.value,w:1+Math.max(same ? .5 : 0,venue ? .2 : 0,comparable ? .3 : 0)};
  }).sort((a,b)=>a.v-b.v);
  const total=pool.reduce((s,g)=>s+g.w,0);
  const probability=test=>pool.reduce((s,g)=>s+(test(g.v)?g.w:0),0)/total;
  const quantile=q=>{let cumulative=0;for(const g of pool) if((cumulative+=g.w)>=q*total) return g.v;return pool.at(-1).v;};
  const estimate=pool.reduce((s,g)=>s+g.w*g.v,0)/total;
  const trial=workloadTrial(rows,line,opponent,volume);
  return {splits,volume,...(trial?{trial}:{}),empirical:{n:rows.length,mean:estimate,base:mean,range:[.1,.5,.9].map(quantile),
    more:probability(v=>v>line.line),less:probability(v=>v<line.line),push:probability(v=>v===line.line)}};
}
export function gameFeatures(g,line) {
  const unit=({"Passing yards":"passing_attempts","Passing touchdowns":"passing_attempts",
    "Interceptions thrown":"passing_attempts","Pass completions":"passing_attempts",
    "Rushing touchdowns":"rushing_attempts","Receiving touchdowns":"targets","Rushing yards":"rushing_attempts",
    "Receptions":"targets","Receiving yards":"targets","Shots on goal":"time_on_ice_minutes",
    "Saves":"shots_against","Hits":"at_bats","Total bases":"at_bats","Pitcher strikeouts":"outs"})[line.market]??
    (["NBA","CBB","WCBB","WNBA"].includes(line.league)?"minutes":undefined);
  return {unit,volume:unit&&Number.isFinite(g.stats?.[unit])?g.stats[unit]:null,
    season:g.season,home:g.is_home,playerTeam:g.player_team,opponent:g.opponent,pitcher:g.stats?.pitcher_started};
}

// Conditional empirical trial. Project opportunities independently of book prices.
// Keep low-volume games, but exclude absent or unmeasured workloads.
export function workloadTrial(rows,line,opponent,volume){
 if(!volume||!Number.isFinite(line.line)||!Number.isFinite(volume.recent)||!Number.isFinite(volume.base))return;
 const recent=rows.filter(g=>g.unit===volume.usage&&Number.isFinite(g.volume)&&g.volume>0&&Number.isFinite(g.value)).slice(-20);
 if(recent.length<8)return;
 if(!(volume.base>0&&volume.recent>0))return;
 // Use the player's measured variation to temper short-lived workload spikes.
 const sorted=recent.map(g=>g.volume).sort((a,b)=>a-b);
 const typical=sorted[Math.floor(sorted.length/2)];
 const deviation=sorted.reduce((n,x)=>n+Math.abs(x-typical),0)/sorted.length;
 const reliability=.5/(1+deviation/typical);
 const target=volume.base+reliability*(volume.recent-volume.base);
 const rate=recent.reduce((n,g)=>n+g.value,0)/recent.reduce((n,g)=>n+g.volume,0);
 const rest=Date.parse(line.eventStart)-rows.at(-1).at;
 const restHours=Number.isFinite(rest)&&rest>0?rest/3600000:null;
 const sameOpponent=opponent?recent.filter(g=>g.opponent===opponent).length:0;
 const home=opponent&&recent.at(-1).playerTeam?line.homeName===recent.at(-1).playerTeam:null;
 const games=recent.map((g,i)=>{
   const role=.5*(g.volume+target);
   const value=role*(g.value+rate*volume.base*.25)/(g.volume+volume.base*.25);
   const gap=(g.at-recent[i-1]?.at)/3600000;
   const similar=restHours!=null&&gap>0&&Math.abs(gap-restHours)<=12;
   const matchupWeight=sameOpponent>=2&&g.opponent===opponent?.4*sameOpponent/(sameOpponent+4):0;
   const venue=home!=null&&g.home===home?.1:0;
   const weight=1+(i>=recent.length-5?.5:0)+Math.max(matchupWeight,venue,similar?.2:0);
   return {value,weight};
 }).sort((a,b)=>a.value-b.value);
 const total=games.reduce((n,g)=>n+g.weight,0);
 const avg=fn=>games.reduce((n,g)=>n+fn(g.value)*g.weight,0)/total;
 function q(p){let sum=0;for(const g of games)if((sum+=g.weight)>=total*p)return g.value;}
 return {version:2,n:games.length,unit:volume.usage,volume:target,restHours,mean:avg(v=>v),low:q(.1),high:q(.9),
   more:avg(v=>Number(v>line.line)),less:avg(v=>Number(v<line.line))};
}
