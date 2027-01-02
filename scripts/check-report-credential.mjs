// Read-only Cloudflare account-token health. No KV requests, source requests,
// token creation/rotation, response dumps, or alternate credentials.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const DAY=86400000;
export async function checkReportCredential({accountId,token,now=Date.now(),request=(...args)=>fetch(...args)}={}) {
  const result=(status,extra={})=>({status,...extra});
  if(!/^[a-f0-9]{32}$/i.test(accountId??"") || typeof token!=="string" || !token.trim())
    return result("configuration_missing");
  let response;
  try {
    response=await request("https://api.cloudflare.com/client/v4/accounts/"+accountId+"/tokens/verify",{
      method:"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json"},
      redirect:"error",signal:AbortSignal.timeout(12000)
    });
  } catch {return result("transport_unavailable");}
  if(response.status===401||response.status===403)return result("credential_denied",{httpStatus:response.status});
  if(response.status===429)return result("rate_limited",{httpStatus:429});
  if(!response.ok)return result("verification_unavailable",{httpStatus:response.status});
  let body;
  try{body=await response.json();}catch{return result("invalid_receipt");}
  if(body?.success!==true || typeof body.result?.status!=="string")return result("invalid_receipt");
  const {status,expires_on,not_before}=body.result;
  if(status!=="active")return result("credential_inactive");
  const expiry=expires_on==null?null:Date.parse(expires_on);
  const start=not_before==null?null:Date.parse(not_before);
  if((expiry!==null&&!Number.isFinite(expiry))||(start!==null&&!Number.isFinite(start)))
    return result("invalid_receipt");
  if(start!==null&&start>now)return result("credential_not_yet_valid");
  if(expiry!==null&&expiry<=now)return result("credential_expired");
  return result("active",{
    expiresAt:expiry===null?null:new Date(expiry).toISOString(),
    rotationDue:expiry!==null&&expiry-now<=2*DAY,
    expiryReported:expiry!==null
  });
}
async function main(){
  const r=await checkReportCredential({accountId:process.env.CLOUDFLARE_ACCOUNT_ID,
    token:process.env.LPPE_REPORT_PREVIEW_KV_TOKEN});
  // Only allowlisted derived metadata. No secret, token ID, request URL, or raw body.
  console.log(JSON.stringify({check:"lppe_report_credential",...r}));
  if(r.status!=="active"){console.error("Report credential health check failed; do not retry blindly.");process.exitCode=1;}
  else if(r.rotationDue)console.log("::warning::Preview credential expires within 48 hours. Rotate securely before expiry.");
  else if(!r.expiryReported)console.log("::warning::Cloudflare did not return token expiry; verify expiry administratively.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main().catch(()=>{console.error("Report credential health check unavailable.");process.exitCode=1;});
