import {page as entryPage} from "./entry-study.js";
const esc=x=>String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const pct=x=>x==null?"—":(100*x).toFixed(1)+"%";
const date=x=>x?new Date(x).toLocaleString("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" PT":"None yet";
function table(title,rows){
 if(!rows?.length)return "";
 return `<details><summary>${title}</summary><div class="scroll"><table><thead><tr><th>Group</th><th>W–L</th><th>Pending</th><th>Estimate</th><th>Actual</th><th>Actual − estimate</th><th>Brier</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${r.wins}–${r.losses}</td><td>${r.pending}</td><td>${pct(r.expected)}</td><td>${pct(r.rate)}</td><td>${r.graded?((r.rate-r.expected)*100).toFixed(1)+" pp":"—"}</td><td>${r.graded?r.brier.toFixed(3):"—"}</td></tr>`).join("")}</tbody></table></div></details>`;
}
function comparison(name,s) {
 const metric=n=>n==null?"—":n.toFixed(4);
 const line=(label,x)=>`<tr><td>${label}</td><td>${pct(x.expected)}</td><td>${metric(x.brier)}</td><td>${metric(x.logLoss)}</td></tr>`;
 return `<h3>${name}</h3><p>${s.n} paired games across ${s.days} capture days · ${s.pending} awaiting results · ${s.pushes??0} pushes · ${s.voids??0} voids · ${s.warmup} before training was ready</p>
 ${s.n?`<p>Observed hit rate ${pct(s.observed)}</p><div class="scroll"><table><thead><tr><th>Forecast</th><th>Mean</th><th>Brier</th><th>Log loss</th></tr></thead>
 <tbody>${line("Market",s.market)}${line("Calibration trial",s.trial)}${line("Fixed 50%",s.chance)}</tbody></table></div>
 ${s.uncertainty?.market?.brier?.lower!=null?'<p>Paired market Brier improvement: '+metric(s.uncertainty.market.brier.mean)+' (conservative day-clustered range '+metric(s.uncertainty.market.brier.lower)+' to '+metric(s.uncertainty.market.brier.upper)+'). Positive is better.</p>':""}`:"<p>No paired scores yet.</p>"}`;
}
function studyCard(data){
 const study=data.calibrationStudy;
 if(!study)return "";
 const status={collecting:"Collecting evidence",keep_market:"Improvement over both baselines not established",review_only:"Ready for review only"};
 const guard=study.guardedTrial;
 const guarded=guard?'<details open><summary>Guarded sport calibration · new paper challenger</summary><p>Keep the market estimate unless at least '+guard.thresholds.games+' earlier settled games across '+guard.thresholds.days+' Pacific days in that sport show lower Brier and log loss for a fixed half-edge estimate. No live probability changes.</p>'+
   comparison("Prospective games from "+date(guard.start),guard.forward)+
   '<p>'+guard.forward.activation.recorded+' forecasts activated shrinkage · '+guard.forward.activation.graded+' graded.</p>'+
   '<details><summary>Exploratory historical replay (not a prospective result)</summary>'+comparison("Earlier games",guard.replay)+
   '<p>'+guard.replay.activation.graded+' graded activations.</p></details></details>':"";
 const bySport=study.sports.filter(x=>x.forward.n).map(x=>comparison(esc(x.sport),x.forward)).join("");
 return `<article id="calibration"><b>Standard probability calibration · Paper only</b>
 <h2>${status[study.forward.status]}</h2>
 <p>Live picks still use market estimates. The trial reduces confidence toward 50% when past results support it. Lower Brier and log loss scores are better.</p>
 ${study.forward.readiness?'<p>Review progress: '+study.forward.readiness.pairs+'/'+study.forward.readiness.pairsRequired+' paired games · '+study.forward.readiness.days+'/'+study.forward.readiness.daysRequired+' days · '+pct(study.forward.coverage)+' binary-grade coverage (90% required).</p>':""}
 ${comparison("New games from "+date(study.start),study.forward)}
 ${guarded}
 ${study.marketTrial?comparison("Sport, market and direction trial · Dec 21 onward · 20 earlier grades required",study.marketTrial):""}
 ${bySport?`<details><summary>New games by sport</summary>${bySport}</details>`:""}
 <details><summary>Historical replay and scoring rules</summary>
 ${comparison("Earlier archived games",study.replay)}
 ${data.rollingCalibration?comparison("Separate 30-day tracker before cutoff",data.rollingCalibration.replay):""}
 <p>The two histories may overlap. We never combine their counts. Archive training uses each settlement revision known before the capture; evaluation uses the latest grade. The rolling tracker does not have the same full revision ledger.</p>
 <p>Only the first qualifying standard half-point pick per game with at least two books counts. Each forecast needs ${study.minTraining} earlier grades before its capture time. Pending picks keep their place. Pushes and voids do not score; pushes do not count toward binary sample readiness.</p>
 <p>Review requires 100 paired games over at least 20 Pacific capture days, 90% settlement excluding voids, and positive paired improvement over the market and 50% baselines on both scores, including a conservative uncertainty bound clustered by Pacific capture day. This screen cannot promote a model or establish profit.</p></details></article>`;
}

export function paperPage(data,params){
 const tier=["standard","goblin","demon"].includes(params.get("tier"))?params.get("tier"):"standard";
 const recovery=data.grading?.recovery,cache=recovery?.evidence;
 const group=data.tiers[tier],past=params.get("period")==="historical",sample=past?group.historical:group.forward;
 const p=sample.primary,a=sample.all,r=data.rollingStandard;
 const link=(t,h,name)=>`<a ${t===tier&&h===past?'aria-current="page"':""} href="?tier=${t}&amp;period=${h?"historical":"forward"}">${name}</a>`;
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paper test · LPPE</title>
<style>*{box-sizing:border-box}body{background:#100f1c;color:#f4efff;font:16px/1.5 system-ui;margin:0}main{max-width:780px;margin:auto;padding:24px 16px}a{color:#d3bbff}h1,h2{line-height:1.15;margin-bottom:12px}p,small{color:#c4bdd3}nav{display:flex;gap:6px;margin:12px 0}nav a{padding:10px 12px;text-decoration:none;border-radius:9px;font-weight:600;font-size:14px}nav a[aria-current]{background:#44316c;color:white}article{padding:20px;background:#201c32;border:1px solid #403652;border-radius:16px;margin:20px 0}strong{font-size:32px;display:block}summary{padding:15px 0;cursor:pointer;font-weight:600}details{border-top:1px solid #403652}.scroll{overflow:auto}table{width:100%;font-size:14px;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{white-space:nowrap;text-align:right;padding:10px 6px;border-bottom:1px solid #403652}th:first-child,td:first-child{text-align:left}th{color:#c4bdd3}</style>
<main><a href="https://lppe.pages.dev/">← LPPE</a><h1>Paper test</h1>
${data.evidence?evidenceCard(data.evidence):""}
${data.grading?.recovery?.total?`<details open><summary>NHL recovery · ${data.grading.recovery.settled} of ${data.grading.recovery.total} settled</summary>
${recovery.lastRecovered?`<p>Latest recovery · ${date(recovery.lastRecovered)} · ${recovery.lastCount} newly settled</p>`:""}
<p>Overdue at ${date(recovery.asOf)} · ${recovery.pendingGames===1?"1 game still needs results":recovery.pendingGames+" games still need results"}. Later additions and corrections to previously graded picks are excluded.</p>
<p>${data.grading.recovery.markets.map(r=>esc(r.market)+" "+r.settled+"/"+r.total).join(" · ")}</p>
${cache?`<p>Saved final evidence for remaining picks · ${cache.noFinal} without a retained game · ${cache.noPlayer} without a retained player · ${cache.nameConflict} name conflicts · ${cache.missingStat} missing statistics · ${cache.otherConflict} other conflicts · ${cache.ready} ready for replay. Missing values stay pending.</p>`:""}</details>`:""}
${data.lastGradeRun?`<p>Last full board scan with grading · ${date(data.lastGradeRun.at)} · ${esc(data.lastGradeRun.status)} · ${Number(data.lastGradeRun.recovered)} recovered from cache (${Number(data.lastGradeRun.logRecovered??0)} from exact player game logs) · ${Number(data.lastGradeRun.cachedTrackerRecovered??0)} rolling or confidence grades recovered${Number.isSafeInteger(data.lastGradeRun.cachedPairedRecovered)?" · "+data.lastGradeRun.cachedPairedRecovered+" distinct entry-study legs recovered from cache":""}${Number.isSafeInteger(data.lastGradeRun.livePairedRecovered)?" · "+data.lastGradeRun.livePairedRecovered+" distinct entry-study legs newly graded from the live final":""} · ${Number(data.lastGradeRun.saved)} final updates across all sports</p>`:""}
${data.lastBackfill?`<p>Last single-game provider retry · ${date(data.lastBackfill.at)} · ${esc(data.lastBackfill.sport)} · ${esc(data.lastBackfill.status)} · ${Number(data.lastBackfill.settled)} grades saved</p>`:""}
${data.lastBackfill?.diagnostic?.pending?`<p>${Number(data.lastBackfill.diagnostic.pending)} pending selections at that earlier lookup · ${Number(data.lastBackfill.diagnostic.missingPlayer)} missing player IDs in the final · ${Number(data.lastBackfill.diagnostic.incomplete)} with matching IDs but insufficient or conflicting evidence</p>`:""}
${data.grading?`<p>Archive grading · ${data.grading.graded}/${data.grading.due} settled including pushes and voids (${pct(data.grading.coverage)}) among valid forecasts more than five hours past start. ${data.grading.overdue} still pending after 72 hours. Disputed results count as pending.</p>
${data.grading.checkpoint?data.grading.checkpoint.status==="reconstructed_from_timestamped_archive"?`<p>Dec 22 timestamped checkpoint · ${data.grading.checkpoint.resolved}/${data.grading.checkpoint.baselinePending} then-pending forecasts now settled · ${data.grading.checkpoint.stillPending} still pending · ${data.grading.checkpoint.newlyDue} newly due (${data.grading.checkpoint.newlyDueSettled} settled, ${data.grading.checkpoint.newlyDuePending} pending) · ${data.grading.checkpoint.reopened} earlier grades reopened. Reconstructed by exact archive key; not the original 216 cohort.</p>`:`<p>Dec 22 checkpoint reconciliation unavailable · ${esc(data.grading.checkpoint.reason)}. No original-cohort recovery inferred.</p>`:""}
${data.grading?.cachedFinals?`<p>All-sport retained-final audit · ${data.grading.cachedFinals.ready} ready for replay · ${data.grading.cachedFinals.noFinal} without a saved game · ${data.grading.cachedFinals.noPlayer} missing player · ${data.grading.cachedFinals.nameConflict} identity conflicts · ${data.grading.cachedFinals.missingStat} missing statistics · ${data.grading.cachedFinals.otherConflict} other conflicts. Missing evidence stays pending.</p>`:""}
${data.grading?.bySport?.length?`<details><summary>Grade coverage by sport</summary><div class="scroll"><table><thead><tr><th>Sport</th><th>Settled / due</th><th>Pending</th><th>Over 72h</th></tr></thead><tbody>${data.grading.bySport.map(r=>`<tr><td>${esc(r.sport)}</td><td>${r.settled}/${r.due}</td><td>${r.pending}</td><td>${r.overdue}</td></tr>`).join("")}</tbody></table></div></details>`:""}
${data.grading.backlog?.length?`<details><summary>Oldest grading gaps by sport and market</summary><p>Up to 15 groups ordered by count past 72 hours.</p>${data.grading.backlog.map(x=>`<p>${esc(x.key)} · ${x.n} pending · ${x.old} past 72 hours</p>`).join("")}</details>`:""}`:""}
${data.entryStudy?entryPage(data.entryStudy):""}
<p>Scheduled Top 10 · ${esc(data.model)} · No money at stake</p>
<nav>${link(tier,false,"Forward test")}${link(tier,true,"Earlier picks")}</nav>
<nav>${["standard","goblin","demon"].map(t=>link(t,past,t[0].toUpperCase()+t.slice(1))).join("")}</nav>
<small>${past?"Captured before":"New games first captured from"} ${date(data.start)}</small>
<article><b>First pick per game</b><strong>${p.graded?pct(p.rate):p.total?"Awaiting results":"Awaiting first capture"}</strong>
${p.wins} wins · ${p.losses} losses · ${p.pending} pending · ${p.pushes} pushes · ${p.voids} void
<p>${p.interval?"Approximate 95% interval "+p.interval.map(pct).join(" to ")+". Average published estimate "+pct(p.expected)+".":"No win rate until a win or loss is recorded."}</p>
${p.graded?`<small>Brier score ${p.brier.toFixed(3)} · Log loss ${p.logLoss.toFixed(3)}. Lower is better. A constant 50% scores 0.250 and 0.693 respectively.</small>`:""}
</article>
${tier==="standard"?studyCard(data):""}
${table("Calibration by published estimate",sample.calibration)}
${table("First pick per game by direction",sample.directions)}
${table("First pick per game by sport, market and direction",sample.marketDirections)}
<p>Gaps are in percentage points. Small samples can fluctuate widely. A negative gap means the estimate was higher than the observed win rate.</p>
<h2>All archived picks</h2><p>${a.total} distinct selections · ${a.wins} wins · ${a.losses} losses · ${a.pending} pending · ${a.pushes} pushes · ${a.voids} void. Hit rate ${pct(a.rate)}. ${sample.overdue} awaiting a result more than 24 hours after start.</p>
${table("By sport",sample.sports)}${table("By sport and market",sample.markets)}${table("By sportsbook count",sample.books)}${table("By verification status",sample.verification)}
${tier==="standard"&&r?`<article><b>Separate 30-day Standard tracker</b><p>${r.wins} wins · ${r.losses} losses · ${r.pending} pending · ${r.unresolved} unresolved · ${r.push} pushes · ${r.void} void</p><p>First pick per game · ${r.eventWins} of ${r.n} wins (${pct(r.n?r.eventWins/r.n:null)}). Average estimate ${pct(r.expected)}. ${r.interval?"Approximate 95% interval "+r.interval.map(pct).join(" to ")+".":""}</p><small>This rolling half-line sample can overlap the archive. Counts are kept separate.</small></article>`:""}
<details open><summary>How to read the test</summary><p>Only supported full-game picks with stable IDs and a pregame price enter the archive. Each exact selection counts once. The main sample takes the earliest pick per game, breaking ties by rank. Later picks cannot replace an unresolved first pick. Games seen before the cutoff stay out of the forward test.</p>
<p>Published estimates come from sportsbook consensus. Rates and scores use wins and losses only. Whole lines are conditional on no tie. Missing finals can bias results. Games can be related, and a hit rate alone cannot establish profitability.</p>
<p>Archive audit across tiers · ${data.rejected} invalid records excluded · ${data.disputed} inconsistent grades held pending. ${group.overlap} later selections excluded for overlapping games in this tier (${Number(group.overlapValidPrior??group.overlap??0)} with valid prior exposure · ${Number(group.overlapRejectedPrior??0)} quarantined by rejected prior records). Rejected prior records stay excluded from the forward test.</p></details>
<p>Latest capture across tiers · ${date(data.lastCapture)}<br>Report updated · ${date(data.asOf)}</p></main></html>`;
}

function evidenceCard(e){
 const stat=s=>s.n?s.mean.toFixed(4)+" ("+s.n+" games)":"Pending";
 return `<details><summary>Sportsbook and model audit · ${e.events} first observations</summary>
 <p>Rolling standard sample · ${e.unknown} without confirmed availability at capture · ${e.missing} with fewer than two usable prices · ${e.outliers} with a book over five percentage points from consensus.</p>
 <p>Average probability change on identical lines at two or more shared books in the last 15 minutes before start · ${stat(e.late)}. Last observed prices may differ from closing prices.</p>
 <p>Brier difference versus consensus (negative favors the trial). Historical book weighting · ${stat(e.weighted)}. Player simulation · ${stat(e.simulation)}. Workload trial · ${stat(e.workload)}. Research only. Weights use earlier grades from the same sport and market with at least 30 examples at two books.</p>
 <p>Final five-minute observations · ${stat(e.closing)}. Weighted minus equal-book Brier · ${stat(e.equalGap)}. NBA pace and matchup model minus neutral Brier · ${stat(e.context)}. Negative Brier differences favor the trial.</p>
 <p>${e.bookGroups} sport, market and book groups observed. Up to 50 sportsbook groups with at least 30 graded comparisons. Positive gaps signal worse scores on the same picks. Samples differ across books.</p>
 <div class="scroll"><table><tr><th>Sport and market</th><th>Book</th><th>Games</th><th>Brier</th><th>Gap</th></tr>
 ${e.books.map(g=>`<tr><td>${esc(g.sport)} · ${esc(g.market)}</td><td>${esc(g.book)}</td><td>${g.n}</td><td>${g.brier.toFixed(4)}</td><td>${g.gap.toFixed(4)}</td></tr>`).join("")}</table></div></details>`;
}

