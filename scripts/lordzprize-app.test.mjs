import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read=file=>readFileSync(new URL("../"+file,import.meta.url));
const source=file=>read(file).toString("utf8");

test("the LORDZPRIZE manifest has deployable icon sizes and opens the dashboard",()=>{
  const manifest=JSON.parse(source("lordzprize.webmanifest"));
  assert.equal(manifest.name,"LORDZPRIZE");
  assert.equal(manifest.start_url,"/");
  assert.equal(manifest.display,"standalone");
  assert.deepEqual(manifest.icons.map(({sizes})=>sizes),["192x192","512x512","512x512"]);
  for (const entry of manifest.icons) {
    const bytes=read(entry.src.slice(1));
    assert.equal(entry.sizes,bytes.readUInt32BE(16)+"x"+bytes.readUInt32BE(20));
  }
  assert.match(source("index.html"),/id="installLordzprize"/);
  for (const page of ["index.html","fanduel.html"]) {
    assert.match(source(page),/rel="manifest" href="\/lordzprize\.webmanifest"/);
    assert.match(source(page),/rel="apple-touch-icon"/);
  }
});

test("empty prop messaging distinguishes loading, feed waits, unavailable data, and no slate",()=>{
  const html=source("index.html");
  const start=html.indexOf("function todayPropsEmptyMessage(");
  const end=html.indexOf("\n}\n",start)+2;
  assert.ok(start>=0 && end>start,"missing empty-state message helper");
  const message=vm.runInNewContext(html.slice(start,end)+"\ntodayPropsEmptyMessage");
  assert.match(message({modelState:"idle",scheduleKnown:false,hasUpcoming:false}),/Checking today’s NBA schedule/);
  assert.match(message({modelState:"loading",scheduleKnown:false,hasUpcoming:false}),/No picks will be shown/);
  assert.match(message({modelState:"ready",scheduleKnown:true,hasUpcoming:true}),/Waiting for fresh PrizePicks lines/);
  assert.match(message({modelState:"error",scheduleKnown:false,hasUpcoming:false}),/schedule data is unavailable/);
  assert.match(message({modelState:"ready",scheduleKnown:true,hasUpcoming:false}),/No NBA games are scheduled in the next 36 hours/);
});

test("the install button shows instructions or uses the browser's install prompt",async()=>{
  const events=new Map();
  const attrs=new Map();
  const register=[];
  let click;
  const button={addEventListener(_name,listener){ click=listener; },setAttribute(name,value){ attrs.set(name,value); }};
  const instructions={hidden:true};
  vm.runInNewContext(source("lordzprize-install.js"),{
    document:{getElementById:id=>id==="installLordzprize" ? button : instructions},
    navigator:{serviceWorker:{async register(path){register.push(path);}}},
    window:{matchMedia:()=>({matches:false}),addEventListener(name,listener){events.set(name,listener);}}
  });
  await click();
  assert.equal(instructions.hidden,false);
  assert.equal(attrs.get("aria-expanded"),"true");
  let prevented=false;
  events.get("beforeinstallprompt")({
    preventDefault(){prevented=true;},
    async prompt(){return {outcome:"accepted"};}
  });
  await click();
  assert.equal(prevented,true);
  assert.equal(button.hidden,true);
  assert.equal(instructions.hidden,true);
  assert.deepEqual(register,["/lordzprize-sw.js"]);
});

test("the service worker shows an offline page only for same-origin navigation",async()=>{
  let handle;
  vm.runInNewContext(source("lordzprize-sw.js"),{
    self:{location:{origin:"https://lppe.pages.dev"},addEventListener(_name,cb){handle=cb;}},
    URL,Response,async fetch(){throw new Error("offline");}
  });
  const check=url=>{throw new Error("Intercepted "+url);};
  handle({request:{url:"https://lppe.pages.dev/api/dfs",mode:"cors"},respondWith:check});
  handle({request:{url:"https://example.com/",mode:"navigate"},respondWith:check});
  let response;
  handle({request:{url:"https://lppe.pages.dev/",mode:"navigate"},respondWith(r){response=r;}});
  const result=await response;
  assert.equal(result.status,503);
  assert.match(await result.text(),/LORDZPRIZE is offline/);
});
