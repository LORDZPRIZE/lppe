# LPPE research integration checklist

Updated: 2026-12-10

## Environment and repository

- [x] Inspected `development/research-integration`; baseline commit: `c6075a8207dc398f8b16c0dbc14ca26d96318ee2`.
- [x] Created isolated Cloudflare D1 `lppe-research`; database ID: `09d53aee-18ff-45bb-b7cf-7fb60fed81c8`.
- [x] Installed and verified the current five-sport schema and coverage view in D1.
- [x] Bound `RESEARCH_DB` in Pages Preview only. Production remains on `main` with no research binding.
- [x] Restricted Pages preview branch selection to `development/research-integration`; preview deployment must still be triggered and verified.
- [ ] Confirm the preview build deploys and `/api/research/coverage` responds against D1.

## Historical records

- [x] Located the private SQLite archive and relevant FanDuel leaderboard sources in local scratch storage.
- [x] SQLite source integrity: `ok`; foreign-key violations: `0`.
- [x] Independently counted source data: 5 supported contests (3 NBA, 1 NFL, 1 CFB), 1,168 player results, 301,785 entry rows in the private vault.
- [x] All 1,168 stored player result rows have actual points; 301,083 of 301,785 entries have points.
- [x] Added a privacy-filtered SQL exporter with source-integrity checks and idempotent primary-key inserts. It emits contest/player aggregates only; it never reads private handles, entry names, entry IDs, lineups, fees, or payouts.
- [ ] Import the sanitized historical records into D1 and verify D1 totals against independent source aggregates.
- [ ] Add only reviewed player identity crosswalks; no identity inference has been persisted yet.
- [ ] Compare CSV source hashes with the archived-source manifest and reconcile any overlapping or changed exports.

## Application, checks, and delivery

- [x] Added a five-sport historical coverage page with aggregate-only display and explicit privacy scope.
- [x] Added endpoint tests for no binding, success, and generic database failure handling.
- [x] Added SQLite schema, foreign-key, bounds, privacy-filter, import, and rerun deduplication tests.
- [ ] Run the full required LPPE regression suite and address failures attributable to this change.
- [ ] Push tested code to `development/research-integration`; record resulting commit and GitHub Actions status.
- [ ] Verify the isolated Pages preview and database coverage response after deployment.
- [ ] Production deployment and merge remain blocked pending separate user approval.

## Verified results and blockers

- Test results: research-focused tests pass (4 Node tests; 4 Python unittest cases via integration test).
- D1 before historical import: 0 contests in each of NBA, NFL, MLB, CFB, and NHL.
- No production deployment or merge was performed.
- Current blocker: historical records have not yet been loaded into D1; a development preview must deploy first so the endpoint can be checked before importing.
