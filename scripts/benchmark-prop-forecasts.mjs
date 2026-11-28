import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";

const [file,baseline,challenger] = process.argv.slice(2);
if (!file || !baseline || !challenger || baseline === challenger) {
  throw new Error("Usage: node scripts/benchmark-prop-forecasts.mjs archive.json BASELINE CHALLENGER");
}
const source = await readFile(file,"utf8");
const {forecasts,outcomes} = JSON.parse(source);
if (!Array.isArray(forecasts) || !Array.isArray(outcomes)) throw new Error("Expected forecasts and outcomes.");
const fields = ["sport","eventId","playerId","market","period"];
const categories = ["more","less","push"];
const date = value => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
function identity(row) {
  if (fields.some(field=>typeof row?.[field] !== "string" || !row[field].trim())) throw new Error("Invalid market identity.");
  return JSON.stringify(fields.map(field=>row[field]));
}
const final = new Map();
for (const row of outcomes) {
  const key = identity(row);
  if (final.has(key)) throw new Error("Duplicate settlement.");
  const start = date(row.startAt), settlement = date(row.settledAt);
  if (!(start < settlement && settlement <= Date.now()) ||
      !(row.status === "void" || (row.status === "final" && Number.isFinite(row.value)))) throw new Error("Invalid settlement.");
  final.set(key,{...row,start});
}
const matches = new Map();
for (const row of forecasts) {
  if (row?.model !== baseline && row?.model !== challenger) continue;
  const key = identity(row);
  const settlement = final.get(key);
  const {probabilities,line} = row;
  const captured = date(row.capturedAt), observed = date(row.offerObservedAt);
  if (!Number.isFinite(line) || !Number.isFinite(observed) || !(observed <= captured) ||
      categories.some(category=>!Number.isFinite(probabilities?.[category]) || probabilities[category]<0 || probabilities[category]>1) ||
      Math.abs(categories.reduce((sum,c)=>sum+probabilities[c],0)-1)>1e-8) throw new Error("Invalid forecast.");
  const matchKey = JSON.stringify([key,line,observed]);
  const match = matches.get(matchKey) ?? {settlement,line,market:row.market,sport:row.sport,models:new Map()};
  if (match.models.has(row.model)) throw new Error("Duplicate forecast for one offer observation and model.");
  match.models.set(row.model,{probabilities,captured});
  matches.set(matchKey,match);
}
const grouped = new Map();
for (const {sport,market,settlement,line,models} of matches.values()) {
  const key = JSON.stringify([sport,market]);
  if (!grouped.has(key)) grouped.set(key,{sport,market,paired:0,unpaired:0,void:0,events:new Set(),
    totals:new Map([baseline,challenger].map(model=>[model,{brier:0,logLoss:0}]))});
  const group = grouped.get(key);
  if (settlement?.status === "void") {group.void++;continue;}
  if (!settlement || models.size !== 2 || [...models.values()].some(row=>row.captured >= settlement.start)) {
    group.unpaired++;
    continue;
  }
  const actual = settlement.value > line ? "more" : settlement.value < line ? "less" : "push";
  group.events.add(settlement.eventId);
  group.paired++;
  for (const [model,{probabilities}] of models) {
    const totals = group.totals.get(model);
    totals.brier += categories.reduce((sum,c)=>sum+(probabilities[c]-Number(c === actual))**2,0)/2;
    totals.logLoss -= Math.log(Math.max(1e-12,probabilities[actual]));
  }
}
const groups = [...grouped.values()].map(({events,totals,...group})=>({...group,eventCount:events.size,
  scores:group.paired ? Object.fromEntries([...totals].map(([model,score])=>[model,{
    brier:score.brier/group.paired,logLoss:score.logLoss/group.paired
  }])) : null}));
console.log(JSON.stringify({sha256:createHash("sha256").update(source).digest("hex"),baseline,challenger,groups},null,2));
if (!groups.some(group=>group.paired)) process.exitCode = 1;
