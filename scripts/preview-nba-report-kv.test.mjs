import test from "node:test";
import assert from "node:assert/strict";
import {publishPreviewReport} from "./preview-nba-report-kv.mjs";
const at=Date.parse("2027-01-01T23:15:00Z"),now=at+60000;
const data=new TextEncoder().encode("%PDF-synthetic fixture");
const receipt={at,key:"nba-official-report-bridge/v1/"+at,data,expiresAt:at+1800000,count:1};
const opts={accountId:"a".repeat(32),token:"test-not-a-real-token",budget:{plan:"free",observedAt:now,reads:3820,mutations:664},now,clock:()=>now};
function fake({putStatus=200,putSuccess=true,getStatus=200,expiration=String(receipt.expiresAt/1000),bytes=data}={}){
  const calls=[];
  const request=async (url,options)=>{
    calls.push({url,options});
    return options.method==="PUT" ? new Response(JSON.stringify({success:putSuccess}),{status:putStatus}) :
      new Response(bytes,{status:getStatus,headers:{expiration}});
  };
  return {calls,request};
}
test("preview-only binary write preserves absolute expiry and verifies identical readback",async()=>{
  const f=fake(),r=await publishPreviewReport(receipt,{...opts,request:f.request});
  assert.deepEqual(f.calls.map(c=>c.options.method),["PUT","GET"]);
  assert.ok(f.calls.every(c=>c.url.includes("/01f25dfd91cd490fb082232625f02d5f/")));
  assert.ok(f.calls.every(c=>!c.url.includes("bb9802fc725c488cb7f43ef56002f689")));
  assert.ok(f.calls[0].url.includes(encodeURIComponent(receipt.key)+"?expiration="+receipt.expiresAt/1000));
  assert.deepEqual(f.calls[0].options.body,data);
  assert.equal(f.calls[0].options.headers["Content-Type"],"application/octet-stream");
  assert.equal(f.calls[0].options.redirect,"error");
  assert.equal(r.readbackVerified,true); assert.equal(r.rows,1);
  assert.ok(!JSON.stringify(r).includes(opts.token));
});
test("stale or exhausted quota, missing credential, wrong edition and invalid bytes never write",async()=>{
  const f=fake();
  for(const extra of [
    {budget:{...opts.budget,mutations:981}},
    {budget:{...opts.budget,reads:99981}},
    {budget:{...opts.budget,plan:"paid"}},
    {budget:{...opts.budget,observedAt:now-600001}},
    {budget:{...opts.budget,observedAt:now+1}},
    {token:""},{accountId:"wrong"},
    {clock:()=>at+900000}
  ]) await assert.rejects(publishPreviewReport(receipt,{...opts,...extra,request:f.request}));
  for(const invalid of [
    {...receipt,at:at-900000},{...receipt,expiresAt:receipt.expiresAt+1000},
    {...receipt,key:"alternate"},{...receipt,data:new Uint8Array([1,2,3,4])},
    {...receipt,count:0}
  ]) await assert.rejects(publishPreviewReport(invalid,{...opts,request:f.request}));
  assert.equal(f.calls.length,0);
});
test("write denial and invalid write acknowledgment never trigger readback or repeat",async()=>{
  for(const options of [{putStatus:403},{putStatus:429},{putSuccess:false}]){
    const f=fake(options);
    await assert.rejects(publishPreviewReport(receipt,{...opts,request:f.request}));
    assert.equal(f.calls.length,1);
  }
});
test("readback missing, expiry mismatch or corrupt bytes never certify or repeat",async()=>{
  for(const options of [{getStatus:404},{expiration:"0"},{bytes:new Uint8Array([1,2,3,4])}]){
    const f=fake(options);
    await assert.rejects(publishPreviewReport(receipt,{...opts,request:f.request}));
    assert.equal(f.calls.length,2);
  }
});
