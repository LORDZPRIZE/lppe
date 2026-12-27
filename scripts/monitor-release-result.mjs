import {readFileSync,appendFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const monitored=new Set(["LPPE optimizer checks","Production readiness","LPPE offline regression","Deploy LPPE Worker"]);
export function releaseResult(event){
 const run=event?.workflow_run;
 if(!monitored.has(run?.name)||run.status!=="completed"||!Number.isSafeInteger(run.id)||run.id<=0)
   return {ok:false,summary:"Unknown or incomplete monitored workflow receipt.\n"};
 const consequence=run.name==="Deploy LPPE Worker"?"Worker deployment":"Test/release check";
 const conclusion=["success","failure","cancelled","timed_out","action_required","stale","startup_failure","neutral","skipped"].includes(run.conclusion)?run.conclusion:"unknown";
 const ok=conclusion==="success";
 const link="https://github.com/LORDZPRIZE/lppe/actions/runs/"+run.id;
 return {ok,summary:consequence+" — "+run.name+": **"+conclusion+"**\n\n[Source workflow run]("+link+")\n\n"+
   (ok?"Source workflow succeeded.":"Investigate this source run before treating its release as verified.")+"\n"};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const report=releaseResult(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,"utf8")));
 if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,report.summary);
 console.log(report.summary);
 if(!report.ok)process.exitCode=1;
}
