# CFP report audit (private research, not a production collector)

The CFP publishes game-specific participation statuses on its [official
availability page](https://collegefootballplayoff.com/sports/2026/12/8/reports).
The [reporting policy](https://collegefootballplayoff.com/documents/download/2026/12/14/2026-27_Student-Athlete_Availability_Reporting_Policy_FINAL.pdf)
describes a final game-day report approximately 90 minutes before kickoff.
A named Available designation describes dressing/being available, not
guaranteed offensive snaps or a successful prop. Ordinary non-playoff bowls
are outside that policy; projected depth charts, injuries and opt-outs may
support research but do not establish participation for unlisted players.

The official page's interactive archive confirms that source reports can
identify named positives, but neither a durable official machine-readable
feed nor exact per-report publication timestamp is yet established.
Public reading access is not commercial ingestion or redistribution
permission. The linked site terms restrict content use, and the data provider's
public reporting page is not a license to automate or redistribute it.
Keep this audit private and local; use synthetic or separately authorized
inputs. Do not activate a scheduled collector until the data source's
permitted use and reliable publication clock are verified. This is not a
new production endpoint and does not write KV, D1, or Picks.

## Local audit command

```sh
node scripts/cfp-availability-audit.mjs private-reviewed-report.json
node --test scripts/cfp-availability-audit.test.mjs
```

Input is an operator-reviewed snapshot, not arbitrary client-supplied data.
Require actual publication and capture times, including UTC offsets; never
infer them from scheduled deadlines or the time the page was accessed.
A report is for one game-day publication. Provide:

- `report`: `sourceUrl` (exact official HD Intelligence report link),
  `stage` ("game_day"), `publishedAt`, `capturedAt`, and `rows`
  (`athlete`, `team`, `opponent`, `gameDate` as YYYY-MM-DD,
  `jersey` as text, and exact `status`).
- `events`: independently matched provider fixtures (`competition` as
  "CFP", `eventId`, `eventStart` with offset, official `gameDate`,
  `home`, `away`). Include all potentially matching fixtures; do not select
  one just because the team names are similar.
- `athletes`: independently verified current roster identity (`name`,
  `team`, `jersey`, exact namespaced `playerId`, `verifiedAt`).
  Do not derive identity from a name-only prop quote.
- `injuries`: existing fresh normalized injury evidence with `status`,
  `observedAt`, and `records`. Feed failure or adverse matching evidence
  cannot be treated as clearance.
- `lines`: exact existing LPPE CFB lines with `league`, `eventId`,
  `eventStart`, `player`, `playerId`, `team`, `opponent`.

The audit refuses ambiguous fixtures/athletes, conflicting declarations,
non-CFP games, stale/future clocks, mismatched starts and unlisted players.
It calls the existing participation validator; it never changes the
model, history filters, confidence threshold, or pick verification.
The result is research-only diagnostics, not raw report content or
a verified-picks feed. All committed examples are synthetic.

Next acceptance: independently verify an actual published pregame report,
source permissions, official fixture/identity mappings and actual report
timestamps. Compare identical sides before/after using only authorized
captured evidence. A green code test is not a production participation gain.
