import {readFile} from "node:fs/promises";
import {benchmarkSummary,gradeContest} from "../worker/dfs-benchmark.js";

if (process.argv.length !== 3) throw Error("Usage: node scripts/benchmark-dfs-optimizers.mjs feed.json");
const {sport,contests} = JSON.parse(await readFile(process.argv[2],"utf8"));
if (typeof sport !== "string" || !Array.isArray(contests)) throw Error("Expected {sport, contests}.");
const ids = new Set();
const reports = [];
const rejected = [];
for (const contest of contests) {
  const id = contest?.id;
  if (ids.has(id)) throw Error("Duplicate contest ID: " + id);
  ids.add(id);
  const report = contest && await gradeContest(contest,sport);
  if (report) reports.push(report);
  else rejected.push(id ?? null);
}
console.log(JSON.stringify({sport,rejected,summary:benchmarkSummary(reports),reports},null,2));
