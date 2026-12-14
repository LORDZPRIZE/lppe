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
  return {splits,volume,empirical:{n:rows.length,mean:estimate,base:mean,range:[.1,.5,.9].map(quantile),
    more:probability(v=>v>line.line),less:probability(v=>v<line.line),push:probability(v=>v===line.line)}};
}
export function gameFeatures(g,line) {
  const unit=({"Passing yards":"passing_attempts","Rushing yards":"rushing_attempts",
    "Hits":"at_bats","Total bases":"at_bats","Pitcher strikeouts":"outs"})[line.market]??
    (["CBB","WCBB","WNBA"].includes(line.league)?"minutes":undefined);
  return {unit,volume:unit&&Number.isFinite(g.stats?.[unit])?g.stats[unit]:null,
    season:g.season,home:g.is_home,playerTeam:g.player_team,opponent:g.opponent,pitcher:g.stats?.pitcher_started};
}
