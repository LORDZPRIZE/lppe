// Run only on an authorized independent collector, not from a client request.
// Save private bytes outside the checkout; do not commit or publish the PDF.
import {writeFile,realpath} from "node:fs/promises";
import {resolve,relative,isAbsolute,dirname,basename,sep} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {officialReportLocation,readOfficialReportBytes,decodeOfficialNBAReport} from "../worker/nba-official-report.js";
import {officialReportBridgeKey} from "../worker/nba-report-bridge.js";
export async function collectOfficialReport(now,{read=(...args)=>globalThis.fetch(...args),decode=decodeOfficialNBAReport}={}){
  const at=Math.floor(now/900000)*900000;
  const response=await read(officialReportLocation(at).url,{redirect:"error",signal:AbortSignal.timeout(12000)});
  const result=await readOfficialReportBytes(response);
  if(!result.data)throw new Error("Official NBA report unavailable: "+result.status);
  const report=await decode(result.data.slice(),at);
  if(!report||report.publishedAt!==new Date(at).toISOString()||!report.rows.length)throw new Error("Official report was not validated");
  return {at,key:officialReportBridgeKey(at),data:result.data,count:report.rows.length,expiresAt:at+1800000};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(!process.argv[2])throw new Error("Choose a private output path outside the checkout");
  const requested=resolve(process.argv[2]);
  const path=resolve(await realpath(dirname(requested)),basename(requested));
  const root=await realpath(fileURLToPath(new URL("../",import.meta.url)));
  const rel=relative(root,path);
  if(!rel||(!(rel===".."||rel.startsWith(".."+sep))&&!isAbsolute(rel)))throw new Error("Choose a private output path outside the checkout");
  const receipt=await collectOfficialReport(Date.now());
  if(Date.now()>=receipt.expiresAt)throw new Error("Report expired before handoff");
  await writeFile(path,receipt.data,{mode:0o600,flag:"wx"});
  console.log(JSON.stringify({at:new Date(receipt.at).toISOString(),expiresAt:new Date(receipt.expiresAt).toISOString(),key:receipt.key,rows:receipt.count,bytes:receipt.data.length}));
}
