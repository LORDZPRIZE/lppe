# Data operations health
December 17, 2026 · release candidate

GET /api/data-health reads the already-written board/coverage cache and
checks the existing paper history D1 tables using SELECT EXISTS. It never
refreshes providers, requests paid credits, exports individual records or
writes history. An unknown or failed source is not an empty successful feed.

- Coverage: each configured core and exploratory sport appears, even when
  absent; distinguish the latest attempt from the last successful observation.
  This reports the existing schedule, not a claim of universal live coverage.
- Integrity: prefer fresh duplicate observations in aggregate coverage
  diagnostics, and reject incomplete malformed provider inventories.
- History: tolerate malformed cached arrays/quotes when appending paper
  history; existing immutable records and correction rules remain intact.
  Diagnostic checks show empty/populated/unavailable/inconsistent, not a
  validation of all historical records or private imports.
- Quota and cache: publish only the existing free-headroom decision,
  time-limited to recent cache observations. No account details, no new
  provider request, no scheduling or request-ceiling changes.
- Release checks: exercise scripts, worker and tests directories on the
  existing CI workflows; offline job isolates the regression suite from
  networking. Local: 414/414 passed with unmocked fetch disabled (Node 24);
  CI Node 22, deployment and production verification remain separate gates.

No ranking, scoring, model, recommendation, credentials, or historical data
changes. Do not mark master checklist items green until production evidence
and their other requirements are met.
