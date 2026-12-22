# LPPE prop engine checklist

Updated 14 December 2026. Status applies to the entire task. A working component can have stronger evidence than its parent task.

| Task | Status | Evidence and remaining work |
|---|---|---|
| 1 Participation | 🔴 | No confirmed sides in the measured two-book pool. Fresh roster, event, injury, goalie and official NBA checks implemented. Recheck an actual confirmed lineup against held players near start. |
| 2 Sportsbooks | 🟡 | Live exact comparisons across up to seven books. Document actual sport-level returns and accumulate reliability samples. |
| 3 Thresholds | 🟡 | All 13 cutoffs on live data. No eligible settled sample at 60% in the measured replay. Keep the threshold. |
| 4 History | 🟡 | Exact hit windows up to 30 when present, variability and context. Limited samples, season coverage and non-NBA roles. |
| 5 Matchups | 🔵 | Opponent, venue, rest, pace and workload where present. Weather, personnel, complete shifts, usage and park models need authorized inputs and forward tests. |
| 6 Injury effects | 🔵 | NBA measured minutes and one shrunk absence comparison. Need real paired samples, rotation changes and equivalent opportunity data for other leagues. |
| 7 Movement | 🟡 | Opening, current, same-line probability changes and late observations. Closing samples are intermittent. Verify final pregame coverage and removals across slates. |
| 8 Simulation | 🔵 | Finite historical distributions and NBA minute-rate grid. Need paired holdouts, richer game states and joint dependence testing. |
| 9 Results | 🟡 | Capture, revisions, correction history, automatic grading and cumulative counts. Validate promotions, DNPs and corrections live. No write-once storage guarantee or full historical backfill. |
| 10 Dashboard | 🟡 | 🟢 Live funnel, player lookup, filters and threshold study seen on desktop. Need a real verified card and physical Android verification. |

🟢 means observed in production. 🟡 means implemented with incomplete evidence. 🔵 means development continues. 🔴 means blocked or failing. ⚪ means unstarted.

Next, sample a scheduled near-lock refresh, trace exact clearance and price expiries, then compare versioned scores after independent outcomes settle. Never force a minimum number of selections.


## December 15 · Verification integrity audit (branch evidence, not production completion)

Scope: 15 proposed improvements, distinct from the owner's 94-item master list (exact numbering not located in repository/Library). No parent task is upgraded to green before production checks and real outcomes.

| Proposed item | Evidence / remaining gate |
|---|---|
| 1 Rejection diagnostics | New independent per-league exact-price, history, confirmation and threshold counts; pending live review. |
| 2 Live board | Existing scheduled cache reader; previous production report had 5,784 fresh sides. Current feed freshness not yet reverified. |
| 3 All sports | Existing eight-league synthetic cycle; unsupported leagues still lack authorized inputs. |
| 4 Independent comparisons | Existing two-sided exact-price and identity checks; real validation pending. |
| 5 Participation | Independent counts exclude holds and expired confirmations; real confirmations still required. |
| 6 Stale lines | Existing freshness guards; capture additionally rejects future observations. |
| 7 Identity | Tracker keys use provider athlete IDs; known-ID settlement rejects name-only rows. |
| 8 Rolling history | Existing history windows through 30 games; incomplete coverage persists. |
| 9 Matchups | Existing contextual research; prospective holdout incomplete. |
| 10 Minutes and usage | Existing role scenarios and absence splits; prospective holdout incomplete. |
| 11 Both directions | Existing directional market research and tests; no ranking change. |
| 12 Calibration | New independent-event reliability bins; no model promotion or approval weight change. |
| 13 Outcomes | Corrected edition replay and contradictory/DNP grading; no historical overwrite. All unsampled offers are not yet captured. |
| 14 Segmented backtest | Existing chronological per-market holdout; edition replay now includes publications in fallback. More real outcomes needed. |
| 15 Underperforming models | Existing paired scores and promotion rules; automatic demotion remains incomplete. |

Local regression: 320 passed, including four new integrity tests and the prop percentage tests. The separate legacy tests/fd-export-recheck.mjs script fails on the unmodified baseline; no DFS source was changed in this patch. No paid requests, provider polling, or changes to schedule, thresholds, D1 or KV schema. Historical records are retained; existing name-only legacy records remain separate when an exact ID appears later. Confirm current deployment and independent real near-lock evidence before marking complete.

## December 15 · Research quality follow-up

- Implemented: retained exact-price per-book coverage by sport; paired sportsbook-vs-other-books scoring; fixed model blend trials with separate chronological samples; archive fallback for older boards; dashboard research metrics.
- Existing: rolling history, contextual models, automatic tracked paper outcomes, explicit freshness/identity gates.
- Unfinished: authorized additional sources (none verified as free and permitted), full coverage of all sports, capture of every unshown offer, reliable official payout/settlement data, real prospective evidence that blend improves forecasts. No approved-pick weights or thresholds changed.
- Evidence: cache-only regression fixtures cover paired price validation, aliases, event deduplication, disjoint windows, no-provider fallback. No paid sports requests or schedule changes. Green status still requires production and independent outcome evidence.

## December 15 · Exact-consensus and calibration isolation
- Tasks 2/3: canonical sportsbook aliases are counted once, conflicting latest quotes fail closed, and cached NBA books supplement missing exact markets rather than being suppressed by an unrelated offer in the same game. NBA verification uses the same exact consensus as the displayed forecast and rechecks history agreement.
- Tasks 4/9: walk-forward reliability excludes nonstandard and push-capable lines and records with missing player IDs; period and model-version isolation prevents historical cohorts from being pooled across incompatible forecasts. Existing records remain unchanged. Research-only calibration must improve both proper scores on 50 held-out events of the current model before it is displayed separately; approval thresholds are unchanged.
- Task 10: calibration rows identify period and model version.
- Evidence: 328/328 release and percentage regression tests passed locally. No added provider requests, provider subscriptions, polling slots, schema changes, or DFS changes. Production deployment and actual out-of-sample accuracy still require verification. All-sport support remains limited to authorized existing data. No new green parent tasks and no changes to the unavailable 94-item numbering.

### Recovered master checklist cross-reference (original numbers)
The earlier conversation confirms these original numbered objectives. No completion credit is awarded until production and prospective outcomes support the relevant claim.

| Master item | Original wording | This release evidence / status |
|---|---|---|
| 2 | Expand projection coverage to all supported sports | 🟡 Existing cached coverage improved; unsupported sports still require authorized data. |
| 4 | Compare sportsbook lines against PrizePicks lines | 🟡 Exact-line alias deduplication and cache supplementation tested. |
| 24 | All other sports currently offered by PrizePicks | 🔴 Complete coverage not established. |
| 39 | Historically calibrated confidence scores | 🟡 Version/period-safe prospective trial, no proven calibration for v4 yet. |
| 43 | Match predictions against actual outcomes | 🟡 Existing grading and identity safeguards preserved. |
| 65 | Verify historical prediction accuracy | 🟡 Await real settled v4 outcomes. |
| 66 | Measure accuracy separately for every sport | 🟡 Existing league separation; no cross-sport pooling. |
| 67 | Measure accuracy separately for every prop category | 🟡 Existing market separation plus period/version. |
| 68 | Compare predicted probabilities against actual outcomes | 🟡 Versioned reliability study; actual v4 results pending. |
| 69 | Calculate Brier scores and probability calibration | 🟡 Local regression validates paired scoring and isolation. |
| 70 | Perform out-of-sample historical backtesting | 🟡 Walk-forward evaluation with 50 held-out current-model events required before trial adjustment. |
| 74 | Compare LPPE against independent projection benchmarks | 🟡 Existing model research; stronger source independence tested. |

Only these exact numbers were recovered. The full 94-item list and cumulative count remain unverified; do not invent either.

## December 15 · Probability-first daily Top 10
Owner requested a separate main dashboard leaderboard ordered strictly by fresh exact-line no-vig market probability regardless of verification status, threshold, book count, or history/model agreement. The original verified-first picks/research publication and historical tracking remain unchanged. The new cache-only API field returns up to ten distinct exact lines, including unverified and sub-threshold estimates; excludes expired/started offers and hard identity or availability holds. Whole-number lines are explicitly conditional on no tie. No invented probabilities, provider calls, schema changes, or approval-rule changes. Local regression: 329/329 passed with a cross-sport fixture, unverified high estimate, conflicting-book and sub-threshold inclusion, hard holds, stale prices, and UI expiry checks. Production verification and real outcome evidence remain separate.

## December 15 · Early morning board refresh
Moved the first regular Pacific scan from 08:45 to 05:45; added 06:15 and 06:45 scans, hourly at :45 through 12:45, and every 30 minutes thereafter through 18:45. The 19:15 and 19:45 opportunities still depend on the existing remaining recovery quota. The 21 regular Pacific-day slots and DST-adjusted UTC-day request ceiling (976 including injury and recovery allowances) are unchanged. Cache-only morning delivery diagnostics at 06:00, 06:30, 07:00 and 09:00 record status and counts without re-fetching providers. The frontend's existing minute/foreground cache refresh and verified/unverified labeling remain unchanged. Local full regression: 330/330 passed, including exact winter/summer timing and request ceiling. No paid refresh changes. Morning availability and continuous ten-pick coverage are contingent on fresh published exact-line data; do not extend quote expiry or fabricate percentages. Production morning observation remains pending.


## December 15 · Multi-sport coverage audit and cache-only research

Scope follows the owner's ten recommendations; this does not establish full PrizePicks coverage. No new sports endpoints, polling slots, paid calls, subscriptions or provider mappings were added.

| Recommendation | Implementation / remaining gate |
|---|---|
| 1 Discover leagues | Existing alias normalization and dynamic observed league discovery; new inventory distinguishes scheduled sources, missing rows and unconfigured leagues. Complete provider league catalog is still unavailable. |
| 2 Every position and market | Observed exact market, period, tier and directional coverage counts. Existing requested market mappings remain limited; cannot claim unseen markets or position coverage. |
| 3 Independent books | Existing canonical two-sided consensus preserved; count priced and two-book sides per market. Additional authorized free sources not verified. |
| 4 Sport-specific models | Add chronological research from matched non-NBA sport/market histories; recent versus expanding smoothed current-line estimates and rolling Brier. Not historical sportsbook-line backtesting, not approved-model promotion. |
| 5 Context and availability | Existing matchups, injury and role checks preserved; explicit unavailable inputs rejected and cross-source athlete holds cannot be bypassed by absent IDs in Top 10. |
| 6 Calibration | Existing version-separated prospective evaluation preserved; new retrospective current-line diagnostics are separately labeled. Real settled sample still required. |
| 7 Cross-sport Top 10 | Existing fresh exact-price ordering retained; hard holds enforced across named duplicates, report league representation. Never fabricate missing estimates. |
| 8 Verified/unverified tracking | Existing publication and independent outcome tracking preserved. Complete capture of every unshown side and league remains incomplete. |
| 9 Refresh | Existing 05:45 Pacific and intraday schedule retained. No increase in request ceiling or polling slots. Real morning availability remains to be observed. |
| 10 Monitor gaps | Add cached league/market/side/price/history/confirmation/verification counts to existing dashboard. Missing rows are not proof of no props. |

Master cross-reference: items 2, 4, 24, 39, 43, 65–70, 74 remain incomplete pending real data, production and prospective evidence. No additional green claims or changes to the unrecovered 94-item numbering. CI is the release gate; record results after verification.

## December 15 · Prospective Top 10 accuracy follow-up

- Implemented a separate prospective paper tracker for the scheduled free-board Top 10. Freeze the first displayed standard full-game half-line per exact provider game/player/market/side/line. Keep verification status and rank at capture. Separate raw hit rate from independent-game calibration samples by sport, probability band, and verification status.
- Grading piggybacks only on existing final-box lookups, with no new network requests or free/paid quota changes. Unsupported tiers/periods/markets and offers without exact player IDs are excluded from this study. An unmatched final remains unresolved, not a loss or a win. Preserve the 30-day active window and archive expired records without mixing counts into the existing tracker.
- Existing model scores, approval rules, selection ranking, schedules, and FanDuel functionality unchanged. Native/external-only boards are not covered by this scheduled study. No reconstructed historical predictions or claim of accuracy; missing results may bias the observed sample.
- Local offline regression: 14/14 targeted tests passed, four new tests for first-capture immutability, exact grading using existing lookups, independent-game calibration, and archive retention. Full CI and production verification required before closing implementation evidence.
- Checklist priorities for outcome tracking/calibration remain partial until sufficient prospective graded observations exist. Additional authorized league/market and sportsbook feeds are still unverified; no unsupported source was enabled.

## December 15 · PropLine coverage and model validation phase

1. Expanded explicit registry: 40 additional research-only market mappings (31 in existing sport families, five soccer, four tennis), documented goalie-saves alias. One bounded rotating exploratory read uses the existing non-focus history allowance only with free-tier quota headers. No additional paid-tier endpoints, provider keys or quota expansion. Live board availability and all-sport coverage still need confirmation.
2. Added two independent comparison-book keys (Bovada, BetOnline) to the existing odds request. Preserve exact no-vig matched pairs; reject provider-declared copy books, partial periods and milestone/non-player inputs. Actual returned book coverage varies.
3. Added sport/market-specific shadow distribution trials (normal yardage and Poisson/overdispersed counts), chronological current-line Brier against empirical baseline and small-sample shrinkage. Do not change the approval threshold or promote a new model on retrospective results.
4. Extend prospective Top 10 paper grading to explicitly mapped full-game stats; correct signed football yardage and exclude explicit nonparticipants from player history. Piggyback existing final-box reads only, unmatched outcomes remain unresolved.
5. Record prospective shadow forecasts before start and compare paired model/market Brier on independent games. Real prospective samples, participation evidence and full settlement mapping remain incomplete; no accuracy claim.

Offline regression: six new market/rotation/model tests plus existing coverage, grading and end-to-end mocked cycle tests. Full CI and deployment evidence required before marking implementation complete; no actual sports-provider requests made in tests.

## December 15 · Remaining sports and evidence quality

- Integrate documented full-fight MMA research mappings; add free provider coverage discovery for golf, motorsports and cricket. One rotating slot, existing quota gate and request ceiling; do not conflate provider aggregate inventory with current valid player props.
- Retain actual scheduled response evidence separately from missing/unavailable checks. Expose a cache-only endpoint and dashboard evidence; no paid probes, unsupported market guesses or fabricated picks.
- Reject explicitly suspended and withdrawn outcomes. Freeze the earliest independent-game forecast even if it remains unresolved to avoid retrospective sample selection; show graded/recorded event counts. Do not promote model probabilities without sufficient prospective validation.
- Real golf round, racing and cricket exact player props and result mappings still require evidence; MMA without exact IDs remains ungraded. Actual delivered coverage and model accuracy remain incomplete. Checklist priorities 2, 4, 24, 39, 43, 65–70, 74 remain partial pending real observations and production validation.

## December 15 · Actual retained coverage and walk-forward accuracy

Production cache inspection: no current board after nightly scan window; new scheduled coverage ledger empty. Retained results reported 104 lean wins / 88 losses and 31 research wins / 31 losses, 135/254 total settled (53.1% raw, not independent events or actual entries). Existing independent-game study showed 22/38; small samples and retrospective selection prevent promotion. Historical publication coverage now separately counts actual previously recorded exact sides, observed markets and settlement counts by league, without treating these as the live slate. New fixed walk-forward shadow research freezes the first prediction per event and requires earlier settled outcomes, distinct model versions and standard exact half-lines; reports held-out market, trial and chance baseline Brier/log loss. No automatic probability promotion. No additional provider calls; normal scan cadence retained. Live all-sport coverage and accuracy remain partial until fresh observations and adequate holdout evidence.


## December 16 · Standard-first leaderboard correction

- Standard-only Top 10 across every league with fresh exact-line probabilities; separate Goblin and Demon lists, max ten each. Never backfill a short standard list with alternate or unknown tiers, stale lines, or fabricated percentages. Verified-first publication and existing hard holds preserved.
- Dashboard tier selector and labeled payout differences; manual actual all-hit entry multiplier comparison uses only current half-point lines in distinct identified events and explicit independence/no-void assumptions. No assumed payout or validated return; Flex remains separate.
- Explicit per-outcome Goblin/Demon LESS support, ambiguous alternate LESS excluded. Prospective standard paper capture, existing morning/intraday refresh slots, cache-only endpoint and provider token/quota budgets unchanged.
- Evidence: 359/359 local release and percentage tests passed, including five new tier-specific tests, cross-sport cache/API no-network fixture, stale/mixed response safety, actual-payout arithmetic, and alternate side validation. No new schema or provider request. Deployment and actual observed coverage are still separate gates. Master items 2/4/24 and 43/65–70 remain partial; do not mark green without production and respective accuracy evidence.

## December 16 · Board refresh incident and sportsbook expansion

- Production observation: cached picks endpoint HTTP 503 / Cloudflare 1102, dashboard unavailable. Move expensive publication/lookup out of the public Worker into the existing coordinator; reuse a compact publication and share read work, with early expiry and refresh invalidation.
- Broaden eligible free sportsbook keys (9 core plus 6 sport-specific, no paid-only books). Exact event, period, line, paired fresh odds, shared-platform deduplication, safety holds and honest observed counts remain mandatory. Standard quotes available in player lookup where present; alternate quote retention bounded by tier/sport/day.
- Automated local tests cover synthetic 12,001-side concurrency and expiry, provider-free lookup, book mapping and pair deduplication. No additional provider calls. Items related to data reliability and independent coverage remain partial until production and observed book coverage are confirmed; prospective accuracy remains unproven.


## December 16 · Independent production recheck (13:42–13:46 Pacific)

- Implementation already merged: [PR #267](https://github.com/LORDZPRIZE/lppe/pull/267) (standard/Goblin/Demon separation), [PR #268](https://github.com/LORDZPRIZE/lppe/pull/268) (Cloudflare 1102 cache publication repair and 15 configured sport-specific free book keys). No new code deployment was necessary to establish the current revision; no source, provider allowance or storage changes made in this recheck.
- Tests: [release/deployment workflow](https://github.com/LORDZPRIZE/lppe/actions/runs/49908336885), [optimizer](https://github.com/LORDZPRIZE/lppe/actions/runs/49908336786), [offline regression](https://github.com/LORDZPRIZE/lppe/actions/runs/49908336691), [production readiness](https://github.com/LORDZPRIZE/lppe/actions/runs/49908336619) all concluded success. Release job log reports 359 tests passed, 0 failed. Worker revision check passed; the actual live health response was online, tag b7f6e68dc83187738095620cfbb2e804c1ff6026, revision 412f6edf-9bb7-4704-a5c0-98995535c37d.
- Production observation: after initial page load, the 13:15 snapshot showed 9,692 fresh same-day sides (CFB/NBA/CBB/NHL), 10/10 standard, 10/10 Goblin, 10/10 Demon; 0 verified and up to seven books on individual standard selections. As exact source observations expired, 13:43–13:45 showed three then zero current standard selections. At 13:46 the public cache-only endpoint responded normally with status stale, 0 fresh sides, and 18,890 stale-or-started retained sides. The 13:45 nominal scan had not yet published. This reproduces an actual availability gap, distinct from the earlier HTTP 503. Do not extend expiry or mislabel stale odds as live.
- Master item 1 (Automatically retrieve available PrizePicks prop lines): 🟡 scheduled implementation and prior cached collection observed, but scan continuity still unverified. Items 2/24: partial sport coverage, not universal. Item 4: sportsbook comparison feature is observed and tested, but full coverage/operational continuity remains partial. Items 39/43/65–70/74 unchanged; no new accuracy claim. Full original 94-item wording not recovered; prior certified tally 0/94, no new green master item awarded during this incident review.
- Pending: inspect authenticated Worker scheduled invocation/logs and storage writes for the 13:45 scan, verify fresh data and uninterrupted delivery, and assess a request-neutral scheduling/publication improvement. No additional paid API requests were made by this review; provider billing ledger not audited.

## December 16 · Authenticated refresh failure repair

- Cloudflare Worker Observability confirmed 13:45:33 Pacific POST /research failed: Durable Object isolate exceeded memory limit and reset; at 13:45:38 scheduled trigger logged snapshot could not be saved. Cron fired but publication failed. The previously merged read optimization placed the large cached board and collection in the same coordinator.
- Separate publication and player lookup into named board-publication-v1 object; retain existing nba-board writer and its persistent quota/scheduling state. Invalidate the reader after collection and expire old in-memory feed before reloading. No binding migration, database deletion, sports-provider calls, extra scheduled slots, or paid credits.
- Implementation regression covers 12,001 synthetic sides, distinct reader/writer identities, writer never materializes cached feed, cross-object invalidation, exact quote expiry, and no provider traffic. Full local regression and percentage suite: 362/362 passed (original icon assets restored to checkout; no asset changes committed).
- Items 1/2/4/24 remain partial pending new production scheduled collection and real coverage. Certified cumulative tally unchanged (0/94); no green award before implementation, test and live verification.

## December 16 · Follow-up refresh incident (14:41 Pacific)

- Live Pages and Worker cache-only reads agreed: last saved board check 13:15:17 Pacific; stale, zero fresh sides, zero standard selections. Cloudflare Observability confirmed a second Durable Object memory reset on POST /research at 14:15:43, despite the earlier reader/writer isolation. Cron itself is firing.
- Reduce peak collector memory by releasing raw odds payloads early, evaluating NBA assessments one at a time, releasing temporary history candidates, and sequencing the native and free collectors that share the same coordinator. Persist the fresh snapshot before historical tracker work; if tracker fails, retain the current board and keep exact-source expiry unchanged. Add per-sport scan stage/count logging.
- Local release regression passed 360/360, including a simulated tracker failure with successful current board publication and no live requests on cache reads. Existing provider requests, sports, books, scheduled slots, and paid-credit budget unchanged. Fresh production collection and repeat scan verification still pending; items 1/2/4/24 remain partial, tally unchanged 0/94.

## December 16 · 15:24 Pacific post-deployment follow-up

- Worker health matched merged PR #270 tag 7a824395996b88d763805c7caa99639bd487e55d. At 15:24:17 Pacific the cache-only board still reported stale, 0 same-day sides, 0 standard/Goblin/Demon selections, 0 live book coverage. The 13:15 snapshot expired; retained 13:15 coverage is historical only.
- Cloudflare Observability logged 15:15:20 NFL (6,444 accumulated sides), 15:15:22 CFB (9,080), 15:15:34 NBA (16,934); 15:15:39 research Durable Object exceeded memory limit and reset, before publishing the combined snapshot. This confirms PR #270 did not fully repair collection.
- Isolate each existing sport poll into its own named Durable Object, retain only quotes relevant to a PrizePicks exact line or same standard market (including ambiguous identities and alternate line ladders), carry cooldown and free quota state through the central coordinator, and retain a partial recovery snapshot after the first major sports. A single failed shard no longer aborts later sports. The pre-existing two daily recovery slots are shared with the next quarter-hour invocation when a genuinely unpublished slot is detected; no additional scheduled slots or paid endpoints.
- Offline release regression 363/363 including shard failure, checkpoint fallback and expiry, quote-equivalence and bounded recovery tests. Production scheduled publication and repeat continuity remain pending. No new green items; items 1/2/4/24 and certified 0/94 tally unchanged.

## December 16 · Production recovery and independent-book priority (16:51 Pacific)

- Cache-only production read: 16:45:20 Pacific scheduled snapshot, latest observation 16:44:47, 4,946 fresh same-day sides across NBA/CBB/NHL; 10 standard, 10 Goblin, 10 Demon, 0 verified. Standard list included six single-book estimates, four with 2/4/5/8 independent books; Goblin had ten single-book estimates, Demon had eight two-book and two three-book estimates. NBA retained exact-line prices from eight book names and NHL from nine. Recovery after PR #271 is observed; uninterrupted refresh across all sports is not yet established.
- Previously the probability leaderboard put uncorroborated extremes ahead of multi-book estimates. Prefer three-or-more fresh independent exact books, then two, then one when needed, with unchanged market probability ranking within each coverage band. Preserve standard/alternate separation, hard holds, quote expiry, and verified/lean tracker. Dashboard explicitly counts multi-book and single-book selections and labels single-book estimates without independent corroboration.
- Local full release regression 364/364 passed (including multi-book preference, honest fallback, all three tiers, unchanged probabilities and expiry/hold tests). No sports-provider requests made for this change; no schedule, quota or price-matching expansion. Live deployment and observed selected-book counts pending. Items 1/2/4/24 remain partial; no new green award, certified cumulative tally unchanged (0/94).

## Dec 18 · 19:42 Pacific production sportsbook verification

- Cache-only Pages board at 19:42:10 reported current 19:15:17 snapshot; 0 remaining fresh same-day sides (0 standard/Goblin/Demon), but 8,884 future-date fresh sides (NFL 3,872; CFB 1,853; CBB 1,547; NHL 1,612). This is the pregame day filter, not proof that the collection failed. The board was partial. CBB had only five priced sides in the scheduled ledger and no multi-book matches; NBA reported no fresh matching lines; other rotating leagues remain unconfirmed.
- The bounded upcoming entry pool had 150 fresh standard candidates (74 with >=2 books, 76 single-book), up to nine independent sources per candidate and nine distinct named sources represented. No expired/duplicate book counts or hard availability/identity holds in the published entry pool. Replayed the deployed entry generator on that exact snapshot without provider calls: sportsbook-first covered all 3/4/5/6 sizes with minimum per-leg counts 8/8/7/7 respectively; each entry used distinct events. Percentage-first contained single-book candidates as explicitly labeled. Expired snapshots were rejected. Production Worker tag b2d99a37637e931c8a8abdfa29ec0ea1c0a4f0a9 matched main; all four GitHub workflows succeeded.
- Display repair: report current eligible candidate count, multi-book count, distinct independent sources, games and maximum books immediately in the entry builder, even when the same-day list is empty. Count only candidates passing the existing generator's freshness/exact price checks, clear on stale/failed snapshots, preserve both ranking modes and provider budget. Full local regression 471/471 passed; production deployment of the display update pending. Items 1/2/4/24 remain partial; no new green award or accuracy claim.

## Dec 21 · Five-priority reliability update (offline evidence)

The original 94-item numbering remains unavailable; use the existing numbered reliability checklist without inventing mappings or changing the certified green count. See [five-priority implementation evidence](PROP-RELIABILITY.md#december-21--five-priority-paper-reliability-follow-up).

| Priority | Evidence | Status |
|---|---|---|
| 1 Automatic grading | Exact cached finals now reconcile outstanding rolling/confidence grades without overwriting confirmed grades; original 101 NHL cohort settled in the public report. | Partial: archive-wide and scheduled live reconciliation pending. |
| 2 Player availability | Malformed lineup structures fail closed without aborting evaluation. | Partial: positive real-game clearance still needed. |
| 3 Historical coverage | A changed rolling sample derived from exact cached history persists without renewing source timestamps. | Partial: real-slate coverage must improve. |
| 4 Calibration | Explicit pushes/voids/missing results in the causal study, unchanged promotion gate. | Collecting prospective evidence. |
| 5 Entry comparison | Comparable/captured pair counts and descriptive intervals by size. | Collecting paired outcomes; no size or ranking proven superior. |

65/65 targeted offline tests passed, including five new regressions. No new green status pending CI, deployment, and operational evidence; no paid sports-provider requests or private data published.

## Dec 21 · Outstanding grading and pregame evidence (offline follow-up)

See [implementation and baseline evidence](PROP-RELIABILITY.md#december-21--outstanding-all-sport-grading-availability-and-historical-coverage).

| Priority | Baseline and repair | Status |
|---|---|---|
| Automatic grading | 661/877 settled, 216 pending, three overdue. Extend nightly retained-final replay to all archived sports; exact event and athlete matching, bounded pending-only writes and aggregate audit. | Partial: next live replay and reduction need verification. |
| Player availability | Recognize existing exact fresh game-report/official positive evidence in scheduled retained-board reassessment; retain full reassessment blocker. | Partial: real-slate coverage, not merely successful software deployment. |
| Historical coverage | Seed rolling research from already-cached complete game logs; reject any conflicting overlap. | Partial: actual coverage change needs fresh pregame evidence. |

68/68 local regression tests passed; no additional paid provider calls, no forecasting threshold/model changes, and no new green award. Original 94-item numbering remains unavailable; preserve the existing cumulative tally.
