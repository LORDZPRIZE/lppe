import {normal,historyCheck,evaluate} from "./sport-checks.js";

const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
const key="free-history/v1";
const identity=c=>JSON.stringify([c.sport,c.line.eventId,c.line.playerId||"",normal(c.line.player)]);
function priority(c) {
  const best=c.price.score>=.60&&c.offer.books>=2;
  return (best&&c.availability.until?8:best?4:0)+(c.availability.until?2:0)+(c.offer.books>=2?1:0)+c.price.score;
}
export async function enrich(candidates,kv,lookup,now,limit=3) {
  let cache=[];
  try { cache=await kv.get(key,"json")??[]; } catch {}
  const saved=new Map((Array.isArray(cache)?cache:[]).filter(([,v])=>v.time<=now && now-v.time<6*3600000));
  const pool=candidates.filter(c=>day.format(Date.parse(c.line.eventStart))===day.format(now) &&
    Date.parse(c.line.eventStart)>now && c.price.until>now && c.price.spread<=.1 &&
    !["availability_hold","player_id_conflict","ambiguous_player"].includes(c.availability.reason));
  const eligible=pool.sort((a,b)=>priority(b)-priority(a));
  // Give each sport one turn before a second player in any sport.
  const sports=[...new Set(eligible.map(c=>c.sport))];
  const offset=Math.floor(now/1800000)%Math.max(1,sports.length);
  // Use the first existing slot for a confirmed candidate missing only
  // history. Continue rotating sports with the remaining budget.
  const ready=eligible.find(c=>c.availability.until>now && c.price.score>=.60 &&
    c.offer.books>=2 && c.line.id && !saved.has(identity(c)));
  const leading=[...sports.slice(offset),...sports.slice(0,offset)].map(s=>
    eligible.find(c=>c.sport===s&&!saved.has(identity(c)))).filter(Boolean);
  if(ready) {
    const i=leading.findIndex(c=>c.sport===ready.sport);
    if(i>=0) leading.splice(i,1);
    leading.unshift(ready);
  }
  const front=new Set(leading);
  const seen=new Set();
  const misses=new Map();
  let calls=0,reused=0,assessed=0;
  for(const c of [...leading,...eligible.filter(c=>!front.has(c))]) {
    const {offer,line,sport,price,availability}=c;
    const id=identity(c);
    if(!saved.has(id) && !seen.has(id) && calls<limit) {
      // Game logs use the displayed name. Cross-check any returned ID rather
      // than assuming an odds-feed ID is a valid player path.
      const player=String(line.player).trim();
      if(!player || /[/\\]/.test(player)||/^\.+$/.test(player)) continue;
      seen.add(id);
      calls++;
      const log=await lookup(sport+"/players/"+encodeURIComponent(player)+"/games?limit=20");
      if(!Array.isArray(log?.games) || log.sport_key!==sport || normal(log.player_name)!==normal(line.player)) {
        const reason=log?.failure??(log?"history_identity_mismatch":"history_unavailable");
        misses.set(reason,(misses.get(reason)??0)+1);
        offer.blockers=[...(offer.blockers??[]).filter(b=>b!=="history_unverified"),reason];
        continue;
      }
      saved.set(id,{time:now,log});
    }
    const item=saved.get(id);
    if(!item) continue;
    if(!seen.has(id)) reused++;
    const history=historyCheck(line,item.log,sport,now,availability.club);
    offer.history=history;
    if(history.windows) assessed++;
    Object.assign(offer,evaluate(line,price,availability,history,Date.now()));
  }
  if(calls) {
    try {await kv.put(key,JSON.stringify([...saved].slice(-72)),{expirationTtl:21600});}
    catch {console.log("History cache unavailable");}
  }
  return {calls,reused,assessed,...(misses.size?{misses:Object.fromEntries(misses)}:{})};
}
