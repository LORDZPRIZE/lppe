const day = 86400000;
const week = 7 * day;
const monday = Date.UTC(1970,0,5);
const firstCohort = Date.UTC(2026,10,30);
const evidenceVersion = "nba-history-v1";
const calibrationBounds=[.5,.6,.7,Infinity];
const emptyCalibration=()=>calibrationBounds.map(()=>({samples:0,roleSum:0,marketSum:0,hits:0}));
export const holdoutThresholds = {games:10,samples:30,minimumLift:.005,gameWinShare:2/3};

export function propHoldout(now) {
  const end = monday+Math.floor((now-monday)/week)*week;
  const starts = [end-2*week,end-week];
  const frozen = new Map();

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
      const previous = frozen.get(observation);
      if (previous && (previous.assessedAt<capture.assessedAt ||
          (previous.assessedAt===capture.assessedAt && previous.capturedAt<=capture.capturedAt))) continue;
      frozen.set(observation,{
        key,sport:row.sport,market:row.stat,side:side.toUpperCase(),cohort,eventId:row.eventId,
        capturedAt:capture.capturedAt,assessedAt:capture.assessedAt,probabilities,
        eligible:row.decisions.some(offer=>offer.side===side && offer.tier==="standard" && offer.status==="eligible"),
        hit:Number(row.outcome.result===side)
      });
    }
  }

  function summary() {
    const lanes = new Map();
    for (const sample of frozen.values()) {
      const {key,sport,market,side,cohort,eventId,probabilities,eligible,hit} = sample;
      const lane = lanes.get(key) ?? {sport,market,side,groups:[new Map(),new Map()]};
      const games = lane.groups[cohort];
      const game = games.get(eventId) ?? {samples:0,eligible:0,eligibleHits:0,hits:0,errors:[0,0,0],estimates:[0,0,0],calibration:emptyCalibration()};
      game.samples++;
      game.eligible+=Number(eligible);
      if (eligible) game.eligibleHits+=hit;
      game.hits+=hit;
      probabilities.forEach((probability,index)=>{
        game.errors[index]+=(probability-hit)**2;
        game.estimates[index]+=probability;
      });
      const bin=game.calibration[calibrationBounds.findIndex(upper=>probabilities[2]<upper)];
      bin.samples++;
      bin.roleSum+=probabilities[2];
      bin.marketSum+=probabilities[1];
      bin.hits+=hit;
      games.set(eventId,game);
      lanes.set(key,lane);
    }
    const {games:minGames,samples:minSamples,minimumLift,gameWinShare}=holdoutThresholds;
    const groups = [...lanes.values()].map(({groups,...lane})=>{
      const cohorts = groups.map((games,index)=>{
        const values = [...games.values()];
        const samples = values.reduce((sum,game)=>sum+game.samples,0);
        const metricNames = ["stats","market","role"];
        const brier = Object.fromEntries(metricNames.map((name,i)=>[name,values.length ?
          values.reduce((sum,game)=>sum+game.errors[i]/game.samples,0)/values.length : null]));
        const meanForecast = Object.fromEntries(metricNames.map((name,i)=>[name,samples ?
          values.reduce((sum,game)=>sum+game.estimates[i],0)/samples : null]));
        const observedHitRate = samples ? values.reduce((sum,game)=>sum+game.hits,0)/samples : null;
        // Calibration is side-weighted. Both forecasts use the same rows
        // inside each role-probability band; Brier remains game-weighted.
        const calibration=calibrationBounds.map((upper,index)=>{
          const total=values.reduce((acc,game)=>{
            for (const name of Object.keys(acc)) acc[name]+=game.calibration[index][name];
            return acc;
          },{samples:0,roleSum:0,marketSum:0,hits:0});
          return {lower:index ? calibrationBounds[index-1] : 0,
            upper:Number.isFinite(upper) ? upper : 1,
            games:values.filter(game=>game.calibration[index].samples>0).length,
            samples:total.samples,hits:total.hits,
            meanRole:total.samples ? total.roleSum/total.samples : null,
            meanMarket:total.samples ? total.marketSum/total.samples : null,
            observed:total.samples ? total.hits/total.samples : null};
        });
        const eligible = values.reduce((sum,game)=>sum+game.eligible,0);
        const eligibleHits = values.reduce((sum,game)=>sum+game.eligibleHits,0);
        const eligibleHitRate = eligible ? eligibleHits/eligible : null;
        const statsLift = values.length ? brier.stats-brier.role : null;
        const marketLift = values.length ? brier.market-brier.role : null;
        const wins = values.filter(({errors:[stats,market,role]})=>stats>role && market>role).length;
        const enough = values.length>=minGames && samples>=minSamples;
        const passes = enough && statsLift>=minimumLift && marketLift>=minimumLift && wins/values.length>=gameWinShare;
        return {start:new Date(starts[index]).toISOString(),end:new Date(starts[index]+week).toISOString(),
          games:values.length,samples,eligible,eligibleHits,eligibleHitRate,passed:samples-eligible,brier,meanForecast,observedHitRate,calibration,statsLift,marketLift,wins,enough,passes};
      });
      const status = cohorts.some(x=>!x.enough) ? "collecting" : cohorts.every(x=>x.passes) ? "ready_for_review" : "keep_baseline";
      return {...lane,status,cohorts};
    });
    return {thresholds:holdoutThresholds,groups};
  }

  // A board can contain offers for a future slate. Inspect its capture before the first cohort.
  return {earliestCapture:Math.max(firstCohort,starts[0])-day,record,summary};
}
