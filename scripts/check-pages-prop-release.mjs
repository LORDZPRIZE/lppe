import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";

const origin="https://lppe.pages.dev";
const entryFile=new URL("../index.html",import.meta.url);
const entryPattern=/<script\b[^>]*\bsrc="(\/verified-picks\.js\?v=[^"]+)"/;
const panelsPattern=/from "\.\/(prop-panels\.js\?v=[^"]+)"/;

async function read(path) {
  const response=await fetch(new URL(path,origin),{
    cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)
  });
  assert.equal(response.status,200,path+" did not return HTTP 200");
  return response.text();
}

const html=await readFile(entryFile,"utf8");
const entry=html.match(entryPattern)?.[1];
assert.ok(entry,"The checkout dashboard does not reference a versioned Picks module");
const expectedEntry=await readFile(new URL("../verified-picks.js",import.meta.url),"utf8");
const panels=expectedEntry.match(panelsPattern)?.[1];
assert.ok(panels,"The checkout Picks module does not reference versioned evidence panels");
const expectedPanels=await readFile(new URL("../prop-panels.js",import.meta.url),"utf8");

// Pages builds independently of this check. Wait for the production route
// to reference the new module before comparing both published assets.
const deadline=Date.now()+180000;
for(;;){
  try{
    const liveHTML=await read("/");
    assert.equal(liveHTML.match(entryPattern)?.[1],entry,"Production dashboard is still using another Picks module version");
    const [liveEntry,livePanels]=await Promise.all([read(entry),read("/"+panels)]);
    assert.ok(liveEntry===expectedEntry,"Production Picks module differs from the checkout");
    assert.ok(livePanels===expectedPanels,"Production evidence panels differ from the checkout");
    const relay=await fetch(new URL("/api/nba/model?part=injury-report&edition=invalid",origin),{
      cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)
    });
    assert.equal(relay.status,400,"NBA report relay must reject an invalid edition");
    assert.equal(relay.headers.get("X-LPPE-NBA-Report"),"v1","Production NBA report relay is not deployed");
    console.log("Production Pages verified",process.env.GITHUB_SHA??"local checkout",entry,panels);
    break;
  }catch(error){
    if(Date.now()>=deadline)throw error;
    await wait(10000);
  }
}

