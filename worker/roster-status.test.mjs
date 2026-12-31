import test from "node:test";
import assert from "node:assert/strict";
import {confirmed} from "./sport-checks.js";

const now=Date.parse("2026-12-23T20:00Z"), at=new Date(now-1000).toISOString();
const line={league:"NBA",eventId:"e",playerId:"p",player:"A Player",team:"BOS",opponent:"NYK",
  eventStart:new Date(now+3600000).toISOString()};
const player={player_id:"p",player_name:line.player,status:"confirmed",role:"starter"};
const injuries={status:"ok",observedAt:at,records:[]};
const check=(others=[],reports=[])=>confirmed(line,{games:[{event_id:"e",teams:[{
  team_abbr:"BOS",updated_at:at,status:"confirmed",players:[player,...others]
}]}]},{...injuries,records:reports},now);

test("a qualified scratch or adverse designation survives a duplicate with no player ID",()=>{
  for(const status of ["Out (knee)","Ruled Out","late_scratch_illness","Will not play tonight","Questionable - ankle"]){
    for(const field of ["status","role"]){
      const row={player_name:line.player,[field]:status};
      assert.equal(check([row]).reason,"availability_hold",field+" "+status);
    }
    const report={athlete:line.player,athleteId:"p",eventId:"e",statusCategory:"active",status};
    assert.equal(check([], [report]).reason,"availability_hold",status);
    assert.ok(check([], [{...report,eventId:"other"}]).until>now);
  }
  assert.ok(check([{player_name:line.player,status:"outstanding"}]).until>now);
});

test("minutes restrictions in roster status veto an otherwise confirmed starter",()=>{
  const row={player_name:line.player,status:"Active - capped at 20 minutes"};
  assert.equal(check([row]).detail,"workload_restriction");
  assert.ok(check([{...row,status:"Active - no minutes restriction"}]).until>now);
});

test("a name-only odds outcome cannot inherit positive roster confirmation",async()=>{
  const {parseSport}=await import("./free-board.js");
  for(const [league,sport,market,home,away,club,role] of [
    ["nba","basketball_nba","player_points","Boston Celtics","New York Knicks","BOS","starter"],
    ["nhl","hockey_nhl","player_saves","Los Angeles Kings","New York Rangers","LAK","starting_goalie"]
  ]){
    const event={id:line.eventId,sport_key:sport,commence_time:line.eventStart,home_team:home,away_team:away,
      bookmakers:[{key:"prizepicks",markets:[{key:market,last_update:at,
        outcomes:[{name:"Over",description:line.player,point:2.5,dfs_odds_type:"standard"}]}]}]};
    const [offer]=parseSport([event],league,now).lines;
    const roster=role=>({games:[{event_id:line.eventId,commence_time:line.eventStart,teams:[{
      team_abbr:club,updated_at:at,status:"confirmed",players:[{...player,role}]
    }]}]});
    assert.deepEqual(confirmed(offer,roster(role),injuries,now),
      {reason:"availability_unverified",detail:"player_id_missing"},league);
    assert.ok(confirmed({...offer,playerId:"p"},roster(role),injuries,now).until>now,league);
    assert.equal(confirmed(offer,roster("scratch"),injuries,now).reason,"availability_hold",league);
  }
});

test("a confirmed starter cannot override a different club on an exact player and event report",()=>{
  const report={athlete:line.player,athleteId:"p",eventId:"e",team:"NYK",
    statusCategory:"active",status:"Active",sourceUpdatedAt:at};
  assert.equal(check([], [report]).reason,"player_id_conflict");
  for(const patch of [{team:"Boston Celtics"},{eventId:"other"},{eventId:undefined},{athleteId:undefined}]){
    assert.ok(check([], [{...report,...patch}]).until>now);
  }
});

test("NHL exact event and athlete cannot clear a third club in current or exact game-report evidence",async()=>{
 const {parseSport}=await import("./free-board.js");
 const event={id:"nhl-e",sport_key:"hockey_nhl",commence_time:line.eventStart,home_team:"Los Angeles Kings",away_team:"New York Rangers",
  bookmakers:[{key:"prizepicks",markets:[{key:"player_shots_on_goal",last_update:at,
   outcomes:[{name:"Over",description:line.player,point:2.5,dfs_odds_type:"standard",player_id:"p"}]}]}]};
 const [offer]=parseSport([event],"nhl",now).lines;
 assert.equal(offer.homeName,"Los Angeles Kings");
 function roster(club,role="active"){
  return {games:[{event_id:offer.eventId,commence_time:offer.eventStart,teams:[{
   team_abbr:club,updated_at:at,status:"confirmed",players:[{...player,role}]
  }]}]};
 }
 for(const club of ["LAK","LA","Los Angeles Kings","NYR","New York Rangers"]){
  assert.ok(confirmed(offer,roster(club),injuries,now).until>now,club);
  assert.ok(confirmed({...offer,market:"Saves"},roster(club,"starting_goalie"),injuries,now).until>now,club);
 }
 for(const club of ["TOR","Toronto Maple Leafs","SAC"]){
  for(const [market,role] of [["Shots on goal","active"],["Saves","starting_goalie"]]){
   const result=confirmed({...offer,market},roster(club,role),injuries,now);
   assert.equal(result.reason,"player_id_conflict",club);
   assert.equal(result.detail,"wrong_matchup");
   assert.equal(result.until,undefined);
  }
  const report={athlete:offer.player,athleteId:offer.playerId,eventId:offer.eventId,team:club,
   status:"Available",statusCategory:"available",sourceUpdatedAt:at};
  assert.equal(confirmed(offer,null,{...injuries,records:[report]},now).until,undefined);
 }
 const report={athlete:offer.player,athleteId:offer.playerId,eventId:offer.eventId,team:"LAK",
  status:"Available",statusCategory:"available",sourceUpdatedAt:at};
 assert.ok(confirmed(offer,null,{...injuries,records:[report]},now).until>now);
 assert.ok(confirmed(offer,roster("Los Angeles Kings"),{...injuries,records:[report]},now).until>now);
 assert.equal(confirmed({...offer,awayName:undefined},roster("LAK"),injuries,now).until,undefined);
 assert.equal(confirmed({...offer,awayName:"LA"},roster("LAK"),injuries,now).until,undefined);
});

test("an exact NHL event ID with explicitly incompatible roster date cannot confirm or count as a matched game",async()=>{
 const {rosterObservation,targetedEvidence}=await import("./free-board.js");
 const dayNow=Date.parse("2026-12-27T18:00:00Z"),checkedAt=new Date(dayNow-1000).toISOString();
 const offer={...line,sport:"hockey_nhl",league:"NHL",eventStart:"2026-12-27T19:00:00Z",
   team:"LAK",opponent:"NYR",homeName:"Los Angeles Kings",awayName:"New York Rangers",
   tier:"standard",market:"Shots on goal",side:"MORE",line:2.5,reference:.53,books:2,sides:[{tier:"standard"}]};
 const roster=patch=>({games:[{event_id:offer.eventId,game_date:"2026-12-27",teams:[{
   team_abbr:"LAK",updated_at:checkedAt,status:"confirmed",players:[{...player,role:"active"}]}],...patch}]});
 const injuries={status:"ok",observedAt:checkedAt,records:[]};
 for(const patch of [{game_date:"2026-12-26"},{game_date:"2026-12-28"},{game_date:"2026-02-30"},
   {game_date:"2026-12-26",commence_time:offer.eventStart}]){
   const payload=roster(patch);
   assert.equal(confirmed(offer,payload,injuries,dayNow).detail,"event_date_conflict");
   const receipt=rosterObservation([offer],payload,true,dayNow-1000);
   assert.equal(receipt.matchedEvents,0);assert.equal(receipt.timeConflicts,1);assert.equal(receipt.dateConflicts,1);
 }
 assert.ok(confirmed(offer,roster({}),injuries,dayNow).until>dayNow);
 assert.ok(confirmed(offer,roster({game_date:undefined}),injuries,dayNow).until>dayNow);
 const receipt=rosterObservation([offer],roster({game_date:"2026-12-26"}),true,dayNow-1000);
 const a={...offer,rosterIssue:"event_date_conflict",blockers:["availability_unverified","history_unverified"]};
 const b={...a,playerId:"other",player:"Other Skater"};
 assert.equal(targetedEvidence({offers:[a,b],historyStats:{rosterCoverage:{nhl:receipt}}},offer.sport,dayNow),"roster");
 const midnight={...offer,eventStart:"2026-12-28T03:00:00Z"};
 for(const date of ["2026-12-27","2026-12-28"])
   assert.ok(confirmed(midnight,roster({game_date:date}),injuries,dayNow).until>dayNow,date);
 // Explicit malformed wall time is a conflict, even if UTC happens to parse it.
 const unzoned=roster({commence_time:"2026-12-27T19:00:00"});
 assert.equal(confirmed(offer,unzoned,injuries,dayNow).detail,"event_time_conflict");
 assert.equal(rosterObservation([offer],unzoned,true,dayNow).matchedEvents,0);
});

test("fresh NBA game-specific checked_at reobserves unchanged confirmed lineup without renewing explicit stale athlete clocks",async()=>{
 const stale=new Date(now-3600000).toISOString(),read=new Date(now-2000).toISOString();
 const roster=(gamePatch={},teamPatch={},playerPatch={})=>({games:[{event_id:line.eventId,
   commence_time:line.eventStart,checked_at:read,teams:[{team_abbr:"BOS",updated_at:stale,
     status:"confirmed",players:[{...player,...playerPatch}],...teamPatch}],...gamePatch}]});
 const check=(gamePatch,teamPatch,playerPatch,report=injuries)=>confirmed(line,roster(gamePatch,teamPatch,playerPatch),report,now);
 assert.equal(check().until,now-2000+1800000);
 assert.equal(check({}, {},{updated_at:stale}).until,undefined);
 assert.equal(check({}, {},{updated_at:new Date(now-3000).toISOString()}).until,now-3000+1800000);
 assert.equal(check({checked_at:undefined}).until,undefined);
 assert.equal(check({checked_at:new Date(now+1000).toISOString()}).until,undefined);
 assert.equal(check({checked_at:new Date(now-1900000).toISOString()}).until,undefined);
 assert.equal(check({checked_at:"bad"}).until,undefined);
 assert.equal(check({checked_at:stale},{updated_at:new Date(now-7200000).toISOString()}).until,undefined);
 assert.equal(check({}, {updated_at:new Date(now+1000).toISOString()}).until,undefined);
 assert.equal(check({}, {},{status:"expected"}).until,undefined);
 assert.equal(check({}, {},{role:"inactive"}).reason,"availability_hold");
 assert.equal(check({}, {},{}, {...injuries,records:[{athlete:line.player,athleteId:line.playerId,
   eventId:line.eventId,statusCategory:"out",status:"Out"}]}).reason,"availability_hold");
 assert.equal(check({commence_time:new Date(now+7200000).toISOString()}).until,undefined);
 const hockey={...line,league:"NHL",market:"Shots on goal",homeName:"Boston Bruins",awayName:"New York Rangers"};
 assert.equal(confirmed(hockey,roster(),injuries,now).until,undefined);
 assert.equal(check({}, {},{}, {...injuries,observedAt:stale}).until,undefined);
 const same=roster();
 assert.equal(confirmed(line,{games:[...same.games,...same.games]},injuries,now).until,now-2000+1800000);
 const {rosterObservation}=await import("./free-board.js");
 const games=[...same.games,{event_id:"stale",checked_at:stale},{event_id:"missing"},
   {event_id:"conflict",checked_at:read},{event_id:"conflict",checked_at:stale},
   {event_id:"future",checked_at:new Date(now+1000).toISOString()}];
 const receipt=rosterObservation([{...line,sides:[{tier:"standard"}]}],{games},true,now);
 assert.deepEqual(receipt.providerCheckClocks,{fresh:1,stale:1,unknownOrConflicting:3});
 assert.doesNotMatch(JSON.stringify(receipt),/fixtureplayer|conflict"|future"/);
});

test("a conflicting exact-event roster schedule vetoes independent clearance even when the athlete is omitted",()=>{
  const generic={athlete:line.player,athleteId:line.playerId,eventId:line.eventId,team:line.team,
    statusCategory:"active",status:"Active",sourceUpdatedAt:at};
  const official={athlete:line.player,athleteId:line.playerId,team:line.team,statusCategory:"available",status:"Available",
    official:{status:"Available",game:line.eventStart,at}};
  const game={event_id:line.eventId,commence_time:line.eventStart,teams:[{team_abbr:line.team,players:[]}]};
  for(const report of [generic,official]){
    const check=games=>confirmed(line,{games},{...injuries,records:[report]},now);
    assert.ok(check([game]).until>now);
    for(const [patch,detail] of [[{commence_time:new Date(now+2*3600000).toISOString()},"event_time_conflict"],
      [{game_date:"2026-12-22"},"event_date_conflict"]]){
      assert.deepEqual(check([{...game,...patch}]),{reason:"availability_unverified",detail});
      assert.deepEqual(check([game,{...game,...patch}]),{reason:"availability_unverified",detail});
      assert.ok(check([{...game,...patch,event_id:"other"},game]).until>now);
    }
  }
});

test("NBA and NFL exact confirmations cannot use a malformed or incomplete advertised matchup",()=>{
 for(const [league,club,other,home,away] of [
  ["NBA","BOS","NYK","Boston Celtics","New York Knicks"],["NFL","KC","DEN","Kansas City Chiefs","Denver Broncos"]
 ]){
  const l={...line,league,team:club,opponent:other,homeName:home,awayName:away};
  const roster={games:[{event_id:l.eventId,teams:[{team_abbr:club,updated_at:at,status:"confirmed",players:[player]}]}]};
  const report={athlete:l.player,athleteId:l.playerId,eventId:l.eventId,team:club,
    statusCategory:"active",status:"Active",sourceUpdatedAt:at};
  for(const patch of [{awayName:undefined},{homeName:club,awayName:home},{homeName:"",awayName:""},
    {homeName:undefined}]){
   const bad={...l,...patch};
   assert.equal(confirmed(bad,roster,injuries,now).until,undefined,league);
   assert.equal(confirmed(bad,null,{...injuries,records:[report]},now).until,undefined,league);
  }
  assert.ok(confirmed(l,roster,injuries,now).until>now);
  assert.ok(confirmed(l,null,{...injuries,records:[report]},now).until>now);
 }
});

test("exact official and generic game reports cannot clear contradictory athlete clubs",()=>{
 const generic={athlete:line.player,athleteId:line.playerId,eventId:line.eventId,team:"BOS",
   statusCategory:"available",status:"Available",sourceUpdatedAt:at};
 const official={athlete:line.player,athleteId:line.playerId,team:"NYK",statusCategory:"available",status:"Available",
   official:{status:"Available",game:line.eventStart,at}};
 const evaluate=(records,roster=null)=>confirmed(line,roster,{...injuries,records},now);
 const roster={games:[{event_id:line.eventId,teams:[{team_abbr:"BOS",status:"confirmed",updated_at:at,players:[player]}]}]};
 for(const rows of [[generic,official],[official,generic]]) {
   assert.equal(evaluate(rows).reason,"player_id_conflict");
   assert.equal(evaluate(rows).until,undefined);
   assert.equal(evaluate(rows,roster).reason,"player_id_conflict");
 }
 assert.ok(evaluate([generic,{...official,team:"Boston Celtics"}]).until>now);
 assert.ok(evaluate([generic,{...official,official:{...official.official,game:new Date(now+7200000).toISOString()}}]).until>now);
});

test("an official same-tip same-club competing athlete ID cannot be bypassed by generic clearance",()=>{
 const generic={athlete:line.player,athleteId:line.playerId,eventId:line.eventId,team:"BOS",
   statusCategory:"available",status:"Available",sourceUpdatedAt:at};
 const competing={...generic,eventId:undefined,athleteId:"other",official:{status:"Available",game:line.eventStart,at}};
 const check=records=>confirmed(line,null,{...injuries,records},now);
 assert.equal(check([generic,competing]).reason,"player_id_conflict");
 assert.equal(check([generic,competing]).until,undefined);
 assert.ok(check([generic,{...competing,team:"LAL"}]).until>now);
 assert.ok(check([generic,{...competing,official:{...competing.official,game:new Date(now+7200000).toISOString()}}]).until>now);
});

test("schedule-only duplicate rows cannot bury an exact confirmed roster or its adverse declarations",()=>{
  const schedule={event_id:"e",commence_time:line.eventStart};
  const complete={...schedule,teams:[{team_abbr:"BOS",updated_at:at,status:"confirmed",players:[player]}]};
  const evaluate=games=>confirmed(line,{games},injuries,now);
  for(const games of [[schedule,complete],[complete,schedule]]){
    assert.equal(evaluate(games).until,Date.parse(at)+1800000);
    assert.equal(evaluate(games).source,"Confirmed starter");
  }
  for(const bad of [{...schedule,commence_time:new Date(now+7200000).toISOString()},
    {...schedule,game_date:"2026-12-22"}]){
    assert.equal(evaluate([complete,bad]).until,undefined);
    assert.equal(evaluate([bad,complete]).until,undefined);
  }
  for(const bad of [{...schedule,teams:null},{...schedule,teams:[{players:null}]}])
    assert.equal(evaluate([complete,bad]).detail,"lineup_malformed");
  const scratch={...complete,teams:[{...complete.teams[0],players:[{...player,status:"out"}]}]};
  assert.equal(evaluate([schedule,complete,scratch]).reason,"availability_hold");
  assert.equal(evaluate([schedule]).until,undefined);
  assert.equal(evaluate([schedule,{...complete,event_id:"other"}]).until,undefined);
});
