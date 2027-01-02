import test from "node:test";
import assert from "node:assert/strict";
import {officialReportLocation,parseOfficialNBAReport,decodeOfficialNBAReport,loadOfficialNBAReport,officialGameReports} from "./nba-official-report.js";
const at=Date.parse("2026-12-26T02:45Z"),now=at+5000,start="2026-12-26T03:30:00Z";
const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
const header=item(officialReportLocation(at).header,30,550);
const page=[header,item("12/25/2026",25,490),item("10:30 (ET)",125,490),item("DEN@GSW",205,490),
 item("Golden State Warriors",270,490),item("Player, Fixture",420,490),item("Available",590,490)];
const game={id:"event",start,teams:["DEN","GSW"]},athlete={id:"athlete",player:"Fixture Player",team:"GSW"};
const offer={player:"Fixture Player",playerId:"provider-athlete",eventId:"provider-event",team:"GSW"};
test("NBA official PDF report checks timestamp, game, athlete and club; no positive inference from omission",()=>{
 const report=parseOfficialNBAReport([page],at);
 assert.equal(report.rows.length,1);
 assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");
 for(const g of [{...game,id:null},{...game,start:"2026-12-26T03:40:00Z"},{...game,teams:["LAL","GSW"]},{...game,start:"2026-12-25T15:30:00Z"}])
   assert.deepEqual(officialGameReports(offer,g,athlete,report,now),[]);
 for(const a of [{...athlete,id:null},{...athlete,player:"Other Player"},{...athlete,team:"DEN"}])
   assert.deepEqual(officialGameReports(offer,game,a,report,now),[]);
 assert.deepEqual(officialGameReports(offer,game,athlete,report,at+1800000),[]);
 assert.deepEqual(officialGameReports(offer,game,athlete,{...report,rows:[]},now),[]);
 for(const status of ["Out","Questionable","Probable","Unknown"])
  assert.equal(officialGameReports(offer,game,athlete,{...report,rows:[...report.rows,{...report.rows[0],status}]},now)[0].status,"Questionable");
 assert.equal(parseOfficialNBAReport([[...page.slice(1),item("Injury Report: 12/25/26 09:30 PM",30,550)]],at),null);
 assert.equal(parseOfficialNBAReport([page,[]],at),null);
});
test("official parser carries a repeated game tip across same-date consecutive matchups, not new dates",()=>{
 const next=[item("BOS@NYK",205,470),item("Boston Celtics",270,470),item("Other, Player",420,470),item("Available",590,470)];
 assert.equal(parseOfficialNBAReport([[...page,...next]],at).rows[1].tip,"10:30");
 assert.equal(parseOfficialNBAReport([[...page,item("12/26/2026",25,470),...next]],at),null);
});
function pdf(){
 const content=page.map(i=>`BT /F1 10 Tf 1 0 0 1 ${i.transform[4]} ${i.transform[5]} Tm (${i.str.replace(/[()]/g,m=>"\\"+m)}) Tj ET`).join("\n");
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",`<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
 let out="%PDF-1.4\n";const offsets=[0];
 objects.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
 const pos=out.length;out+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
 return new TextEncoder().encode(out);
}
test("pinned parser decodes a synthetic PDF offline; public fetch fails closed on malformed or unavailable latest report",async()=>{
 const response=()=>new Response(pdf(),{headers:{"content-type":"application/pdf"}});
 const decoded=await decodeOfficialNBAReport(pdf(),at);
 assert.equal(decoded.rows[0].status,"Available");
 const calls=[];
 const result=await loadOfficialNBAReport(now,{read:async url=>{calls.push(url);return response();}});
 assert.equal(result.rows.length,1);assert.deepEqual(calls,[officialReportLocation(at).url]);
 let n=0;assert.equal(await loadOfficialNBAReport(now,{read:async()=>{n++;return new Response("invalid",{headers:{"content-type":"text/html"}});}}),null);assert.equal(n,1);
 n=0;assert.equal(await loadOfficialNBAReport(now,{read:async()=>{n++;return new Response("",{status:404});}}),null);assert.equal(n,2);
});

test("official acquisition retains distinct bounded failure stages without granting any proof",async()=>{
 const valid=()=>new Response(pdf(),{headers:{"content-type":"application/pdf"}});
 const cases=[
  ["fetch_error",async()=>{throw new Error("private failure details");}],
  ["http_error",async()=>new Response("",{status:403})],
  ["invalid_content_type",async()=>new Response("invalid",{headers:{"content-type":"text/html"}})],
  ["too_large",async()=>new Response(pdf(),{headers:{"content-type":"application/pdf","content-length":String(1024*1024+1)}})],
  ["missing_body",async()=>new Response(null,{headers:{"content-type":"application/pdf"}})],
  ["invalid_signature",async()=>new Response("not pdf",{headers:{"content-type":"application/pdf"}})],
  ["body_read_error",async()=>new Response(new ReadableStream({start(c){c.error(new Error("private body failure"));}}),{headers:{"content-type":"application/pdf"}})],
  ["decode_error",valid,async()=>{throw new Error("private decoder failure");}],
  ["invalid_report",valid,async()=>null]
 ];
 for(const [status,read,decode] of cases){
  let diagnostic,calls=0;
  const report=await loadOfficialNBAReport(now,{read:async(...args)=>{calls++;return read(...args);},...(decode?{decode}:{}),onDiagnostic:d=>{diagnostic=d;}});
  assert.equal(report,null,status);assert.equal(calls,status==="fetch_error"?2:1,status);
  assert.equal(diagnostic.status,status);assert.equal(diagnostic.attempts[0].status,status);
  assert.equal(diagnostic.attempts[0].reportAt,new Date(at).toISOString());
  assert.doesNotMatch(JSON.stringify(diagnostic),/private|https|not pdf/);
 }
 let diagnostic,calls=0;
 const report=await loadOfficialNBAReport(now,{read:async()=>{calls++;return calls===1?new Response(null,{status:404}):valid();},
  decode:async(_,t)=>({publishedAt:new Date(t).toISOString(),rows:[]}),onDiagnostic:d=>{diagnostic=d;}});
 assert.ok(report);assert.equal(calls,2);assert.deepEqual(diagnostic.attempts.map(a=>a.status),["not_found","observed"]);
 assert.equal(report.publishedAt,new Date(at-900000).toISOString());
});

test("a primary NBA transport failure retries the same edition on the NBA alternate host",async()=>{
 const valid=()=>new Response(pdf(),{headers:{"content-type":"application/pdf"}});
 const requested=[];
 const primary=officialReportLocation(at).url;
 const alternate=primary.replace("ak-static.cms.nba.com","official.nba.com");
 let diagnostic;
 const report=await loadOfficialNBAReport(now,{read:async url=>{
  requested.push(url);
  if(requested.length===1)throw new TypeError("temporary transport failure");
  return valid();
 },onDiagnostic:d=>{diagnostic=d;}});
 assert.deepEqual(requested,[primary,alternate]);
 assert.deepEqual(diagnostic.attempts.map(a=>a.source),["primary","official_nba"]);
 assert.deepEqual(diagnostic.attempts.map(a=>a.status),["fetch_error","observed"]);
 assert.equal(report.publishedAt,new Date(at).toISOString());
 assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");

 for(const statuses of [["failure","failure"],["failure",404],[404,"failure"]]){
  requested.length=0;
  const secondUrl=statuses[0]===404?officialReportLocation(at-900000).url:alternate;
  const missing=await loadOfficialNBAReport(now,{read:async url=>{
   requested.push(url);
   const status=statuses.shift();
   if(status==="failure")throw new TypeError("temporary transport failure");
   return new Response(null,{status});
  }});
  assert.equal(missing,null);
  assert.deepEqual(requested,[primary,secondUrl]);
 }
});

test("a report transport failure recovers the exact edition through Pages",async t=>{
 t.mock.method(Date,"now",()=>now);
 const calls=[];
 const relayOrigin="https://pages.example";
 const primary=officialReportLocation(at).url;
 const alternate=primary.replace("ak-static.cms.nba.com","official.nba.com");
 t.mock.method(globalThis,"fetch",async function(input,options){
  calls.push(input);
  assert.equal(options.redirect,"error");
  if(input===primary)throw new DOMException("secret transport detail","TimeoutError");
  if(input===alternate){
    assert.equal(this,globalThis,"Pages must preserve the runtime fetch receiver");
    return new Response(pdf(),{headers:{"content-type":"application/pdf"}});
  }
  assert.equal(input,relayOrigin+"/api/nba/model?part=injury-report&edition="+at);
  const {onRequestGet}=await import("../functions/api/nba/model.js");
  return onRequestGet({request:new Request(input)});
 });
 let diagnostic;
 const report=await loadOfficialNBAReport(now,{relayOrigin,onDiagnostic:d=>{diagnostic=d;}});
 assert.deepEqual(calls,[primary,relayOrigin+"/api/nba/model?part=injury-report&edition="+at,alternate]);
 assert.deepEqual(diagnostic.attempts.map(a=>a.source),["primary","pages"]);
 assert.equal(diagnostic.attempts[0].failure,"timeout");
 assert.doesNotMatch(JSON.stringify(diagnostic),/secret/);
 assert.equal(report.publishedAt,new Date(at).toISOString());
 assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");
});

test("the Pages report route bounds the clock and refuses non-PDF or oversized responses",async t=>{
 t.mock.method(Date,"now",()=>now);
 const {onRequestGet}=await import("../functions/api/nba/injury-report.js");
 const read=edition=>onRequestGet({request:new Request("https://pages.example/api/nba/injury-report?edition="+encodeURIComponent(edition))});
 let calls=0;
 const wrong=new Response("not a PDF",{headers:{"content-type":"application/pdf"}});
 const oversized=new Response(pdf(),{headers:{"content-type":"application/pdf","content-length":"1048577"}});
 const replies=[wrong,oversized,new Response(null,{status:404}),new DOMException("secret","TimeoutError")];
 t.mock.method(globalThis,"fetch",async url=>{
  calls++;
  assert.equal(url,officialReportLocation(at).url.replace("ak-static.cms.nba.com","official.nba.com"));
  const reply=replies.shift();
  if(reply instanceof DOMException)throw reply;
  return reply;
 });
 for(const invalid of ["",at+900000,at-1800000,at+1,"https://unrelated.example"]) assert.equal((await read(invalid)).status,400);
 assert.equal(calls,0);
 for(const status of [502,502,404,504]){
  const response=await read(at);
  assert.equal(response.status,status);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.equal(await response.text(),"");
 }
 assert.equal(calls,4);
});



test("deployed NBA model dispatch rejects invalid report editions before any upstream reads",async t=>{
 t.mock.method(Date,"now",()=>now);
 t.mock.method(globalThis,"fetch",()=>assert.fail("invalid relay probe must not read upstream"));
 const {onRequestGet}=await import("../functions/api/nba/model.js");
 for(const edition of ["invalid",at+900000,at-1800000]){
   const response=await onRequestGet({request:new Request("https://pages.example/api/nba/model?part=injury-report&edition="+edition)});
   assert.equal(response.status,400);
   assert.equal(response.headers.get("X-LPPE-NBA-Report"),"v1");
   assert.equal(response.headers.get("Cache-Control"),"no-store");
 }
});

test("default NBA report reads preserve the Worker global fetch receiver",async t=>{
 const primary=officialReportLocation(at).url,relayOrigin="https://pages.example";
 const relay=relayOrigin+"/api/nba/model?part=injury-report&edition="+at;
 const calls=[];
 t.mock.method(globalThis,"fetch",async function(input,options){
  if(this!==globalThis)throw new TypeError("Illegal invocation: function called with incorrect this reference");
  calls.push(input);
  assert.equal(options.redirect,"error");
  if(input===primary)throw new TypeError("temporary transport failure");
  assert.equal(input,relay);
  return new Response(pdf(),{headers:{"content-type":"application/pdf"}});
 });
 let diagnostic;
 const report=await loadOfficialNBAReport(now,{relayOrigin,onDiagnostic:d=>{diagnostic=d;}});
 assert.deepEqual(calls,[primary,relay]);
 assert.equal(diagnostic.status,"observed");
 assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");
});

test("failed Pages report receipts distinguish upstream transport and invalid documents",async t=>{
 t.mock.method(Date,"now",()=>now);
 const {onRequestGet}=await import("../functions/api/nba/injury-report.js");
 const relayOrigin="https://pages.example";
 const primary=officialReportLocation(at).url;
 const alternate=primary.replace("ak-static.cms.nba.com","official.nba.com");
 const replies=[
   new TypeError("private transport detail"),
   new DOMException("private timeout detail","TimeoutError"),
   new Response(null,{status:403}),
   new Response("invalid",{headers:{"content-type":"application/pdf"}}),
   new Response(new ReadableStream({start(controller){controller.error(new Error("private body detail"));}}),{
     headers:{"content-type":"application/pdf"}
   }),
 ];
 let upstreamCalls=0;
 t.mock.method(globalThis,"fetch",async url=>{
   assert.equal(url,alternate);
   upstreamCalls++;
   const reply=replies.shift();
   if(reply instanceof Error)throw reply;
   return reply;
 });
 for(const [httpStatus,reason] of [[502,"upstream_transport"],[504,"upstream_timeout"],
   [502,"upstream_http_error"],[502,"invalid_signature"],[502,"body_read_error"]]){
   let reads=0, diagnostic;
   const result=await loadOfficialNBAReport(now,{relayOrigin,onDiagnostic:d=>{diagnostic=d;},read:async url=>{
     reads++;
     if(url===primary)throw new TypeError("private primary detail");
     assert.equal(url,relayOrigin+"/api/nba/model?part=injury-report&edition="+at);
     const response=await onRequestGet({request:new Request(url)});
     assert.equal(response.headers.get("Cache-Control"),"no-store");
     assert.equal(await response.clone().text(),"");
     return response;
   }});
   assert.equal(result,null);
   assert.equal(reads,2);
   assert.equal(diagnostic.attempts[1].httpStatus,httpStatus);
   assert.equal(diagnostic.attempts[1].relayFailure,reason);
   assert.doesNotMatch(JSON.stringify(diagnostic),/private|https/);
 }
 assert.equal(upstreamCalls,5);
 for(const headers of [{"X-LPPE-NBA-Report-Failure":"upstream_transport"},
   {"X-LPPE-NBA-Report":"v1","X-LPPE-NBA-Report-Failure":"private unexpected detail"}]){
   let diagnostic;
   await loadOfficialNBAReport(now,{relayOrigin,onDiagnostic:d=>{diagnostic=d;},read:async url=>{
     if(url===primary)throw new TypeError("private primary detail");
     return new Response(null,{status:502,headers});
   }});
   assert.equal(diagnostic.attempts[1].relayFailure,undefined);
 }
});

test("transient HTTP server failures retry the same official NBA edition within the existing budget",async()=>{
 const primary=officialReportLocation(at).url;
 for(const status of [500,502,503,504]){
  for(const relayOrigin of [undefined,"https://pages.example"]){
   const calls=[];let diagnostic;
   const report=await loadOfficialNBAReport(now,{relayOrigin,read:async url=>{
    calls.push(url);
    return calls.length===1?new Response(null,{status}):new Response(pdf(),{headers:{"content-type":"application/pdf"}});
   },onDiagnostic:d=>{diagnostic=d;}});
   assert.deepEqual(calls,[primary,relayOrigin?relayOrigin+"/api/nba/model?part=injury-report&edition="+at:primary.replace("ak-static.cms.nba.com","official.nba.com")]);
   assert.deepEqual(diagnostic.attempts.map(a=>a.status),["http_error","observed"]);
   assert.equal(diagnostic.attempts[0].httpStatus,status);
   assert.equal(report.publishedAt,new Date(at).toISOString());
   assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");
  }
 }
});
test("HTTP recovery respects rate limits, Retry-After and the two-attempt ceiling",async()=>{
 for(const [status,headers] of [[401,{}],[403,{}],[429,{}],[503,{"retry-after":"90"}]]){
  let calls=0;
  assert.equal(await loadOfficialNBAReport(now,{read:async()=>{calls++;return new Response(null,{status,headers});}}),null);
  assert.equal(calls,1);
 }
 for(const statuses of [[503,503],[404,503],[503,404]]){
  const calls=[];let diagnostic;
  assert.equal(await loadOfficialNBAReport(now,{read:async url=>{calls.push(url);return new Response(null,{status:statuses[calls.length-1]});},onDiagnostic:d=>{diagnostic=d;}}),null);
  assert.equal(calls.length,2);
  assert.equal(diagnostic.attempts.length,2);
 }
 let calls=0;
 const report=await loadOfficialNBAReport(now,{read:async()=>{calls++;return calls===1?new Response(null,{status:502}):new Response("not a pdf",{headers:{"content-type":"application/pdf"}});}});
 assert.equal(report,null);
 assert.equal(calls,2);
});


test("optional independent report bridge recovers only current-edition transport failures, revalidates original PDF and preserves exact gates",async()=>{
 const {officialReportBridgeReader,officialReportBridgeKey}=await import("./nba-report-bridge.js");
 let calls=0,reads=0, diagnostic;
 const env={LPPE_OFFICIAL_REPORT_BRIDGE:"1",PRIZEPICKS_BOARD:{get:async(key,type)=>{
   reads++;assert.equal(key,officialReportBridgeKey(at));assert.equal(type,"arrayBuffer");return pdf().buffer;
 }}};
 const readBridge=officialReportBridgeReader(env);
 const read=async()=>{calls++;throw new Error("transport")};
 const options={read,readBridge,onDiagnostic:d=>{diagnostic=d}};
 const report=await loadOfficialNBAReport(now,options);
 assert.equal(calls,2);assert.equal(reads,1);
 assert.equal(diagnostic.status,"observed");
 assert.deepEqual(diagnostic.attempts.map(a=>a.source),["primary","official_nba","private_bridge"]);
 assert.equal(officialGameReports(offer,game,athlete,report,now)[0].status,"Available");
 assert.deepEqual(officialGameReports(offer,{...game,start:"2026-12-26T03:40Z"},athlete,report,now),[]);
 assert.deepEqual(officialGameReports(offer,game,athlete,report,at+1800000),[]);
 assert.equal(await readBridge(at,at+1800000),null);assert.equal(await readBridge(at,at-1),null);
 assert.equal(officialReportBridgeReader({...env,LPPE_OFFICIAL_REPORT_BRIDGE:"0"}),undefined);
 assert.equal(officialReportBridgeReader({PRIZEPICKS_BOARD:env.PRIZEPICKS_BOARD}),undefined);
 const unsupported=await loadOfficialNBAReport(now,{...options,read:async()=>new Response(null,{status:403})});
 assert.equal(unsupported,null);assert.equal(reads,1);
 const limited=await loadOfficialNBAReport(now,{...options,read:async()=>new Response(null,{status:429})});
 assert.equal(limited,null);assert.equal(reads,1);
 const direct=await loadOfficialNBAReport(now,{...options,read:async()=>new Response(pdf(),{headers:{"Content-Type":"application/pdf"}})});
 assert.ok(direct);assert.equal(reads,1);
 const wrong=await loadOfficialNBAReport(now+900000,{...options,readBridge:async()=>pdf()});
 assert.equal(wrong,null);assert.equal(diagnostic.attempts.at(-1).status,"invalid_report");
 const bad=officialReportBridgeReader({...env,PRIZEPICKS_BOARD:{get:async()=>new Uint8Array([1,2,3,4]).buffer}});
 assert.equal(await bad(at,now),null);
 for(const failure of ["upstream_transport","upstream_timeout","upstream_aborted","upstream_http_error","invalid_signature"]){
   let number=0,bridgeReads=0;
   const result=await loadOfficialNBAReport(now,{relayOrigin:"https://pages.example",read:async()=>{
      if(++number===1)throw new Error("transport");
      return new Response(null,{status:502,headers:{"X-LPPE-NBA-Report":"v1","X-LPPE-NBA-Report-Failure":failure}});
   },readBridge:async()=>{bridgeReads++;return pdf();}});
   assert.equal(!!result,["upstream_transport","upstream_timeout","upstream_aborted"].includes(failure));
   assert.equal(bridgeReads,result?1:0);
 }
});

test("independent collector accepts only official exact PDF edition and exports bounded original clock",async()=>{
 const {collectOfficialReport}=await import("../scripts/capture-nba-official-report.mjs");
 const result=await collectOfficialReport(now,{read:async url=>{
   assert.equal(url,officialReportLocation(at).url);
   return new Response(pdf(),{headers:{"Content-Type":"application/pdf"}});
 }});
 assert.equal(result.key,"nba-official-report-bridge/v1/"+at);
 assert.equal(result.expiresAt,at+1800000);
 assert.equal(result.count,1);
 assert.deepEqual(result.data,pdf());
 await assert.rejects(()=>collectOfficialReport(now,{read:async()=>new Response(null,{status:403})}));
 await assert.rejects(()=>collectOfficialReport(now+900000,{read:async()=>new Response(pdf(),{headers:{"Content-Type":"application/pdf"}})}));
});
