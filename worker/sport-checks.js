// Exact market keys include the provider event and period. No synthetic DFS prices.
const normal=x=>String(x??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
const identity=o=>JSON.stringify([o.league,String(o.eventId),o.eventStart,normal(o.player),o.period,o.market,o.line]);
const age=1800000;
const when=s=>typeof s==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const implied=n=>n>0?100/(100+n):-n/(100-n);

export function priceIndex(quotes,now) {
  const index=new Map();
  for(const q of quotes) {
    const t=when(q.updatedAt);
    if(!q.eventId || !normal(q.player) || !(t<=now&&now-t<age) || !Number.isFinite(q.americanOdds) ||
      Math.abs(q.americanOdds)<100 || !["MORE","LESS"].includes(q.side) || !q.bookmakerKey || q.bookmakerKey==="prizepicks") continue;
    const key=identity(q);
    if(!index.has(key)) index.set(key,new Map());
    const group=index.get(key),book=q.bookmakerKey;
    if(!group.has(book)||group.get(book).t<t) group.set(book,{t,MORE:new Set(),LESS:new Set()});
    const pair=group.get(book);
    if(pair.t===t) pair[q.side].add(q.americanOdds);
  }
  return index;
}

export function consensus(line,index,now) {
  const prices=[];
  for(const [book,p] of index.get(identity(line))??[]) {
    if(p.MORE.size!==1||p.LESS.size!==1||p.t+age<=now) continue;
    const [over]=p.MORE,[under]=p.LESS;
    const total=implied(over)+implied(under);
    if(total<.98||total>1.25) continue;
    prices.push({book,over,under,at:new Date(p.t).toISOString(),more:implied(over)/total});
  }
  if(!prices.length) return {prices};
  const sorted=prices.map(p=>p.more).sort((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  const more=(sorted[mid]+sorted[sorted.length-1-mid])/2;
  return {prices,score:line.sides[0].side==="more"?more:1-more,
    spread:sorted.at(-1)-sorted[0],until:Math.min(...prices.map(p=>when(p.at)+age))};
}

export function confirmed(line,roster,injuries,now) {
  if(injuries?.status==="ok" && injuries.records?.some(r=>normal(r.athlete)===normal(line.player)&&
    !["available","active"].includes(r.statusCategory))) return {reason:"availability_hold"};
  const entries=[];
  for(const game of roster?.games??[]) {
    if(!line.eventId||String(game.event_id)!==String(line.eventId)) continue;
    for(const team of game.teams??[]) for(const player of team.players??[]) {
      if(!normal(line.player)||normal(player.player_name)!==normal(line.player)) continue;
      entries.push({team,player});
    }
  }
  if(entries.length!==1) return {reason:entries.length?"ambiguous_player":"availability_unverified"};
  const {team,player}=entries[0],t=when(team.updated_at);
  if(line.playerId && String(line.playerId)!==String(player.player_id)) return {reason:"player_id_conflict"};
  if(["inactive","scratch","scratched","out","injured"].includes(player.role)) return {reason:"availability_hold"};
  if(!team.team_abbr||player.status!=="confirmed"||team.status!=="confirmed" ||
    !["active","starter","starting_goalie","goalie_starter"].includes(player.role) || !(t<=now&&now-t<age))
    return {reason:"availability_unverified"};
  const checked=when(injuries?.observedAt);
  if(injuries?.status!=="ok" || !Array.isArray(injuries.records)||!(checked<=now&&now-checked<age))
    return {reason:"injury_report_unavailable"};
  if(injuries.records.some(r=>normal(r.athlete)===normal(line.player)&&
    !["available","active"].includes(r.statusCategory))) return {reason:"availability_hold"};
  return {until:Math.min(t,checked)+age,club:team.team_abbr,playerId:player.player_id};
}

const stats={"Passing yards":"passing_yards","Rushing yards":"rushing_yards","Receiving yards":"receiving_yards",
  Receptions:"receptions","Shots on goal":"shots_on_goal",Goals:"goals",Saves:"saves",Hits:"hits",
  "Pitcher strikeouts":"strikeouts","Total bases":"total_bases","Three-pointers":"threes",
  "Points + Rebounds + Assists":"points_rebounds_assists","Map 1 kills":"kills_map_1"};
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
export function historyCheck(line,log,sport,now,club) {
  const stat=line.league==="NHL"&&line.market==="Points"?"points_nhl":stats[line.market]??line.market.toLowerCase();
  if(log?.sport_key!==sport||normal(log?.player_name)!==normal(line.player)||!Array.isArray(log.games))
    return {reason:"history_unavailable"};
  const games=new Map();
  for(const g of log.games) {
    const at=when(g.commence_time),value=g.stats?.[stat];
    if(!g.event_id||String(g.event_id)===String(line.eventId)||g.status!=="final"||!Number.isFinite(value)||
      !["regular","postseason","play_in"].includes(g.season_type) || !(at<Math.min(now,when(line.eventStart))) ||
      (club && normal(g.team_abbr)!==normal(club))) continue;
    const id=String(g.event_id);
    if(games.has(id)&&games.get(id).value!==value) return {reason:"conflicting_history"};
    games.set(id,{value,at});
  }
  const values=[...games.values()].sort((a,b)=>a.at-b.at).slice(-20).map(g=>g.value);
  if(values.length<8) return {reason:"insufficient_games",games:values.length};
  // Rolling-origin forecast error in stat units. Today's line is never used
  // as a historical sportsbook line. Compare a 5-game mean to expanding mean.
  let recent=0,base=0;
  for(let i=5;i<values.length;i++) {
    recent+=Math.abs(mean(values.slice(i-5,i))-values[i]);
    base+=Math.abs(mean(values.slice(0,i))-values[i]);
  }
  const n=values.length-5,forecast=recent<base?mean(values.slice(-5)):mean(values);
  const more=line.sides[0].side==="more";
  const hits=values.filter(x=>more?x>line.line:x<line.line).length;
  const support=(hits+2)/(values.length+4);
  return {games:values.length,hits,forecast,windows:n,recentMAE:recent/n,baselineMAE:base/n,
    reason:support<=.5 || !(more?forecast>line.line:forecast<line.line)?"history_opposes":null,support};
}

export function evaluate(line,price,availability,history,now) {
  const blockers=[];
  if(!line.id) blockers.push("missing_projection_id");
  if(line.sides[0].tier!=="standard") blockers.push("alternate_tier");
  if(line.line%1!==.5) blockers.push("push_possible");
  if(price.prices.length<2) blockers.push("need_two_exact_books");
  if(price.spread>.10) blockers.push("books_disagree");
  if(!(price.score>=.60)) blockers.push("below_market_threshold");
  if(availability.reason) blockers.push(availability.reason);
  if(!history || history.reason) blockers.push(history?.reason??"history_unverified");
  else if(Math.abs(history.support-price.score)>.15) blockers.push("models_disagree");
  const expiresAt=Math.min(when(line.eventStart),when(line.observedAt)+age,price.until,availability.until);
  if(!(expiresAt>now) && !blockers.length) blockers.push("evidence_expired");
  return blockers.length?{blockers}:{blockers,score:price.score,expiresAt};
}
