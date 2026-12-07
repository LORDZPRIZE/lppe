# lppe
Lord's PrizePicks Prop Engine

## Historical FanDuel NFL benchmark

Run `node scripts/benchmark-nfl.mjs path/to/manifest.json` with Node.js 22.7 or newer. The benchmark uses the existing NFL roster and salary rules to build the same number of lineups for each strategy on each slate. It reports actual fantasy points by lineup, mean and best score, and optional contest cutoff hits. A search that reaches its limit is flagged. Strategies that cannot build the requested number are marked as skipped.

```json
{
  "count": 5,
  "slates": [
    {
      "name": "Historical NFL Main slate",
      "salary": "salary.csv",
      "projections": "pregame-projections.csv",
      "actuals": "actuals.csv",
      "cashScore": 130,
      "topOnePercentScore": 175
    }
  ]
}
```

Paths are relative to the manifest. Use archived pre-kickoff salary, injury status, and projections for the exact FanDuel slate. The projections file is optional if the salary file already has those estimates. High Ceiling requires a numeric `Ceiling` column. The actuals file needs `ID,Actual FPTS` using the same player IDs, including defenses and zero-point players. Missing actuals for selected players stop the run.

Cutoffs are optional. Replace the sample numbers with actual contest scores. Hits include ties at the cutoff and do not measure exact payout or ROI. The diversified strategy combines a two-player minimum difference with a QB plus one teammate at WR or TE. Hold out later slates from any tuning before comparing strategies.

For a live NFL slate, a successful LPPE build made before lock automatically saves the exact player pool, projection sources and update times, build settings, and generated lineup IDs on that device. In **FanDuel → Review**, select **Download NFL pre-lock snapshots**. LPPE keeps the latest snapshot for each of up to 12 slates. The export is local to that browser until downloaded.

To benchmark that saved slate, use the snapshot export in place of salary and projection CSVs and provide its exact `slateId`, `lockAt`, and an `actuals` file:

```json
{
  "count": 5,
  "slates": [
    {
      "name": "NFL Main",
      "snapshot": "lppe-nfl-prelock-snapshots.json",
      "slateId": "137393",
      "lockAt": "2026-12-06T18:00:00Z",
      "actuals": "actuals.csv"
    }
  ]
}
```

The benchmark checks that the snapshot belongs to that slate and predates lock. Its report includes the actual score of **Saved LPPE build** alongside portfolios rebuilt from the archived projections. The actuals CSV needs `ID,Actual FPTS`, including defenses and players with zero points.

### Contest simulation inputs

To simulate a benchmark slate against an opponent field, add both `"scenarios": "scenarios.csv"` and `"field": "field.csv"` to that slate in the manifest.

- **Scenarios** use `Scenario,ID,FPTS`. Each scenario is a full set of joint player outcomes for the same slate. Players from the same game must share the same scenario when their scores come from a correlated game model. Supply a numeric score, including explicit zeroes, for every candidate and opponent player in each scenario.
- **Field** uses `QB,RB1,RB2,WR1,WR2,WR3,TE,FLEX,DEF` and the salary CSV's player IDs. Each row is one opponent entry. Retain repeated rosters so the benchmark counts duplicate entries.
- The benchmark reports observed duplicate rosters in the supplied field and average win and top-1% shares across scenarios. Tied entries share the places available to them. Top-1% places are rounded down, with a minimum of one, and include one candidate against the supplied field at a time.
- The simulation strategy ranks the union of candidates from the baseline strategies by top-3% share, top-1% share, win share, and then fewer field duplicates. It selects the same number of lineups and evaluates their actual scores alongside the baseline results. Use pre-kickoff simulations and a pre-kickoff modeled field for comparisons you intend to reproduce live.

## Historical FanDuel NBA forecast benchmark

Run `node scripts/benchmark-nba.mjs path/to/manifest.json` with Node.js 22.7 or newer. The benchmark compares the baseline estimates in a salary CSV with a projections CSV over the same matched, eligible players. It reports mean absolute error, root mean square error, and bias (projection minus actual). It also optimizes the top lineup under each set of inputs and scores both against actual fantasy points.

```json
{
  "slates": [
    {
      "name": "NBA Main slate",
      "date": "2026-11-22",
      "lockAt": "2026-11-22T23:00:00Z",
      "salaryCapturedAt": "2026-11-22T22:45:00Z",
      "projectionsCapturedAt": "2026-11-22T22:45:00Z",
      "salary": "salary.csv",
      "projections": "projections.csv",
      "actuals": "actuals.csv"
    }
  ]
}
```

Paths are relative to the manifest. Use slates with the current NBA Classic roster format and archive the salary pool, injury statuses, baseline estimates, and forecasts before lock for each contest. Both capture timestamps and lock time need a time zone. The actuals CSV needs `ID,Actual FPTS`, including explicit zeros for eligible players who did not play. Missing actuals for either top lineup stop the run. Use multiple unseen slates and review coverage when interpreting the accuracy and lineup results.

## NBA prop probability benchmark

Run `node scripts/benchmark-nba-props.mjs RESULTS_DIRECTORY HOLDOUT_YYYYMMDD`. Save complete final response bodies from `/api/nba/model?results=YYYYMMDD` as `YYYYMMDD.json` in the directory. Include at least a week of games before the holdout. The benchmark runs the dashboard's original hit-rate estimate and its revised estimate against the same outcomes. It compares the dashboard with a minutes-adjusted challenger in a chronological holdout. It reports point forecast error, Brier score, log loss, and calibration bins for synthetic integer and half-point lines. Several test lines share the same game result. Use archived PrizePicks lines and exact payouts to evaluate actual entry performance.

## Top-3% FanDuel tournament research

In **FanDuel → Tournament simulation**, choose **At least one top-3% lineup (experimental)** for NBA or NFL. The target is one lineup at competition rank floor(3% × total entries) or better. Fields below 34 scored entries have zero qualifying places. The optimizer uses the modeled opponent field to select portfolios that cover different scoring scenarios. The lineup's modeled share splits cutoff places across tied entries, while coverage counts any tied best finish that reaches the cutoff. NBA uses the entered field size and NFL uses a fixed-size simulated opponent sample. Both are experimental and seeded. The prior targets are still available.

For an NBA paper benchmark, save the completed pre-lock top-3% build from the live slate, then export **Build history**. After settlement, use the complete FanDuel leaderboard with its contest name, slate, lock time, and seats-filled metadata. The replay inserts all hypothetical lineups alongside the actual field. It counts both strategies only when they have equal completed portfolio sizes, use the same pre-lock timestamp, and score every lineup by matching exact FanDuel IDs.

Run the offline NBA comparison with:

    node scripts/benchmark-nba-contests.mjs path/to/manifest.json

Use this manifest format. Paths are relative to the manifest.

    {
      "holdoutFrom": "2026-11-22T00:00:00Z",
      "slates": [
        {"leaderboard": "leaderboard.csv", "archive": "nba-build-history.json"}
      ]
    }

For the NFL benchmark, add a verified numeric **topThreePercentScore** from the finalized contest. A cutoff hit includes ties. For a paired holdout also set **holdout** to true, provide a unique **contestId**, and provide **lockAt** and **salaryCapturedAt** with time zones. If you also supply **projections**, **scenarios**, or **field**, provide the corresponding **projectionsCapturedAt**, **scenariosCapturedAt**, or **fieldCapturedAt**. Archive the modeled inputs before lock. The report records input hashes, counts unpaired slates, and gives per-strategy 95% Wilson intervals across paired slates. Use an unseen period and choose one contest per slate before reviewing outcomes.

Optional NFL manifest field **simulationSeeds** accepts up to eight distinct nonzero unsigned 32-bit integers. It compares the built portfolios on fresh modeled fields with shared scoring scenarios under each seed. The output is a simulation sensitivity check.

## College football Classic tournaments

Choose **College football**, load the matching FanDuel Classic salary slate, then select **Tournament simulation**. The default CFB tournament target is **every lineup in the top 10**. Use up to 10 lineups. The model ranks the portfolio together against a sampled opponent field. It reports how often all entries reach the top 10, at least one ties for first, and both occur. Top-1% and top-3% tournament targets are also available. Projection-only is the default optimization mode when switching to CFB.

For manual uploads, use the exact contest player list and include a **Game** or **Opponent** for every eligible player. The optimizer uses verified matchups for correlated outcomes. An optional custom projection file can override FanDuel FPPG using matching player IDs, or unique names plus teams.

For a historical CFB holdout, run **node scripts/benchmark-nfl.mjs path/to/manifest.json** with **sport** set to **CFB** and **count** from one to ten. For each held-out slate supply **salary**, **salaryCapturedAt**, **lockAt**, **contestId**, **slateLabel**, **leaderboard**, and **holdout** set to true. Match player IDs between the pre-lock CSV and finalized contest. Actual player scores can come from the leaderboard or a separate **actuals** file. The benchmark compares equal-sized portfolios and inserts every hypothetical lineup into the actual scoring field. Track first-place ties, all-top-10 finishes, and both outcomes on the same slate.

For **First place + every lineup in the top 10**, choose that experimental CFB target explicitly. A tie for the highest score counts if every lineup also reaches competition rank 10 or better in the same contest. Before lock, a completed live CFB tournament build automatically saves the exact player inputs, availability exclusions, settings, and the same-sized projection-only baseline on this device. Use **Download CFB contest snapshots** in Review.

To grade a saved build against finalized standings, use the same benchmark manifest with **target** set to **firstAndTop10**, the exact build **count**, and **archive** pointing to the downloaded JSON in place of **salary** and **salaryCapturedAt**. Keep the same **lockAt**, **slateLabel**, **leaderboard**, **contestId**, and **holdout** fields. Replay scores the saved lineups directly.

## Export checked FanDuel entries

On the FanDuel optimizer, build NBA, NFL, MLB, or college football Classic lineups and check the lineups to use. Open FanDuel **Upcoming → CSV Edit** and download the entries template for the same slate. Load it in LPPE, choose the contest, and click **Download CSV & open FanDuel**. Each checked lineup fills one entry. Empty entries are filled first, and LPPE shows how many existing lineups the export will replace. The export includes only the chosen contest rows that were filled. On FanDuel, use **CSV Edit** to upload the downloaded **UPLOAD-TO-FANDUEL** file and review the changes. The template is processed in the browser.

## Automated FanDuel optimizer benchmark

In FanDuel, open **Review → Optimizer benchmark status**. The Worker checks one sport every 15 minutes, so each of NBA, NFL, MLB and CFB is checked hourly when the benchmark is configured. The public `/api/dfs/benchmark` endpoint returns the latest batch summaries. Per-contest graded reports remain in the archive. The summaries record best-score wins, losses and ties, first-place ties, top-1%, all-top-10, their joint first-and-top-10 outcome, and optional paired projection MAE. Confidence intervals are suppressed for batches with repeated slates.

Bind a private Cloudflare KV namespace as `DFS_ARCHIVE` and set `DFS_BENCHMARK_URL` to an authorized HTTPS feed. If required, set the bearer token as a Worker secret `DFS_PROVIDER_TOKEN`. Preview storage must be separate from production. The Worker requests `?sport=NBA`, `NFL`, `MLB`, or `NCAAF`. A response is `{sport, contests}`, with at most 20 distinct contests in a batch. The feed should deliver newly finalized contests and updated evidence. Unchanged inputs skip the per-contest write. Scoring never uses an incomplete field.

Each contest requires:

- `id` and `slateId` as numeric strings, `site: "fanduel"`, `format: "classic"`, `final: true`, and `complete: true`.
- `inputCutoffAt`, `lockAt`, and `settledAt` as ISO timestamps with time zones, `seatsFilled`, and the per-user `entryLimit`.
- `entries` with a unique string `id`, official competition `rank`, and settled numeric `score` for each scored entry. The observed field is retained and each tested portfolio is inserted separately.
- The shared pre-lock `salaryPool` with FanDuel slate-prefixed `id`, `salary`, canonical `team`, and normalized eligible `positions`, and settled `playerScores` with exact `id` and numeric `score`, including zeros.
- `portfolios` with `engine` (`lppe`, `sabersim`, `stokastic`, `lineuphq`, `fantasycruncher`, or `etr-solver`), `version`, shared `inputCutoffAt`, pre-lock `capturedAt`, and `lineups` as arrays of FanDuel player IDs in official roster order. Optionally include pre-lock `projections` as `[{id,points}]`. Collect every engine's export from inputs available at the declared cutoff and archive it before lock. A date in a feed is an assertion from the authorized collector.

Use `node scripts/benchmark-dfs-optimizers.mjs feed.json` on the same normalized authorized data for a larger historical aggregate. Supply one sport per file. Record which contests were sampled before examining outcomes. Keep the originals and metadata for reproducibility. Real entries, paper replays, and simulated outcomes are distinct measures.

## Compare archived prop forecasts across sports

Run `node scripts/benchmark-prop-forecasts.mjs archive.json BASELINE CHALLENGER` for an out-of-sample cohort of observed offers. Supply one JSON object with `forecasts` and `outcomes` arrays. Both use `sport`, `eventId`, `playerId`, `market`, and `period` as canonical strings. Each forecast also includes `model`, `line`, `offerObservedAt`, `capturedAt`, and `probabilities: {more,less,push}` summing to one. Each outcome has `startAt`, `settledAt`, `status: "final"` and numeric `value`, or `status: "void"`. Use zone-qualified timestamps. Keep both forecasts for the same observed offer before game start.

The report covers paired Brier score and log loss by sport and market. Exact ties are scored separately from wins. Void, late, unmatched and missing outcomes do not enter the paired scores. Check sample and event counts before interpreting the results. Multiple offers may share a player-game outcome.

## Automatic PrizePicks evidence

Open **Board → Raw lines and results scorecard → Automatic Prop Scorecard**. The scheduled Cloudflare Worker records each available snapshot's received NBA offers, including passed sides, and preserves the original provider observation time. The archive can retain pregame exact-line sportsbook snapshots, team and starter evidence, availability, recent player history, and the stats and role-challenger forecasts. The existing capped sportsbook reader shares a 15-minute snapshot between the dashboard and scheduled job.

Boards carry short-lived eligibility decisions tied to the exact offer ID, line, observation, tier and side. Automatic suggestions require a standard half-point line, an unambiguous game and player, fresh same-game availability confirmation (or a verified, freshly captured starter), a stable role and agreement with fresh two-book consensus. The displayed evidence expires with the earliest source or game deadline. Passed lines can still be researched.

Once an hour, the Worker checks complete NBA box scores against recent private archive entries. It leaves missing or ambiguous results ungraded and records exact ties. The scorecard shows first captured observations per offer, line, tier and side over 14 days, while storage retains every captured snapshot for 90 days. Scorecards report eligibility, paper win/loss/tie results, calibration bins, and paired forecast errors. PrizePicks-specific settlements and payoffs require separate official records. The NBA role model is evaluated without changing published estimates. Continue collecting real offers and validate new markets on unseen games before enabling their automatic suggestions.

## PrizePicks exact-line consensus

Run from the LPPE checkout with Node 22:

```bash
node scripts/prop-consensus.mjs
node scripts/prop-consensus.mjs --quotes ./book-feed-one.json --quotes ./book-feed-two.json
```

The default command reads the current LPPE board, the availability report and
the read-only sportsbook cache. It never fetches the paid odds endpoint.
Supply up to 100 distinct local JSON files or HTTPS JSON feeds using repeatable
`--quotes` arguments. Supplying explicit feeds replaces the default odds cache.
Use a quote array or an object with a `lines` array. Each quote requires
`player`, `market`, numeric `line`, `homeTeam`, `awayTeam`, `eventStart`,
`updatedAt`, `eventId`, `period` (`full game`), canonical `bookmakerKey` (or `bookmaker`), `side` (`MORE` or `LESS`),
and numeric `americanOdds`. Use compatible source adapters to normalize other
feed formats before importing them.

The report counts input sources separately from bookmakers. It rejects stale
quotes, started or mismatched games, alternate thresholds and incomplete price
pairs. Both sides must come from one source-market snapshot (supply a common `snapshotId` if the source uses one). Mirrored books count once. A research estimate uses the median of at least two bookmakers' paired
probabilities after removing their margins. The report requires a current
standard PrizePicks offer at the same line and side. It builds two- and three-pick
research lineups from distinct games only when each player has a fresh, explicit
availability confirmation for that game. An empty injury list never verifies a player. Estimates are single-leg market estimates.
The command makes no entries and reports an empty lineup list when evidence is
insufficient.
