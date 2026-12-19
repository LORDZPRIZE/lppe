# Prop reliability development status

## 2026-12-18 · Availability reconciliation

Base: 61ef32097b350d5c6a372971cc732017cf2c0353 (PR #290).
Rollback target: the same base release; revert this change if a regression is observed.
Authoritative checklist: [PROP-RELIABILITY.md](PROP-RELIABILITY.md), 135 original numbered items.
At baseline, no item is checked. Leave all items open until relevant live evidence, tests and implementation are linked; working code alone does not qualify.

### Operational baseline (cache-only)

Worker /health reported online with the exact base tag, and the four push workflows (offline regression, optimizer, production readiness, Worker deploy) succeeded. The Pages board at 11:14 AM Pacific had a check time of 11:00:19 AM:
- 6,475 fresh same-day sides, 1,143 standard, 363 with exact prices, 217 with >=2 matched books, 64 with history, **0 confirmed and 0 verified**.
- Matched availability gaps: game not listed 78, no lineup feed 61, lineup expected 48, player not listed 18, starting goalie unconfirmed 10, day-to-day 2. These are sides, not unique athletes.
- NBA 68 matched, NHL 88, CFB 59, CBB 2. The inspected snapshot was a focused CFB refresh, not a complete provider inventory. No claims about books or markets that did not return actual data.
- The public paper-test page at 11:16 AM showed Standard forward: 54 archived rows, all pending, 20 distinct first-per-game observations pending. Earlier rolling counts overlap and are not a substitute for a prospective result. Accuracy of the new forward cohort is not yet measurable.

### First ten priority audit

| Priority | Existing implementation and status | Remaining evidence / independent work |
|---|---|---|
| 1 (1–7, 11, 15) | Partial. Scheduled eight-league injury poll; NBA/NHL/NFL roster feed; exact game and athlete requirements; publish conflict guards. Retained off-focus odds could miss a newer injury report. | Repair below; still need positive, explicit game-specific active or starter data, real-slate reconciliation, and sport-by-sport false-clearance checks. |
| 2 (31–37, 41) | Partial. D1 immutable paper forecasts and settlements, KV tracker; exact pregame observations. | Reconcile every scheduled tier and rejected row, missing IDs and source evidence; preserve private paid results separately. |
| 3 (38–40) | Partial. Exact final boxes, combined steals+blocks, void/push support and grading queue. | Resolve 31 due events reported by the baseline board; verify gradeable denominator, eventual settlement and correction coverage. |
| 4 (16–25) | Partial. PropLine 17 configured book keys, canonical/related-book deduplication, exact pairs, no-vig median, SGO supplement. | Actual matching book count varies by sport and exact line; compare missing pairs and outliers prospectively. |
| 5 (46–54) | Experimental. NBA history and role-conditioned workload challenger in paper mode. | Prospective same-role holdout; contextual inputs and sample sufficiency. Do not promote. |
| 6 (121–125) | Partial. Rolling and D1 paper reports by sport, market, direction, probability and books. | Collect independent final outcomes and publish uncertainty; split additional cohorts only when supported. |
| 7 (88, 130–131) | Experimental. Brier, log loss, calibration bands and walk-forward holdout; no automatic promotion. | Require independent forward outcomes; no validated probability or accuracy improvement claim. |
| 8 (26–29) | Partial. Track first observations, subsequent exact prices and late same-line comparisons. | Distinguish late snapshots from actual closing prices; verify coverage and changing book sets. |
| 9 (95, 112–114) | Partial. Manual Power payout and dependency checks. | Accurate Flex and payout adjustments need verified rules/fixtures. No assumed payout or realized return. |
| 10 (106–111) | Partial. Repeated-athlete and overlapping-game checks in entry research. | Validated joint simulations and dependence evidence needed; no independence assumption for overlapping picks. |

### Code change

- Reconcile existing scheduled injury evidence against retained PropLine offer sides when a focused scan merges sports, before tracker/archive capture, and on cached board reads. Use one shared bounded KV snapshot, not extra sports-provider calls.
- Match same league and explicit event where present, canonical name or provider athlete ID. A new adverse report removes approvals and clearance across retained markets; a newer failed injury poll withdraws older clearance without labeling the athlete scratched. Fresh positive or empty reports do not bestow participation via this recheck. Stored prior forecast inputs are unchanged.
- Keep workload restrictions and contradictory raw statuses adverse even if a category says active. Preserve approval criteria and current provider request schedule.
- Scope: the retained PropLine board. Native PrizePicks and independent external feeds have separate identity/clearance paths; those require their own validation.
- New regression: original code failed the two reproduced stale-clearance cases. After the change, seven new synthetic tests pass and the complete JavaScript suite passes 447/447 (prior 440/440). Python private archive synthetic test passes. Check build/CI and live release separately before claiming deployment.
- Additional sports-provider requests in the test run: zero. No new provider configuration, credentials, paid usage, data/schema changes, or FanDuel optimizer edits.

### Next actions

1. Verify the release commit on /health and cache-only board; observe the next scheduled injury refresh, compare held-player counts and confirmed participation by sport, and check fresh game-specific confirmations against original reports. Do not equate missing injury status with being active.
2. Investigate expected NBA/NFL/NHL starter data timing and missing CFB/CBB game-specific event evidence within the existing free schedule. Verify before expanding any calls. Keep the existing paid-entry history private and reconcile supported paper rows independently.
3. Review the grading queue by event and determine gradeable denominator; continue immutable capture and unresolved settlement repair.
4. Keep all 135 boxes open pending item-specific evidence; this bounded change is progress on items 1, 4–7, 10–11, not a completed availability engine.

## December 18 Pacific · Accuracy workstream

The 30 requested improvements below are a cross-reference for the existing checklist. No additional green checks until corresponding live evidence is available. PR #305 passed the full 476-test suite and production revision check (Actions 50442923997). The second batch passed 481 offline tests locally. Revert the second change to return to 6fe9211088d33d0cc91f690730db0d56958ef182. No new provider requests, no private records and no automatic model promotion.

| Request | Implementation | Remaining evidence or work |
|---|---|---|
| 1–3 | PR #305 keeps conflicting live evidence, isolates event IDs, normalizes explicit starters and holds restrictions. | Confirm positive coverage and false-clearance rate by sport. |
| 4–6 | Existing rotation, quote expiry, inventory and exact independent pairs. Added missing-price counts for first observations. | Verify missing leagues, book and freshness gaps on complete scans. |
| 7–10 | Rolling same-market book errors, chronological weighted trial, disagreement flags and shared-book late moves. | Collect large paired samples and verify true closes. |
| 11–18 | Trial workloads, recent and opponent weighting, entry-level empirical intervals and elapsed time between games. Existing NBA pace, absence and role scenarios. | Validate opportunities and roles, source venue, weather, travel, totals and teammate context by sport. |
| 19–25 | PR #305 grades more exact finals, exposes aging. Existing D1 capture and forward calibration. Compare first-event Brier errors with consensus. | Reconcile archive, establish grading rate and forward model performance. |
| 26–29 | Optional Balanced ranking and same-board three-way study. User-supplied return schedules and symmetric dependence stress tests. | Verify payouts and residual dependence from representative settled entries. |
| 30 | Existing offline benchmark accepts documented schedules and actual outcomes. | Reconcile complete private results, separately from paper trials. No realized profit inferred. |

Balanced requires an exact half-point full game line and two or more independent books. It ranks by the product of 0.5 plus the edge over 0.5 multiplied by n/(n+2), agreeing fraction, (1 − spread/0.15), and 0.75 when unconfirmed. Exclude spreads over 0.06. This is a heuristic ordering only. Retain the market probabilities, current default, and original two-way study including days without an eligible Balanced entry.
