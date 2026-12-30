# LPPE engineering backlog

Operational queue only; the original numbered master and reliability checklists remain authoritative. Reassess at the start of each run; prioritize delivery and evidence, not cosmetics. No paid provider requests.

| Priority | Workstream | Exit evidence | Status |
| --- | --- | --- | --- |
| P0 | Saved NBA Main input integrity | Reject malformed cached salary, eligibility-position and game identity; accept genuine same-slate cache without paid refresh | PR #492 deployed; cache-only Dec 30 09:55 PT saved Main slate 138724, 209 players, six games; no new paid requests |
| P0 | NBA fresh projection coverage | Record fresh/eligible with source timestamps at capture and delivery; seek authorized free exact matches; separate FPPG; quantify gaps | Open; thin coverage remains independent of legality |
| P0 | #7 game-specific player availability | Fresh exact event/player confirmation, adverse status retained, multi-sport production evidence | Open; do not infer from missing injury report |
| P0 | #42/#43 final statistics and grading | Reconcile exact IDs and final records; track overdue and missing reason per cohort; immutable forecasts | Open |
| P1 | #25 historical logs | Verified 5/10/15/20-game usable coverage with dates, IDs and missingness; no future games | Open |
| P1 | Multi-sport collection and exact prices (#10) | Preserve fresh other-sport data, diagnose failed collectors, compare identical prop sides across scheduled refreshes | PR #491 candidate recovered live checkpoint safely; initial CI caught metadata-only fallback, corrected; retest on #492 main before merge |
| P1 | Private DFS results and archive compatibility | Preserve independent first captures; match official contest/slate and IDs; score equal entries; report incomplete standings separately | Open |
| P2 | Model/portfolio challengers | Pre-register baseline and held-out split; top-20/firsts, gaps and sample limits; prop paired calibration | Experimental only |

## Continuation

Initial baseline inspected 2026-12-30: main `1d8074b2d405d4da3754d5220efe0da3267bf264` (PR #490), matching Worker health tag. Existing offline CI discovers `scripts/*.test.mjs`; the saved Main integrity tests need no external connection. Next: verify the PR and live Pages cache route, then inspect fresh projection sourcing and exact archive/replay contract. Do not use a stale captured portfolio as a new capture.


Dec 30 continuation: main `a49556b0dab5b11ab4db70e3061d6d83bb2a298b` online. Cache-only 09:55 PT: current board 7,874 offers, 532 two-book Standard sides, 391 with history, zero confirmed or verified; no ranking promotion. Rebase #491 recovery onto current main, confirm CI and live tag; next inspect game-specific roster availability (NBA six matched events, zero positive confirmations; NHL five missing events) without new provider calls.
