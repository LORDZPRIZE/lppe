import {officialReportLocation,readOfficialReportBytes} from "../../../worker/nba-report-transport.js";

const quarter=15*60000;
const unavailable=status=>new Response(null,{status,headers:{"Cache-Control":"no-store","X-LPPE-NBA-Report":"v1"}});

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
  try {
    const response=await fetch(source.href,{redirect:"error",signal:AbortSignal.timeout(6000)});
    if(response.status===404)return unavailable(404);
    const {data}=await readOfficialReportBytes(response);
    if(!data)return unavailable(502);
    const seconds=Math.min(60,Math.floor((at+2*quarter-Date.now())/1000));
    if(seconds<=0)return unavailable(400);
    const result=new Response(data,{headers:{"Content-Type":"application/pdf","X-LPPE-NBA-Report":"v1","Cache-Control":"public, max-age="+seconds}});
    try {await cache?.put(key,result.clone());} catch { /* Delivery can proceed without a cached copy. */ }
    return result;
  } catch(error) {
    return unavailable(error?.name==="TimeoutError"?504:502);
  }
}

