const pct=p=>Number.isFinite(p)?(100*p).toFixed(1)+"%":"—";
const num=x=>Number.isFinite(x)?x.toFixed(2):"—";
const words=s=>String(s).replaceAll("_"," ");
const clock=new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Los_Angeles",timeZoneName:"short"});
const signed=v=>(v>0?"+":"")+num(v);
function add(doc,parent,tag,value) {
  const e=doc.createElement(tag);
  e.textContent=value;
  parent.append(e);
  return e;
}
export function evidenceLines(row,now) {
  const lines=[];
  const p=row.consensus?.probability,start=Date.parse(row.eventStart);
  if(Number.isFinite(start)) lines.push([row.team,row.opponent?"vs "+row.opponent:null,"Starts "+clock.format(start),
    row.confirmedUntil>now?words(row.clearance??"Confirmed"):words(row.rosterIssue??"Availability unconfirmed")].filter(Boolean).join(" · "));
  if(row.quoteExpiry>now && Number.isFinite(p) && p>0&&p<1 && start>now && ["MORE","LESS"].includes(row.side)) {
    const more=row.side==="MORE"?p:1-p;
    lines.push("Market · MORE "+pct(more)+" · LESS "+pct(1-more)+(Number.isInteger(row.line)?" · conditional on no tie":""));
    const m=row.priceMove;
    if(m) lines.push("Same line · "+signed(100*m.delta)+" percentage points since "+clock.format(Date.parse(m.at))+
      ([m.oldAgree,m.oldBooks,row.consensus.agree,row.consensus.n].every(Number.isInteger)?
        " · agreement "+m.oldAgree+"/"+m.oldBooks+" → "+row.consensus.agree+"/"+row.consensus.n:""));
    if(row.firstPrice) lines.push("First seen at this line · "+pct(row.firstPrice.p)+" · "+clock.format(Date.parse(row.firstPrice.at)));
  }
  const settled=row.settledHistory;
  if(settled?.scope==="partial_final_box_research") lines.push("Previously collected final boxes · "+settled.hits+"/"+settled.games+
    " above/below this line as selected · average "+num(settled.mean)+" · partial sample, research only");
  const stats=row.history?.stats;
  if(stats) {
    lines.push(stats.n+" games · "+stats.wins+" wins, "+stats.losses+" losses, "+stats.pushes+" ties");
    lines.push("Mean "+num(stats.mean)+" · median "+num(stats.median)+" · standard deviation "+num(stats.sd));
    lines.push("Middle 80% "+stats.low+"–"+stats.high+" · mean excluding extremes "+num(stats.trimmed)+
      (Number.isFinite(stats.trend)?" · last five vs prior five "+signed(stats.trend):""));
  }
  for(const g of row.splits??[]) lines.push(g.label+" · "+g.hits+"/"+g.n+" hits · average "+num(g.mean));
  if(row.volume) lines.push(words(row.volume.usage)+" · last three "+num(row.volume.recent)+" · sample "+num(row.volume.base));
  const a=row.context?.impact;
  if(a) lines.push("Without "+a.id+" · "+a.out+" games out vs "+a.played+" played · minutes "+signed(a.minutes)+" · shrunk stat change "+signed(a.delta));
  const proj=row.context?.estimate??row.history?.forecast;
  if(Number.isFinite(proj)) lines.push("Research projection "+num(proj));
  const lineResearch=row.history?.lineResearch;
  if(lineResearch?.scope==="retrospective_current_line") lines.push("Historical current-line research · "+lineResearch.n+
    " games · recent "+pct(lineResearch.recentProbability)+" vs full "+pct(lineResearch.fullProbability)+
    " · rolling Brier "+num(lineResearch.recentBrier)+" vs "+num(lineResearch.fullBrier)+" · not a validated pregame probability");
  const trial=row.history?.distributionTrial;
  if(trial?.scope==="retrospective_current_line") lines.push("Shadow "+words(trial.kind)+" · "+pct(trial.estimate)+
    " · rolling Brier "+num(trial.brier)+" vs empirical "+num(trial.empiricalBrier)+" · research only");
  const s=row.simulation??row.empirical;
  if(s && Number.isFinite(s.more)) {
    lines.push((row.simulation?"Scenario model":"Weighted history")+" · MORE "+pct(s.more)+" · LESS "+pct(s.less)+" · push "+pct(s.push));
    lines.push("Mean "+num(s.mean)+" · median "+num(s.range[1])+" · middle 80% "+s.range[0]+"–"+s.range[2]+
      (Number.isFinite(s.floor)?" · simulated extremes "+s.floor+"–"+s.ceiling:""));
  }
  return lines;
}
export function panels(doc,data,now,current) {
  const root=doc.getElementById("propExplorer"),filter=doc.getElementById("propView");
  const diag=doc.getElementById("propFunnel");
  let expiry=Infinity;
  if(diag) {
    diag.replaceChildren();
    const f=current&&data.funnel;
    if(!f) diag.textContent="Waiting for current coverage.";
    else {
      add(doc,diag,"strong",f.priority?"Largest loss after line selection · "+f.priority:"No losses after line selection");
      add(doc,diag,"p","Independent checks among "+f.matched+" matched sides · "+f.withHistory+" with history · "+f.cleared+
        " confirmed · "+f.above+" at 60% or higher");
      if(f.gaps.length) add(doc,diag,"p","Missing clearance · "+f.gaps.map(([k,n])=>words(k)+" ("+n+")").join(" · "));
      for(const g of f.byLeague??[]) {
        const row=add(doc,diag,"div","");
        add(doc,row,"b",g.league+" · "+g.matched+" two-book sides");
        add(doc,row,"small",g.history+" history · "+g.confirmed+" confirmed · "+g.aboveThreshold+" at 60% or higher (independent checks)");
        if(g.missingConfirmation.length) add(doc,row,"small",g.missingConfirmation.map(([k,n])=>words(k)+" ("+n+")").join(" · "));
      }
      if(data.coverageInventory?.length) {
        add(doc,diag,"strong","Sport and market coverage · current snapshot only");
        for(const g of data.coverageInventory) {
          const row=add(doc,diag,"div","");
          add(doc,row,"b",g.league+" · "+words(g.status)+" · "+g.sides+" distinct sides");
          add(doc,row,"small",g.more+" MORE / "+g.less+" LESS · "+g.priced+" priced · "+g.twoBooks+" two-book · "+
            g.history+" history · "+g.verified+" verified · "+g.topTen+" Top 10"+(g.report?" · "+g.report:""));
          if(g.markets.length) {
            const details=add(doc,row,"details","");
            add(doc,details,"summary",g.markets.length+" observed market / period / tier groups");
            for(const m of g.markets) add(doc,details,"small",[m.market,m.period,m.tier,m.more+" MORE / "+m.less+" LESS",m.priced+" priced",m.twoBooks+" two-book"].join(" · "));
          }
        }
      }
      for(const s of f.stages) {
        const row=add(doc,diag,"div","");
        add(doc,row,"b",s.name+" · "+s.passed+" / "+s.input+" · "+pct(s.input?s.passed/s.input:null));
        if(s.rejected) add(doc,row,"small",s.rejected+" removed · "+s.reasons.map(([k,n])=>words(k)+" ("+n+")").join(" · "));
      }
    }
  }
  if(root && filter && filter.tagName==="SELECT") {
    const groups=current?{...data.leaders,verified:data.picks}:{};
    const limit=r=>Math.min(Date.parse(r.eventStart),Date.parse(r.observedAt)+1800000,
      Date.parse(data.checkedAt)+1800000,r.quoteExpiry??Infinity,r.expiresAt??Infinity,r.confirmedUntil>now?r.confirmedUntil:Infinity);
    for(const rows of Object.values(groups)) for(const row of rows??[]) if(limit(row)>now) expiry=Math.min(expiry,limit(row));
    const show=()=>{
      root.replaceChildren();
      const t=Math.max(Date.now(),now);
      for(const r of groups[filter.value]??[]) {
        if(!(limit(r)>t)) continue;
        const li=add(doc,root,"li",[r.league,r.player,r.market,r.side+" "+r.line,r.period].join(" · "));
        if(r.consensus) add(doc,li,"strong",pct(r.consensus.probability)+" · "+r.consensus.agree+"/"+r.books+" favor this side");
        add(doc,li,"small",(filter.value==="verified"?"Verified":"Research")+" · Observed "+clock.format(Date.parse(r.observedAt)));
        for(const line of evidenceLines(r,t)) add(doc,li,"small",line);
        if(r.blockers?.length) add(doc,li,"small",r.blockers.map(words).join(" · "));
      }
      if(!root.children.length) root.textContent="No current matches for this view.";
    };
    filter.onchange=show;
    show();
  }
  const group=doc.getElementById("studyGroup"),table=doc.getElementById("propStudy");
  if(group?.tagName==="SELECT" && table) {
    const prev=group.value,study=data.models?.study??[];
    group.replaceChildren();
    for(const g of study) add(doc,group,"option",g.label).value=g.label;
    if(study.some(g=>g.label===prev)) group.value=prev;
    const show=()=>{
      table.replaceChildren();
      const rows=study.find(g=>g.label===group.value)?.results??[];
      if(!rows.length) table.textContent="Awaiting graded observations.";
      for(const r of rows) {
        const el=add(doc,table,"div","");
        add(doc,el,"b",Math.round(100*r.cutoff)+"%+ · "+(r.n?r.wins+"/"+r.n+" won · "+pct(r.wins/r.n):"No finals"));
        if(r.n) add(doc,el,"small","Expected "+pct(r.expected)+" · gap "+signed(100*r.gap)+" pts · 95% interval "+
          r.interval.map(pct).join("–")+" · Brier "+r.brier.toFixed(3)+" · log loss "+r.logLoss.toFixed(3));
      }
    };
    group.onchange=show;
    show();
  }
  const quality=doc.getElementById("researchQuality");
  if(quality) {
    quality.replaceChildren();
    if(current) for(const g of data.bookCoverage??[]) {
      add(doc,quality,"b",g.league+" · "+g.withRetainedPrices+"/"+g.lines+" exact lines with retained prices");
      if(g.books.length) add(doc,quality,"p",g.books.map(b=>words(b.book)+" ("+b.lines+")").join(" · "));
    }
    add(doc,quality,"b","Historical publication coverage · last 30 days");
    add(doc,quality,"small","Past recorded player props only; not a complete or currently available board.");
    for(const g of data.historicalCoverage??[]){
      add(doc,quality,"b",g.league+" · "+g.exactSides+" distinct recorded sides · "+g.events+" games");
      add(doc,quality,"small",g.settled+" settled · "+g.priced+" priced · last observed "+g.lastObserved+" · "+g.markets.join(", "));
    }
    add(doc,quality,"b","Walk-forward calibration · research only");
    add(doc,quality,"small","First pregame forecast per market/side/game; only results settled before the forecast can train the trial. No automatic ranking changes.");
    for(const g of (data.models?.walkForward??[]).slice(0,25)){
      add(doc,quality,"b",g.league+" · "+g.market+" · "+g.side+" · "+g.settled+"/"+g.recorded+" settled");
      add(doc,quality,"small",g.n+" held-out games · "+words(g.status)+(g.n?" · Brier market "+num(g.marketBrier)+" / trial "+num(g.trialBrier)+" / chance 0.250":""));
    }
    add(doc,quality,"b","Scheduled provider coverage · retained evidence");
    add(doc,quality,"small","Last actual observation is not a live board. Provider inventory counts reported markets, not eligible picks. Unknown or unavailable is not zero.");
    const checks=Object.values(data.coverageLedger??{}).sort((a,b)=>a.latest.sport.localeCompare(b.latest.sport));
    if(!checks.length) add(doc,quality,"p","No retained coverage observations yet.");
    for(const {latest,lastObserved} of checks) {
      add(doc,quality,"b",words(latest.sport)+" · "+words(latest.status));
      add(doc,quality,"small","Checked "+latest.checkedAt);
      if(latest.kind==="odds"&&Number.isFinite(latest.sides)) add(doc,quality,"small",latest.sides+" exact sides · "+latest.priced+" priced · "+latest.multiBook+" two-book · "+latest.playerIds+" athlete IDs");
      else if(Number.isFinite(latest.events)) add(doc,quality,"small",latest.events+" provider events · "+latest.markets.map(m=>words(m.key)+(m.period?" ("+m.period+")":"")+" ×"+m.markets).join(" · "));
      if(lastObserved&&lastObserved.checkedAt!==latest.checkedAt) add(doc,quality,"small","Last positive observation "+lastObserved.checkedAt);
    }
    add(doc,quality,"b","Scheduled free-board Top 10 · paper results (30 days)");
    add(doc,quality,"small","First recorded standard full-game half-line per exact side. Results use existing final-box lookups only; unmatched games remain unresolved. Independent game sample is separate from raw picks.");
    const queue=data.models?.gradingQueue,retained=data.models?.settledHistory;
    if(queue) add(doc,quality,"small",queue.dueEvents+" due games at last tracker check · "+(queue.attempted?"one grading lookup selected":"no grading lookup selected")+
      (queue.topTenOnly?" · Top 10-only event":"")+" · six-hour per-game cooldown");
    if(retained?.scope==="partial_final_box_research") add(doc,quality,"small",retained.events+" previously collected final boxes · "+retained.stats+
      " exact player/stat observations · "+retained.matchingSides+" matching current sides at capture · partial research only, never used to verify a pick.");
    const top=data.models?.topTenPerformance??[];
    if(!top.length) add(doc,quality,"p","Waiting for prospective Top 10 records.");
    for(const g of top) {
      add(doc,quality,"b",g.label+" · "+g.recorded+" recorded");
      add(doc,quality,"small",g.wins+" won / "+g.losses+" lost · "+g.pending+" pending · "+g.unresolved+" unresolved · "+g.void+" void · "+g.push+" ties");
      if(g.trialScores) add(doc,quality,"small",g.trialScores.n+" paired shadow forecasts · Brier model "+num(g.trialScores.modelBrier)+" vs market "+num(g.trialScores.marketBrier));
      if(!g.n&&g.eventCount) add(doc,quality,"small","0/"+g.eventCount+" independent first forecasts graded");
      if(g.n) add(doc,quality,"small",g.n+"/"+(g.eventCount??g.n)+" independent games graded · observed "+pct(g.eventWins/g.n)+" vs expected "+pct(g.expected)+" · 95% interval "+g.interval.map(pct).join("–")+" · Brier "+num(g.brier));
    }
    const challenge=data.models?.confidenceChallenger;
    if(challenge?.mode==="paper_only"){
      add(doc,quality,"b","Confidence-ranking challenger · paper study only");
      add(doc,quality,"small","Existing Top 10 remains unchanged. The trial ranks fresh independent prices with availability and history evidence; the ordering score is not a probability.");
      add(doc,quality,"small",challenge.baseline.recorded+" baseline games · "+challenge.challenger.recorded+" challenger games · "+challenge.distinctPairs+" distinct paired choices");
      add(doc,quality,"small",challenge.gradedPairs+"/"+challenge.minimumDistinctPairs+" distinct paired games graded for review · "+words(challenge.status));
      if(challenge.paired) {
        add(doc,quality,"small","Same-game wins: challenger "+challenge.paired.challengerWins+" vs baseline "+challenge.paired.baselineWins);
        add(doc,quality,"small","Brier: challenger "+num(challenge.paired.challengerBrier)+" vs baseline "+num(challenge.paired.baselineBrier));
      }
    }
    const q=data.models?.quality;
    if(!q?.bookScores?.length&&!q?.modelTrials?.length) add(doc,quality,"p","Waiting for paired graded observations.");
    for(const b of (q?.bookScores??[]).slice(0,30)) {
      add(doc,quality,"b",b.league+" · "+b.market+" · "+words(b.book)+" · "+b.individual.n+" games");
      add(doc,quality,"small","Brier "+num(b.individual.brier)+" vs other books "+num(b.otherBooks.brier)+" · log loss "+num(b.individual.logLoss)+" vs "+num(b.otherBooks.logLoss)+" · "+words(b.status));
    }
    for(const g of (q?.modelTrials??[]).slice(0,20)) {
      add(doc,quality,"b",g.league+" · "+g.market+" · "+g.version+" · "+words(g.status));
      for(const [i,r] of g.periods.entries()) if(r.market.n) add(doc,quality,"small",
        (i?"Recent":"Earlier")+" 14 days · "+r.market.n+" games · Brier market "+num(r.market.brier)+" / 25% scenario "+num(r.blend25.brier)+" / 50% scenario "+num(r.blend50.brier));
    }
  }
  return expiry;
}

