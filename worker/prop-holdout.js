const day = 86400000;
const week = 7 * day;
const monday = Date.UTC(1970,0,5);
const firstCohort = Date.UTC(2026,10,30);
const evidenceVersion = "nba-history-v1";
export const holdoutThresholds = {games:10,samples:30,minimumLift:.005,gameWinShare:2/3};

export function propHoldout(now) {
  const end = monday+Math.floor((now-monday)/week)*week;
  const starts = [end-2*week,end-week];
  const lanes = new Map();
  const seen = new Set();

  function record(capture,row) {
    if (capture.version!==evidenceVersion || !row.outcome || !row.eventId || !row.playerId ||
        !(capture.capturedAt<=capture.assessedAt && capture.assessedAt<row.start) ||
        row.start<Math.max(firstCohort,starts[0]) || row.start>=end ||
        row.line%1!==.5 || !["more","less"].includes(row.outcome.result)) return;
    const models = row.forecasts;
    if (!models?.stats || !models.market || !models.roleChallenger) return;
    const cohort = Number(row.start>=starts[1]);
    for (const side of ["more","less"]) {
      if (!row.decisions.some(offer=>offer.side===side && offer.tier==="standard")) continue;
      const probabilities = [models.stats[side],models.market[side],models.roleChallenger[side]];
      if (probabilities.some(p=>!Number.isFinite(p) || p<0 || p>1)) continue;
      const key = JSON.stringify([row.sport,row.stat,side]);
      const observation = JSON.stringify([key,row.eventId,row.playerId,row.line]);
      if (seen.has(observation)) continue;
      seen.add(observation);
      const lane = lanes.get(key) ?? {sport:row.sport,market:row.stat,side:side.toUpperCase(),groups:[new Map(),new Map()]};
      const games = lane.groups[cohort];
      const game = games.get(row.eventId) ?? {samples:0,statsLift:0,marketLift:0};
      const hit = Number(row.outcome.result===side);
      const [stats,market,challenger] = probabilities.map(p=>(p-hit)**2);
      game.samples++;
      game.statsLift+=stats-challenger;
      game.marketLift+=market-challenger;
      games.set(row.eventId,game);
      lanes.set(key,lane);
    }
  }

  function summary() {
    const {games:minGames,samples:minSamples,minimumLift,gameWinShare}=holdoutThresholds;
    const groups = [...lanes.values()].map(({groups,...lane})=>{
      const cohorts = groups.map((games,index)=>{
        const values = [...games.values()];
        const samples = values.reduce((sum,game)=>sum+game.samples,0);
        const average = key=>values.length ? values.reduce((sum,game)=>sum+game[key]/game.samples,0)/values.length : null;
        const statsLift = average("statsLift"), marketLift = average("marketLift");
        const wins = values.filter(game=>game.statsLift>0 && game.marketLift>0).length;
        const enough = values.length>=minGames && samples>=minSamples;
        const passes = enough && statsLift>=minimumLift && marketLift>=minimumLift && wins/values.length>=gameWinShare;
        return {start:new Date(starts[index]).toISOString(),end:new Date(starts[index]+week).toISOString(),
          games:values.length,samples,statsLift,marketLift,wins,enough,passes};
      });
      const status = cohorts.some(x=>!x.enough) ? "collecting" : cohorts.every(x=>x.passes) ? "ready_for_review" : "keep_baseline";
      return {...lane,status,cohorts};
    });
    return {thresholds:holdoutThresholds,groups};
  }

  // A board can contain offers for a future slate. Inspect its capture before the first cohort.
  return {earliestCapture:Math.max(firstCohort,starts[0])-day,record,summary};
}
