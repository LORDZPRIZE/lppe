// Optional private report cache for an independently authorized collector.
// It is disabled unless explicitly configured, and never grants availability.
const quarter=15*60000,maxBytes=1024*1024;
export function officialReportBridgeKey(at){
  if(!Number.isSafeInteger(at)||at%quarter!==0||at<0)throw new Error("Invalid report edition");
  return "nba-official-report-bridge/v1/"+at;
}
export function officialReportBridgeReader(env){
  if(env?.LPPE_OFFICIAL_REPORT_BRIDGE!=="1"||!env.PRIZEPICKS_BOARD?.get)return undefined;
  return async (at,now)=>{
    if(!Number.isSafeInteger(at)||at%quarter!==0||at>now||now-at>=2*quarter)return null;
    const data=await env.PRIZEPICKS_BOARD.get(officialReportBridgeKey(at),"arrayBuffer");
    if(!(data instanceof ArrayBuffer)||data.byteLength<4||data.byteLength>maxBytes)return null;
    const bytes=new Uint8Array(data);
    return bytes[0]===37&&bytes[1]===80&&bytes[2]===68&&bytes[3]===70?bytes:null;
  };
}
