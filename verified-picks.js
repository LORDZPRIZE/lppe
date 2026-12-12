const clock=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",
  month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
const readable=s=>s.replaceAll("_"," ");
function explain(doc,li,row,now) {
  if(!row.quotes?.length || !(row.quoteExpiry>now)) return;
  const details=doc.createElement("details"),summary=doc.createElement("summary");
  summary.textContent=row.quotes.length+(row.quotes.length===1?" book · ":" books · ")+(row.blockers?.length?row.blockers.map(readable).join(", "):"View exact prices");
  details.append(summary);
  const odds=n=>n>0?"+"+n:String(n);
  for(const price of row.quotes) {
    const item=doc.createElement("small");
    item.textContent=price.book+" · Over "+odds(price.over)+" / Under "+odds(price.under)+" · "+clock.format(Date.parse(price.at));
    details.append(item);
  }
  if(row.history?.games && Number.isFinite(row.history.hits)) {
    const h=row.history,stats=doc.createElement("small");
    stats.textContent=h.hits+" of "+h.games+" past games cleared this side at today’s line.";
    if(h.windows) stats.textContent+=" Rolling test ("+h.windows+" games), mean absolute error in stat units · last five "+h.recentMAE.toFixed(2)+" · full history "+h.baselineMAE.toFixed(2);
    details.append(stats);
  }
  const note=text=>{const item=doc.createElement("small");item.textContent=text;details.append(item);};
  if(row.previous) note("Previous line "+row.previous.line+" at "+clock.format(Date.parse(row.previous.at))+" → "+row.line);
  for(const r of row.history?.rates??[]) note("Last "+r.n+" at this line · "+r.hits+" hits ("+(100*r.hits/r.n).toFixed(0)+"%) · "+r.pushes+" pushes");
  if(row.opponent) note("Opponent "+row.opponent+(row.defense?" · points allowed "+row.defense.allowed.toFixed(1)+" per game over "+row.defense.n+" games · rank "+row.defense.rank+" of "+row.defense.total+" (fewest first, 14 days)":""));
  const c=row.context;
  if(c) {
    note((c.home?"Home":"Away")+" · "+(c.short?"under 36 hours since last start time":"36+ hours between games")+(c.travel===null?"":c.travel?" · venue change":" · same venue"));
    note("Research estimate "+c.estimate.toFixed(1)+" · baseline "+c.base.toFixed(1)+" · "+c.similar+" similar schedules · "+c.without+" games missing a currently out teammate. Each adjustment requires two examples.");
  } else if(Number.isFinite(row.history?.forecast)) note("History forecast "+row.history.forecast.toFixed(1));
  li.append(details);
}
export function renderVerified(doc,data,now) {
  const list=doc.getElementById("verifiedList");
  list.replaceChildren();
  let verified=0;
  let next=now+60000;
  const until=Date.parse(data.checkedAt)+1800000;
  const current=data.status==="current" && until>now && until<=now+1800000;
  if (current) {
    next=Math.min(next,until);
    for (const row of [...data.picks,...(data.research??[])].slice(0,10)) {
      const unverified=!data.picks.includes(row);
      if(unverified && !(row.quoteExpiry>now)) continue;
      if(row.quoteExpiry>now) next=Math.min(next,row.quoteExpiry);
      const start=Date.parse(row.eventStart),seen=Date.parse(row.observedAt);
      if (row.expiresAt!==undefined && !(row.expiresAt>now)) continue;
      if (!(start>now && seen<=now && seen+1800000>now)) continue;
      next=Math.min(next,start,seen+1800000,row.expiresAt??Infinity);
      const li=doc.createElement("li"),detail=doc.createElement("small");
      li.textContent=[row.league,row.player,row.market,row.side+" "+row.line,row.period,row.tier].filter(Boolean).join(" · ");
      detail.textContent="Starts "+clock.format(start)+" · Observed "+clock.format(seen);
      li.append(detail);
      const badge=doc.createElement("small");
      if(unverified) {
        const availability=row.confirmedUntil>now?"Lineup confirmed":"Availability unconfirmed";
        badge.textContent="Lean · "+row.books+(row.books===1?" book":" books")+" at this line · "+availability;
        if(row.confirmedUntil>now) next=Math.min(next,row.confirmedUntil);
      } else {
        verified++;
        badge.textContent="Verified · Passed LPPE checks";
      }
      li.append(badge);
      explain(doc,li,row,now);
      list.append(li);
    }
  }
  const checks=doc.getElementById("sportChecks"),results=doc.getElementById("trackedResults");
  if(checks) {
    checks.replaceChildren();
    for(const s of current?data.coverage??[]:[]) {
      const p=doc.createElement("p");
      p.textContent=s.league+" · "+s.standard+" standard · "+s.priced+" matched · "+s.confirmed+" confirmed · "+s.history+" with history · "+s.verified+" verified";
      checks.append(p);
    }
    if(!checks.children.length) checks.textContent="No fresh coverage yet.";
  }
  if(results) results.textContent=Object.entries(data.results??{}).map(([kind,r])=>
    (kind==="verified"?"Verified":"Leans")+" · "+r.win+" won, "+r.loss+" lost, "+r.push+" pushed, "+r.pending+" pending, "+r.unresolved+" unresolved"
  ).join(" | ")||"No tracked pregame selections yet.";
  if(results) for(const a of (data.audit??[]).slice(0,8))
    results.textContent+=" | "+a.label+" · "+a.wins+"/"+a.n+" wins · average book estimate "+(100*a.expected).toFixed(1)+"% · Brier "+a.brier.toFixed(3)+(a.review?" · review underperformance":"");
  doc.getElementById("sportReasons").textContent=current ?
    Object.entries(data.exclusions??{}).map(([r,n])=>readable(r)+" ("+n+")").join(" · ")||"No exclusions reported." : "Waiting for fresh evidence.";
  doc.getElementById("slowSports").hidden=current;
  const reason=current ? (list.children.length?verified+" verified · "+(list.children.length-verified)+" leans":"No fresh matching prices yet") : ({
    not_connected:"All-sports feed not connected",waiting:"Waiting for first snapshot",
    empty:"No fresh eligible offers",stale:"Stale snapshot excluded",current:"Stale snapshot excluded"
  }[data.status] || "All-sports feed unavailable");
  doc.getElementById("verifiedStatus").textContent=list.children.length+" of 10 · "+reason;
  doc.getElementById("verifiedCoverage").textContent=current ? [
    "Fresh boards",data.sports.join(", ")||"None",
    "No verified selections",data.unranked.join(", ")||"None",
    "No fresh upcoming offers today",data.missing.join(", ")||"None"
  ].join(" · ") : "All sports including NHL and esports · "+reason;
  if(data.partial) doc.getElementById("verifiedCoverage").textContent+=" · Partial board. "+
    Object.entries(data.reports??{}).map(([k,v])=>k.toUpperCase()+" — "+v).join(" · ");
  return next-now;
}

if (typeof document!=="undefined") {
  let timer,sequence=0;
  async function refresh(){
    const id=++sequence;
    const button=document.getElementById("retrySports");
    button.textContent="Refreshing…";
    clearTimeout(timer);
    const empty={status:"unavailable"};
    if(document.hidden) { renderVerified(document,empty,Date.now()); return; }
    let data=empty;
    try {
      const response=await fetch("https://lppe-api.lord-joseph.workers.dev/api/prizepicks/picks",
        {cache:"no-store",signal:AbortSignal.timeout(8000)});
      if(response.ok) data=await response.json();
    } catch {}
    if(id!==sequence) return;
    button.textContent="Refresh picks";
    let delay=60000;
    try { delay=renderVerified(document,data,Date.now()); }
    catch { renderVerified(document,empty,Date.now()); }
    timer=setTimeout(()=>{
      renderVerified(document,data,Date.now());
      refresh();
    },delay+1);
  }
  document.getElementById("retrySports")?.addEventListener("click",refresh);
  window.addEventListener("pageshow",e=>{ if(e.persisted) refresh(); });
  document.addEventListener("visibilitychange",refresh);
  document.getElementById("findTodayProps").addEventListener("click",refresh);
  refresh();
}
