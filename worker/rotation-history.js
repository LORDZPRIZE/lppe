// Only finished box scores can be reused. Verify the provider schedule again
// for each game, and never pull injuries or starter status from this cache.
const key="nba/completed-rotations-v1";
const life=3*3600000;
export async function planRotations(kv,matchups,now) {
  let saved={};
  try {saved=await kv.get(key,"json")??{};} catch {}
  const current={};
  for(const [pair,start] of matchups) {
    const item=saved[pair];
    if(item?.start===start && start>now && item.at<=now && now-item.at<life && Array.isArray(item.players))
      current[pair]=item;
  }
  const focused=[...matchups].sort(([a,at],[b,bt])=>
    (current[a]?.at??0)-(current[b]?.at??0) || at-bt || a.localeCompare(b)).slice(0,4);
  return {focused,current};
}

export async function reconcileRotations(kv,plan,results,schedule,now) {
  const {focused,current}=plan;
  for(const [i,[pair,start]] of focused.entries()) {
    const part=results[i];
    if(!part || !Array.isArray(part.players) || !Array.isArray(part.schedule)) {
      // Don't let a failed game permanently starve later games.
      if(!current[pair]) current[pair]={at:now,start,players:[]};
      continue;
    }
    const games=part.schedule.filter(g=>Date.parse(g.start)===start && g.id);
    if(games.length!==1) {delete current[pair];continue;}
    const players=part.players.map(({id,team,player,games,researchGames})=>({
      id,team,player,games:(games??[]).filter(g=>Date.parse(g.date)<now).slice(0,6)
        .map(({date,minutes,starter,values,opponent,home,inactive})=>({date,minutes,starter,values,opponent,home,inactive})),
      ...(Array.isArray(researchGames)?{researchGames:researchGames.filter(g=>Date.parse(g.date)<now).slice(0,30)
        .map(({date,minutes,values})=>({date,minutes,values}))}:{})
    })).filter(p=>p.games.length>=4);
    if(!players.length && current[pair]?.players.length && part.partial) continue;
    current[pair]={at:now,start,event:String(games[0].id),players};
  }
  try {await kv.put(key,JSON.stringify(current),{expirationTtl:life/1000});}
  catch {console.log("Rotation history not saved");}
  const refreshed=new Set(results.flatMap(part=>part?.players?.length ? (part.schedule??[]).map(g=>String(g.id)):[]));
  return Object.values(current).filter(item=>item.players.length && !refreshed.has(item.event) &&
    schedule.some(g=>String(g.id)===item.event && Date.parse(g.start)===item.start && item.start>now))
    .map(({players})=>({players}));
}
