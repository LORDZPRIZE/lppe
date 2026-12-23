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
