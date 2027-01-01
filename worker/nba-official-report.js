// NBA's publicly published game injury report: require exact document header,
// table game date/time, matchup, club and full athlete name. A listed Available
// designation is positive evidence; absence of an athlete is never evidence.
import {team,name} from "./prop-evidence.js";
import {reportClockParts as parts,officialReportLocation,readOfficialReportBytes,officialReportRelayFailure} from "./nba-report-transport.js";
export {officialReportLocation,readOfficialReportBytes} from "./nba-report-transport.js";
const quarter=15*60000;
const pacificDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
// Only the scheduled collector may retrieve this free public document.
// The fetch window is independent of the 30-minute proof age and exact
// game/athlete matching: earlier collection never extends clearance.
export function shouldReadOfficialNBAReport(upcoming,now,rotate){
  return !!rotate&&upcoming.some(o=>{
    const start=Date.parse(o.eventStart);
    return o.league==="NBA"&&typeof o.eventStart==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(o.eventStart)&&
      start>now&&start-now<=120*60000&&pacificDay.format(start)===pacificDay.format(now);
  });
}
const exactDate=s=>/^\d{2}\/\d{2}\/\d{4}$/.test(s)&&Number.isFinite(Date.parse(s));
function textRows(items){
  const lines=[];
  for(const i of items){
    const x=i.transform?.[4],y=i.transform?.[5];
    if(typeof i.str!=="string"||!i.str.trim()||!Number.isFinite(x)||!Number.isFinite(y))continue;
    let line=lines.find(l=>Math.abs(l.y-y)<1.5);
    if(!line){line={y,items:[]};lines.push(line);}
    line.items.push({x,s:i.str.trim()});
  }
  return lines.sort((a,b)=>b.y-a.y).map(l=>({...l,items:l.items.sort((a,b)=>a.x-b.x)}));
}
const join=items=>items.map(i=>i.s).join(" ").replace(/\s+/g," ").trim();
// All pages must match the original report clock. Ignore reason-column
// text and page headers. Carry the current date/game/club only across
// consecutive pages in this one verified document.
export function parseOfficialNBAReport(pages,at){
  if(!Array.isArray(pages)||!pages.length||pages.length>24)return null;
  const header=officialReportLocation(at).header,rows=[];
  let date=null,tip=null,matchup=null,club=null;
  for(const page of pages){
    if(!Array.isArray(page))return null;
    const lines=textRows(page);
    if(!lines.some(l=>l.y>520&&join(l.items)===header))return null;
    for(const l of lines){
      if(l.y>520||l.y<60)continue;
      const fields=[[15,110],[110,195],[195,260],[260,415],[415,580],[580,660]].map(([a,b])=>join(l.items.filter(i=>i.x>=a&&i.x<b)));
      const [day,time,pair,clubText,player,status]=fields;
      if(day==="Game Date"&&pair==="Matchup")continue;
      if(day){if(!exactDate(day))return null;date=day;tip=matchup=club=null;}
      if(time||pair){
        if(!date||!/^([A-Z]{2,3})@([A-Z]{2,3})$/.test(pair)||
          (time&&!/^\d{1,2}:\d{2} \(ET\)$/.test(time))||(!time&&!tip))return null;
        if(time)tip=time.split(" ")[0].padStart(5,"0");
        matchup=pair;club=null;
      }
      if(clubText){
        club=team(clubText);
        if(!matchup||!matchup.split("@").map(team).includes(club))return null;
      }
      if(!player&&!status)continue;
      const n=player.match(/^([^,]+),\s*(.+)$/);
      // A not-yet-submitted team or unknown row is not affirmation.
      if(!n||!status){if(status==="Not Yet Submitted"||/not yet submitted/i.test(player))continue;return null;}
      if(!date||!tip||!matchup||!club)return null;
      rows.push({date,tip,matchup,team:club,player:n[2]+" "+n[1],status});
    }
  }
  return {publishedAt:new Date(at).toISOString(),rows};
}
export async function decodeOfficialNBAReport(data,at){
  const {getDocument}=await import("pdfjs-serverless");
  const loading=getDocument({data,useSystemFonts:false,isEvalSupported:false,disableFontFace:true,enableXfa:false,disableAutoFetch:true,disableStream:true});
  try{
    const doc=await loading.promise;
    if(doc.numPages<1||doc.numPages>24)return null;
    const pages=[];
    for(let i=1;i<=doc.numPages;i++) {
      const page=await doc.getPage(i);
      const {items}=await page.getTextContent();
      pages.push(items);
      page.cleanup?.();
    }
    return parseOfficialNBAReport(pages,at);
  }finally{await loading.destroy();}
}
// Retain only bounded, aggregate diagnostics. Never store URLs, exception
// text or document contents; they are not participation evidence.
export async function loadOfficialNBAReport(now=Date.now(),{read=(...args)=>globalThis.fetch(...args),decode=decodeOfficialNBAReport,onDiagnostic=()=>{},relayOrigin,readBridge}={}){
  const slot=Math.floor(now/quarter)*quarter,attempts=[];
  const finish=(report,status)=>{
    onDiagnostic({status,attempts});
    return report;
  };
  // Independently obtained, privately cached bytes are only a fallback for
  // transport errors on the current edition. No network retry or access
  // denial/rate-limit workaround. Re-parse the original document clock.
  const finishTransport=async status=>{
    if(typeof readBridge!=="function"||at!==slot||attempts.length!==2||attempts[0].status!=="fetch_error")return finish(null,status);
    const bridge={reportAt:new Date(at).toISOString(),source:"private_bridge",status:"bridge_unavailable"};
    attempts.push(bridge);
    try{
      const data=await readBridge(at,now);
      if(!data)return finish(null,status);
      const report=await decode(data,at);
      if(!report||report.publishedAt!==new Date(at).toISOString()){
        bridge.status="invalid_report";return finish(null,status);
      }
      bridge.status="observed";
      return finish(report,"observed");
    }catch{bridge.status="bridge_error";return finish(null,status);}
  };
  // Share the two free reads between same-edition recovery and the previous
  // edition. Only a 404 can advance to an older report.
  let at=slot,useOfficialHost=false;
  while(attempts.length<2&&now-at<2*quarter){
    const relay=useOfficialHost&&relayOrigin;
    const location=relay?new URL("/api/nba/model?part=injury-report&edition="+at,relayOrigin):new URL(officialReportLocation(at).url);
    if(useOfficialHost&&!relay)location.hostname="official.nba.com";
    const attempt={reportAt:new Date(at).toISOString(),source:relay?"pages":useOfficialHost?"official_nba":"primary",status:"fetch_error"};
    attempts.push(attempt);
    let r;
    try{r=await read(location.href,{redirect:"error",signal:AbortSignal.timeout(relay?8000:6000)});}
    catch(error){
      attempt.failure=error?.name==="TimeoutError"?"timeout":error?.name==="AbortError"?"aborted":"transport";
      if(attempts.length<2){useOfficialHost=true;continue;}
      return finishTransport(attempt.status);
    }
    attempt.httpStatus=r.status;
    if(relay&&!r.ok){
      const failure=officialReportRelayFailure(r);
      if(failure)attempt.relayFailure=failure;
      if(attempts.length===2&&["upstream_transport","upstream_timeout","upstream_aborted"].includes(failure)&&
        attempts[0].status==="fetch_error"&&!r.headers.has("retry-after")){
        attempt.status="http_error";return finishTransport(attempt.status);
      }
    }
    if(r.status===404){attempt.status="not_found";at-=quarter;continue;}
    // A transient HTTP server error is also an acquisition failure. Reuse the
    // remaining same-edition attempt, but never bypass a rate limit or Retry-After.
    if([500,502,503,504].includes(r.status)&&!useOfficialHost&&attempts.length<2&&!r.headers.has("retry-after")){
      attempt.status="http_error";
      if(r.body)await r.body.cancel().catch(()=>{});
      useOfficialHost=true;continue;
    }
    let result;
    try{result=await readOfficialReportBytes(r);}
    catch{attempt.status="body_read_error";return finish(null,attempt.status);}
    if(!result.data){attempt.status=result.status;return finish(null,attempt.status);}
    let report;
    try{report=await decode(result.data,at);}
    catch{attempt.status="decode_error";return finish(null,attempt.status);}
    attempt.status=report?"observed":"invalid_report";
    return finish(report,attempt.status);
  }
  return finish(null,"not_found");
}
// The PDF does not expose IDs. Only bridge a full name+club+exact local
// game day/time and both matchup clubs to the already independent athlete
// and event IDs. Contradictory same-name rows remain negative evidence.
export function officialGameReports(offer,game,athlete,report,now){
  const at=Date.parse(report?.publishedAt),start=Date.parse(game?.start);
  if(!athlete?.id||!game?.id||!Array.isArray(game.teams)||!Array.isArray(report?.rows)||
    !(at<=now&&now-at<2*quarter&&start>now)||!offer.playerId||!offer.eventId||
    name(athlete.player)!==name(offer.player)||team(athlete.team)!==team(offer.team))return [];
  const p=parts(start),date=p.month+"/"+p.day+"/"+p.year,tip=p.hour+":"+p.minute;
  if(p.dayPeriod!=="PM")return []; // the source omits AM/PM; never infer a morning tip.
  const clubs=new Set(game.teams.map(team));
  if(clubs.size!==2||!clubs.has(team(offer.team)))return [];
  const matches=report.rows.filter(r=>r.date===date&&r.tip===tip&&r.matchup.split("@").map(team).every(c=>clubs.has(c))&&
    new Set(r.matchup.split("@").map(team)).size===2&&name(r.player)===name(athlete.player));
  if(!matches.length)return [];
  const positive=matches.every(r=>r.status==="Available"&&team(r.team)===team(athlete.team));
  return [{id:String(athlete.id),player:athlete.player,team:team(athlete.team),eventStart:game.start,
    status:positive?"Available":"Questionable",updatedAt:report.publishedAt,source:"NBA official report"}];
}

