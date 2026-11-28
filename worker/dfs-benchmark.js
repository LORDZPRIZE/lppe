import {finalizedField, percentilePlaces, wilsonInterval} from "../fanduel-contest-metrics.js";
import {profiles} from "../fanduel-optimizer.js";

export const rivals = ["sabersim", "stokastic", "lineuphq", "fantasycruncher", "etr-solver"];
const timestamp = value => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;

// Each portfolio is inserted independently into the same complete observed field.
export async function gradeContest(contest, sport, now = Date.now()) {
  const {id, lockAt, settledAt, slateId, seatsFilled, entries, playerScores, portfolios, entryLimit, salaryPool, inputCutoffAt} = contest;
  const profile = profiles[sport === "NCAAF" ? "CFB" : sport];
  const lock = timestamp(lockAt), settled = timestamp(settledAt), cutoff = timestamp(inputCutoffAt);
  if (!profile || !/^\d+$/.test(id ?? "") || !/^\d+$/.test(slateId ?? "") ||
      !Number.isInteger(seatsFilled) || !Number.isInteger(entryLimit) || entryLimit < 1 || entryLimit > 150 ||
      contest.final !== true || contest.complete !== true || contest.site !== "fanduel" || contest.format !== "classic" ||
      !(cutoff < lock && lock < settled && settled <= now) || !Array.isArray(entries) || entries.length !== seatsFilled ||
      !Array.isArray(playerScores) || !Array.isArray(portfolios) || !Array.isArray(salaryPool)) return null;
  if (entries.some(row => typeof row?.id !== "string" || !row.id.trim() ||
      !Number.isInteger(row.rank) || !Number.isFinite(row.score))) return null;
  const field = finalizedField([
    {contestinfo:"Seats Filled", contestvalue:String(seatsFilled)},
    ...entries.map(({id,rank,score}) => ({entryid:id.trim(),rank,points:score}))
  ]);
  if (!field) return null;
  const actuals = new Map();
  const validId = id => typeof id === "string" && /^\d+-\d+$/.test(id) && id.startsWith(slateId + "-");
  for (const row of playerScores) {
    if (!validId(row?.id) || actuals.has(row.id) || !Number.isFinite(row.score)) return null;
    actuals.set(row.id,row.score);
  }

  const players = new Map();
  for (const player of salaryPool) {
    if (!validId(player?.id) || players.has(player.id) || !Number.isInteger(player.salary) || player.salary < 1 ||
        typeof player.team !== "string" || !player.team.trim() || !Array.isArray(player.positions) ||
        !player.positions.length || player.positions.some(position => typeof position !== "string")) return null;
    players.set(player.id,player);
  }
  const validLineup = ids => {
    if (!Array.isArray(ids) || ids.length !== profile.roster.length || new Set(ids).size !== ids.length) return false;
    let salary = 0;
    const teams = new Map(), hitters = new Map();
    for (const [slot,id] of ids.entries()) {
      const player = players.get(id);
      if (!player || !actuals.has(id) || !profile.roster[slot][1].some(position => player.positions.includes(position))) return false;
      salary += player.salary;
      teams.set(player.team,(teams.get(player.team) ?? 0)+1);
      if (slot !== 0) hitters.set(player.team,(hitters.get(player.team) ?? 0)+1);
    }
    return salary <= profile.salaryCap && teams.size >= 3 &&
      [...teams.values()].every(count => count <= profile.maxTeam) &&
      (!profile.maxHitters || [...hitters.values()].every(count => count <= profile.maxHitters));
  };

  const cents = value => Math.round(value * 100);
  const fieldScores = field.map(row => cents(row.points));
  const countAbove = score => {
    let lo = 0, hi = fieldScores.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (fieldScores[mid] > score) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const scorePortfolio = engine => {
    const matching = portfolios.filter(row => row?.engine === engine);
    if (matching.length !== 1) return null;
    const {capturedAt, version, lineups, projections} = matching[0];
    if (!(cutoff <= timestamp(capturedAt) && timestamp(capturedAt) < lock) ||
        timestamp(matching[0].inputCutoffAt) !== cutoff ||
        typeof version !== "string" || !version.trim() || !Array.isArray(lineups) ||
        !lineups.length || lineups.length > entryLimit) return null;
    if (!lineups.every(validLineup)) return null;
    const scores = lineups.map(ids => cents(ids.reduce((sum,id) => sum + actuals.get(id),0)));
    const ranks = scores.map(score => 1 + countAbove(score) + scores.filter(other => other > score).length);
    const bestRank = Math.min(...ranks), worstRank = Math.max(...ranks);
    const bestScore = Math.max(...scores) / 100;
    const top1 = bestRank <= percentilePlaces(field.length + ranks.length,1);
    const forecasts = new Map();
    if (Array.isArray(projections)) {
      for (const row of projections) {
        if (forecasts.has(row?.id) || !players.has(row?.id) || !Number.isFinite(row.points)) {
          forecasts.clear();
          break;
        }
        forecasts.set(row.id,row.points);
      }
    }
    return {forecasts, result:{capturedAt,version,count:ranks.length,scores:scores.map(n=>n/100),ranks,bestRank,worstRank,bestScore,
      first:bestRank === 1,top1,allTop10:worstRank <= 10,firstAndAllTop10:bestRank === 1 && worstRank <= 10}};
  };

  const local = scorePortfolio("lppe");
  const lppe = local?.result ?? null;
  const pairs = {};
  const missing = {};
  for (const engine of rivals) {
    const challenger = scorePortfolio(engine);
    const rival = challenger?.result;
    if (!lppe || !rival || lppe.count !== rival.count) {
      missing[engine] = !lppe ? "missing_lppe" : !rival ? "missing_or_invalid_rival" : "unpaired_entry_count";
      continue;
    }
    const matched = [...local.forecasts.keys()].filter(id=>challenger.forecasts.has(id) && actuals.has(id));
    const absoluteError = forecasts => matched.reduce((sum,id)=>sum+Math.abs(forecasts.get(id)-actuals.get(id)),0);
    pairs[engine] = {...rival,projection:matched.length ? {players:matched.length,
      lppeAbsoluteError:absoluteError(local.forecasts),rivalAbsoluteError:absoluteError(challenger.forecasts)} : null};
  }
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(contest)));
  return {id,sport,slateId,lockAt,inputCutoffAt,settledAt,entryLimit,fieldSize:field.length,
    firstPlacePoints:fieldScores[0]/100,lppe,pairs,missing,
    inputSha256:Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("")};
}

export function benchmarkSummary(contests) {
  return Object.fromEntries(rivals.map(engine => {
    const pairs = contests.filter(contest => contest.pairs[engine]);
    const wins = pairs.filter(c => c.lppe.bestScore > c.pairs[engine].bestScore).length;
    const losses = pairs.filter(c => c.lppe.bestScore < c.pairs[engine].bestScore).length;
    const metrics = ["first","top1","allTop10","firstAndAllTop10"].map(key => [key,{
      lppe:pairs.filter(c=>c.lppe[key]).length, rival:pairs.filter(c=>c.pairs[engine][key]).length
    }]);
    const forecasts = pairs.map(contest=>contest.pairs[engine].projection).filter(Boolean);
    const players = forecasts.reduce((sum,c)=>sum+c.players,0);
    const projection = players ? {pairedContests:forecasts.length,playerObservations:players,
      lppeMAE:forecasts.reduce((sum,c)=>sum+c.lppeAbsoluteError,0)/players,
      rivalMAE:forecasts.reduce((sum,c)=>sum+c.rivalAbsoluteError,0)/players} : null;
    return [engine,{projection,paired:pairs.length,unpaired:contests.length-pairs.length,wins,losses,
      ties:pairs.length-wins-losses,winRate95:new Set(pairs.map(c=>c.slateId)).size === pairs.length ? wilsonInterval(wins,pairs.length) : null,...Object.fromEntries(metrics)}];
  }));
}
