# LPPE engineering backlog

Operational queue only; the original numbered master and reliability checklists remain authoritative. Reassess at the start of each run; prioritize delivery and evidence, not cosmetics. No paid provider requests.

| Priority | Workstream | Exit evidence | Status |
| --- | --- | --- | --- |
| P0 | Saved NBA Main input integrity | Reject malformed cached salary, eligibility-position and game identity; accept genuine same-slate cache without paid refresh | PR #492 deployed; cache-only Dec 30 09:55 PT saved Main slate 138724, 209 players, six games; no new paid requests |
| P0 | NBA fresh projection coverage | Record fresh/eligible with source timestamps at capture and delivery; seek authorized free exact matches; separate FPPG; quantify gaps | Open; thin coverage remains independent of legality |
| P0 | #7 game-specific player availability | Fresh exact event/player confirmation, adverse status retained, multi-sport production evidence | Open; do not infer from missing injury report |
| P0 | #42/#43 final statistics and grading | Reconcile exact IDs and final records; track overdue and missing reason per cohort; immutable forecasts | Open |
| P1 | #25 historical logs | Verified 5/10/15/20-game usable coverage with dates, IDs and missingness; no future games | Open |
| P1 | Multi-sport collection and exact prices (#10) | Preserve fresh other-sport data, diagnose failed collectors, compare identical prop sides across scheduled refreshes | PR #493 deployed on #492 main; CI and revision verified; natural checkpoint recovery not observed |
| P1 | Private DFS results and archive compatibility | Preserve independent first captures; match official contest/slate and IDs; score equal entries; report incomplete standings separately | Open |
| P2 | Model/portfolio challengers | Pre-register baseline and held-out split; top-20/firsts, gaps and sample limits; prop paired calibration | Experimental only |

## Continuation

Initial baseline inspected 2026-12-30: main `1d8074b2d405d4da3754d5220efe0da3267bf264` (PR #490), matching Worker health tag. Existing offline CI discovers `scripts/*.test.mjs`; the saved Main integrity tests need no external connection. Next: verify the PR and live Pages cache route, then inspect fresh projection sourcing and exact archive/replay contract. Do not use a stale captured portfolio as a new capture.


Dec 30 continuation: main `a49556b0dab5b11ab4db70e3061d6d83bb2a298b` online. Cache-only 09:55 PT: current board 7,874 offers, 532 two-book Standard sides, 391 with history, zero confirmed or verified; no ranking promotion. Rebase #491 recovery onto current main, confirm CI and live tag; next inspect game-specific roster availability (NBA six matched events, zero positive confirmations; NHL five missing events) without new provider calls.

Dec 30 next availability repair: base `c864ebee4074b530a1cde5f972f32249d94a1233`; exact duplicate rows with benign ID-less alias falsely held; competing club alias could be discarded. Two red fixtures reproduced, three focused tests pass after repair. Certification remains open; require full CI, release and live positive evidence. No extra paid API requests.

Dec 30 #494 deployed and verified at 10:08 PT (tag `8d461cde73d8fc23459bba4a163b50fd532fd70c`, revision `023739ce-8f50-44c1-a937-a080c18cf969`, 892/892; live board predates release). Next #42/#43 and #25: guard combined NBA defensive totals in history, live grading and retained research; three offline regressions red before patch and green after. Cache-only grading baseline: 2,835 due, 2,204 graded, 631 pending, 76 overdue (74 no exact retained final, 2 absent player). Require CI and production verification; no retrospective grade rewriting or provider calls. Next scheduled full refresh 10:45 PT.

Dec 30 #495 deployed and verified (tag `11ceb6504f046a316f78d65fa16b973e9f9934c6`, revision `de49a43e-f06f-4cd2-85b2-84dc52150a3b`, 895/895). 10:30 PT cache-only board: 3,855 offers, 180 2+ books, 26 with history, zero confirmed/verified; NBA quotes aged out, NHL five unmatched games. New #7 defect: already-current retained clearance failed to inspect a newer exact inactive cached roster when injury snapshot missing. Three focused fixtures (one red before patch, all green after). Reuse one cache read per cleared sport; no provider requests or positive inference. Require full CI, deployed tag and real evidence; next full refresh 10:45 PT.

Dec 30 follow-up to #496: an exact schedule-only cached event can omit teams. Skip it in the inactive-roster scan and continue checking any complete matching row. The regression reproduced a throw on the merged base and covers both Picks delivery and scheduled reassessment. At 21:00 PT the cached board had no current offers. Automatic grading reported 2,398 of 2,880 due, 482 pending and 86 overdue (84 missing an exact final, two missing a player). Next: observe the next ordinary pregame board and prioritize exact retained-final coverage for grading.

Dec 30 verification priority: direct the existing late review toward an exact two-book Standard side at 60% or higher with usable history and participation as its only remaining blocker, when one is already present in the same review window. Preserve the existing earliest-game fallback, single reservation and UTC budget boundary. The 17:45 PT board had 220 exact two-book sides, 192 with history, 123 with history and confirmed participation, and 32 through statistical checks, all below 60%. Evening cache had no current offers. Measure the next ordinary slate before attributing any gain.

Dec 30 checklist #10: close a directional publication loophole. An existing finite score could publish with one retained sportsbook pair or missing approval metadata. Recheck two independent exact pairs, matching side probability and timed affirmative clearance at delivery in Picks and entry pool. Valid approval fixture still passes. Observe an ordinary pregame board before certification.

Dec 30 #43 cached replay: restrict the existing bounded D1 queue to players present in their validated exact final before applying the row limit. Regression reproduces an older absent-player cohort hiding a ready later game, then checks one exact settlement and an idempotent retry. Existing eight-game write bound and provider budget are preserved. Live pre-release: 2,398/2,880 graded; 86 overdue, 84 without an exact retained final. Next #42 priority is improving exact final retention and observing routine recovery.

Dec 30 #42/#43 recovery priority: among overdue events with equal retry clocks, use the existing occupied free lookup on a game with no usable exact retained final first. Keep the cooldown, one-in-four rotation and backlog ordering within a tie. Pre-release production showed 84 overdue forecasts across 28 missing exact finals, two missing players and zero cached candidates ready. No manual production grades were written.
