# Engineering and experiment registry

Public metadata only. Private inputs and raw standings remain in authorized private storage. This is an append-only engineering evidence register, not a substitute for prospective trial ledgers or the original checklists.

## E-2026-12-30-01 — saved Main integrity

- Base: `1d8074b2d405d4da3754d5220efe0da3267bf264`. Type: correctness, not ranking.
- Hypothesis: cached salary pools with malformed fields or inconsistent game identity must fail closed before use.
- Baseline: two new offline regression tests failed (validator accepted zero salary; endpoint returned HTTP 200 for invalid cache).
- Candidate: validate Main label, finite lock and Eastern date, exact slate/IDs, salary/position/name, canonical game teams and game date; retain public schedule recovery and no paid provider refresh.
- Local outcome: both regression tests passed; existing Dec 30 cache sample accepted (exact identity 138724). No new ranking rule or measured accuracy improvement. CI, merge and live verification tracked in the PR; no historical records modified.

## Template for subsequent entries

Record ID/date, issue/checklist reference, baseline SHA, hypothesis, exact versioned candidate, authorized source timestamps, pre-registered held-out slate/event selection, excluded/missing data, equal sample/entry counts, metrics (including ties), uncertainty, tests, decision (experimental/rejected/correctness release/validated promotion), PR/commit, production verification and next action. Never publish private player/contest exports or credentials.

## E-2026-12-30-02 — live checkpoint recovery (#491)

- Base: `a49556b0dab5b11ab4db70e3061d6d83bb2a298b`; previous candidate `f891dabcc6aae966da806a25fcc901be21eb3d32`. Correctness only; no ranking or provider budget change.
- Red fixture: fresh but empty primary hid newer usable checkpoint. First full CI identified metadata-only fresh checkpoint provenance regression; corrected without removing stale/older/future guards. 40 focused tests passed in UTC/Pacific; six scheduled receipt tests passed; all original corrected PR workflows passed. Reapply exact source/test blobs to latest main, run combined CI before merge.
- Baseline live 09:55 PT: 7,874 offers, 532 two-book, 391 history, 0 confirmed/verified; 3,710 archived exact sides and 2,453 graded win/loss. Production fresh recovery behavior remains unobserved; record release/verification in PR. Next: exact positive player availability and roster coverage.

## E-2026-12-30-03 — exact roster aliases (#7)

- Base `c864ebee4074b530a1cde5f972f32249d94a1233` (#493 deployed). Correctness only; no price, rank, source, or freshness changes.
- Red: two of three offline fixtures failed for repeated exact ID plus benign same-club alias and ignored cross-club ID-less alias. Green: all three passed, retaining adverse/competing-ID, inconsistent role and wrong-matchup vetoes. Existing regression suite must also pass.
- Live pre-change: 09:45 PT board 7,874 offers, 532 two-book, 391 historical, zero confirmed/verified. Do not infer duplicate rows caused the observed live blockers. No measured accuracy improvement; CI, release and live verification tracked in PR. Next: inspect provider event coverage at scheduled refresh and reconcile final grading.

## E-2026-12-30-04 — combined defensive total integrity (#25/#42/#43)

- Base `8d461cde73d8fc23459bba4a163b50fd532fd70c` (#494 verified). Existing direct NBA blocks + steals total could conflict with a single known component, or duplicate components could be discarded during settlement. Retained partial research also displayed contradictory totals.
- Three red focused fixtures reproduced; three pass with shared complete/partial count and uniqueness checks, including valid direct totals, valid derived totals and independent blocks stats. No source calls, rank change or historical grade mutation. Existing CI and release verification required.
- Cache-only grading baseline: 2,835 due, 2,204 graded, 631 pending, 76 overdue. No evidence this defect caused those outstanding grades. Require future actual final evidence and separate audit before certification. No measurable predictive gain claimed.

## E-2026-12-30-05 — cached inactive roster veto (#7)

- Base `11ceb6504f046a316f78d65fa16b973e9f9934c6` (#495 verified). Retained positive clearance could survive a newer exact cached inactive roster when the injury snapshot was absent; delivery and scheduled writer should revoke it. One red focused fixture and three green after the repair.
- Require current exact player ID/name, game ID/time/date consistency, club and fresh team/explicit athlete clocks no older than clearance evidence. No grants, rank changes, extra provider requests or history mutations. Share at most one existing KV read per relevant cleared sport; no extra roster reads for uncleared delivery rows. Full CI and release verification pending.
- Pre-release cache-only board at 10:30 PT: 3,855 offers, 180 two-book Standard sides, 26 history, zero confirmed and verified. No natural instance of the defect or measured prediction gain claimed. Next: scheduled full refresh and actual NBA/NHL positive availability evidence.

## E-2026-12-30-06 — schedule-only cached lineup rows (#7)

- Base `baafe30f0a9004dc9ef45189e9d63760780472d0` (#496). A valid exact event with no teams caused the cached negative-evidence scan to throw before processing any complete duplicate event row.
- Regression reproduced on the merged base. Treat a missing teams array as an empty lineup and continue scanning. The same fixture checks cache-only delivery and scheduled reassessment, including a later fresh exact inactive declaration and one roster read.
- No new provider calls, changes to ranking or historical records. The observed evening board had zero current offers, so game-specific behavior requires the next natural pregame publication.

## E-2026-12-30-07 — prioritize late review for a qualifying market (#7/#10)

- Base `b4520ccc7971ab5185000bbf1a9fe5612dee2e77`. The existing reservation chose the earliest kickoff even when a later side in the same window had 60% exact two-book consensus, usable history and only participation missing.
- Reproduced with a 53% earlier side and a 62.5% later side. The latter receives the same existing reservation after the fix. Reject expired or incomplete prices, below-threshold probabilities, integer lines and unresolved statistical blockers from the preference. Keep the fallback when no side meets the preference.
- No added requests or changes to verification, confidence, or ranking rules. The 17:45 PT snapshot had 32 sides through statistical checks and zero at 60%. Follow the next scheduled live review for actual opportunity and results.

## E-2026-12-30-08 — verified publication evidence (#10)

- Base `6084234189a46bee6a84d4f6a36373bccad80a36`. The directional Picks publication gate could retain an approved score with only one live exact pair or missing approval metadata.
- The regression checks one book, inconsistent score, absent clearance label, absent clearance expiry and absent approval expiry. A complete two-book directional approval still appears as verified in Picks and entry pool. Apply the same evidence check to both delivery paths.
- No provider calls or changes to model weights, threshold, refresh budgets or archived predictions. Original certification remains 9/94 until applicable live evidence is observed.

## E-2026-12-30-09 — cached replay ineligible rows (#43)

- Base `d8a98b3e0d733b16a14af96e417b76766c791ad9`. Five thousand forecasts for an absent athlete could consume the candidate limit ahead of a gradeable later event. The exact cached final already contains the eligible player IDs.
- Bind the validated retained athlete set alongside the exact sport, event and start. Apply it before the pending row limit, without loosening identity or conflict checks. The SQLite fixture shows one correct later grade, an unchanged missing-athlete cohort and an idempotent second run.
- The pre-release live backlog lacked exact retained finals for 84 overdue forecasts across 28 events. No evidence attributes those gaps to this defect. No extra provider requests, ranking changes or retrospective edits.

## E-2026-12-30-10 — missing-final lookup priority (#42/#43)

- Base `5639849764fd9e422d86fcfe54f5018c057bd3cf`. An equally checked partial-box game with a larger backlog could use the occupied overdue lookup ahead of a game without any retained exact final.
- The real SQLite regression fails on the base and, after the fix, uses a single exact lookup and grades the missing-final candidate. The other event remains pending. Keep historical retry precedence and provider budget.
- The production report showed 2,398/2,914 due graded, 86 overdue and zero cache-ready overdue forecasts. The last backfill returned an exact NHL final without the pending athlete. Live grade recovery is not claimed before a new qualifying run.

## E-2026-12-30-11 — scheduled paper archive receipts

- Base `c70e08abae26cb07bd418055e76442892006bca2`. The scheduled receipt only had aggregate totals, and a failed or incomplete D1 response could be mistaken for a successful repeat. Two synthetic fixtures failed on base and passed after the repair. Combined targeted paper/prop tests passed 64/64.
- Keep at most 30 exact, fresh, mapped pregame forecasts and the existing batch size. Read inserted keys from the existing INSERT result and count immutable conflicts as repeats only on a confirmed batch. Report eligible, retained and new rows by sport, market, period and tier. Unbound or ambiguous writes leave retained/new counts unknown. No forecast identifiers in the added receipt, new provider requests, SQL statements, schema changes or ranking changes.
- Live pre-release archive: 2,398 of 2,946 graded; 84 overdue from missing exact finals, two from missing athlete evidence. The after-hours board supplies no qualifying new pregame receipt. Follow the next ordinary pregame capture and compare against inventory at its exact board time. Broader retention awaits verified rights and free storage/CPU headroom.

## E-2026-12-31-01 — settlement write receipt integrity (#42/#43)

- Base `450ca0d05f4d0fdb9c28cdaa8ce488b7473f63c5` (#502 verified). The existing settlement batch reducers silently accepted empty responses, failures, missing counts and impossible counts as successful/no-op grading. A new real SQLite fixture failed on base and passes for both live and retained writes, including legitimate zero-change concurrency/repeats. Existing SQL, 120-row cap, retry schedule and model unchanged.
- 86/86 focused, 906/906 full offline Node tests and 2/2 Python archive tests passed. Ordinary 08:30 PT archive receipt 30/30 retained, 7 new (nine cohorts), matching live lastCapture; 9,874 current-day board sides and zero verified. 2,439/3,023 due graded; 86 overdue. Do not attribute missing final records to malformed write receipts. Full CI, release and relevant production behavior must be verified separately.

## E-2026-12-31-02 — #7 schedule-only duplicate and ordinary NHL date recovery

- Base `1ed7681d396f4984e550d346a5db911c03501476`. Two red fixtures, then green: complete exact confirmed athlete survives a schedule-only duplicate in either order, while incompatible schedule, malformed player arrays, scratch and absent athlete are still held. In ordinary NHL collection, inspect the existing short-lived cached roster against today's exact odds games; use the documented date-filtered route for the already-planned lineup call when exclusively prior-day labels and zero matches are observed. Mixed/current/future/empty cache retains unfiltered request. No extra provider requests, no ranking, threshold, clearance clock or historical changes.
- 08:30 PT real board: 827 two-book Standard sides, 593 with history, zero confirmed; NBA stale clocks and official transport failure, NHL five prior-day roster events/eight unmatched current games. A synthetic date-filtered reply recovers valid participation; actual provider response and match coverage remain to be observed. 78 focused, 908 full offline Node and two Python archive tests passed; GitHub CI and scheduled production acceptance separate.

- [Release and acceptance checkpoint](https://github.com/LORDZPRIZE/lppe/pull/504#issuecomment-8260920185): exact-head PR checks and all four main workflows passed; live Worker verified for `6ca05f21f03e2fa11b755f1db4a830ae05c4e1fb`. Dec 31 09:15 PT pre-release cache had 761 two-book Standard sides, 613 with history and zero confirmed. The baseline NHL receipt was 0/8 matches with all five provider labels prior-day; verify first ordinary date-scoped response and exact positive/adverse athlete evidence in production. Zero additional paid credits.

- Dec 31, 09:45 PT: the ordinary NHL lineup receipt on the verified #504 release shows `source=scheduled`, `requestedDate=2026-12-31`, `status=empty`, zero provider games and 0/8 exact event matches. The prior 09:30 receipt was cache-sourced with five prior-day labels and 0/8 matches. Date-scoped execution is verified; source recovery is outstanding. The 10:00 NBA evidence matched 8/8 events, with nine fresh and six stale provider game clocks and transport failures in both official-report routes. The 10:15 board had 686 two-book Standard sides, 550 with history and zero confirmed; 40 NBA sides remained on availability hold, 36 CFB sides had no lineup feed, and 102 NFL sides lacked a listed game. Next compare the next ordinary NHL receipt for exact current event and athlete coverage and check NBA official publication times, positive participation and adverse controls. #7 remains partial, 9/94 certified. No additional paid credits.

- Dec 31, 11:15 PT cache-only follow-up on Worker `6ca05f21f03e2fa11b755f1db4a830ae05c4e1fb` (`9dc398b2-9ab9-45aa-8fc8-dfe2a00ed1d5`): the 10:45 PT scheduled NHL roster receipt for eight odds games rejected `event_rows_invalid`; it carries no requested-date marker or eligible exact roster matches. This differs from the 09:45 date-scoped empty result. The receipt does not expose the malformed rows. At 11:00 NBA matched 8/8 events, had 9 fresh and 6 stale clocks, and both official-report transports failed. The 11:15 board had 646 two-book Standard sides, 546 with history and zero confirmed. It recorded 38 NBA holds, 12 CFB sides without lineup feed and 112 NFL sides without a listed game. Next use the 11:45 ordinary NHL receipt to distinguish repeated malformed rows from a usable same-event roster; require timed athlete/club positives and adverse controls on repeat slates before certification. No source gate or runtime change. 9/94 certified, zero additional paid credits.

## E-2026-12-31-03 — newer malformed roster cache consistency (#7)

- Dec 31 11:31 PT #7 cache-consistency repair candidate (base `6ca05f21f03e2fa11b755f1db4a830ae05c4e1fb`): the real 10:45 scheduled NHL `event_rows_invalid` receipt exposed a missing receipt clock in the sanitized cache. A controlled synthetic regression also reproduced a newer malformed receipt failing to withdraw an older still-live clearance in retained publication when the injury snapshot was missing. Both red, then green; 43/43 focused offline tests passed. Preserve the scheduled collector observation clock separately from provider publication and subsequent cache evaluation; revoke older clearances only on a fresh, newer malformed marker from that sport, and do not treat old, future, undated or equal-time markers as newly observed. Existing admission and adverse gates unchanged, no raw roster retention or extra provider/cache reads. This is a correctness repair, not proof of source recovery. 11:28 served the same 11:15 board with 312 still-fresh two-book Standard sides, 230 with history, zero confirmed; no new provider receipt. Candidate only, full applicable CI pending; defer merge/deployment around 12:00 NBA starts and scheduled capture. Next inspect 11:45/12:00 ordinary receipts, verify all checks and safe release timing; #7 not certified, 9/94 overall, zero additional paid credits.

## E-2026-12-31-04 — late independent exact-game adverse withdrawal (#7)

- Base `f51d9c2b6e169c9273e730d6e19e0900819fb99c` confirmed live Worker revision `3562553d-d3d1-4d93-b6ac-ce799378cf11`. An exact current adverse NBA independent report left a synthetic scored side active (0.65). The late recheck previously handled league PDF holds but skipped already-confirmed sides before examining other independent game reports. Retain the game ID proven by the existing summary/roster collector; veto only exact canonical event/tip, athlete ID/name/club and explicit adverse status through the same publication-scoped overlay. Timed holds keep their original source lifetime; exact undated adverse rows are bounded negative-only evidence, never fresh participation. Prior holds survive unavailable source reads within their original bound. Existing PDF behavior and positive gates remain intact; no additional source reads.
- Red/green test plus wrong/missing event, wrong tip/athlete/name/club, stale/future clocks, positive/projected status and expiry/hold persistence controls. 89 focused, 910 full offline Node tests (unexpected fetch blocked), two Python tests pass. No ranking/model or archive changes. Candidate not yet merged/deployed; GitHub CI and natural production tests pending. Live 17:15 board at delivery: 48 exact Standard sides, 40 with history, 0 confirmed/verified; 17:25 late receipt had one game report but zero clearance, official transport failures and no starter teams. NHL current game had zero exact matching roster. No source recovery or certification. Next release away from lock and compare real scheduled receipts. 9/94 certified, zero incremental paid credits.

## E-2026-12-31-05 — distinguish NBA pregame summary coverage from empty evidence (#7)

- Parent #506 head `82ffbcec2e5cd60370260c207a113b5bf6bd7a35`: optimizer 53070104273, readiness 53070104294, offline 53070104267 all successful. Still unmerged; defer near 18:00 PT. Ordinary 17:40 receipt had 40 exact historical candidates, zero starter teams, one game report and zero confirmations; official primary/Pages transport failed. Current board 58 two-book Standard sides, 48 history, zero confirmed/verified. The successful envelope does not say whether missing game declarations reflect transport, identity/pregame rejection or complete coverage.
- Red fixture: Pages returned no summary coverage metadata despite one exact game and failed/mismatched/nonpregame/missing ID tasks; invalid scoreboard shape returned empty success. Capture the existing summary outcomes and exact request count, validate bounded aggregate counts and acquisition clocks, carry through scheduled full/late receipts; no cache bust or additional reads. Report matched-side categories by exact report event/tip/athlete/name/club and current publication clock, explicit adverse with unknown clock remains negative only. Classification is diagnostic; existing confirmation, adverse and scoring decisions are not weakened. Controlled partial source with one valid starter continues to pass the existing participation proof. No raw provider data is retained in diagnostic fields.
- 123 focused, 912 full Node (unexpected fetch blocked), two Python tests and syntax checks pass. Stacked draft; retarget after parent acceptance, require applicable CI, verify both Pages and Worker before observing the next ordinary receipts. This is observed source-receipt correctness, not positive live coverage recovery, no ranking change, no added paid credits. #7 partial, 9/94 certified.

- Dec 31 18:02 PT continuation: retained 17:45 NBA availability receipt on the 18:00 ordinary board recorded 340 Standard sides, 320 independent-identity mappings, 94 confirmed, zero official-confirmed and 32 withheld; exact event roster matches NBA 1/1 and NHL 1/1 (previous NHL 0/1). NBA nine fresh/six stale game clocks, official primary and Pages transport failed. Counts are side-level collector evidence, not unique athletes, not verification of all picks, and not source-specific positive/adverse case acceptance. 18:00 ordinary board published with zero same-day pregame sides and next upcoming event Jan 1 09:00 PT, allowing tested #506 merge `aded28d18faac0c4077473e465af2cd9edc2d492`. #507 stacked offline GitHub run 53071101354 passed; retarget to main, rerun all applicable workflows, and verify #506 live first. No incremental paid calls, 9/94 certified, #7 partial pending independent repeated source-backed evidence.

## E-2026-12-31-06 — preserve exact two-book confirmation denominators after lock (#7)

- Observed ordinary Dec 31 18:00 PT scheduled comparison: baseline 56, current 0, common 0, departed 56. Paired confirmation counts 0/0 describe the intersection only; not evidence that all baseline sides lacked clearance. The retained 17:45 side-level collector count of 94 timed clearances is not an exact two-book cohort and cannot backfill the baseline count.
- Red fixture: departed previously cleared and held sides; expected current absolute confirmed count 1 but absent. Green: separate baseline/current measured history4Plus and confirmed totals; matched-side transition semantics unchanged. Latest nonempty receipt persists across empty slots, eviction and old-schema migration with original board and measurement clocks; historical aggregates cannot authorize picks and a missing legacy count stays missing. Existing KV put/read; one extra aggregate receipt, no raw offers or identities, no extra provider requests.
- 71 focused, 914 full offline Node tests with unexpected fetch blocked, two Python archive tests pass; locally tested candidate. Release only after earlier #507 is resolved, passing applicable GitHub checks and outside capture window. Verify live tag and retained fields on ordinary receipts. This is measurement continuity, not proof of current availability or ranking improvement. #7 partial, 9/94 certified, zero additional paid credits.

- Dec 31 18:10 PT: #506 merge `aded28d18faac0c4077473e465af2cd9edc2d492`, four post-merge workflows successful and verified live Worker revision `d8e02de4-da71-46d3-94e5-993ff32d187a`. #507 3/3 PR checks green, merge `5660b5ed27321cd9a309abad9e40038c37e57a26`; post-merge deploy/readiness/offline successful (53073861159/53073861111/53073861093), push optimizer 53073861113 pending at this check. Live health tag matched #507, revision `ab57df7e-9f19-4d14-8d7f-61e8a2115e6c`. Pages safe invalid-report relay HTTP 400/v1 and readiness passed; independently verify new summary receipt only on next scheduled natural collection, do not force upstream read. #508 draft 53073739341 passed stacked offline; retarget to main and rerun all applicable checks, defer release near capture. No new eligible same-day board or verified picks after 18:00 lock; #7 partial and 9/94 certified.
