import {test} from "node:test";
import assert from "node:assert/strict";
import {releaseResult} from "./monitor-release-result.mjs";
test("monitor reports original CI and deployment workflow outcomes without tokens or external calls",()=>{
 const receipt=(name,conclusion)=>({workflow_run:{name,conclusion,status:"completed",id:123,html_url:"https://untrusted.test/<private>"}});
 for(const name of ["LPPE optimizer checks","Production readiness","LPPE offline regression","Deploy LPPE Worker"]){
   assert.equal(releaseResult(receipt(name,"success")).ok,true);
   for(const conclusion of ["failure","cancelled","timed_out","action_required","skipped","unexpected"]){
     const r=releaseResult(receipt(name,conclusion));
     assert.equal(r.ok,false);assert.match(r.summary,/github\.com\/LORDZPRIZE\/lppe\/actions\/runs\/123/);
     assert.doesNotMatch(r.summary,/untrusted|private|unexpected/);
   }
 }
 assert.equal(releaseResult(receipt("Other","success")).ok,false);
 assert.equal(releaseResult({workflow_run:{name:"Production readiness",status:"in_progress",id:123}}).ok,false);
});
