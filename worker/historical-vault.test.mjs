import test from "node:test";
import assert from "node:assert/strict";
import {historicalVaultInternals, handleHistoricalRequest} from "./historical-vault.js";

const {parseDataset, ownerEntry, csvRows} = historicalVaultInternals;

test("CSV parser preserves quoted commas and embedded newlines", () => {
  assert.deepEqual(csvRows('a,b\n"x,y","line 1\nline 2"\n'), [["a","b"],["x,y","line 1\nline 2"]]);
});

test("owner identity is attributed to FanDuel only", () => {
  assert.equal(ownerEntry("stayonthesidelinez (3/20)", "fanduel"), "stayonthesidelinez");
  assert.equal(ownerEntry("stayonthesidelinez (3/20)", "draftkings"), null);
  assert.equal(ownerEntry("stayonthesidelinez_extra", "fanduel"), null);
});

test("FanDuel leaderboard parses actuals, ownership, salary and owner entries", async () => {
  const text = [
    "Rank,EntryId,EntryName,Points,Lineup,Won,,Player,Roster Position,%Drafted,FPTS,Salary,,Contest Info,Contest Value,,Prize Rank,Prize Payout",
    '1,e1,"stayonthesidelinez (1/1)",123.4,"PG A Player (p1), SG B Player (p2)",$0.50,,,,,,,,Contest Name,"$500 NBA (Only $0.25 to Enter)",,,',
    '2,,,,,,,A Player (p1),PG,42.5%,33.2,7000,,Slate,Main,,,',
  ].join("\n");
  const parsed = await parseDataset(text,"leaderboard","fanduel");
  assert.equal(parsed.entries.length,1);
  assert.equal(parsed.entries[0].owner_username,"stayonthesidelinez");
  assert.equal(parsed.entries[0].actual_points,123.4);
  assert.equal(parsed.players[0].salary,7000);
  assert.equal(parsed.players[0].actual_points,33.2);
  assert.equal(parsed.contest.entry_fee,0.25);
});

test("DraftKings leaderboard rows do not attach FanDuel owner identity", async () => {
  const text="Rank,EntryId,EntryName,Points,Lineup\n1,dk1,stayonthesidelinez (1/1),99,PG Player (123)";
  const parsed=await parseDataset(text,"leaderboard","draftkings");
  assert.equal(parsed.entries[0].owner_username,null);
});

test("projection imports retain capture and lock timestamps", async () => {
  const parsed=await parseDataset("Name,Projection,ProjectionCapturedAt,SlateLock,Salary\nA Player,20,2026-11-01T12:00:00Z,2026-11-01T17:00:00Z,6500","projection","fanduel");
  assert.equal(parsed.players[0].captured_at,"2026-11-01T12:00:00Z");
  assert.equal(parsed.players[0].lock_at,"2026-11-01T17:00:00Z");
});

test("projection rows without zone-qualified pre-lock timestamps are warned", async () => {
  const parsed=await parseDataset("Name,ID,Projection,ProjectionCapturedAt,SlateLock\nA Player,p1,20,2026-11-01T18:00:00,2026-11-01T17:00:00","projection","fanduel");
  assert.equal(parsed.warnings.length,1);
  assert.match(parsed.warnings[0],/excluded from pregame accuracy analysis/);
});

test("private routes reject unauthenticated requests before accessing storage", async () => {
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
  const response=await handleHistoricalRequest(new Request("https://api.example/api/historical/inventory"),{},json);
  assert.equal(response.status,503);
  const denied=await handleHistoricalRequest(new Request("https://api.example/api/historical/inventory",{headers:{Authorization:"Bearer wrong"}}),{HISTORICAL_VAULT_TOKEN:"right"},json);
  assert.equal(denied.status,401);
});
