// Lightweight report transport shared by the Worker and Pages. No PDF parser dependency.
export const relayFailureHeader="X-LPPE-NBA-Report-Failure";
const relayFailures=new Set([
  "upstream_transport","upstream_timeout","upstream_aborted","upstream_http_error",
  "invalid_content_type","too_large","missing_body","invalid_signature","body_read_error",
]);
export function officialReportRelayFailure(response){
  if(response.headers.get("X-LPPE-NBA-Report")!=="v1")return;
  const failure=response.headers.get(relayFailureHeader);
  return relayFailures.has(failure)?failure:undefined;
}
const maxBytes=1024*1024;
const east=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:true});
export function reportClockParts(at){
  return Object.fromEntries(east.formatToParts(at).filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));
}
export function officialReportLocation(at){
  const p=reportClockParts(at),date=p.year+"-"+p.month+"-"+p.day;
  return {url:"https://ak-static.cms.nba.com/referee/injury/Injury-Report_"+date+"_"+p.hour+"_"+p.minute+p.dayPeriod+".pdf",
    header:"Injury Report: "+p.month+"/"+p.day+"/"+p.year.slice(-2)+" "+p.hour+":"+p.minute+" "+p.dayPeriod};
}
export async function readOfficialReportBytes(response) {
  if(!response.ok)return {status:"http_error"};
  if(!/^application\/pdf\b/i.test(response.headers.get("content-type")??""))return {status:"invalid_content_type"};
  if(Number(response.headers.get("content-length"))>maxBytes)return {status:"too_large"};
  if(!response.body)return {status:"missing_body"};
  const reader=response.body.getReader(),chunks=[];let n=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>maxBytes){await reader.cancel();return {status:"too_large"};}chunks.push(value);}
  }finally{reader.releaseLock();}
  const data=new Uint8Array(n);let offset=0;
  for(const c of chunks){data.set(c,offset);offset+=c.length;}
  return data[0]===37&&data[1]===80&&data[2]===68&&data[3]===70?{data}:{status:"invalid_signature"};
}
