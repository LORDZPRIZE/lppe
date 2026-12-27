import {officialReportLocation,readOfficialReportBytes,relayFailureHeader} from "../../../worker/nba-report-transport.js";

const quarter=15*60000;
const unavailable=(status,failure)=>{
  const headers={"Cache-Control":"no-store","X-LPPE-NBA-Report":"v1"};
  if(failure)headers[relayFailureHeader]=failure;
  return new Response(null,{status,headers});
};

export async function onRequestGet({request}) {
  const url=new URL(request.url),edition=url.searchParams.get("edition"),at=Number(edition),now=Date.now();
  if(url.searchParams.getAll("edition").length!==1||!Number.isSafeInteger(at)||String(at)!==edition||at%quarter!==0||at>now||now-at>=2*quarter)
    return unavailable(400);

  const key=new Request(new URL("/api/nba/injury-report?edition="+at,url.origin));
  const cache=globalThis.caches?.default;
  try {
    const saved=await cache?.match(key);
    if(saved)return saved;
  } catch { /* A missing cache cannot change the report edition. */ }

  const source=new URL(officialReportLocation(at).url);
  source.hostname="official.nba.com";
  let response;
  try {
    response=await globalThis.fetch(source.href,{redirect:"error",signal:AbortSignal.timeout(6000)});
  } catch(error) {
    if(error?.name==="TimeoutError")return unavailable(504,"upstream_timeout");
    return unavailable(502,error?.name==="AbortError"?"upstream_aborted":"upstream_transport");
  }
  if(response.status===404)return unavailable(404);
  if(!response.ok)return unavailable(502,"upstream_http_error");
  let bytes;
  try {bytes=await readOfficialReportBytes(response);}
  catch {return unavailable(502,"body_read_error");}
  if(!bytes.data)return unavailable(502,bytes.status);
  const seconds=Math.min(60,Math.floor((at+2*quarter-Date.now())/1000));
  if(seconds<=0)return unavailable(400);
  const result=new Response(bytes.data,{headers:{"Content-Type":"application/pdf","X-LPPE-NBA-Report":"v1","Cache-Control":"public, max-age="+seconds}});
  try {await cache?.put(key,result.clone());} catch { /* Delivery can proceed without a cached copy. */ }
  return result;
}

