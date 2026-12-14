# Production status · December 14, 2026

[Live app](https://lppe.pages.dev/) · [Worker health](https://lppe-api.lord-joseph.workers.dev/health) · [Cached picks](https://lppe-api.lord-joseph.workers.dev/api/prizepicks/picks?cached=1) · [FanDuel](https://lppe.pages.dev/fanduel.html)

## Pacific time snapshots

| Metric | 1:39 PM baseline | 1:50 PM after scheduled 1:45 PM refresh |
|---|---:|---:|
| Fresh same-day sides | 5,847 | 5,784 |
| Standard sides with two or more books | 688 | 780 |
| Matched with history | 570 | 634 |
| Matched with confirmed participation | 0 | 0 |
| Verified | 0 | 0 |
| Ranked research leans | 10 | 10 |

These observations come from different times and quote sets. They cannot isolate a code effect. Of 9,846 retained sides, 4,062 were later dates. Of 5,784 today, 1,089 were standard and 813 had an exact fresh price. The 780 matched sides had 527 expected, 112 player not listed, 72 game not listed, 47 day-to-day, 12 out, 8 questionable and 2 roster holds. None reached 60% even when ignoring participation. The history stage retained 81.3% of matched sides. Participation retained zero of those 634.

| League | Standard | Matched | History |
|---|---:|---:|---:|
| NBA | 908 | 666 | 614 |
| NFL | 49 | 42 | 5 |
| NHL | 106 | 72 | 15 |
| Men's college basketball | 26 | 0 | 0 |

## Release checks

The live health tag matched bf52fb4d022d47d5b1ffc2f99b1fb745d17155cd, Worker revision 0aed4942-a950-4c13-b53e-e9a039946ef3. Desktop search showed complementary probabilities on both sides and agreement moving from 5/5 to 7/7 without missing values. The dashboard still showed ten research leans and zero verified. New publication scoring requires a later collection and settlement. A separate offline scenario covering eight leagues passed with explicit clearance and rejected all eight with injury holds. It cannot establish real confirmations.

FanDuel displayed 281 players, eight games and CSV controls. No entry was submitted. No paid sports request was made by this work. No provider billing ledger was independently inspected. A production response does not establish the integrity of every historical D1 row. See [remaining tasks](LPPE_PROP_ENGINE_CHECKLIST.md) and [measured performance](LPPE_MODEL_VALIDATION.md).

