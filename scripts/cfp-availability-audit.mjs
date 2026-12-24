import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {confirmed,normal} from "../worker/sport-checks.js";

// Private, offline research adapter only. The supplied capture and roster
// crosswalk have to come from an independently reviewed, authorized source.
// Merely typing a URL or the scheduled release time is not authentication.
// No fetch, storage write, worker route, pick selection, or production import.
const SOURCE="https://app.hdintelligence.com/?conf=CFP&source=CFP&sport=Football&type=report";
const WINDOW=30*60*1000, ROSTER_WINDOW=24*60*60*1000;
const time=s=>typeof s==="string"&&/(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const fresh=(t,now,age=WINDOW)=>Number.isFinite(t)&&t<=now&&now-t<age;
const validObject=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const token=s=>typeof s==="string"&&s.trim()?normal(s):"";
const jersey=s=>typeof s==="string"&&/^#?\d{1,2}$/.test(s.trim())?s.trim().replace(/^#/,""):"";
const statuses=new Map([["Available","available"],["Game Time Decision","questionable"],
  ["Out","out"],["Out (1st Half)","out"]]);
const same=(a,b)=>!!token(a)&&token(a)===token(b);
const samePair=(a,b,c,d)=>(same(a,c)&&same(b,d))||(same(a,d)&&same(b,c));
const isoDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s));
const failure=reason=>({scope:"private_cfp_research_audit",status:"blocked",reason,rows:0,
  observed:0,matched:0,explicitAvailable:0,explicitHolds:0,cleared:0,lines:[]});

export function auditCfpAvailability(input,now=Date.now()) {
  if(!validObject(input)||!Number.isFinite(now))return failure("malformed_input");
  const {report,events,athletes,lines,injuries}=input;
  if(!validObject(report)||report.sourceUrl!==SOURCE||report.stage!=="game_day"||
      !Array.isArray(report.rows)||!Array.isArray(events)||!Array.isArray(athletes)||!Array.isArray(lines))
    return failure("not_reviewed_game_day_report");
  const published=time(report.publishedAt),captured=time(report.capturedAt);
  // Timestamp must be the actual documented source publication, not a
  // projected filing deadline or the time we happened to open a page.
  if(!fresh(published,now)||!fresh(captured,now)||published>captured)
    return failure("missing_or_stale_actual_publication_clock");
  if(!validObject(injuries)||injuries.status!=="ok"||!Array.isArray(injuries.records)||
      !fresh(time(injuries.observedAt),now)||injuries.records.some(r=>!validObject(r)))
    return failure("existing_availability_unavailable");
  const g=events.filter(e=>validObject(e)&&e.competition==="CFP"&&
    typeof e.eventId==="string"&&e.eventId.trim()&&isoDate(e.gameDate)&&
    token(e.home)&&token(e.away)&&!same(e.home,e.away)&&time(e.eventStart)>now);
  const out={scope:"private_cfp_research_audit",status:"reviewed",rows:report.rows.length,
    observed:0,matched:0,explicitAvailable:0,explicitHolds:0,cleared:0,unmatched:0,conflicting:0,lines:[]};
  const records=new Map(),conflicts=new Set();
  for(const row of report.rows) {
    if(!validObject(row)||!token(row.athlete)||!jersey(row.jersey)||!token(row.team)||!token(row.opponent)||
        same(row.team,row.opponent)||!isoDate(row.gameDate)||!statuses.has(row.status))
      return failure("malformed_or_unknown_report_row");
    out.observed++;
    // The official public row contains date/teams, not the provider event
    // ID. Require a single independently matched playoff fixture, then
    // scope the evidence to its exact provider ID AND exact kickoff.
    const games=g.filter(e=>e.gameDate===row.gameDate&&samePair(e.home,e.away,row.team,row.opponent));
    if(games.length!==1){out.unmatched++;continue;}
    const game=games[0];
    // The published game-day report is expected near kickoff. A claimed
    // game-day capture far before the start is not sufficient evidence.
    if(time(game.eventStart)-published>2*60*60000){out.unmatched++;continue;}
    const roster=athletes.filter(a=>validObject(a)&&same(a.name,row.athlete)&&same(a.team,row.team)&&
      jersey(a.jersey)===jersey(row.jersey)&&/^espn:[1-9]\d*$/.test(a.playerId??"")&&
      fresh(time(a.verifiedAt),now,ROSTER_WINDOW));
    if(roster.length!==1){out.unmatched++;continue;}
    const a=roster[0];
    const key=JSON.stringify([game.eventId,time(game.eventStart),a.playerId]);
    const record={leagueKey:"cfb",eventId:game.eventId,eventStart:game.eventStart,
      athleteId:a.playerId,athlete:a.name,team:a.team,status:row.status,
      statusCategory:statuses.get(row.status),sourceUpdatedAt:report.publishedAt,
      observedAt:report.capturedAt,sourceUrl:SOURCE};
    // A second mapping of the same ID to a different identity/club or
    // conflicting declaration is a veto. Identical repeats deduplicate.
    const idRows=athletes.filter(b=>validObject(b)&&b.playerId===a.playerId&&fresh(time(b.verifiedAt),now,ROSTER_WINDOW));
    if(idRows.some(b=>!same(b.team,a.team)||!same(b.name,a.name)||jersey(b.jersey)!==jersey(a.jersey))||
        (records.has(key)&&JSON.stringify(records.get(key))!==JSON.stringify(record))) {
      conflicts.add(key);records.delete(key);out.conflicting++;continue;
    }
    if(!conflicts.has(key))records.set(key,record);
  }
  out.matched=records.size;
  out.explicitAvailable=[...records.values()].filter(r=>r.statusCategory==="available").length;
  out.explicitHolds=out.matched-out.explicitAvailable;
  for(const line of lines) {
    if(!validObject(line)||line.league!=="CFB"||!/^espn:[1-9]\d*$/.test(line.playerId??"")||
        !token(line.player)||typeof line.eventId!=="string"||time(line.eventStart)<=now)continue;
    const game=g.filter(e=>e.eventId===line.eventId&&time(e.eventStart)===time(line.eventStart)&&
      samePair(e.home,e.away,line.team,line.opponent));
    const key=JSON.stringify([line.eventId,time(line.eventStart),line.playerId]);
    const record=records.get(key);
    let reason=conflicts.has(key)?"conflicting_report": "no_explicit_exact_report";
    if(game.length===1&&record&&same(record.athlete,line.player)&&
       [line.team,line.opponent].some(t=>same(t,record.team))){
      // Preserve existing injury evidence and all normal LPPE vetoes;
      // positive data from CFP cannot override an adverse existing row.
      const result=confirmed(line,null,{...injuries,records:[...injuries.records,record]},now);
      reason=result.until>now?"participation_confirmed_for_research": result.detail??result.reason??"not_confirmed";
      if(result.until>now)out.cleared++;
    }
    // Do not emit new verified picks, prices, scores, player names or raw
    // source content. Return private audit keys and the reason only.
    out.lines.push({eventId:line.eventId,eventStart:line.eventStart,playerId:line.playerId,reason});
  }
  return out;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file]=process.argv.slice(2);
  if(!file)throw Error("Usage: node scripts/cfp-availability-audit.mjs <private-reviewed-report.json>");
  console.log(JSON.stringify(auditCfpAvailability(JSON.parse(readFileSync(file,"utf8"))),null,2));
}
