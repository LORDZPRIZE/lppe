import test from "node:test";
import assert from "node:assert/strict";
import {onRequestGet} from "../functions/api/board-review.js";
import {readBoard} from "../verified-picks.js";
test("fixed cached upstream, no relayed cookies, no target injection",async t=>{
  const urls=[];
  t.mock.method(globalThis,"fetch",async(url,opt)=>{
    urls.push(url);assert.equal(opt.headers.Cookie,undefined);assert.equal(opt.redirect,"manual");
    return Response.json({status:"current",rows:[]});
  });
  const read=query=>onRequestGet({request:new Request("https://lppe.pages.dev/api/board-review"+query,{headers:{Cookie:"private"}})});
  assert.equal((await read("?url=https://example.org")).status,200);
  assert.equal((await read("?player=A%26B")).headers.get("Cache-Control"),"no-store");
  assert.equal((await read("?player=A")).status,400);
  assert.deepEqual(urls,["https://lppe-api.lord-joseph.workers.dev/api/prizepicks/picks?cached=1",
    "https://lppe-api.lord-joseph.workers.dev/api/prizepicks/check?player=A%26B"]);
});
test("a missing Pages route falls back once and a complete failure never invents picks",async t=>{
  let calls=0;
  t.mock.method(globalThis,"fetch",async url=>{
    calls++;
    if(url.startsWith("/")) return new Response("<html>");
    if(url.includes("check?")) return Response.json({status:"current",rows:[]});
    throw Error();
  });
  assert.deepEqual((await readBoard("First Last")).rows,[]);
  assert.equal(calls,2);
  await assert.rejects(readBoard());
  assert.equal(calls,4);
});
