// Offline browser regression for the actual dashboard's CSS and prop-list
// markup. Synthetic evidence only; never navigate to or call a live API.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const css=html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
assert.ok(css,"dashboard CSS must be present");
const longEvidence="SyntheticProviderEvidenceIdentifier".repeat(4);
const quotes=Array.from({length:8},(_,i)=>
  "<small>fixturebook"+(i+1)+" · Over -105 / Under -125 · Dec 18, 11:14 AM PST</small>").join("");
const list='<ol class="daily-picks" id="probabilityTopTen"><li>NBA · Synthetic athlete · Points + Rebounds + Assists · LESS 6.5 · Full game · standard'+
  '<strong>LESS 53.4% · Market estimate · 8 books · Research tier Lean</strong>'+
  '<small>Starts Dec 18, 4:30 PM PST · Observed Dec 18, 11:14 AM PST</small>'+
  '<small>Unverified · Research only · availability unverified, market below threshold</small>'+
  '<details open><summary>8 books · availability unverified, market below threshold</summary>'+quotes+
  '<small>Previously collected final boxes · 1/1 above/below this line as selected · average 7.00 · partial sample, research only</small>'+
  '<small>'+longEvidence+'</small></details></li></ol>';
const src='<!doctype html><meta charset="utf-8"><style>'+css+'</style><main><div data-view="today"><section id="today">'+
  '<details class="disclosure" open><summary>Top 10 by sport &amp; confidence research</summary><label>Choose a sport<select id="sportTopTenChoice"><option>All sports · '+longEvidence+'</option></select></label>'+list+'</details>'+
  '</section></div></main>';
const widths=[320,360,384,412,430,700];
const outer=`<!doctype html><meta charset="utf-8"><pre id="result">WAITING</pre><script>
const widths=${JSON.stringify(widths)},src=${JSON.stringify(src).replaceAll("<","\\u003c")};
const report=[];
for(const width of widths){
  const frame=document.createElement("iframe");
  frame.style.cssText="display:block;border:0;width:"+width+"px;height:1400px";
  frame.onload=()=>{
    const doc=frame.contentDocument,w=doc.documentElement.clientWidth,item=doc.querySelector("#probabilityTopTen li"),
      details=item.querySelector("details"),summary=details.querySelector("summary"),select=doc.getElementById("sportTopTenChoice");
    const hasEight=[...details.querySelectorAll("small")].filter(e=>e.textContent.startsWith("fixturebook")).length===8;
    const textOverflows=[...item.querySelectorAll("small,strong,summary")].some(node=>{
      const range=doc.createRange();range.selectNodeContents(node);
      return [...range.getClientRects()].some(r=>r.right>w+1||r.left<0);
    });
    const initial={width,w,scrollWidth:doc.documentElement.scrollWidth,detailRight:details.getBoundingClientRect().right,
      selectRight:select.getBoundingClientRect().right,summaryHeight:summary.getBoundingClientRect().height,hasEight,textOverflows};
    summary.click();const closed=!details.open;summary.click();
    report.push({...initial,closed,reopened:details.open});
    if(report.length===widths.length)document.getElementById("result").textContent=JSON.stringify(report);
  };
  frame.srcdoc=src;document.body.append(frame);
}
</script>`;
const dir=mkdtempSync(join(tmpdir(),"lppe-mobile-"));
try {
  const file=join(dir,"fixture.html");writeFileSync(file,outer);
  const result=execFileSync(process.env.CHROME_BIN||"google-chrome",["--headless","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--user-data-dir="+join(dir,"profile"),"--virtual-time-budget=5000","--dump-dom",pathToFileURL(file).href],{encoding:"utf8",timeout:30000,maxBuffer:2*1024*1024});
  const match=result.match(/<pre id="result">([^<]+)<\/pre>/);
  assert.ok(match&&match[1]!=="WAITING","browser fixture completed");
  const measured=JSON.parse(match[1]);
  assert.equal(measured.length,widths.length);
  for(const r of measured) {
    assert.equal(r.w,r.width,"responsive frame width");
    assert.ok(r.scrollWidth<=r.width+1,JSON.stringify(r));
    assert.ok(r.detailRight<=r.width+1&&r.selectRight<=r.width+1,JSON.stringify(r));
    assert.ok(!r.textOverflows,JSON.stringify(r));
    assert.ok(r.hasEight&&r.closed&&r.reopened,"all eight quotes remain accessible");
    assert.ok(r.summaryHeight>=44,"touch target remains accessible");
    console.log("PASS mobile CSS width",r.width,"px");
  }
} finally {rmSync(dir,{recursive:true,force:true});}
