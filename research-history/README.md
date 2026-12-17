# LPPE persistent paper forecast research

This additive schema archives paper predictions independently of private paid-entry results. Do not commit private SQLite databases, source images, handles, or paid-entry records. A binding to the private history database is scoped to the existing scheduled Worker, not to a public read/write endpoint. The health route reports only whether the binding is configured.

Apply the SQL schema to a separate isolated preview D1 first. Use the configured preview database ID for remote development. Apply the same migration once to the production history DB, then verify its tables, indexes, views and triggers before deploying Worker code. Migration is idempotent; the forecast and settlement tables are append-only. Production contains no synthetic test data.

The existing scheduled cached board tracker captures up to ten displayed exact lines per Standard, Goblin and Demon tier. A forecast requires a stable player/event identity, mapped full-game market, valid line and probability, nonexpired observation and pregame timestamp. The first exact-line observation per model version is retained. No provider polling or approval thresholds are changed. Provider outcomes are reused only from existing exact final-box lookups; unmatched events remain pending, not wins or losses. Captured quotes are retained when present, and the market probability is not the proprietary model's calibrated success probability. Alternate tiers and unsupported markets may have incomplete coverage.

The tier-performance view reports half-line, first-per-event observations, separated by sport/tier/version. Missing outcomes do not enter proper scores. Comparison of versions is descriptive unless paired, out-of-sample cohorts and sample sizes justify it; use existing paired model scores and chronological validation gates. No automatic weight promotion or paid API usage.

Run:
- `node --test worker/paper-history-d1.test.mjs`
- `node --test scripts/*.test.mjs scripts/test-*.mjs worker/*.test.mjs`
- `python3 scripts/fanduel_archive_audit_test.py`

For a private local FanDuel archive:
`python3 scripts/fanduel_archive_audit.py /PRIVATE/path.sqlite --handle USERNAME --output /PRIVATE/report.json`
This uses settled official ranks and field evidence only. Matches exact entry/contest IDs and player sets against recovered exports; conflicting exports remain ambiguous. Empty/naive timestamps do not establish pregame provenance. Not a retrospective claim that current model weights improve results. The existing DFS benchmark requires complete, versioned, pre-lock inputs and paired portfolios for a valid optimizer comparison.
