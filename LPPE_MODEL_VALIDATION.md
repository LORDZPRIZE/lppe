# LPPE model validation

## Decision policy

Use exact pregame lines and independent two-sided prices. Remove margin per book before taking a median. Both sides on integer lines are conditional on no push. Verification requires explicit participation and all applicable statistical, identity, freshness and agreement checks. Keep the 60% minimum. Research tiers start at 52%, 55%, 60% and 65%. Pass applies below 52%. A tier is never approval.

## December 14 replay at 1:50 PM Pacific

The retained 30-day report showed 65 wins and 47 losses with 72 pending for leans. These sides can be correlated. For the descriptive replay use the first qualifying pregame capture per league and event within each cohort. Exclude missing time evidence, future grades, pushes, voids and unresolved outcomes.

| Minimum | Wins / graded |
|---|---|
| 50%, 52% | 15 / 24 |
| 53% | 11 / 18 |
| 54% | 7 / 13 |
| 55% | 4 / 8 |
| 56%, 57% | 2 / 3 |
| 58% | 2 / 2 |
| 59% | 1 / 1 |
| 60%, 62%, 65%, 70% | No qualifying finals |

At 52%, observed 62.5% versus expected 53.5%, Wilson 95% interval 42.7%–78.8%, Brier 0.241 and log loss 0.676. The interval is wide. Overlapping cutoffs and selection bias preclude a claim of improvement. No reliable stake, payout and entry composition history supports ROI or EV.

## Promotion and research

Hold thresholds fixed. The separate walk-forward calibration check learns only from outcomes graded before each capture. Require independent later events and improved Brier and log loss before considering promotion. A replay is descriptive. Report sample sizes, observed minus expected, confidence intervals and cohort gaps. Compare only contemporaneous model and price observations. Incomplete legacy metadata can leave cohorts empty.

Enumerate the available weighted scenarios exactly instead of duplicating a small pool 10,000 times. NBA combines observed minutes and production rates with capped sensitivity. Other supported logs retain paired observations. Shrink teammate differences toward zero and use the best-supported absence split once. Avoid adding overlapping opponent or travel adjustments. These estimates do not change approvals. Neither method reconstructs unobserved injury, foul, overtime, weather or joint player outcomes.


## December 15 · Paired sportsbook and scenario research

Use only original timestamped two-sided price pairs from the retained pregame tracker, and reproduce the no-margin probability from those American odds. Reject expired, future, synthetic, conflicting alias, unidentified and mismatched observations. Limit to standard half-lines with explicit final win/loss and one first observation per sport, market, book and event. Compare each book on the same sample to the median of at least two *other* canonical books. Brier and log loss are paired; small samples are collecting, not a book ranking.

Evaluate fixed market/scenario blends of 75/25 and 50/50 on the same retained half-line observations by sport, market and model version. Use disjoint earlier and recent 14-day windows and one event per group (no learned weights). Fifty events per window is a review threshold, not validation of an advantage. Neither report changes approval thresholds or ranking. New providers require authenticated, authorized access within existing free provider ceilings; additional sources are not claimed.
