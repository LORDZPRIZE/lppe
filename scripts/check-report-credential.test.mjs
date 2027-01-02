import test from "node:test";
import assert from "node:assert/strict";
import {checkReportCredential} from "./check-report-credential.mjs";
const now=Date.parse("2027-01-02T16:00:00Z");
const accountId="a".repeat(32),token="not-a-real-secret";
const active=(expires_on="2027-01-03T23:59:00Z",extra={})=>({success:true,result:{id:"not-for-logs",status:"active",expires_on,...extra}});
const fake=(body,status=200)=>{const calls=[];return {calls,request:async(url,opts)=>{calls.push({url,opts});return new Response(JSON.stringify(body),{status});}};};
const run=(f,extra={})=>checkReportCredential({accountId,token,now,request:f.request,...extra});
test("single read-only account-token verify returns only safe metadata and expiry warning",async()=>{
  const f=fake(active()),r=await run(f);
  assert.deepEqual(r,{status:"active",expiresAt:"2027-01-03T23:59:00.000Z",rotationDue:true,expiryReported:true});
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].url,"https://api.cloudflare.com/client/v4/accounts/"+accountId+"/tokens/verify");
  assert.equal(f.calls[0].opts.method,"GET");assert.equal(f.calls[0].opts.redirect,"error");
  assert.equal(f.calls[0].opts.headers.Authorization,"Bearer "+token);
  assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes("not-for-logs"));
});
test("missing account or secret fails before any request",async()=>{
  const f=fake(active());for(const overrides of [{accountId:"wrong"},{token:""},{token:" "}])
    assert.equal((await run(f,overrides)).status,"configuration_missing");
  assert.equal(f.calls.length,0);
});
test("denied, throttled, transport and server failures remain distinct and never retry",async()=>{
  for(const [status,expected] of [[401,"credential_denied"],[403,"credential_denied"],[429,"rate_limited"],[503,"verification_unavailable"]]){
    const f=fake({secret:"not-for-logs"},status);assert.equal((await run(f)).status,expected);assert.equal(f.calls.length,1);
  }
  let calls=0;const r=await checkReportCredential({accountId,token,now,request:async()=>{calls++;throw new Error(token);}});
  assert.deepEqual(r,{status:"transport_unavailable"});assert.equal(calls,1);
});
test("expired, inactive, not-yet-valid and malformed receipts do not verify",async()=>{
  for(const [body,expected] of [[active("2027-01-02T15:59:59Z"),"credential_expired"],[active(undefined,{status:"disabled"}),"credential_inactive"],[active(undefined,{not_before:"2027-01-03T00:00:00Z"}),"credential_not_yet_valid"],[active("garbage"),"invalid_receipt"],[{success:false},"invalid_receipt"]]){
    const f=fake(body);assert.equal((await run(f)).status,expected);assert.equal(f.calls.length,1);
  }
});
test("unknown expiry is reported honestly; longer validity does not trigger rotation",async()=>{
  const missing=fake(active(null));assert.deepEqual(await run(missing),{status:"active",expiresAt:null,rotationDue:false,expiryReported:false});
  const long=fake(active("2027-02-01T00:00:00Z"));assert.equal((await run(long)).rotationDue,false);
});
