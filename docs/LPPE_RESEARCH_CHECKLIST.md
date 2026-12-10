# LPPE research integration checklist

Updated: 2026-12-10

## Environment and repository

- [x] Inspected `development/research-integration`; baseline commit: `c6075a8207dc398f8b16c0dbc14ca26d96318ee2`.
- [x] Created isolated Cloudflare D1 `lppe-research`; database ID: `09d53aee-18ff-45bb-b7cf-7fb60fed81c8`.
- [x] Installed and verified the five-sport schema, coverage view, and unique source-hash index in D1.
- [x] Bound `RESEARCH_DB` in Pages Preview only. Production remains on `main` with no research binding.
- [x] Restricted Pages preview branch selection to `development/research-integration`.
- [x] Implementation commit: `61a37e70adadc2745cdb1faea6f878d09f2da19d`.
- [x] GitHub Actions Production readiness run: completed successfully.
- [x] Preview deployment: [https://53b9c29d.lppe.pages.dev/research](https://53b9c29d.lppe.pages.dev/research). `/api/research/coverage` returned HTTP 200 and status `ok` for all five sports.

## Historical records

- [x] Located the private SQLite archive and relevant FanDuel leaderboard sources in local scratch storage.
- [x] SQLite source integrity: `ok`; foreign-key violations: `0`.
- [x] Independently counted 5 supported contests (3 NBA, 1 NFL, 1 CFB), 1,168 player results, and 301,785 entry rows in the private vault.
- [x] All 1,168 stored player result rows have actual points; 301,083 of 301,785 entries have points.
- [x] Verified the SHA-256 digest of each archived compressed source against its stored original bytes.
- [x] Added a privacy-filtered, idempotent SQL exporter that reads contest totals and player results only. It never selects private handles, entry names, entry IDs, lineups, fees, or payouts. A privacy scan of the generated SQL passed.
- [x] Added a reviewed-crosswalk exporter that validates exact imported player IDs/names and explicit evidence before producing identity-map SQL.
- [ ] Import the sanitized historical records into D1 and independently verify D1 totals. D1 currently contains zero contest/player records.
- [ ] Add only reviewed player identity crosswalks; no mappings have been persisted.
- [ ] Establish a repeatable remote ingest channel and source-change reconciliation for future CSV imports.

## Application and verification

- [x] Added a five-sport historical coverage page with aggregate-only display and explicit privacy scope.
- [x] Added endpoint tests for unconfigured storage, success, and generic database failure.
- [x] Added SQLite schema, foreign-key, bounds, privacy-filter, import, and rerun-deduplication tests.
- [x] Full release regression suite: 205 passed, 0 failed. One stale existing test expectation was updated to match the current daily research payload contract.
- [ ] Add recurring/operational D1 integrity monitoring beyond the automated integration tests.
- [ ] Production deployment and merge remain blocked pending separate user approval.

## Changes and blockers

- Preview and endpoint work without exposing personal contest/portfolio data. The dashboard displays aggregate counts only.
- No production deployment, merge, paid service, or additional provider request occurred.
- Current blocker: historical SQL has been generated and validated locally but is not yet loaded into D1.