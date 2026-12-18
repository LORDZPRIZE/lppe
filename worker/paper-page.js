const esc=x=>String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const pct=x=>x==null?"—":(100*x).toFixed(1)+"%";
const date=x=>x?new Date(x).toLocaleString("en-US",{timeZone:"America/Los_Angeles",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" PT":"None yet";
function table(title,rows){
 if(!rows?.length)return "";
 return `<details><summary>${title}</summary><div class="scroll"><table><thead><tr><th>Group</th><th>W–L</th><th>Pending</th><th>Estimate</th><th>Actual</th><th>Actual − estimate</th><th>Brier</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${r.wins}–${r.losses}</td><td>${r.pending}</td><td>${pct(r.expected)}</td><td>${pct(r.rate)}</td><td>${r.graded?((r.rate-r.expected)*100).toFixed(1)+" pp":"—"}</td><td>${r.graded?r.brier.toFixed(3):"—"}</td></tr>`).join("")}</tbody></table></div></details>`;
}
export function paperPage(data,params){
 const tier=["standard","goblin","demon"].includes(params.get("tier"))?params.get("tier"):"standard";
 const group=data.tiers[tier],past=params.get("period")==="historical",sample=past?group.historical:group.forward;
 const p=sample.primary,a=sample.all,r=data.rollingStandard;
 const link=(t,h,name)=>`<a ${t===tier&&h===past?'aria-current="page"':""} href="?tier=${t}&amp;period=${h?"historical":"forward"}">${name}</a>`;
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paper test · LPPE</title>
<style>*{box-sizing:border-box}body{background:#100f1c;color:#f4efff;font:16px/1.5 system-ui;margin:0}main{max-width:780px;margin:auto;padding:24px 16px}a{color:#d3bbff}h1,h2{line-height:1.15;margin-bottom:12px}p,small{color:#c4bdd3}nav{display:flex;gap:6px;margin:12px 0}nav a{padding:10px 12px;text-decoration:none;border-radius:9px;font-weight:600;font-size:14px}nav a[aria-current]{background:#44316c;color:white}article{padding:20px;background:#201c32;border:1px solid #403652;border-radius:16px;margin:20px 0}strong{font-size:32px;display:block}summary{padding:15px 0;cursor:pointer;font-weight:600}details{border-top:1px solid #403652}.scroll{overflow:auto}table{width:100%;font-size:14px;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{white-space:nowrap;text-align:right;padding:10px 6px;border-bottom:1px solid #403652}th:first-child,td:first-child{text-align:left}th{color:#c4bdd3}</style>
<main><a href="https://lppe.pages.dev/">← LPPE</a><h1>Paper test</h1>
<p>Scheduled Top 10 · ${esc(data.model)} · No money at stake</p>
<nav>${link(tier,false,"Forward test")}${link(tier,true,"Earlier picks")}</nav>
<nav>${["standard","goblin","demon"].map(t=>link(t,past,t[0].toUpperCase()+t.slice(1))).join("")}</nav>
<small>${past?"Captured before":"New games first captured from"} ${date(data.start)}</small>
<article><b>First pick per game</b><strong>${p.graded?pct(p.rate):p.total?"Awaiting results":"Awaiting first capture"}</strong>
${p.wins} wins · ${p.losses} losses · ${p.pending} pending · ${p.pushes} pushes · ${p.voids} void
<p>${p.interval?"Approximate 95% interval "+p.interval.map(pct).join(" to ")+". Average published estimate "+pct(p.expected)+".":"No win rate until a win or loss is recorded."}</p>
${p.graded?`<small>Brier score ${p.brier.toFixed(3)} · Log loss ${p.logLoss.toFixed(3)}. Lower is better. A constant 50% scores 0.250 and 0.693 respectively.</small>`:""}
</article>
${table("Calibration by published estimate",sample.calibration)}
${table("First pick per game by direction",sample.directions)}
${table("First pick per game by sport, market and direction",sample.marketDirections)}
<p>Gaps are in percentage points. Small samples can fluctuate widely. A negative gap means the estimate was higher than the observed win rate.</p>
<h2>All archived picks</h2><p>${a.total} distinct selections · ${a.wins} wins · ${a.losses} losses · ${a.pending} pending · ${a.pushes} pushes · ${a.voids} void. Hit rate ${pct(a.rate)}. ${sample.overdue} awaiting a result more than 24 hours after start.</p>
${table("By sport",sample.sports)}${table("By sport and market",sample.markets)}${table("By sportsbook count",sample.books)}${table("By verification status",sample.verification)}
${tier==="standard"&&r?`<article><b>Separate 30-day Standard tracker</b><p>${r.wins} wins · ${r.losses} losses · ${r.pending} pending · ${r.unresolved} unresolved · ${r.push} pushes · ${r.void} void</p><p>First pick per game · ${r.eventWins} of ${r.n} wins (${pct(r.n?r.eventWins/r.n:null)}). Average estimate ${pct(r.expected)}. ${r.interval?"Approximate 95% interval "+r.interval.map(pct).join(" to ")+".":""}</p><small>This rolling half-line sample can overlap the archive. Counts are kept separate.</small></article>`:""}
<details open><summary>How to read the test</summary><p>Only supported full-game picks with stable IDs and a pregame price enter the archive. Each exact selection counts once. The main sample takes the earliest pick per game, breaking ties by rank. Later picks cannot replace an unresolved first pick. Games seen before the cutoff stay out of the forward test.</p>
<p>Published estimates come from sportsbook consensus. Rates and scores use wins and losses only. Whole lines are conditional on no tie. Missing finals can bias results. Games can be related, and a hit rate alone cannot establish profitability.</p>
<p>Archive audit across tiers · ${data.rejected} invalid records excluded · ${data.disputed} inconsistent grades held pending. ${group.overlap} later selections excluded for overlapping games in this tier.</p></details>
<p>Latest capture across tiers · ${date(data.lastCapture)}<br>Report updated · ${date(data.asOf)}</p></main></html>`;
}
