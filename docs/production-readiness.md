# LORDZPRIZE production readiness

## December 6, 2026

The first GitHub Actions [readiness run](https://github.com/LORDZPRIZE/lppe/actions/runs/47692005940) passed the five HTML and PWA smoke tests. The expanded workflow runs the full offline regression suite on development pushes and pull requests. Its manual production probe also checks the deployed Pages routes, Worker release metadata, D1-backed availability and sync freshness for all configured injury leagues. The probe reads saved data without refreshing sports providers.

Run the same checks locally with Node 22.

```sh
node --test scripts/*.test.mjs scripts/test-*.mjs worker/*.test.mjs
node --test scripts/check-production-health.mjs
```

The offline suite uses the actual availability SQL migration with in-memory SQLite and mocked PropLine responses. It exercises wrong and missing counts, duplicate provider rows, status normalization, outages and recovery, D1 route failures, source attribution, filtered exports and history. It passed 137 tests locally before review. The live probe passed five checks against the pre-change production revision, with recent successful checks for all eight configured injury leagues.

## Release and rollback

- Require the readiness and existing regression checks on the proposed commit before merging. Review evaluated checks and current branch protection in GitHub.
- Record the running Worker revision and Git SHA from `/health` and the previous successful production Pages deployment before merging. At the start of this milestone the Worker reported revision `c4a21102-dacc-41be-8043-c045715c7c54` and Git SHA `f2d0eb3be8c6c69b41b6c352e67103174968621e`.
- Verify both production services after release. Set `EXPECTED_SHA` to the deployed main commit when running the live probe. Check that FanDuel and the availability page serve the new assets and confirm at least one post-release sync.
- On a verified regression, revert the release on main and use the previous production deployment for immediate recovery if needed. Cloudflare supports separate Worker and Pages rollbacks. Recheck the Worker version, Pages routes and the D1-backed endpoint after recovery. This change requires no schema migration or new resource.

[Worker rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) · [Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/)

## Availability dashboard follow-up

The dashboard reads all current records in 300-record API batches and shows 100 rows per page. Search and filters cover the complete loaded report. The original API request and CSV export retain their contracts. The dashboard keeps its last complete report if a later batch fails.

League freshness is evaluated separately using the latest saved run for each league. A successful check remains current for up to 45 minutes. Failed, stale, unconfigured and missing checks are displayed separately. The 45-minute window is a dashboard indicator and the FanDuel build threshold is handled by its own checks.

The release regression suite covers pagination beyond the legacy cap, records with identical player names, repeated IDs across different leagues, filtered paging and invalid cursors.

## Remaining work

- Add mobile browser coverage for frontend connectivity, console errors, internal links, accessibility and performance. Confirm branch protection and capture the Pages rollback deployment.
- Review the existing FanDuel freshness threshold and add production verification for dashboard paging and per-league freshness after release.
- Make sync publication atomic across each league's D1 writes, and retain full snapshots per interval if the available write budget permits. The existing history stores hourly snapshots.
- Confirm redistribution and commercial-use rights before expanding sports data providers or a paid product.
- Review the proposed Android feature set against the [Google Play real-money and DFS policy](https://support.google.com/googleplay/android-developer/answer/9877032). Eligibility for LPPE's exact combination of props, contest tools and exports remains unverified.
