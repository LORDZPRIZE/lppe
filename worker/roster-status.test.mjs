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
