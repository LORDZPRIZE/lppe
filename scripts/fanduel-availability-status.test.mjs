import test from "node:test";
import assert from "node:assert/strict";
import {availabilityHold, importPlayers} from "../fanduel-optimizer.js";

test("FanDuel not_active statuses are excluded from DFS builds", () => {
  for (const status of ["not_active","not-active","not active"]) {
    assert.equal(availabilityHold(status),true,status);
  }

  const csv = [
    "ID,Name,Position,Team,Salary,FPPG,Injury Indicator",
    "1,Inactive Player,QB,SEA,7000,15,not_active",
    "2,Active Player,QB,MIN,6900,14,"
  ].join("\n");
  const {players} = importPlayers(csv,"","NFL");
  assert.equal(players.find(player=>player.id==="1").selection,"exclude");
  assert.equal(players.find(player=>player.id==="2").selection,"available");
});
