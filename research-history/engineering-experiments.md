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
