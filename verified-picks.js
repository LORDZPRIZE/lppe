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
  const gap=row.lineComparison;
  if(gap?.until>now) note("Median line "+gap.median+" at "+gap.count+" books · "+Math.abs(gap.gap)+" "+(gap.gap>0?"easier":"harder")+" on this side. Prices may differ.");
  if(row.workload) note("Recent workload · "+row.workload.minutes.toFixed(1)+" projected minutes · "+row.workload.forecast.toFixed(1)+" at that workload");
  for(const [label,a] of [["Team",row.environment],["Opponent",row.opposingEnvironment]]) if(a)
    note(label+" · "+a.pace.toFixed(1)+" estimated possessions per game · margin of 15+ in "+a.large+" of "+a.n+" recent regulation games");
  if(row.links?.length) note("Shared exposure · "+row.links.join(", "));
  if(row.opening) note("First observed line "+row.opening.line+" · "+clock.format(Date.parse(row.opening.at)));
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
      if(row.lineComparison?.until>now) next=Math.min(next,row.lineComparison.until);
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
        const issue=row.rosterIssue ? " · "+readable(row.rosterIssue) : "";
        const availability=row.confirmedUntil>now?"Availability confirmed":"Availability unconfirmed"+issue;
        badge.textContent=(row.watch?"Watchlist lean · ":"Lean · ")+row.books+(row.books===1?" book":" books")+" at this line · "+availability;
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
  if(results && data.models) {
    const m=data.models;
    results.textContent+=" | First observed vs last observed within 30 minutes of start · "+m.late+" comparisons, "+m.better+" favorable, "+m.same+" unchanged";
    for(const a of m.paired) results.textContent+=" | "+a.name+" · mean absolute errors over "+a.n+" matched finals · baseline "+a.base.toFixed(2)+", context "+a.adjusted.toFixed(2)+", minutes "+a.minutesForecast.toFixed(2);
  }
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

export async function readBoard(player=null) {
  const query=player===null?"":"?player="+encodeURIComponent(player);
  const urls=["/api/board-review"+query,"https://lppe-api.lord-joseph.workers.dev/api/prizepicks/"+(player===null?"picks":"check"+query)];
  for(const url of urls) {
    try {
      const response=await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(5000)});
      if(!response.ok) continue;
      const payload=await response.json();
      if(typeof payload.status==="string" && (player===null?Array.isArray(payload.picks):Array.isArray(payload.rows))) return payload;
    } catch {}
  }
  throw Error("Board read unavailable");
}

if (typeof document!=="undefined") {
  let timer,sequence=0,search=0;
  document.getElementById("checkProp")?.addEventListener("submit",async e=>{
    e.preventDefault();
    const id=++search,output=document.getElementById("checkOutput");
    output.textContent="Checking current offers…";
    try {
      const query=document.getElementById("checkPlayer").value.trim();
      const data=await readBoard(query);
      if(id!==search) return;
      output.textContent=data.status!=="current"?"Fresh board unavailable":!data.rows.length?"No fresh same-day matches":"Snapshot · up to 30 matches. Check again for updates.";
      for(const r of data.rows) {
        const p=document.createElement("p");
        p.textContent=[r.league,r.player,r.market,r.period,r.tier,r.side+" "+r.line,clock.format(Date.parse(r.observedAt)),
          r.reasons.map(readable).join(", ")||"Passed verification"].join(" · ");
        output.append(p);
      }
    } catch {if(id===search) output.textContent="Offer check unavailable. Try again.";}
  });
  async function refresh(){
    const id=++sequence;
    const button=document.getElementById("retrySports");
    button.textContent="Refreshing…";
    clearTimeout(timer);
    const empty={status:"unavailable"};
    if(document.hidden) { renderVerified(document,empty,Date.now()); return; }
    let data=empty;
    try {
      data=await readBoard();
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
