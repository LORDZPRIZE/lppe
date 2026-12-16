# LPPE development log

## 14 December 2026 · Prop engine

Reviewed merged changes 246–249 on main at 912f78e4. Preserved the [pre-change branch](https://github.com/LORDZPRIZE/lppe/tree/rollback/props-912f78e4). The initial offline selection passed 60 tests. No schema changes, paid requests, new subscriptions or paid entries were needed.

| Change | Merge | Offline tests | Scope |
|---|---|---|---|
| [250](https://github.com/LORDZPRIZE/lppe/pull/250) | 74316aed | 64 | Event clearance, goalie checks, exact books, history, same-line evidence |
| [251](https://github.com/LORDZPRIZE/lppe/pull/251) | f6bd8071 | 70 | Funnel, dashboard, threshold study, finite models and grading |
| [252](https://github.com/LORDZPRIZE/lppe/pull/252) | 8197046d | 72 | Directional agreement and measured absences |
| [253](https://github.com/LORDZPRIZE/lppe/pull/253) | bf52fb4d | 74 | Evidence on promotion and matched Brier scores |

GitHub offline regression, production readiness and optimizer checks passed for each code PR. [Final optimizer run](https://github.com/LORDZPRIZE/lppe/actions/runs/49402833352) passed 309 tests. The local suite runs node --test worker/*.test.mjs tests/*.mjs on a partial checkout. Counts overlap with CI. See [production status](LPPE_PRODUCTION_STATUS.md) for observed behavior and limitations.

Rollback by reverting the affected merge commits in reverse order on a repair branch. Run all checks and redeploy Pages and the Worker together. Compare /health, the cached board, lookup and DFS before closing the incident. Keep KV and D1 data intact.


## 15 December 2026 · Verification integrity

Baseline main: 119ec2f68571d2415015c0783ff18a7000486588. Latest baseline optimizer, offline and readiness CI passed. Refer to the appended 15-item audit in LPPE_PROP_ENGINE_CHECKLIST.md. Implemented additive per-league coverage diagnostics, player-ID-safe tracking and DNP/conflict handling, edition-based historical replay and reliability bins. 320 release + percentage tests passed locally. Existing standalone legacy DFS export recheck fails on baseline; no DFS modifications. No new paid requests or polling. Live confirmation and model performance are not established by fixture tests.

## 15 December 2026 · Paired research quality

Additive cache-only comparison of each retained sportsbook against the median of other books on identical lines, and two fixed market/scenario blend trials by league, market and model version. Adds source coverage and research dashboard. Historical observations are not rewritten, model weights are not promoted, and no sports API calls are added. Local release regression and percentage tests passed; see CI for deployment evidence.

## 15 December 2026 · Exact-consensus and calibration isolation
Baseline main b74968ae2aac77ec165ba23b28bc595544c68fc2. Recovered full source and icon assets via GitHub. Fixed canonical book deduplication, cache supplement granularity by exact line, consistent NBA approval probability, and version/period-safe calibration. Model version pregame-v4; historical versions remain descriptive. Local release plus percentage suite: 328/328 passed (including three new targeted adversarial regressions). No additional sports API requests, paid credits, or schema modifications. Production checks and actual future outcome validation are separate gates.
