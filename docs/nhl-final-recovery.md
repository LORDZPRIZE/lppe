# Private NHL official-final recovery audit (#42 and #43)

Use this when a completed NHL event is missing its exact cached final or its
player/stat row. It is deliberately an **offline, read-only operator tool**,
not another scheduled collector, a public results feed, or an automatic
production settlement writer.

## Inputs

- An authorized private SQLite export of the existing paper archive, including
  `pp_paper_latest_results` and immutable `prediction_key` values. Include all
  forecast rows for the relevant provider event/start tuples, not just the
  pending rows; previously graded athletes can establish event identity. Never
  put the export in GitHub, including PRs, issues, workflow logs or artifacts.
- A private JSON evidence manifest with `schedules` and `boxes` arrays. Each
  array contains a receipt of the form
  `{"source":"<exact official URL>","capturedAt":"<qualified ISO UTC time>","payload":{}}`.
  The payload must be the complete unmodified authorized official JSON response.
  Use the league's schedule endpoint
  `https://api-web.nhle.com/v1/schedule/YYYY-MM-DD` and corresponding final
  `https://api-web.nhle.com/v1/gamecenter/<official-id>/boxscore` receipts.
  Save every box for games at the identical scheduled UTC start, not only the
  suspected game. A source URL string does not authenticate a local file:
  the operator must establish the provenance and right to use each saved
  receipt independently. The script retrieves nothing.
- An explicit UTC audit time, after capture of the official evidence.

Run with Node 24, from the repository root, using paths outside the checkout:
    
```sh
node scripts/audit-nhl-official-finals.mjs \
  /private/paper.sqlite /private/nhl-receipts.json \
  /private/new-nhl-recovery-review.json 2026-12-27T17:00:00Z
```

The audit timestamp is an example; use the actual audit time. The archive
opens read-only. The output is newly created with mode 0600, will not replace
a prior report, and contains only exact pending-grade candidates keyed by
immutable prediction IDs plus source URL, observation time and SHA-256 of
serialized JSON payloads. Keep the source receipts and output private.

## Acceptance and limitations

The operator must verify complete, independently sourced evidence. The tool:

- validates capture/observation clocks, exact original prediction key,
  full-game NHL identity and the more-than-five-hours-due boundary;
- requires exact official and provider UTC start, the schedule's date, official
  game ID, home and away team IDs and abbreviations, and a completed, normal,
  non-limited `OFF` final;
- checks complete same-start game boxes, two distinct namespaced NHL athlete
  IDs with compatible official labels and no conflicting participant or
  duplicate provider-event mapping; a lone athlete cannot prove a game;
- requires positive official time on ice, explicit nonnegative integral shots
  on goal, points, assists, goals or saves, and consistent related totals
  when supplied; explicit zero is legal, missing is not zero;
- reuses existing settlement arithmetic for win/loss/push; never infers DNP,
  cancellation, voids, or any missing stat;
- holds unavailable or ambiguous evidence pending and never proposes a
  replacement for an already-settled key.

Before any subsequent authorized production import, compare the current exact
prediction keys and latest grades with the review output, recheck all source
receipts, discard rows since settled, and use an approved immutable,
pending-only archive writer recording source evidence and audit timestamps.
This tool produces **candidates only**. It does not alter automatic grading,
create private archive access, promote a model, claim recovered production
outcomes, or spend sports-provider credits.
