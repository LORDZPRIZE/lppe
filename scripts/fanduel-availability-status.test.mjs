import test from "node:test";
import assert from "node:assert/strict";
import {availabilityHold, availabilityHoldIds, importPlayers} from "../fanduel-optimizer.js";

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

test("a teamless injury report holds only a unique exact-name match in the same league", () => {
  const players = [
    {id:"1",name:"José Player Jr.",team:"BOS"},
    {id:"2",name:"Alex Player",team:"BOS"},
    {id:"3",name:"Alex Player",team:"LAL"},
    {id:"4",name:"Unaffected Player",team:"NYK"},
    {id:"5",name:"Another Player Jr.",team:"NYK"}
  ];
  const records = [
    {leagueKey:"nba",athlete:"Jose Player Jr.",status:"Out"},
    {leagueKey:"nba",athlete:"Alex Player",status:"Out"},
    {leagueKey:"nfl",athlete:"Unaffected Player",status:"Out"},
    {leagueKey:"nba",athlete:"Unaffected Player",team:"BOS",status:"Out"},
    {leagueKey:"nba",athlete:"Another Player",status:"Out"}
  ];
  assert.deepEqual([...availabilityHoldIds(players,records,"NBA")],["1"]);
});
