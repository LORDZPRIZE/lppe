# Private submitted-prop reconciliation (offline)

The existing forecast benchmark and paper-card replay remain unchanged. This
additional adapter audits submitted selection records, not a prospective holdout
and not a recommendation or eligibility gate. Never place private inputs or
outputs in Git. No network access is needed.

Run `node scripts/audit-submitted-props.mjs /private/input.json > /private/report.json`.
The JSON object requires zoned ISO `asOf`, explicit `modelVersion`, and four
arrays: `submissions`, `forecasts`, `finals`, `benchmarks`.

* Identity fields: sport, eventId, playerId, market, period, startAt. All IDs must
  be canonical, verified and namespaced in the private export; a name or screenshot
  share date is not an ID or event date. Offer records additionally require
  offerId, tier, side (MORE/LESS), numeric line.
* Submissions: stable observationId (one per submitted entry leg, not per image),
  entryId, submittedAt, evidence, and grade (win/loss/push/void/dnp/pending).
  An unbound screenshot may retain only its local observationId, grade and
  descriptive text; it is counted as submitted evidence, never scored as model
  accuracy. Resolve duplicate views in private manually; never collapse distinct
  platform entry IDs merely because their selections match.
* Forecasts: modelVersion, source, evidence, observedAt, capturedAt, quoteExpiresAt, probability
  (0–1), optional numeric projection and availability as captured. Select earliest
  eligible model capture before submission/start, not highest confidence.
* Finals: official sourceType, evidence, status (final/void/dnp), settledAt,
  numeric value for final. Conflicting official or submitted outcomes are held.
* Benchmarks: independent source, evidence, observedAt matching the original
  offer observation, capturedAt by submission, quoteExpiresAt after submission, decimal moreDecimal/lessDecimal
  both greater than 1, optional numeric independently captured projection.
  The paired binary score calculates margin-free probability from both sides.
  Source/reference fields must be validated by the importing operator; the tool
  cannot authenticate a document or prove independence from a string.

Repeated selections are retained in submitted-leg counts but only the first
verified submission per exact event/athlete/market/period/start/side/line can
be scored. Conflicting duplicates fail closed. Push/DNP/void and integer
thresholds are excluded from binary calibration; use the existing three-class
forecast benchmark for push-aware evaluation. Report model-only coverage and
paired Brier/log loss/calibration on identical rows; numeric projection errors
are paired and grouped by sport/market/period. No imputations or invented
probabilities. These submitted selections are correlated and selection-biased;
do not promote models on this sample. Keep original paper trial cohorts separate.

Official DNPs are also inventoried by whether a matching pregame record exists, and retain the captured availability status without treating it as proof that a late absence was knowable.
