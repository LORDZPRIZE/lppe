// Explicit odds-key -> display market -> official final-box stat registry.
// https://prop-line.com/docs (market keys and stat_type vocabulary).
// Newly mapped markets are research-only until prospective validation.
const group=(base,expanded)=>Object.freeze({...Object.fromEntries(Object.entries(base).map(([key,[label,stat]])=>[key,{label,stat,expanded:false}])),
  ...Object.fromEntries(Object.entries(expanded).map(([key,[label,stat]])=>[key,{label,stat,expanded:true}]))});
export const propLineMarkets=Object.freeze({
  basketball:group({
    player_points:["Points","points"],player_rebounds:["Rebounds","rebounds"],player_assists:["Assists","assists"],
    player_threes:["Three-pointers","threes"],player_points_rebounds_assists:["Points + Rebounds + Assists","points_rebounds_assists"]
  },{
    player_steals:["Steals","steals"],player_blocks:["Blocks","blocks"],player_turnovers:["Turnovers","turnovers"],
    player_blocks_steals:["Steals + Blocks","blocks_steals"],
    player_threes_attempted:["Three-pointers attempted","threes_attempted"],
    player_offensive_rebounds:["Offensive rebounds","offensive_rebounds"],
    player_defensive_rebounds:["Defensive rebounds","defensive_rebounds"]
  }),
  football:group({
    player_pass_yds:["Passing yards","passing_yards"],player_rush_yds:["Rushing yards","rushing_yards"],
    player_reception_yds:["Receiving yards","receiving_yards"],player_receptions:["Receptions","receptions"]
  },{
    player_pass_tds:["Passing touchdowns","passing_tds"],player_pass_interceptions:["Interceptions thrown","interceptions"],
    player_pass_completions:["Pass completions","passing_completions"],player_pass_attempts:["Pass attempts","passing_attempts"],
    player_longest_completion:["Longest completion","longest_completion"],player_rush_tds:["Rushing touchdowns","rushing_tds"],
    player_rush_attempts:["Rush attempts","rushing_attempts"],player_rush_longest:["Longest rush","longest_rush"],
    player_reception_tds:["Receiving touchdowns","receiving_tds"],player_reception_longest:["Longest reception","longest_reception"],
    player_pass_rush_yds:["Passing + rushing yards","pass_rush_yds"],player_rush_reception_yds:["Rushing + receiving yards","rush_reception_yds"],
    player_sacks:["Sacks","sacks"],player_field_goals_made:["Field goals made","field_goals_made"],
    player_extra_points_made:["Extra points made","extra_points_made"],player_kicking_points:["Kicking points","kicking_points"],
    player_fumbles_lost:["Fumbles lost","fumbles_lost"],
    player_solo_tackles:["Solo tackles","solo_tackles"],
    player_tackles_assists:["Tackles + assists","tackles_assists"],
    player_defensive_interceptions:["Defensive interceptions","defensive_interceptions"]
  }),
  hockey:group({
    player_shots_on_goal:["Shots on goal","shots_on_goal"],player_points:["Points","points_nhl"],player_assists:["Assists","assists"],
    player_goals:["Goals","goals"],player_saves:["Saves","saves"],goalie_saves:["Saves","saves"]
  },{player_blocked_shots:["Blocked shots","blocked_shots"]}),
  baseball:group({
    pitcher_strikeouts:["Pitcher strikeouts","strikeouts"],batter_hits:["Hits","hits"],batter_total_bases:["Total bases","total_bases"]
  },{
    pitcher_earned_runs:["Earned runs allowed","earned_runs"],pitcher_hits_allowed:["Hits allowed","hits_allowed"],
    pitcher_outs:["Pitcher outs","outs"],batter_rbis:["RBIs","rbis"],batter_stolen_bases:["Stolen bases","stolen_bases"],
    batter_walks:["Walks","walks"],batter_singles:["Singles","singles"],batter_doubles:["Doubles","doubles"],
    batter_runs:["Runs scored","runs"],batter_home_runs:["Home runs","home_runs"]
  }),
  soccer:group({},{
    player_shots:["Shots","shots"],player_shots_on_target:["Shots on target","shots_on_target"],player_fouls:["Fouls committed","fouls_committed"],
    player_fouls_drawn:["Fouls drawn","fouls_suffered"],goalie_saves:["Goalkeeper saves","saves"]
  }),
  tennis:group({},{
    player_aces:["Aces","aces"],player_double_faults:["Double faults","dblfaults"],
    player_games_won:["Games won","games_w"],player_break_points_won:["Break points won","breakpts_w"]
  }),
  mma:group({},{
    player_significant_strikes:["Significant strikes","significant_strikes"],
    player_takedowns:["Takedowns","takedowns"]
  }),
  esports:group({player_kills:["Map 1 kills","kills_map_1"]},{})
});
// Documented free-tier prop markets only. Never request paid-only books.
const coreBooks=["draftkings","fanduel","betmgm","fanatics","betrivers","pinnacle","hardrock","bovada","betonlineag"];
const extraBooks=Object.freeze({
  basketball:["unibet","ballybet","betparx","lottomatica","eplay24","williamhill_it"],
  football:["thescorebet","ballybet","betparx"],baseball:["thescorebet","betus"],
  hockey:["unibet","ballybet","betparx","thescorebet"],soccer:["unibet","ballybet","betparx","thescorebet","eplay24","williamhill_it"]
});
export const propLineBooks=Object.freeze([...new Set([...coreBooks,...Object.values(extraBooks).flat()])]);
export const propLineBooksFor=sport=>[...coreBooks,...(extraBooks[sport.split("_")[0]]??[])];
export const explorationRotation=Object.freeze(["soccer_epl","soccer_la_liga","tennis","mma_ufc"]);
export function mappedStat(sport,market) {
  const family=typeof sport==="string"?sport.split("_")[0]:"";
  return Object.hasOwn(propLineMarkets,family)?Object.values(propLineMarkets[family]).find(x=>x.label===market)?.stat:undefined;
}
export const signedStat=(sport,market)=>typeof sport==="string"&&sport.startsWith("football_")&&
  // Longest rush/reception can be negative when every recorded play lost yards.
  (["Passing yards","Rushing yards","Receiving yards","Passing + rushing yards","Rushing + receiving yards","Longest rush","Longest reception"].includes(market)||
   (sport==="football_nfl"&&market==="Longest completion"));
// The registered final-box markets have discrete official stat units.
// Fractional yards, receptions, shot counts and other counting stats are
// malformed; football sacks alone can be credited in half-sack increments.
// Preserve the existing finite-number behavior for legacy unmapped rows.
export function validPropStat(sport,market,value) {
  if(!Number.isFinite(value))return false;
  const stat=mappedStat(sport,market);
  if(!stat)return true;
  if(stat==="sacks"&&sport.startsWith("football_"))
    return value>=0&&Number.isSafeInteger(value*2);
  return Number.isSafeInteger(value)&&(value>=0||signedStat(sport,market));
}
// The remaining established PrizePicks categories do not yet have a
// confirmed exact player-over/under market contract. Discover coverage,
// including period-specific keys, without assigning a probability.
export const discoverySports=Object.freeze(["golf","motorsport_racing","cricket"]);
export const explorationPlan=Object.freeze([...explorationRotation,...discoverySports]);
// Rotate on UTC hours to avoid repeatedly selecting the same sport at :45.
// Each uses the same single discretionary slot; never call both endpoints.
export const explorationSlot=slot=>explorationPlan[Math.floor(slot/3600000)%explorationPlan.length];
// The normal schedule retains its existing cap; one exploration read replaces
// one of its history reads, only with positive evidence of free-tier headroom.
export function freeHeadroom(headers) {
  const limit=headers?.get("X-Daily-Limit"),remaining=headers?.get("X-Daily-Remaining");
  return limit!==null&&remaining!==null&&/^\d+$/.test(limit??"")&&/^\d+$/.test(remaining??"")&&
    Number(limit)>0&&Number(limit)<=1000&&Number(remaining)>=25&&Number(remaining)<=Number(limit);
}

// Research challenger: count distribution for discrete low-volume outcomes;
// continuous normal approximation for NFL yardage. Refuse extrapolation
// outside the supported range. Never supply approval/ranking probabilities.
const yardage=new Set(["Passing yards","Rushing yards","Receiving yards","Passing + rushing yards","Rushing + receiving yards",
  "Longest completion","Longest rush","Longest reception"]);
function candidateProbability(values,line,sport,market) {
  if(values.length<5||!values.every(Number.isFinite))return null;
  const n=values.length,mean=values.reduce((s,v)=>s+v,0)/n;
  const variance=values.reduce((s,v)=>s+(v-mean)**2,0)/(n-1);
  if(sport.startsWith("football_")&&yardage.has(market)) {
    if(!(variance>0))return null;
    // Normal CDF approximation; half-line avoids tie assumptions.
    const z=(line-mean)/Math.sqrt(variance),x=Math.abs(z)/Math.sqrt(2);
    const t=1/(1+.3275911*x);
    const erf=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-.284496736)*t+.254829592)*t*Math.exp(-x*x);
    return {kind:"yardage_normal",more:Math.max(0,Math.min(1,.5*(1-Math.sign(z)*erf)))};
  }
  if(!values.every(v=>Number.isInteger(v)&&v>=0)||!(mean>0&&mean<=80)||line<0||line>200)return null;
  const k=Math.floor(line),overdispersed=variance>mean+.1;
  const shape=overdispersed?mean*mean/(variance-mean):null;
  const p=overdispersed?shape/(shape+mean):null;
  let term=overdispersed?Math.pow(p,shape):Math.exp(-mean),cdf=term;
  for(let i=1;i<=k;i++){
    term*=overdispersed?(i-1+shape)/i*(1-p):mean/i;
    cdf+=term;
  }
  return {kind:overdispersed?"overdispersed_count":"poisson_count",more:Math.max(0,Math.min(1,1-cdf))};
}
export function sportDistributionResearch(values,line,side,sport,market) {
  if(!mappedStat(sport,market)||values.length<8||line%1!==.5||!["more","less"].includes(side))return null;
  const forecast=candidateProbability(values,line,sport,market);
  if(!forecast)return null;
  // Shrink small-sample parametric tails toward even rather than claiming certainty.
  const chance=(p,n)=>((side==="more"?p:1-p)*n+2)/(n+4);
  let error=0,baseline=0,windows=0;
  for(let i=5;i<values.length;i++){
    const prior=values.slice(0,i),p=candidateProbability(prior,line,sport,market);
    if(!p)continue;
    const y=Number(side==="more"?values[i]>line:values[i]<line);
    const empirical=(prior.filter(v=>side==="more"?v>line:v<line).length+2)/(prior.length+4);
    error+=(chance(p.more,prior.length)-y)**2;baseline+=(empirical-y)**2;windows++;
  }
  if(!windows)return null;
  return {version:"sport-distribution-v1",kind:forecast.kind,estimate:chance(forecast.more,values.length),windows,brier:error/windows,
    empiricalBrier:baseline/windows,scope:"retrospective_current_line"};
}
