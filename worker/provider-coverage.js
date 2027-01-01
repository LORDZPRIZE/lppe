// Aggregate-only coverage evidence from existing scheduled reads. No network,
// no provider raw lines, and no inference from an empty or failed response.
const safeKey=s=>typeof s==="string"&&/^[a-z0-9_]{1,80}$/i.test(s);
const validCount=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000;
const stamp=(now)=>new Date(now).toISOString();
export function oddsObservation(sport,offers,status,now) {
  if(!["current","no events","no fresh matching lines","no matching PrizePicks lines"].includes(status)) return {sport,kind:"odds",checkedAt:stamp(now),status};
  const rows=new Map();
  for(const o of offers) {
    if(!o||o.sport!==sport)continue;
    const k=JSON.stringify([o.eventId,o.playerId??o.player,o.market,o.period,o.tier,o.line,o.side]);
    const old=rows.get(k);
    const fresh=x=>Number.isFinite(x?.quoteExpiry)&&x.quoteExpiry>now;
    if(!old||Number(fresh(o))>Number(fresh(old))||
      fresh(o)===fresh(old)&&(o.consensus?.n??0)>(old.consensus?.n??0))rows.set(k,o);
  }
  const values=[...rows.values()];
  // Standard-only player/event breadth. Count the strongest exact market
  // per identified player, not every side or book alias as another player.
  const players=new Map();
  let standardAliasMatchedSides=0,standardAliasNewMultiBookSides=0;
  for(const o of values){
    if(o.tier!=="standard"||!o.eventId||!o.playerId||!(Date.parse(o.eventStart)>now))continue;
    const key=JSON.stringify([String(o.eventId),Date.parse(o.eventStart),String(o.playerId)]);
    const n=o.quoteExpiry>now&&Number.isInteger(o.consensus?.n)?Math.max(0,o.consensus.n):0;
    players.set(key,Math.max(players.get(key)??0,n));
    const recovered=n&&Array.isArray(o.quotes)&&o.quotes.length===n?
      o.quotes.filter(q=>q.identityAlias===true).length:0;
    if(recovered)standardAliasMatchedSides++;
    if(n>=2&&n-recovered<2)standardAliasNewMultiBookSides++;
  }
  const breadth=[...players.values()];
  const standardPlayerEvents={observed:players.size,twoBooks:breadth.filter(n=>n>=2).length,
    threeBooks:breadth.filter(n=>n>=3).length,fourBooks:breadth.filter(n=>n>=4).length};
  return {sport,kind:"odds",checkedAt:stamp(now),status,sides:values.length,
    priced:values.filter(o=>o.quoteExpiry>now&&o.consensus?.n>=1).length,
    multiBook:values.filter(o=>o.quoteExpiry>now&&o.consensus?.n>=2).length,
    playerIds:values.filter(o=>Boolean(o.playerId)).length,standardPlayerEvents,standardAliasMatchedSides,standardAliasNewMultiBookSides,
    markets:[...new Set(values.map(o=>o.market))].sort().slice(0,100)};
}
export function providerObservation(sport,payload,now) {
  const unavailable={sport,kind:"provider_inventory",checkedAt:stamp(now),status:"unavailable",markets:[]};
  if(payload?.sport_key!==sport||!validCount(payload.events)||!Array.isArray(payload.bookmakers)||payload.upgrade_url)return unavailable;
  const prize=payload.bookmakers.filter(b=>b?.key==="prizepicks");
  if(prize.length>1||prize.length===1&&!Array.isArray(prize[0].props))return unavailable;
  const rows=new Map();
  for(const r of prize[0]?.props??[]) {
    if(!r||!safeKey(r.market)||!(r.period==null||safeKey(r.period))||!validCount(r.events)||!validCount(r.markets))return unavailable;
    const key=JSON.stringify([r.market,r.period??null]);
    if(rows.has(key))return unavailable;
    rows.set(key,{key:r.market,period:r.period??null,events:r.events,markets:r.markets,
      lastUpdate:typeof r.last_update==="string"&&Number.isFinite(Date.parse(r.last_update))&&Date.parse(r.last_update)<=now?r.last_update:null});
  }
  if(prize.length&&prize[0].props.length&&!rows.size)return unavailable;
  return {sport,kind:"provider_inventory",checkedAt:stamp(now),status:rows.size?"prizepicks_markets_reported":payload.events?"no_prizepicks_props_reported":"no_events_reported",
    events:payload.events,markets:[...rows.values()].slice(0,100)};
}
const knownSuccess=new Set(["current","no events","no fresh matching lines","no matching PrizePicks lines","prizepicks_markets_reported","no_prizepicks_props_reported","no_events_reported"]);
export function mergeCoverage(previous,checks) {
  const ledger={...previous};
  for(const item of checks??[]) {
    if(!safeKey(item.sport)||!["odds","provider_inventory"].includes(item.kind)||!Number.isFinite(Date.parse(item.checkedAt)))continue;
    const k=item.sport+":"+item.kind,prior=ledger[k];
    if(prior?.latest&&Date.parse(prior.latest.checkedAt)>=Date.parse(item.checkedAt))continue;
    const success=knownSuccess.has(item.status);
    const observed=item.kind==="odds"?item.sides>0:item.status==="prizepicks_markets_reported";
    ledger[k]={latest:item,lastSuccessful:success?item:prior?.lastSuccessful??null,
      lastObserved:observed?item:prior?.lastObserved??null};
  }
  return Object.fromEntries(Object.entries(ledger).slice(-64));
}
