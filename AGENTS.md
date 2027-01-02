# LPPE engineering instructions

Owner-authorized routine work: inspect, repair, test, open PRs, merge passing changes, deploy through existing integrations and verify production. Work from the latest main revision; review open PRs and prior evidence before making edits. Do not bypass access controls or branch checks.

## Boundaries

- Zero additional paid API credits, subscriptions, trials, contest entries or wagers. Use cache-only reads and authorized free inputs. Never use `/api/nba/fanduel` to refresh an automation cache; use `/api/nba/saved-main?date=YYYY-MM-DD` for NBA Main. Confirm routes in source before calling them.
- This repository is public. Never commit private archives, contest exports, personal records, credentials or raw private research; keep original captures and historical data immutable in authorized private storage.
- Preserve existing scheduled portfolio delivery, manual locks/exclusions and the original prospective trial rules. Maintain separate 20+20 production and simultaneous 5+5 trial comparisons; never backdate or select the trial from a larger portfolio.
- Keep original checklist numbering: `LPPE_MASTER_CHECKLIST.md`, `PROP-RELIABILITY.md` and other existing trackers. Green requires tests, merge, deployment and relevant production evidence. Unknown is not clearance.

## Each development batch

1. Read `DEVELOPMENT_BACKLOG.md`, `research-history/engineering-experiments.md`, the current checklists, recent PRs and production state. Preserve any scheduled pre-lock capture before editing; defer releases that could disrupt imminent lock.
2. Reproduce the highest-impact available issue and record baseline. Use a focused branch with regression fixtures, then the complete existing CI suite. Do not weaken tests to make them pass.
3. Existing GitHub Actions cover offline regression, optimizer checks, production readiness, Worker deploy, release watch and the cache research bridge. Reuse them rather than duplicating jobs or adding paid infrastructure. Confirm all applicable PR checks and review the diff before merge. Never merge an unverified ranking change.
4. Verify deployed asset/revision and relevant behavior, not just CI. Record tested/merged/deployed/verified separately; if blocked, save the exact blocker and next task. Roll back only a confirmed defective release using a reviewed revert.
5. Update backlog and experiment records with evidence, source times, SHA, PR, sample sizes and limitations. Keep the next work item actionable. Do not claim a fix or outcome not measured.

## Research gates

Prioritize slate identity, availability, projection freshness, final grades and historical coverage. Report fresh/eligible projection counts, FPPG separately, and provisional thin builds. Keep top-20 as primary NBA tournament objective and first place secondary. Validate distinct sorted exact-ID rosters and equal-count comparisons. Use official tied ranks and complete matched standings; avoid look-ahead and tuning on holdouts. Ranking changes require independent held-out evidence with sample sizes, top-20/firsts, median cutoff gaps, missingness and comparison against the current baseline; prop changes also require paired chronological Brier/log loss and calibration evidence. Otherwise keep experiments off production ranking. See `LPPE_MODEL_VALIDATION.md`.

## Outcome-first acceptance

Rank observed blockers by marginal loss of eligible candidates on matched, timestamped ordinary pregame cohorts (and separately by missing official outcomes); do not optimize for the number of patches. Report freshness, exact prices/independent books, history, participation, archive retention, and official grading as a funnel, keeping sides and player-events distinct. Compare equivalent cohorts and source clocks before/after; an expired overnight board is not evidence of a pregame regression. Measure paired chronological prediction calibration, Brier and log loss against independent consensus and chance using official outcomes, with missingness and sample sizes. Passing tests and deployment establish engineering correctness, not improved prediction accuracy. Keep unresolved gates partial until repeatable live evidence; preserve all source, cost, privacy and trial restrictions above.
