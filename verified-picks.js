import {panels,evidenceLines,blockerLabel} from "./prop-panels.js?v=availability-reasons-20261225";
const clock=new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",
  month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
// Consensus already represents the listed side, including LESS.
export function researchTier(p) {
  if(!Number.isFinite(p)||p<=0||p>=1) return "";
  return p>=.65?"Elite":p>=.60?"Strong":p>=.55?"Promising":p>=.52?"Lean":"Pass";
}
function shiftLabel(row) {
  const m=row.move;
  return m && Number.isFinite(m.change) && Number.isFinite(m.minutes)?
    "Line moved "+Math.abs(m.change)+" "+(m.change>0?"harder":"easier")+" for "+row.side+" over "+m.minutes+" min":"";
}
export function sideEstimate(row,now) {
  const {n,probability:p}=row.consensus??{};
  const fresh=row.quoteExpiry>now && Date.parse(row.eventStart)>now &&
    Date.parse(row.observedAt)<=now && Date.parse(row.observedAt)+1800000>now;
  if(!fresh || !Number.isInteger(n) || n<1 || !Number.isFinite(p) || p<=0 || p>=1 ||
      !Number.isFinite(row.line) || !["MORE","LESS"].includes(row.side))
    return "Market estimate unavailable";
  return row.side+" "+(100*p).toFixed(1)+"%"+(Number.isInteger(row.line)?" if no tie":"")+
    " · Market estimate · "+n+(n===1?" book":" books")+" · Research tier "+researchTier(p);
}
export function pastRate({history:h}) {
  if(!Number.isInteger(h?.games)||h.games<1||!Number.isInteger(h.hits)||h.hits<0||h.hits>h.games) return "";
  return "Past hit rate at this line · "+(100*h.hits/h.games).toFixed(1)+"% ("+h.hits+"/"+h.games+")";
}
function currentOtherLines(row,now) {
  return (row.otherLines??[]).filter(p=>Date.parse(p.at)<=now&&Date.parse(p.at)+1800000>now&&
    Number.isFinite(p.line)&&p.line!==row.line);
}
function explain(doc,li,row,now) {
  if(!row.quotes?.length || !(row.quoteExpiry>now)) return;
  const details=doc.createElement("details"),summary=doc.createElement("summary");
  summary.textContent=row.quotes.length+(row.quotes.length===1?" book · ":" books · ")+(row.blockers?.length?row.blockers.map(blockerLabel).join(", "):"View exact prices");
  const other=currentOtherLines(row,now);
  if(other.length) summary.textContent=row.quotes.length+" at "+row.line+" · "+other.length+" at other lines · Compare prices";
  details.append(summary);
  const odds=n=>n>0?"+"+n:String(n);
  for(const price of row.quotes) {
    const item=doc.createElement("small");
    item.textContent=price.book+" · Over "+odds(price.over)+" / Under "+odds(price.under)+" · "+clock.format(Date.parse(price.at));
    details.append(item);
  }
  if(other.length) {
    const label=doc.createElement("strong");
    label.textContent="Other lines · excluded from the percentage";
    details.append(label);
    for(const p of other) {
      const item=doc.createElement("small");
      item.textContent=p.book+" · "+p.line+" · Over "+odds(p.over)+" / Under "+odds(p.under)+" · "+clock.format(Date.parse(p.at));
      details.append(item);
    }
  }
  if(row.history?.games && Number.isFinite(row.history.hits)) {
    const h=row.history,stats=doc.createElement("small");
    stats.textContent=h.hits+" of "+h.games+" past games cleared this side at today’s line.";
    if(h.windows) stats.textContent+=" Rolling test ("+h.windows+" games), mean absolute error in stat units · last five "+h.recentMAE.toFixed(2)+" · full history "+h.baselineMAE.toFixed(2);
    details.append(stats);
  }
  const note=text=>{const item=doc.createElement("small");item.textContent=text;details.append(item);};
  const pct=x=>(100*x).toFixed(1)+"%";
  for(const line of evidenceLines(row,now)) note(line);
  const b=row.consensus;
  if(b) note("Exact line · "+b.agree+" of "+b.n+" favor this side · median after removing margin "+pct(b.probability)+" · spread "+(b.spread*100).toFixed(1)+" percentage points. Market estimate only.");
  if(row.trial){
    const t=row.trial;
    note("Workload trial · "+t.n+" prior games · "+t.volume.toFixed(1)+" "+t.unit.replaceAll("_"," ")+
      " · projected "+t.mean.toFixed(1)+" "+row.market+" · middle 80% "+t.low.toFixed(1)+"–"+t.high.toFixed(1)+
      (t.restHours==null?"":" · "+Math.round(t.restHours)+" hours between starts")+". Research only.");
  }
  const sim=row.simulation;
  if(sim) note("NBA scenarios · "+sim.scenarios+" combinations from "+sim.games+" games · middle 80%: "+sim.minutes[0].toFixed(1)+"–"+sim.minutes[2].toFixed(1)+" min, "+sim.range[0]+"–"+sim.range[2]+" "+row.market+" · "+sim.wins+" clears, "+sim.pushes+" ties · pace adjustment "+((sim.pace-1)*100).toFixed(1)+"%. Research only.");
  if(sim && Number.isFinite(sim.shift))
    note("Scenario adjustment "+sim.shift.toFixed(2)+" stat units · "+pct(sim.wins/sim.scenarios)+" cleared in simulation. Research only.");
  if(row.calibrated?.evidenceVersion==="exact-final-v2") note("Trial adjustment · "+pct(row.calibrated.estimate)+" after "+row.calibrated.n+" held-out events. Excluded from verification.");
  if(row.opening && row.opening.line!==row.line){
    const shift=(row.line-row.opening.line)*(row.side==="MORE"?1:-1);
    note("Since first observation · "+Math.abs(shift)+" "+(shift>0?"harder":"easier")+" for "+row.side);
  }
  const gap=row.lineComparison;
  if(gap?.until>now) note("Median line "+gap.median+" at "+gap.count+" books · "+Math.abs(gap.gap)+" "+(gap.gap>0?"easier":"harder")+" on this side. Prices may differ.");
  if(row.roleWorkload){
    const w=row.roleWorkload;
    note("Research only · "+w.n+" prior "+(w.starter?"starts":"bench games")+" · "+w.minutes.toFixed(1)+" median minutes · "+w.per36.toFixed(1)+" per 36 minutes · "+w.forecast.toFixed(1)+" projected");
  }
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
    if(c.against>=2) note("Against this opponent · "+c.against+" games · estimated change "+c.matchupDelta.toFixed(2)+" stat units");
    if(c.outs>0 && Number.isFinite(c.absenceDelta)) note(c.without>=2?
      "Teammate absences · "+c.without+" comparable games · estimated change "+c.absenceDelta.toFixed(2)+" stat units":
      "Teammate absences · insufficient comparable games for adjustment");
    note((c.home?"Home":"Away")+" · "+(c.short?"under 36 hours since last start time":"36+ hours between games")+(c.travel===null?"":c.travel?" · venue change":" · same venue"));
    note("Research estimate "+c.estimate.toFixed(1)+" · baseline "+c.base.toFixed(1)+" · "+c.similar+" similar schedules · "+c.without+" games missing a currently out teammate. Each adjustment requires two examples.");
  } else if(Number.isFinite(row.history?.forecast)) note("History forecast "+row.history.forecast.toFixed(1));
  li.append(details);
}
const tierPanels=[
  ["standard","probabilityTopTen","probabilityTopTenStatus","dailyStandardPanel"],
  ["goblin","probabilityGoblin","probabilityGoblinStatus","dailyGoblinPanel"],
  ["demon","probabilityDemon","probabilityDemonStatus","dailyDemonPanel"]
];
// Defensive filter also protects a new Pages client while the old Worker is still deploying.
export function tierRows(data,tier) {
  const rows=data.topTenByTier?.[tier]??data.topTen??[];
  return Array.isArray(rows)?rows.filter(row=>row.tier===tier).slice(0,10):[];
}
// Preserve the server order within each tier.
function renderTier(doc,data,now,current,tier,listId,statusId) {
  const list=doc.getElementById(listId),status=doc.getElementById(statusId);
  if(!list||!status) return Infinity;
  list.replaceChildren();
  let next=Infinity,verified=0,multiBook=0,singleBook=0;
  if(current) for(const row of tierRows(data,tier)){
    if(sideEstimate(row,now)==="Market estimate unavailable") continue;
    const end=Date.parse(row.eventStart),seen=Date.parse(row.observedAt);
    next=Math.min(next,end,seen+1800000,row.quoteExpiry,...(currentExactBooks(row,now)?.times??[]));
    const isVerified=row.verified===true&&!row.blockers?.length&&[row.expiresAt,row.confirmedUntil].every(t=>t===undefined||t>now);
    if(isVerified) {
      verified++;
      next=Math.min(next,row.expiresAt??Infinity,row.confirmedUntil??Infinity);
    }
    if(row.consensus.n>=2) multiBook++; else singleBook++;
    const li=doc.createElement("li"),estimate=doc.createElement("strong"),detail=doc.createElement("small"),badge=doc.createElement("small");
    li.textContent=[row.league,row.player,row.market,row.side+" "+row.line,row.period,row.tier].filter(Boolean).join(" · ");
    estimate.textContent=sideEstimate(row,now);li.append(estimate);
    detail.textContent="Starts "+clock.format(end)+" · Observed "+clock.format(seen);
    li.append(detail);
    badge.textContent=isVerified?"Verified · Passed LPPE checks":"Unverified · Research only · "+
      (row.blockers?.length?row.blockers.map(blockerLabel).join(", "):"verification expired");
    li.append(badge);
    if(row.consensus.n===1) {
      const warning=doc.createElement("small");
      warning.textContent=currentOtherLines(row,now).length?"Single-book estimate · only one at this line":"Single-book estimate · no independent comparison";li.append(warning);
    }
    for(const p of currentOtherLines(row,now)) next=Math.min(next,Date.parse(p.at)+1800000);
    explain(doc,li,row,now);
    list.append(li);
  }
  status.textContent=current?list.children.length+" of 10 · "+verified+" verified · "+(list.children.length-verified)+" unverified"+
    " · "+multiBook+" multi-book · "+singleBook+" single-book"+
    (list.children.length<10?" · Fewer current priced "+tier+" selections available.":"")+
    (tier==="standard"&&data.topTenPolicy==="verified-consensus-v2"&&!verified?" · NO PLAY · No verified standard props. Research only.":"")+
    (!data.topTenByTier?" · Tier-separated feed pending; showing matching cached rows only.":""):
    "Waiting for a fresh board. No stale estimates shown.";
  return next;
}
export function renderTopTen(doc,data,now,current) {
  return Math.min(...tierPanels.map(([tier,list,status])=>renderTier(doc,data,now,current,tier,list,status)));
}

const normalizedBook=value=>String(value??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
function currentExactBooks(row,now) {
  if(!Array.isArray(row.quotes)||row.quotes.length!==row.consensus?.n)return;
  const books=new Set(),times=[];
  for(const q of row.quotes) {
    const at=Date.parse(q?.at),book=normalizedBook(q?.book);
    if(!book||book==="prizepicks"||!(at<=now&&at+1800000>now)||
      ![q.over,q.under].every(x=>Number.isFinite(x)&&Math.abs(x)>=100))return;
    books.add(["unibet","ballybet","betparx"].includes(book)?"kambi":book);
    times.push(at+1800000);
  }
  if(books.size===row.consensus.n)return {books,times};
}

// All-hit entry math, not individual PrizePicks payout odds. Never invent a payout.
export function entryPayoutEstimate(rows,multiplier,now) {
  if(!Array.isArray(rows)||rows.length<2||rows.length>6) return {error:"Select 2–6 current lines."};
  const events=new Set(),people=new Set(),clubs=new Set();
  const norm=v=>String(v??"").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g,"");
  for(const row of rows) {
    if(!row || !norm(row.player) || !row.league || row.blockers?.some(b=>["availability_hold","player_id_conflict","ambiguous_player","books_disagree"].includes(b)))
      return {error:"Remove held, disputed or unidentified selections."};
    const ids=[norm(row.player),...(row.playerId?["id:"+row.playerId]:[])];
    for(const id of ids){
      const k=JSON.stringify([row.league,id]);
      if(people.has(k))return {error:"Select different players. Repeated player outcomes can be correlated."};
      people.add(k);
    }
    for(const club of new Set([row.team,row.opponent].map(norm).filter(Boolean))){
      const k=JSON.stringify([row.league,Date.parse(row.eventStart),club]);
      if(clubs.has(k))return {error:"These events share a team and start time. Check for duplicate games."};
      clubs.add(k);
    }
    if(!row.eventId||Math.abs(row.line%1)!==.5||sideEstimate(row,now)==="Market estimate unavailable")
      return {error:"A selection is expired or is missing an exact event or half-point line."};
    if(!currentExactBooks(row,now))
      return {error:"Each selection needs a current independent sportsbook comparison at its exact line."};
    const key=JSON.stringify([row.league,String(row.eventId)]);
    if(events.has(key)) return {error:"Select different events; same-event probabilities cannot be multiplied."};
    events.add(key);
  }
  const probability=rows.reduce((p,row)=>p*row.consensus.probability,1);
  if(!Number.isFinite(probability)||probability<=0) return {error:"Unable to calculate this probability."};
  const breakEven=1/probability;
  if(!Number.isFinite(breakEven)) return {error:"Unable to calculate a finite break-even payout."};
  const research=rows.some(r=>!r.verified||r.consensus.n<2||r.blockers?.length||
    !(r.confirmedUntil>now && r.expiresAt>now));
  const result={probability,breakEven,research};
  if(!Number.isFinite(multiplier)||multiplier<1) return result;
  const net=probability*multiplier-1;
  return {...result,required:1/multiplier,net:Number.isFinite(net)?net:null};
}

// Rank complete entries, not individual legs. The source is the displayed
// research feed, never a request for new sportsbook prices.
export function standardEntries(data,now,verifiedOnly=false,bookFirst=false,pinned=null) {
  const supported=bookFirst==="supported";
  const eligible=new Map();
  // Trial score orders candidates only. Never relabel this as a probability.
  const balanced=bookFirst==="balanced";
  const objective=r=> {
    const {n,agree,spread,probability}=r.consensus;
    if(!balanced)return probability;
    const support=n/(n+2)*(agree/n)*(1-spread/.15);
    return .5+(probability-.5)*support*(r.confirmedUntil>now?1:.75);
  };
  const stamp=Date.parse(data?.checkedAt);
  const result={games:0,entries:{},until:stamp+1800000,coverage:{candidates:0,multiBook:0,maxBooks:0,sources:0}};
  if(data?.status!=="current"||data.readFailed||!(stamp<=now&&result.until>now))
    return {...result,unavailable:true};
  const rows=[...(data.entryPool??[]),...tierRows(data,"standard"),...(data.topTenBySport??[]).flatMap(s=>s.rows??[]),
    ...(data.confidenceView?.rows??[]),...(data.picks??[]).map(r=>({...r,verified:true})),...(data.research??[])];
  const norm=v=>String(v??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const groups=new Map(),seen=new Set(),sources=new Set();
  for(const row of rows) {
    const c=row?.consensus;
    if(row?.tier!=="standard"||!row.eventId||!row.league||!norm(row.player)||!row.market||
        Math.abs(row.line%1)!==.5||(row.confirmedUntil!=null&&!(row.confirmedUntil>now))||
        (row.expiresAt!=null&&!(row.expiresAt>now))||sideEstimate(row,now)==="Market estimate unavailable"||
        c.n<1||c.probability<=.5||!(c.agree>c.n/2)||!(c.spread>=0&&c.spread<=.10)||
        row.blockers?.some(b=>["availability_hold","player_id_conflict","ambiguous_player","books_disagree","ambiguous_matchup","history_opposes","stats_opposes","models_disagree","evidence_expired"].includes(b))) continue;
    const exact=currentExactBooks(row,now);
    if(!exact)continue;
    const {books,times}=exact;
    if(supported && (!Number.isInteger(c.agree)||c.agree<2||c.agree>c.n)) continue;
    if(balanced && (books.size<2 || c.agree>c.n || !row.playerId || !row.sport ||
      row.period!=="Full game" || c.spread>.06))continue;
    const verified=row.verified===true&&c.n>=2&&!!norm(row.team)&&row.confirmedUntil>now&&row.expiresAt>now&&!row.blockers?.length;
    if(verifiedOnly&&!verified) continue;
    const event=JSON.stringify([row.league,String(row.eventId)]);
    const id=JSON.stringify([event,norm(row.player),row.market,row.line,row.period,row.side]);
    if(seen.has(id)) continue;
    seen.add(id);
    // Count only candidates that passed the same freshness and exact-price
    // checks as the entry generator, never alternate lines or raw inventory.
    result.coverage.candidates++;
    if(books.size>=2) result.coverage.multiBook++;
    result.coverage.maxBooks=Math.max(result.coverage.maxBooks,books.size);
    for(const book of books) sources.add(book);
    result.until=Math.min(result.until,...times,row.quoteExpiry,row.confirmedUntil??Infinity,row.expiresAt??Infinity,
      Date.parse(row.observedAt)+1800000,Date.parse(row.eventStart));
    for(const q of currentOtherLines(row,now))result.until=Math.min(result.until,Date.parse(q.at)+1800000);
    if(!groups.has(event)) groups.set(event,[]);
    const candidate={...row,verified};
    eligible.set(entryKey(candidate),candidate);
    groups.get(event).push(candidate);
  }
  const order=(a,b)=>(supported?b.consensus.probability-a.consensus.probability||b.consensus.agree-a.consensus.agree:balanced?objective(b)-objective(a):bookFirst?b.consensus.n-a.consensus.n:0)||
    b.consensus.probability-a.consensus.probability||Number(b.verified)-Number(a.verified)||
    b.consensus.n-a.consensus.n||a.player.localeCompare(b.player);
  const games=[...groups.values()].map(group=>group.sort(order)).sort((a,b)=>order(a[0],b[0]));
  result.games=games.length;
  result.coverage.sources=sources.size;
  // Maximize the weakest leg first, then the next weakest. Equal coverage
  // falls back to all-hit probability. Never multiply in another book as a leg.
  function improves(rows,probability,best) {
    if(!best)return true;
    if(balanced)return probability>best.objective;
    if(supported){
      if(probability!==best.probability)return probability>best.probability;
      const votes=rows.map(r=>r.consensus.agree).sort((a,b)=>a-b);
      for(let j=0;j<votes.length;j++)if(votes[j]!==best.votes[j])return votes[j]>best.votes[j];
      return false;
    }
    if(bookFirst){
      const counts=rows.map(r=>r.consensus.n).sort((a,b)=>a-b);
      for(let j=0;j<counts.length;j++)if(counts[j]!==best.counts[j])return counts[j]>best.counts[j];
    }
    return probability>best.probability;
  }
  for(let size=3;size<=Math.min(6,games.length);size++) {
    let best=null,visits=0;
    function search(start,chosen,product) {
      if(++visits>25000) return;
      const need=size-chosen.length;
      if(!need) {
        const estimate=entryPayoutEstimate(chosen,NaN,now);
        if(!estimate.error&&improves(chosen,product,best))
          best={...estimate,...(supported?{votes:chosen.map(r=>r.consensus.agree).sort((a,b)=>a-b)}:{}),...(balanced?{objective:product}:{}),rows:chosen,counts:chosen.map(r=>r.consensus.n).sort((a,b)=>a-b)};
        return;
      }
      for(let i=start;i<=games.length-need;i++) {
        let ceiling=product;
        for(let j=0;j<need;j++) ceiling*=objective(games[i+j][0]);
        if(visits>25000||best&&!improves(bookFirst?chosen.concat(games.slice(i,i+need).map(g=>g[0])):[],ceiling,best))break;
        for(const row of games[i]) {
          if(chosen.some(r=>norm(r.player)===norm(row.player)||r.league===row.league&&
              (norm(r.team)&&norm(r.team)===norm(row.team)||r.playerId&&row.playerId&&String(r.playerId)===String(row.playerId)))) continue;
          search(i+1,[...chosen,row],product*objective(row));
        }
      }
    }
    search(0,[],1);
    if(visits>25000) result.limited=true;
    else if(best) result.entries[size]={...best,rows:best.rows.slice().sort(order)};
  }
  if(pinned){
    const rows=pinned.map(k=>eligible.get(k));
    const estimate=entryPayoutEstimate(rows,NaN,now);
    if(!estimate.error) result.held={...estimate,rows,counts:rows.map(r=>r.consensus.n).sort((a,b)=>a-b)};
  }
  return result;
}

const entryKey=r=>JSON.stringify([r.league,r.eventId,r.playerId,r.player,r.market,r.period,r.side,r.line]);
const heldEntries=new WeakMap();
function displayEntries(doc,data,now) {
  const box=doc.getElementById("entryBuilder");
  if(!box?.querySelector) return Infinity;
  const filter=box.querySelector("input"),buttons=box.querySelectorAll("button");
  const summary=box.querySelector("[role=status]"),list=box.querySelector("ol");
  const ranking=box.querySelector("select");
  const mode=ranking?.value;
  const held=heldEntries.get(box);
  const result=standardEntries(data,now,filter.checked,["balanced","supported"].includes(mode)?mode:mode==="books",held?.keys);
  const selection=held?result.held:result.entries[Number(box.dataset.size)];
  if(!held && selection)heldEntries.set(box,{keys:selection.rows.map(entryKey)});
  const coverage=doc.getElementById("entryCoverageStatus");
  if(coverage) {
    const c=result.coverage;
    coverage.textContent=result.unavailable?"Current entry coverage unavailable.":
      c.candidates?c.candidates+" fresh upcoming standard candidates · "+c.multiBook+" multi-book · "+
        c.sources+" independent sources across "+result.games+" games · up to "+c.maxBooks+" books per candidate.":
        "No fresh priced standard candidates in this view.";
  }
  const pct=x=>(100*x).toFixed(1)+"%";
  function draw(size) {
    const input=doc.getElementById("entryReturns"),output=doc.getElementById("entryNet");
    if(input&&output){
      const entry=selection;
      const key=JSON.stringify(entry?.rows.map(r=>[r.eventId,r.player,r.market,r.side,r.line,r.consensus.probability])??[]);
      if(input.dataset.entry!==key)input.value="";
      input.dataset.entry=key;input.disabled=!entry;
      input.oninput=()=>{
        const parts=input.value.split(",").map(v=>v.trim());
        const p=entry?.rows.map(r=>r.consensus.probability);
        const returns=parts.map(v=>/^\d+(?:\.\d+)?$/.test(v)?Number(v):NaN);
        const figures=entry&&Date.now()<result.until?payoutTrial(p,returns):null;
        output.textContent=!entry?"Generate an entry first.":!figures?
          "Enter "+(size+1)+" total return multipliers from zero to "+size+" hits.":
          "Estimated net per unit · independent "+figures.base.toFixed(3)+" · shared risk "+figures.shared.toFixed(3)+
          " · opposing risk "+figures.opposed.toFixed(3)+". Hypothetical sensitivity only.";
      };
      input.oninput();
    }
    list.replaceChildren();
    buttons.forEach(b=>{
      const n=Number(b.value),entry=result.entries[n];
      b.disabled=false;
      b.textContent=(n===size&&held?"Regenerate ":"Generate ")+n+" picks";
      if(entry) {
        const chance=doc.createElement("span");
        chance.textContent=pct(entry.probability)+" all hit · "+(mode==="supported"?entry.votes[0]+"+ books favor each pick":entry.counts[0]+"+ books per pick");
        b.append(chance);
      }
      b.className=!size||n===size?"":"secondary";
      b.setAttribute("aria-pressed",String(n===size));
      b.onclick=()=>{heldEntries.delete(box);box.dataset.size=b.value;displayEntries(doc,data,Date.now());};
    });
    if(!size) {
      summary.textContent=result.unavailable?"Waiting for a fresh board.":result.games<3?
        "Only "+result.games+" eligible game"+(result.games===1?"":"s")+" available. At least 3 are needed.":
        "Select a button to generate your picks.";
      return;
    }
    const entry=selection;
    if(!entry && held){
      summary.textContent="Saved picks cannot be verified on this board. No substitutions made. Tap Regenerate for a new entry.";
      return;
    }
    if(!entry) {
      summary.textContent=result.unavailable?"Waiting for a fresh board. Entries cleared.":
        result.limited?"No confirmed ranking within the search limit.":
        "No "+size+"-player entry. "+result.games+" eligible game"+(result.games===1?"":"s")+
        ". Need "+size+" distinct players from different games with fresh prices.";
      return;
    }
    summary.textContent=size+" picks held until you regenerate or change settings · "+(entry.research?"Research only":"All legs passed LPPE checks")+" · "+
      pct(entry.probability)+" estimated chance all "+size+" hit · "+pct(1-entry.probability)+
      " chance of at least one miss · "+(Math.ceil(entry.breakEven*100)/100).toFixed(2)+"× break-even total return.";
    const names=new Set(entry.rows.flatMap(row=>row.quotes.map(q=>
      ["unibet","ballybet","betparx"].includes(q.book)?"kambi":q.book)));
    const singles=entry.counts.filter(n=>n===1).length;
    summary.textContent+=" "+names.size+" distinct price sources across this entry. "+
      (singles?singles+" single-book pick"+(singles===1?".":"s."):"Every pick has multiple books.");
    for(const row of entry.rows) {
      const li=doc.createElement("li"),name=doc.createElement("strong"),meta=doc.createElement("small");
      name.textContent=row.player+" · "+row.side+" "+row.line+" "+row.market+" · "+pct(row.consensus.probability);
      meta.textContent=[row.league,row.team,row.period,clock.format(Date.parse(row.eventStart)),row.consensus.n===1?"Single sportsbook":row.consensus.agree+" of "+row.consensus.n+" books favor "+row.side,
        row.confirmedUntil>now?"Availability confirmed":"Availability unconfirmed",
        !row.team?"Team unknown":null,row.verified?"LPPE verified":"Unverified research"].filter(Boolean).join(" · ");
      li.append(name,meta);explain(doc,li,row,now);list.append(li);
    }
  }
  filter.onchange=()=>{heldEntries.delete(box);displayEntries(doc,data,Date.now());};
  if(ranking)ranking.onchange=filter.onchange;
  draw(Number(box.dataset.size)||0);
  return result.until>now?result.until:Infinity;
}

export function renderVerified(doc,data,now) {
  const list=doc.getElementById("verifiedList");
  list.replaceChildren();
  let verified=0;
  let next=now+60000;
  const until=Date.parse(data.checkedAt)+1800000;
  const current=data.status==="current" && until>now && until<=now+1800000;
  next=Math.min(next,renderTopTen(doc,data,now,current),displayEntries(doc,data,now));
  if (current) {
    next=Math.min(next,until);
    for (const row of [...data.picks,...(data.research??[])].slice(0,10)) {
      const unverified=!data.picks.includes(row);
      if(unverified && !(row.quoteExpiry>now)) continue;
      if(!unverified && [row.quoteExpiry,row.confirmedUntil].some(t=>t!==undefined&&!(t>now))) continue;
      if(row.confirmedUntil>now) next=Math.min(next,row.confirmedUntil);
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
        const issue=row.rosterIssue ? " · "+blockerLabel(row.rosterIssue) : "";
        const availability=row.confirmedUntil>now?"Availability confirmed":"Availability unconfirmed"+issue;
        badge.textContent=(row.watch?"Watchlist lean · ":"Lean · ")+row.books+(row.books===1?" book":" books")+" at this line · "+availability;
        if(row.confirmedUntil>now) next=Math.min(next,row.confirmedUntil);
      } else {
        verified++;
        badge.textContent="Verified · Passed LPPE checks";
      }
      li.append(badge);
      const estimate=doc.createElement("strong");
      estimate.textContent=sideEstimate(row,now);
      li.append(estimate);
      if(pastRate(row)) {
        const past=doc.createElement("small");
        past.textContent=pastRate(row);
        li.append(past);
      }
      if(shiftLabel(row)) {
        const move=doc.createElement("small");
        move.textContent=shiftLabel(row);
        li.append(move);
      }
      for(const p of currentOtherLines(row,now)) next=Math.min(next,Date.parse(p.at)+1800000);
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
    (kind==="verified"?"Verified":kind==="research"?"Additional research":"Leans")+" · "+r.win+" won, "+r.loss+" lost, "+r.push+" pushed, "+r.pending+" pending, "+r.unresolved+" unresolved, "+(r.void??0)+" void"
  ).join(" | ")||"No tracked pregame selections yet.";
  if(results && data.models) {
    const m=data.models;
    const archive=m.gradingQueue?.archive;
    if(archive)results.textContent+=" | Scheduled paper archive · "+clock.format(archive.at)+" · "+archive.status+
      " · "+(archive.supported??0)+" of "+archive.listed+" eligible · "+(archive.inserted??0)+" new · repeated selections keep their first record";
    if(m.gradingQueue?.settlementError)results.textContent+=" | Settlement archive failed. Recheck before interpreting the results.";
    if(m.closing?.n)results.textContent+=" | Same-line price movement · "+m.closing.n+" selections · "+m.closing.points.toFixed(2)+" percentage points on average from capture to last observation within 30 minutes of start";
    for(const a of m.roles??[])results.textContent+=" | NBA "+a.market+" · "+a.n+" paired finals · mean absolute error for minutes "+a.baseline.toFixed(2)+" vs role "+a.role.toFixed(2);
    if(m.byPublication?.verified) {
      const v=m.byPublication.verified;
      results.textContent+=" | First verified per market including promotions · "+v.win+" won, "+v.loss+" lost, "+v.pending+" pending, "+v.push+" ties, "+(v.void??0)+" void, "+v.unresolved+" unresolved";
    }
    for(const s of m.probabilityScores??[]) results.textContent+=" | "+s.name+" · "+s.n+(Number.isFinite(s.recorded)?"/"+s.recorded:"")+" matched games"+(s.n&&Number.isFinite(s.scenario)&&Number.isFinite(s.market)?" · Brier (lower is better) · scenario "+s.scenario.toFixed(3)+" vs market "+s.market.toFixed(3):" · no verified binary finals");
    if(m.lifetime) results.textContent+=" | Cumulative since archive tracking began · "+
      Object.entries(m.lifetime).map(([k,n])=>n+" "+k).join(", ");
    results.textContent+=" | First observed vs last observed within 30 minutes of start · "+m.late+" comparisons, "+m.better+" favorable, "+m.same+" unchanged";
    for(const a of m.paired) results.textContent+=" | "+a.name+" · mean absolute errors over "+a.n+" matched finals · baseline "+a.base.toFixed(2)+", context "+a.adjusted.toFixed(2)+", minutes "+a.minutesForecast.toFixed(2);
  }
  if(results) for(const a of (data.audit??[]).slice(0,8))
    results.textContent+=" | "+a.label+" · "+a.wins+"/"+a.n+" wins · average book estimate "+(100*a.expected).toFixed(1)+"% · Brier "+a.brier.toFixed(3)+(a.review?" · review underperformance":"");
  const replay=doc.getElementById("thresholdReplay");
  if(replay) {
    replay.replaceChildren();
    for(const r of data.models?.cutoffs??[]) {
      const p=doc.createElement("p");
      p.textContent=Math.round(r.cutoff*100)+"%+ · "+(r.n?
        r.wins+"/"+r.n+" won ("+(100*r.wins/r.n).toFixed(1)+"%) · 95% interval "+r.interval.map(v=>(100*v).toFixed(1)+"%").join("–")+" · Brier "+r.brier.toFixed(3):
        "No eligible finals yet")+(Number.isFinite(r.recorded)?" · "+r.n+"/"+r.recorded+" first qualifying games scored":"");
      replay.append(p);
    }
    if(!replay.children.length) replay.textContent="Waiting for a tracked board.";
    const sim=data.models?.scenarios;
    if(sim) {
      const p=doc.createElement("p");
      p.textContent="NBA scenario mean absolute error on "+sim.n+" finals · baseline "+sim.base.toFixed(2)+" · adjusted "+sim.adjusted.toFixed(2);
      replay.append(p);
    }
  }
  const validation=doc.getElementById("propValidation");
  if(validation) {
    validation.replaceChildren();
    for(const g of data.validation??[]){
      const line=doc.createElement("p");
      line.textContent=[g.kind,g.league,g.market,g.period,g.modelVersion??"legacy",g.side,g.wins+"/"+g.size+" distinct events won",
        "market "+(g.expected*100).toFixed(1)+"%","Brier "+g.brier.toFixed(3),
        g.n?g.n+" held out · Brier "+g.bookBrier.toFixed(3)+" → "+g.trialBrier.toFixed(3)+" · log loss "+g.bookLogLoss.toFixed(3)+" → "+g.trialLogLoss.toFixed(3):"Collecting prior outcomes",
        g.eligible?"Research adjustment active":"No adjustment"].join(" · ");
      validation.append(line);
    }
    if(!data.validation?.length) validation.textContent="Waiting for graded pregame observations.";
  }
  doc.getElementById("sportReasons").textContent=current ?
    Object.entries(data.exclusions??{}).map(([r,n])=>blockerLabel(r)+" ("+n+")").join(" · ")||"No exclusions reported." : "Waiting for fresh evidence.";
  doc.getElementById("slowSports").hidden=current;
  const reason=current ? (list.children.length?verified+" verified · "+(list.children.length-verified)+" leans":!data.offerCount&&data.later?"Only later games available":"No fresh matching prices yet") : ({
    not_connected:"All-sports feed not connected",waiting:"Waiting for first snapshot",
    empty:"No fresh eligible offers",stale:"Stale snapshot excluded",current:"Stale snapshot excluded"
  }[data.status] || "All-sports feed unavailable");
  doc.getElementById("verifiedStatus").textContent=list.children.length+" of 10 · "+reason;
  const message=doc.getElementById("boardSnapshot");
  if(message) {
    const stamp=Date.parse(data.checkedAt);
    const later=current&&data.later&&Date.parse(data.nextEvent)>now?
      data.later+" later-date sides · first game "+clock.format(Date.parse(data.nextEvent)):"";
    const provenance=data.scheduledEvidence;
    const nativeTime=Date.parse(provenance?.nativeCheckedAt),supplementalTime=Date.parse(provenance?.supplementalCheckedAt);
    const sourceChecks=provenance?[Number.isFinite(nativeTime)?"Native board "+clock.format(nativeTime):"",
      Number.isFinite(supplementalTime)?"Supplemental "+clock.format(supplementalTime)+(provenance.supplementalStatus==="checkpoint"?" (incomplete)":provenance.supplementalStatus==="stale"?" (stale)":""):"",
      provenance.comparison?.status==="historical"?"Historical comparison only":provenance.comparison?.status==="unavailable"?"No comparison receipt":Number.isFinite(nativeTime)&&nativeTime>supplementalTime?"Comparison covers supplemental board only":""
    ].filter(Boolean).join(" · "):"";
    message.textContent=[data.readFailed?"Connection interrupted · retrying":"",Number.isFinite(stamp)?"Last board check "+clock.format(stamp):"",sourceChecks,
      current?(data.offerCount||0)+" fresh sides today":reason,later,
      Date.parse(data.nextCoverageCheckAt)>now && data.nextCoverageCheckAt!==data.nextScheduledCheckAt?
        "Next targeted check "+clock.format(Date.parse(data.nextCoverageCheckAt)):"",
      Date.parse(data.nextScheduledCheckAt)>now?"Next scheduled scan "+clock.format(Date.parse(data.nextScheduledCheckAt)):"",
      current&&!data.offerCount&&later?"Later games stay off today’s list.":"",data.partial?"Partial coverage":""].filter(Boolean).join(" · ");
  }
  const future=doc.getElementById("futureSports");
  if(future){
    const laterOnly=current?(data.upcoming??[]).filter(g=>!data.sports.includes(g.league)&&Date.parse(g.start)>now):[];
    future.hidden=!laterOnly.length;
    future.textContent=laterOnly.length?"Later dates only · "+laterOnly.map(g=>g.league+" · "+g.count+" sides from "+clock.format(Date.parse(g.start))).join(" | "):"";
  }
  doc.getElementById("verifiedCoverage").textContent=current ? [
    "Fresh boards",data.sports.join(", ")||"None",
    "No verified selections",data.unranked.join(", ")||"None",
    "No fresh upcoming offers today",data.missing.join(", ")||"None"
  ].join(" · ") : "All sports including NHL and esports · "+reason;
  if(data.partial && current) doc.getElementById("verifiedCoverage").textContent+=" · Partial board. "+
    Object.entries(data.reports??{}).map(([k,v])=>k.toUpperCase()+" — "+v).join(" · ");
  return Math.min(next,panels(doc,data,now,current))-now;
}

export async function readBoard(player=null) {
  const query=player===null?"":"?player="+encodeURIComponent(player);
  const urls=["/api/board-review"+query,"https://lppe-api.lord-joseph.workers.dev/api/prizepicks/"+(player===null?"picks?cached=1":"check"+query)];
  for(const url of urls) {
    try {
      const response=await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(12000)});
      if(!response.ok) continue;
      const payload=await response.json();
      if(typeof payload.status==="string" && (player===null?Array.isArray(payload.picks):Array.isArray(payload.rows))) return payload;
    } catch {}
  }
  throw Error("Board read unavailable");
}

if (typeof document!=="undefined") {
  let lastBoard=null;
  let timer,sequence=0,search=0,payoutSignature="",payoutRows=[];
  const tierView=document.getElementById("dailyTierView");
  tierView?.addEventListener("change",()=>{
    const value=tierView.value;
    for(const [tier,,,panelId] of tierPanels){
      const panel=document.getElementById(panelId);
      panel.hidden=value!=="all"&&value!==tier;
      if(tier!=="standard"&&value===tier) panel.open=true;
    }
    document.getElementById("verifiedHeading").textContent=value==="goblin"?"Today’s Top 10 Goblins":
      value==="demon"?"Today’s Top 10 Demons":"Today’s Top 10 Standard Props";
  });
  const payoutChoices=document.getElementById("dailyPayoutChoices"),
    payoutInput=document.getElementById("dailyPayoutMultiplier"),payoutOutput=document.getElementById("dailyPayoutResult");
  function updatePayout() {
    if(!payoutChoices||!payoutInput||!payoutOutput) return;
    const rows=[...payoutChoices.querySelectorAll("input:checked")].map(el=>payoutRows[Number(el.value)]);
    const result=entryPayoutEstimate(rows,payoutInput.valueAsNumber,Date.now());
    if(result.error){payoutOutput.textContent=result.error;return;}
    const money=x=>x.toFixed(2),pct=x=>(100*x).toFixed(1)+"%";
    payoutOutput.textContent=(result.research?"Research only · unverified evidence · ":"")+
      "Assuming independent outcomes · estimated all-hit chance "+pct(result.probability)+
      (result.required?" · Required at this payout "+pct(result.required):"")+
      " · Break-even total payout "+money(Math.ceil(result.breakEven*100)/100)+"×"+
      (Number.isFinite(result.net)?" · Estimated net return "+pct(result.net)+" of stake (not validated)":
        " · Enter the exact displayed payout to compare estimated net return.");
  }
  function syncPayout(data,now) {
    if(!payoutChoices||!payoutInput||!payoutOutput) return;
    const stamp=Date.parse(data.checkedAt),current=data.status==="current"&&stamp<=now&&stamp+1800000>now;
    const rows=current?tierPanels.flatMap(([tier])=>tierRows(data,tier)).filter(row=>
      row.eventId&&Math.abs(row.line%1)===.5&&sideEstimate(row,now)!=="Market estimate unavailable"&&currentExactBooks(row,now)):[];
    const signature=JSON.stringify(rows.map(r=>[r.league,r.eventId,r.eventStart,r.playerId??r.player,r.market,r.side,r.line,r.period,r.tier,r.consensus.probability,r.quoteExpiry,r.observedAt]));
    // Even unchanged prices can acquire an injury hold or lose clearance.
    payoutRows=rows;
    if(signature!==payoutSignature) {
      payoutSignature=signature;payoutRows=rows;payoutChoices.replaceChildren();payoutInput.value="";
      rows.forEach((row,i)=>{
        const label=document.createElement("label"),input=document.createElement("input");
        input.type="checkbox";input.value=String(i);
        label.append(input," "+[row.league,row.player,row.market,row.side+" "+row.line,row.tier].join(" · "));
        payoutChoices.append(label);
      });
    }
    if(rows.length<2) payoutOutput.textContent="Fewer than two eligible current selections; payout analysis unavailable.";
    else updatePayout();
  }
  payoutChoices?.addEventListener("change",()=>{payoutInput.value="";updatePayout();});
  payoutInput?.addEventListener("input",updatePayout);
  document.getElementById("checkProp")?.addEventListener("submit",async e=>{
    e.preventDefault();
    const id=++search,output=document.getElementById("checkOutput");
    output.textContent="Checking current offers…";
    try {
      const query=document.getElementById("checkPlayer").value.trim();
      const data=await readBoard(query);
      if(id!==search) return;
      output.textContent=data.status!=="current"?"Fresh board unavailable":!data.rows.length?"No fresh same-day matches":"Snapshot · up to 30 partial matches plus all exact-name matches. Check again for updates.";
      if(data.status!=="current") return;
      const now=Date.now();
      let until=now+1800000;
      for(const r of data.rows) {
        until=Math.min(until,Date.parse(r.eventStart),Date.parse(r.observedAt)+1800000,r.quoteExpiry??Infinity,r.expiresAt>now?r.expiresAt:Infinity,r.confirmedUntil>now?r.confirmedUntil:Infinity);
        const p=document.createElement("p");
        p.textContent=[r.league,r.player,r.market,r.period,r.tier,r.side+" "+r.line,clock.format(Date.parse(r.observedAt)),
          r.reasons.map(blockerLabel).join(", ")||"No blockers reported · check Verified picks for approval"].join(" · ");
        const estimate=document.createElement("strong");
        estimate.textContent=sideEstimate(r,now);
        p.append(document.createElement("br"),estimate);
        if(pastRate(r)) p.append(document.createElement("br"),pastRate(r));
        if(shiftLabel(r)) p.append(document.createElement("br"),shiftLabel(r));
        for(const w of r.history?.rates??[]) if(w.n>0)
          p.append(document.createElement("br"),"Last "+w.n+" · "+w.hits+"/"+w.n+" ("+(100*w.hits/w.n).toFixed(1)+"%) · "+w.pushes+" ties");
        if(r.quoteExpiry>now&&r.quotes?.length) {
          const details=document.createElement("details"),summary=document.createElement("summary");
          summary.textContent="Compare exact line · "+r.quotes.length+" independent books";
          details.append(summary);
          for(const price of r.quotes) {
            const item=document.createElement("small");
            const odds=n=>n>0?"+"+n:String(n);
            item.textContent=price.book+" · Over "+odds(price.over)+" / Under "+odds(price.under)+" · "+clock.format(Date.parse(price.at));
            details.append(item);
          }
          p.append(details);
        }
        for(const line of evidenceLines(r,now)) p.append(document.createElement("br"),line);
        output.append(p);
      }
      if(data.rows.length) setTimeout(()=>{
        if(id===search) output.textContent="Snapshot expired. Check offers again.";
      },Math.max(0,until-Date.now()));
    } catch {if(id===search) output.textContent="Offer check unavailable. Try again.";}
  });
  async function refresh(){
    const id=++sequence;
    const button=document.getElementById("retrySports");
    button.textContent="Refreshing…";
    clearTimeout(timer);
    const empty={status:"unavailable"};
    if(document.hidden) { renderVerified(document,empty,Date.now()); syncPayout(empty,Date.now()); return; }
    let data=empty;
    try {
      data=await readBoard();
    } catch {
      // Only bridge a network failure. An explicit empty board supersedes the last one.
      const stamp=Date.parse(lastBoard?.checkedAt),now=Date.now();
      if(stamp<=now && now-stamp<1800000) data={...lastBoard,readFailed:true};
    }
    if(id!==sequence) return;
    if(!data.readFailed) lastBoard=data.status==="current"?data:null;
    button.textContent="Refresh picks";
    let delay=60000;
    try { delay=renderVerified(document,data,Date.now()); syncPayout(data,Date.now()); }
    catch { renderVerified(document,empty,Date.now()); syncPayout(empty,Date.now()); }
    if(data.readFailed||data.status!=="current") delay=Math.min(delay,15000);
    timer=setTimeout(()=>{
      renderVerified(document,data,Date.now());
      syncPayout(data,Date.now());
      refresh();
    },delay+1);
  }
  document.getElementById("retrySports")?.addEventListener("click",refresh);
  window.addEventListener("pageshow",e=>{ if(e.persisted) refresh(); });
  document.addEventListener("visibilitychange",refresh);
  document.getElementById("findTodayProps").addEventListener("click",refresh);
  refresh();
}

// Enumerate hit counts under independent outcomes and two symmetric
// conditional mixtures. Each leg retains its original marginal probability.
export function payoutTrial(p,returns){
 if(p.length<3||p.length>6||returns.length!==p.length+1||
   !p.every(x=>Number.isFinite(x)&&x>0&&x<1)||
   !returns.every((x,i)=>Number.isFinite(x)&&x>=0&&(!i||x>=returns[i-1]))||returns.at(-1)<1)return null;
 function net(direction,alternate){
   let mass=[1];
   p.forEach((x,i)=>{
     const v=x+direction*(alternate&&i%2?-1:1)*Math.min(.1,x,1-x);
     const next=Array(mass.length+1).fill(0);
     mass.forEach((m,k)=>{next[k]+=m*(1-v);next[k+1]+=m*v});
     mass=next;
   });
   return mass.reduce((s,m,i)=>s+returns[i]*m,0)-1;
 }
 return {base:net(0,false),shared:(net(1,false)+net(-1,false))/2,opposed:(net(1,true)+net(-1,true))/2};
}
