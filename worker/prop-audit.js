// Counts refer to sides in the retained feed, including both directions.
const counts=items=>{
  const m=new Map();
  for(const s of items) m.set(s,(m.get(s)??0)+1);
  return [...m].sort((a,b)=>b[1]-a[1]);
};
// Independent gate counts: unlike the sequential funnel these cannot be
// inflated by an upstream approval or hidden behind an earlier failed gate.
export function coverageDiagnostics(offers,now) {
  const groups=new Map();
  for(const o of offers) {
    const k=o.league||"Unknown";
    if(!groups.has(k)) groups.set(k,[]);
    groups.get(k).push(o);
  }
  return [...groups].map(([league,rows])=>{
    const standard=rows.filter(o=>o.tier==="standard");
    const exact=standard.filter(o=>Number.isInteger(o.books)&&o.books>=1&&o.quoteExpiry>now);
    const matched=exact.filter(o=>o.books>=2);
    const confirmed=o=>o.confirmedUntil>now&&!o.blockers?.some(b=>
      /availability_hold|player_id_conflict|ambiguous_player|injury_report_unavailable/.test(b));
    const probability=o=>o.consensus?.probability??o.reference;
    return {league,standard:standard.length,exact:exact.length,matched:matched.length,
      history:matched.filter(o=>o.history?.games>=4).length,
      confirmed:matched.filter(confirmed).length,
      aboveThreshold:matched.filter(o=>Number.isFinite(probability(o))&&probability(o)>=.60&&probability(o)<=1).length,
      missingConfirmation:counts(matched.filter(o=>!confirmed(o)).map(o=>
        o.blockers?.includes("availability_hold")?"availability_hold":
        Number.isFinite(o.confirmedUntil)&&o.confirmedUntil<=now?"confirmation_expired":
        o.rosterIssue??o.blockers?.find(b=>/availability|injury|conflict|ambiguous/.test(b))??"no_explicit_clearance"))};
  }).sort((a,b)=>a.league.localeCompare(b.league));
}
export function funnel(received,offers,later,ranked,unique,now) {
  const verified=new Set(ranked);
  const standard=o=>o.tier==="standard";
  const priced=o=>o.books>=1 && o.quoteExpiry>now;
  const matched=o=>priced(o)&&o.books>=2;
  const history=o=>o.history?.games>=4;
  const confirmed=o=>o.confirmedUntil>now && !o.blockers?.includes("availability_hold");
  const probability=o=>(o.consensus?.probability??o.reference)>=.60;
  const reason=o=>o.blockers?.includes("availability_hold")?o.rosterIssue||"availability_hold":
    o.confirmedUntil<=now?"confirmation_expired":o.rosterIssue??o.blockers?.find(s=>/availability|injury|conflict|ambiguous/.test(s))??"no_explicit_clearance";
  const modelIssue=o=>o.blockers?.find(r=>!/threshold|availability|injury/.test(r));
  const stages=[];
  const add=(name,input,passed,reasons=[])=>stages.push({name,input,passed,rejected:input-passed,reasons});
  add("Received sides",received,received);
  add("Fresh upcoming",received,offers.length+later,[["stale_or_started",received-offers.length-later]]);
  add("Today in Pacific time",offers.length+later,offers.length,[["later_date",later]]);
  let pool=offers;
  const gate=(label,test,why)=>{
    const failures=[],next=[];
    for(const o of pool) {
      if(test(o)||verified.has(o)) next.push(o);
      else failures.push(why(o));
    }
    add(label,pool.length,next.length,counts(failures));
    pool=next;
  };
  gate("Standard",standard,()=>"alternate_tier");
  gate("Exact price",priced,o=>o.quoteExpiry<=now?"expired_price":"no_fresh_pair");
  gate("Two or more books",matched,()=>"one_book");
  gate("History available",history,o=>o.history?.games?"short_sample":"no_history");
  gate("Participation confirmed",confirmed,reason);
  gate("Statistical checks",o=>!modelIssue(o)&&o.blockers?.some(s=>s.includes("threshold")),o=>modelIssue(o)??"missing_approval_evidence");
  gate("At least 60%",probability,()=>"below_threshold");
  gate("Verified sides",()=>false,o=>o.blockers?.[0]??"expired_or_unapproved");
  add("Distinct verified props",ranked.length,unique.size,[["duplicate_market",ranked.length-unique.size]]);
  const pairs=offers.filter(o=>standard(o)&&matched(o));
  const gaps=counts(pairs.filter(o=>!confirmed(o)).map(reason));
  return {stages,gaps,matched:pairs.length,cleared:pairs.filter(confirmed).length,
    above:pairs.filter(probability).length,withHistory:pairs.filter(history).length,
    byLeague:coverageDiagnostics(offers,now),priority:stages.slice(4,-1).filter(s=>s.rejected).sort((a,b)=>b.rejected-a.rejected)[0]?.name};
}

export function leaders(ranked,candidates,now) {
  const rows=[...ranked,...candidates].filter(o=>o.books>=2&&o.quoteExpiry>now&&
    o.consensus?.probability>.5 && (o.expiresAt===undefined||o.expiresAt>now));
  const score=o=>o.consensus.probability;
  const byPrice=(a,b)=>score(b)-score(a)||b.books-a.books;
  const byAgreement=(a,b)=>b.consensus.agree/b.books-a.consensus.agree/a.books||
    b.books-a.books||a.consensus.spread-b.consensus.spread;
  const byMove=(a,b)=>Math.abs(b.priceMove.delta)-Math.abs(a.priceMove.delta);
  const select=(filter,sort=byPrice)=>rows.filter(filter).sort(sort).slice(0,5).map(o=>{
    const {league,team,opponent,player,playerId,eventId,market,eventStart,observedAt,side,line,period,consensus,books,
      quoteExpiry,confirmedUntil,expiresAt,rosterIssue,clearance,priceMove,blockers}=o;
    return {league,team,opponent,player,playerId,eventId,market,eventStart,observedAt,side,line,period,consensus,books,
      quoteExpiry,confirmedUntil,expiresAt,rosterIssue,clearance,priceMove,blockers};
  });
  return {more:select(o=>o.side==="MORE"),less:select(o=>o.side==="LESS"),
    awaiting:select(o=>!(o.confirmedUntil>now)),agreement:select(o=>o.consensus.agree>0,byAgreement),
    movement:select(o=>Math.abs(o.priceMove?.delta)>=.02,byMove)};
}
