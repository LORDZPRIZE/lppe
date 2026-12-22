# LPPE master checklist

Updated 2026-12-22. Restored all original item numbers and wording from the owner's [immutable 94-item source](https://github.com/LORDZPRIZE/lppe/blob/0ca06ffd546dab667612958a8cd29a25e47a278a/LPPE_MASTER_CHECKLIST.md). The 135-item reliability tracker remains separate. Original unchecked statuses are baseline audit pending, not assertions that implementation is absent. **6/94 certified in this restored audit**; other prior accomplishment claims require evidence review. Green requires implementation, tests and production behavior. No additional paid sports API credits initiated.

Phase order: prop reliability; multi-sport collection; verified outcomes; historical database; model validation; DFS availability; DFS tournament modeling; commercial release.

Checkpoint: release [PR #322](https://github.com/LORDZPRIZE/lppe/pull/322), main/tag `9ccf854d96faefddd0c76f9abdcbf040924dc5ac`, Worker revision `1110177f-62aa-4067-b106-496f615b972a`. [Optimizer CI](https://github.com/LORDZPRIZE/lppe/actions/runs/50977506700), [readiness](https://github.com/LORDZPRIZE/lppe/actions/runs/50977506685), [offline regression](https://github.com/LORDZPRIZE/lppe/actions/runs/50977506682), [Worker deployment](https://github.com/LORDZPRIZE/lppe/actions/runs/50977506772) passed. Cache-only production observations 06:33 PT: 858 Standard sides, 500 exact priced, 401 two-book, 176 with at least four games of history, zero participation confirmed, zero verified. Archive 670/1115 settled, 445 pending, 3 overdue. Previous 661/877 and 216 pending were aggregate only; +238 due and +9 settled are net differences, not an original-cohort reconciliation. No model promoted. Current-code follow-up repairs (missing cached lineup with fresh exact positive report; empty newer history shadowing valid exact cache) failed on base and passed 63/63 tested locally. Rollback target `9ccf854d96faefddd0c76f9abdcbf040924dc5ac`; PR #323 merged and all required CI passed; Worker deployment 51084886069 completed and /health tag matches `49bb0bb19551c96ff203b5b3551599c95c71b36a`. Real post-refresh coverage still unverified.

| ID | Objective | Status | Implementation / files / PR | Tests | Deployment | Blocker | Updated |
|---|---|---|---|---|---|---|---|
| 1 | Automatically retrieve available PrizePicks prop lines | 🟡 | Scheduled cache captured fresh sides; PR #322, live 06:33 PT | Existing release CI passed | Live board current; incomplete sport coverage | Verify every available league | 2026-12-22 |
| 2 | Expand projection coverage to all supported sports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 3 | Integrate additional authorized research and projection sources | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 4 | Compare sportsbook lines against PrizePicks lines | 🟢 | Exact independent book pairs, canonical-source deduplication (worker/sport-checks.js, worker/sport-views.js) | 61/61 targeted baseline tests; release CI passed | 401 two-book Standard sides at 06:33 PT; exact over/under quote pairs in live cache | None for exact-line comparison; broader coverage is #2/#24 | 2026-12-22 |
| 5 | Calculate individual MORE and LESS probabilities | 🟢 | Side-specific consensus in worker/sport-checks.js; published market probabilities | 61/61 targeted baseline tests; release CI passed | Public exact-ID sample includes 89 MORE and 88 LESS sides, with exact quoted probabilities | Unpriced lines remain unestimated; market probabilities are not guaranteed outcomes | 2026-12-22 |
| 6 | Calculate no-vig probabilities and expected value | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 7 | Automatically screen injured and inactive players | 🟡 | PR #323 retained fresh exact positive report repair; PR #324 exact cohort diagnostic; consistent official NBA duplicate confirmations repaired (#326); newer explicit game-specific clearance can resolve carried holds (#327); allow already-reserved upcoming NBA roster opportunity even if history is short (#328) | #328: 551/551 offline and required CI passed | #328 Worker deployment and exact /health tag verified; scheduled post-release evidence pending | Require genuinely current game-specific positive evidence | 2026-12-22 |
| 8 | Display ranked research candidates daily when sufficient evidence exists | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 9 | Explain why each candidate qualifies or fails | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 10 | Prevent stale or unverified projections from appearing current | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 11 | NBA | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 12 | NFL | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 13 | MLB | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 14 | NHL | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 15 | College football | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 16 | College basketball | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 17 | WNBA | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 18 | Soccer | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 19 | Tennis | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 20 | Golf | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 21 | MMA and UFC | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 22 | NASCAR and motorsports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 23 | Esports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 24 | All other sports currently offered by PrizePicks | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 25 | Last 5, 10, 15 and 20 game performance | 🟡 | PR #323 prevents empty history shadowing valid exact cache; PR #324 comparison diagnostics; numeric/string canonical cache collision repaired (#326); exact non-NBA history reusable by both directions (#327); overlap-validated NBA rolling samples and explicit 5/10/15/20-game diagnostic (#328); expose validated longer existing source samples without widening model | #328: 551/551 offline and required CI passed; follow-up: 559/559 offline | #328 Worker deployment and exact /health tag verified; scheduled post-release evidence pending | Broader usable sample, all requested windows and real repeat comparisons pending | 2026-12-22 |
| 26 | Season and career averages | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 27 | Opponent-specific performance | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 28 | Home and away splits | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 29 | Rest days and back-to-back games | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 30 | Projected playing time and usage rates | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 31 | Defensive matchup analysis | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 32 | Pace and game environment adjustments | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 33 | Weather and venue effects | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 34 | Starting lineup and rotation changes | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 35 | Line movement tracking | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 36 | Monte Carlo probability simulations | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 37 | Regression and statistical outlier detection | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 38 | Projection source accuracy weighting | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 39 | Historically calibrated confidence scores | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 40 | Automatically import pregame projections | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 41 | Save timestamped pregame projections | 🟢 | Immutable timestamped D1 first-observation capture (worker/paper-history-d1.js) | Actual SQLite capture, dedupe and post-lock rejection tests passed; release CI passed | Live report last capture 2026-12-22 06:30:24 PT; D1 configured | None for timestamped capture; coverage is separate | 2026-12-22 |
| 42 | Automatically collect final player statistics | 🟡 | PR #322 all-sport cached replay; PR #324 read-only checkpoint | 542/542 full offline; actual SQLite grade-revision regression; all required CI passed | 678/1115 due settled; 437 pending, 433 without saved final, 4 missing player | No assumptions from absent stats; use scheduled source data | 2026-12-22 |
| 43 | Match predictions against actual outcomes | 🟡 | PR #324 exact immutable-key and timestamped grade-revision reconciliation | 542/542 full offline; actual SQLite checkpoint regression; all required CI passed | Live report: 8/445 resolved; 437 remain, 0 newly due and 0 reopened. Original NHL 101/101 prior verified | Original 216 ID list/as-of timestamp unavailable; do not infer exact resolution | 2026-12-22 |
| 44 | Import and analyze historical FanDuel contest CSVs | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 45 | Build a permanent historical PrizePicks results database | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 46 | Prevent duplicate records and incorrect player matching | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 47 | Automatically synchronize Cloudflare databases | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 48 | Track reliability of individual data sources | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 49 | Maximize existing data without additional paid API credits | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 50 | Eliminate injured and inactive players | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 51 | Improve slate-specific player projections | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 52 | Repair automatic slate detection and loading | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 53 | Improve FanDuel player ID matching | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 54 | Optimize salary-cap utilization | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 55 | Improve player exposure controls | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 56 | Improve lineup diversification | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 57 | Analyze projected player ownership | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 58 | Improve team stacking and player correlations | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 59 | Model tournament scoring distributions | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 60 | Analyze winning historical lineups | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 61 | Track lineup performance and ROI | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 62 | Improve late-swap functionality | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 63 | Validate roster formatting before CSV export | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 64 | Expand DraftKings compatibility | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 65 | Verify historical prediction accuracy | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 66 | Measure accuracy separately for every sport | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 67 | Measure accuracy separately for every prop category | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 68 | Compare predicted probabilities against actual outcomes | 🟢 | Paper forecast outcome comparison (worker/paper-test.js) | Paper scoring and prior-grade isolation tests passed; release CI passed | Standard forward primary: 54 settled, expected 53.74%, observed 46.30% | Comparison verified; predictive improvement not established | 2026-12-22 |
| 69 | Calculate Brier scores and probability calibration | 🟢 | Brier, log loss and calibration bins (worker/paper-test.js) | Paper scoring regressions passed; release CI passed | Standard forward primary Brier 0.254183, log loss 0.701526; calibration bins reported | Metric calculation verified; no calibrated-model superiority claim | 2026-12-22 |
| 70 | Perform out-of-sample historical backtesting | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 71 | Prevent future information from contaminating historical tests | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 72 | Identify systematic projection errors | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 73 | Recalibrate underperforming statistical models | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 74 | Compare LPPE against independent projection benchmarks | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 75 | Automatically refresh available research data | 🟢 | Existing Pacific scheduled collection and cache publication (worker/lppe-api.js, worker/free-board.js) | Schedule and quota regressions, 542/542 offline, release CI passed | Cache-only board checkedAt 06:30:18→06:45:16 PT; served 06:46:03, latest 06:45:21 | Scheduled refresh mechanism verified; all-sport/provider coverage remains #2/#24 | 2026-12-22 |
| 76 | Monitor GitHub for failed tests | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 77 | Monitor Cloudflare deployment failures | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 78 | Automatically detect stale or unavailable data sources | 🟡 | Cache-only source health categories (worker/data-health.js) | Cache-only stale/missing/failed regression tests; full CI passed | 06:44 PT live health: PropLine and SGO recent, cricket/golf/MMA/motorsport/EPL/tennis stale, archive populated | Live stale detection verified; unavailable provider branch verified in tests, not observed in this refresh | 2026-12-22 |
| 79 | Improve mobile loading speeds | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 80 | Repair CSV import and export regressions | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 81 | Create automatic database backups | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 82 | Establish reliable deployment rollback procedures | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 83 | Build a system health dashboard | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 84 | Generate daily model performance reports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 85 | Improve the mobile application interface | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 86 | Create individual user accounts | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 87 | Implement secure authentication | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 88 | Protect API keys and sensitive information | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 89 | Verify commercial data licensing rights | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 90 | Verify Google Play eligibility | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 91 | Develop subscription management | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 92 | Create onboarding tutorials | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 93 | Complete security and performance testing | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 94 | Prepare the application for public release | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |

## Dec 22 - Exact cohort diagnostics (follow-up)

Original 216 backlog: prior session and repository contain only count aggregates, not a frozen ID list or exact as-of time. Do not equate net aggregate changes to original forecast resolutions. A separate known-time observation at 06:33:07.797 PT Dec 22 has 1,115 due and 445 pending. Read-only reconstruction uses exact immutable D1 forecast keys and settlement revisions as of that explicit time, checks the observed baseline counts, separates newly due/settled/pending and reopened corrections, and exposes only aggregates. On mismatch or missing evidence report unavailable. This is not the original 216 cohort.

Scheduled supplemental two-book Standard comparisons use exact same player/event/start/market/period/side/line keys at each snapshot's measured time. Report overlapping sides, entrances/departures and changes in history (4+ games, existing funnel definition) and positive, unexpired availability separately. No qualifying rule, score, model promotion, new schedule, quota, schema, private data publication or sports-provider request added. 65/65 targeted local regression tests passed; required CI, deployment and scheduled production observations still required. Rollback target `49bb0bb19551c96ff203b5b3551599c95c71b36a`. Original completion count stays 5/94.

## Dec 22 - Live scheduled acceptance at 06:46 PT

- [PR #323](https://github.com/LORDZPRIZE/lppe/pull/323) merged and deployed at `49bb0bb19551c96ff203b5b3551599c95c71b36a`; 540/540 full offline regression. Rollback `9ccf854d96faefddd0c76f9abdcbf040924dc5ac`.
- [PR #324](https://github.com/LORDZPRIZE/lppe/pull/324) merged and deployed at `74ad62c7d96a688f240a1a73348e34b1d7fcf073`; live Worker revision `ab4aba6e-7f4a-4e9d-8fe9-c9e305f09375`. [Deployment](https://github.com/LORDZPRIZE/lppe/actions/runs/51085885549), [offline regression](https://github.com/LORDZPRIZE/lppe/actions/runs/51085886121), [optimizer](https://github.com/LORDZPRIZE/lppe/actions/runs/51085885522), [readiness](https://github.com/LORDZPRIZE/lppe/actions/runs/51085885482) passed; PR regression 542/542. Rollback `49bb0bb19551c96ff203b5b3551599c95c71b36a`.
- Scheduled 06:45 board actually refreshed, verified by cache-only reads (no trigger). Whole funnel: 401→403 priced two-book Standard sides; history 4+ games 176→173; zero participation/verified both times. Exact same-side comparison on the publicly retained, distinct-player entryPool subset only: 95 eligible exact-ID sides before and after, 85 common, 10 departed, 10 entered. 19→20 had history 4+ games (one gain, zero losses); 0→0 confirmed. This is not a full-board exact comparison. No missing injury entry counted as confirmation. The new scheduled supplemental full-cohort diagnostic did not run on this already-collected board; first post-deploy scheduled snapshot is its baseline, then the subsequent one enables comparisons. Do not mark #7 or #25 complete.
- Live /paper-test at 06:45:58.846 PT matches the 06:33:07.797 baseline keys and grades: 8 of the 445 previously pending resolved, 437 still pending, 0 newly due, 0 reopened; 678/1115 settled, 3 overdue. 433 no saved final and 4 missing player, zero cache-ready. Original 216 cohort cannot be verified because no frozen exact IDs or as-of exists in retrieved prior records. No model promoted, no added paid sports-provider requests.
- #75 certified (automatic available research refresh observed with existing schedule). **Current original checklist 6/94.** #78 remains partial because stale classification was seen live, failure/unavailable categories tested but not observed during this check.


## Dec 22 - Resume after connection interruption

- Base: merged PR #325, main `eaf6c2a810aa4a4538c2768082e4072518dfe67d`; last code deployment/rollback checkpoint remains PR #324 `74ad62c7d96a688f240a1a73348e34b1d7fcf073`.
- #7: repeated consistent game-scoped NBA official Available declarations previously blocked valid positive evidence. Require every matching official record to agree on exact athlete, name, game and canonical club, keep original fresh source timestamp, reject conflicting/adverse/stale evidence. Raw provider report completeness and duplicate-payload safeguards remain unchanged.
- #25: legacy numeric and string IDs could collapse to the same cache key; newer empty response wrongly replaced a still-valid nonempty exact game log. Validate the cached identity before canonicalization and apply the existing nonempty-first preference consistently. Age and request caps unchanged. Test explicitly checks all 5/10/15/20 windows.
- Both regression tests failed on the #325 base. The 544-test local suite passed with unexpected global fetch disabled (334 Worker tests included); required GitHub CI, production Worker release and scheduled real evidence still pending. No new paid API requests, provider calls, threshold changes, schema changes, or model promotion. #7/#25 remain partial until actual scheduled availability/history acceptance; original checklist remains **6/94**. Original 216 IDs still unavailable; the separate 445 checkpoint remains the only verified exact historical cohort.


## Dec 22 - Continue original #7 and #25

- Base release [PR #326](https://github.com/LORDZPRIZE/lppe/pull/326), main/Worker tag `17c3ae332ddc6f01bd116910779a21c38ad26e1f`; CI, deployment and actual scheduled 07:00 check verified. Owner-approved [production evidence](https://github.com/LORDZPRIZE/lppe/pull/326#issuecomment-7955834530). The full-cohort diagnostic recorded a baseline; genuine player confirmation remains the blocker.
- #7: targeted odds refresh previously reapplied all earlier holds even after the exact athlete/event received an explicit, newer positive declaration. Carry adverse holds unless the direct source observation is newer than the prior board's measured timestamp, exact sport/event/start/player ID and name all agree, clearance remains fresh, and current reevaluation contains no adverse/identity blocker. Missing, stale or contradictory reports cannot clear. The original verified-pick rule and goalie restrictions remain intact.
- #25: non-NBA higher-probability direction was the only side entering the history collector; counterpart Standard sides lost rates despite a valid exact game log. Apply cached same-scan and previously saved exact-athlete logs to both priced directions; unfavored sides cannot spend a lookup or bypass approval. Test 5/10/15/20 windows, cross-ID isolation, paired hit/push conservation, and no extra lookups.
- Three new fixtures failed on the base; a fourth checks new same-scan log reuse and mismatched athlete IDs. Full local regression 548/548 with unexpected global fetch disabled. GitHub CI and production acceptance pending. No new provider request slots, schedule, schema, thresholds, quota or paid credits; no model promotion. Original checklist remains **6/94**; #7/#25 remain partial until real evidence supports completion. Rollback verified code tag `17c3ae332ddc6f01bd116910779a21c38ad26e1f`, preserve database and caches.

## Dec 22 - Verify #327 release and continue #7/#25

- [PR #327](https://github.com/LORDZPRIZE/lppe/pull/327) merged as `d7f5a37e17079ed5b9c7e4592006d9298fd2dc64`. All required PR and main checks passed; [Worker deployment](https://github.com/LORDZPRIZE/lppe/actions/runs/51093056019) succeeded and /health independently returned the exact tag. Actual scheduled post-release comparison remains pending.
- #7: when the NBA box-score context is temporarily short, an eligible near-start, strong, two-book Standard side with a missing/stale lineup can now use the already-reserved optional roster request. Adverse and conflicting identities remain excluded; confirmation and historical gates are unchanged.
- #25: the NBA rolling cache could combine nonoverlapping historical segments and claim a misleading long window. Preserve the legacy cache for existing TTL/rollback; new version only extends when completed same-ID/club game observations overlap and agree. Older conflicting segments cannot replace newer observations; current conflict bounds the usable research history. Existing short verification model unchanged. Extended research coverage may temporarily decrease while the validated cache rebuilds.
- Measure valid last-5/10/15/20 windows separately in the exact-ID scheduled comparison, reporting matched before/after, gained/lost and aggregate coverage. Short approval-sample length alone does not establish those windows; reject malformed or duplicate rates. No player IDs exposed.
- Three additional regressions reproduced against #327 base; 551/551 full offline tests passed with unexpected global fetch disabled. Required CI, next deployment and actual scheduled evidence pending. No increase in request slots, thresholds, paid API credits or model promotion. #7/#25 remain partial, original checklist **6/94**; rollback code tag `d7f5a37e17079ed5b9c7e4592006d9298fd2dc64`.

## Dec 22 - Verified #328 deployment; expand exact NBA research windows

- [PR #328](https://github.com/LORDZPRIZE/lppe/pull/328) merged at `06d8607a21d2e1488ddd48bcf64fdedea00bcdde`; all required checks passed, [Worker deployment](https://github.com/LORDZPRIZE/lppe/actions/runs/51094529596) succeeded, and /health independently returned the exact production tag. Actual scheduled acceptance remains pending.
- #25: the existing NBA Pages handler already fetched more completed boxes than the six exposed per athlete. Export a separate bounded researchGames run from already-fetched, exact completed summaries, recent club schedule continuity and exact player participation/DNP. Stop at missing/conflicting/unknown games or scoreboard dates. Preserve the ordinary six-game role model and the existing source-call budgets. Keep research through shard merge and rotation cache; use a separate version-3 rolling cache for schedule-validated segments, leaving previous versions untouched for rollback/TTL. During schema rollout old Pages payloads remain supported; explicit empty validated samples never infer longer rates from short approval data.
- Offline fixture reproduced missing extended history and dropped merged samples; tested a twelve-game sample using the identical request budget, missing final/athlete/scoreboard, explicit DNP, conflicting overlapping segments, rotation-cache propagation and publication of both directions without conferring availability. Full offline suite 559/559 with unexpected fetch disabled. Required CI and both Pages/Worker production acceptance pending. No additional paid provider requests, threshold/model changes or checklist promotion. Original checklist remains **6/94**. #7/#25 remain partial. Rollback tag `06d8607a21d2e1488ddd48bcf64fdedea00bcdde`.
