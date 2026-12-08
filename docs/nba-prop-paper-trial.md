# NBA prop paper trial

Use this audit to measure net return, not hit count. It never places an entry,
reads paid data, or assumes a sportsbook estimate is a PrizePicks probability.

Before the holdout begins, freeze the rule version, eligible markets, daily
selection policy, paper stake, baseline rule and window. Use the same stake
and comparable offer coverage for the LPPE and baseline policies. Treat no-play
days as no-play days, not missing cards. Do not select trials or adjust rules
after seeing final results.

Before the first game of every card, record the exact PrizePicks offer IDs,
line, side, tier, provider observation time, event start, and the gross returns
quoted for the exact combination at the fixed paper stake. Record a reference
to the source receipt or quote in private storage. Do not substitute a generic
Flex payout table, assume independent outcomes for same-game legs, or treat
a site “Win” label as profit. If the platform does not quote a payout by number
of hits for a particular combination, log coverage without grading it under
this schema.

Run `node scripts/benchmark-prop-paper.mjs trial.json`. Supply:

- `holdoutFrom`: ISO timestamp with a time zone.
- `cards`: Records with `id`, `mode: "paper"`, `policy`, `capturedAt`, integer
  `stakeCents`, `payoutEvidence`, and a `payoutCentsByHits` array indexed from
  zero to the number of legs. Each leg has `eventId`, `playerId`, `market`,
  `period`, `offerId`, `line`, `side` (MORE or LESS), `tier`, `observedAt` and
  `startAt`. Payout cents include any returned stake.
- `results`: Results keyed by `eventId`, `playerId`, `market` and `period`, with
  `status`, `settledAt`, verified numeric `value`, and an `evidence` reference.
  Voids, pushes, duplicate results and uncertain adjustments are ungraded.
  The audit withholds full-cohort ROI for a policy with any ungraded card.

Report sample size, coverage and net return alongside ROI. Compare across
multiple dates, not just one slate, and evaluate the same fixed rule on a later
unseen block. A positive paper result is not a guarantee of future profit.
