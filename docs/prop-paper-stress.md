# NBA points paper stress test

This offline experiment does not change LPPE eligibility or rankings, query
providers, or submit an entry. Run with Node:

    node scripts/prop-paper-stress.mjs frozen-pregame-input.json

Input has an ISO timestamp with timezone named `asOf`, an `offers` array, and
an optional `paperGroups` array of {name, legs}. A leg references one offer by
{eventId, id, side}. An offer requires:

- Exact `eventId`, `id`, `playerId`, `line`, `side` (MORE or LESS),
  `startAt`, `observedAt`, `source`, NBA `sport`, points `market`,
  full_game `period`, and standard `tier`. A public preview without an exact
  current offer is not sufficient. The first pilot uses half-point lines only.
- `base`: pregame `points` and `minutes`, `modelVersion`, `observedAt` and
  `source` from the same saved scenario. A sportsbook line is not a model forecast.
- `availability`: pregame `observedAt` and `source`, with either
  `status: "none_identified"` (documented check found no relevant uncertain
  teammate return) or `status: "modeled"` with `teammateId` and a supported
  `returnPoints` projection. If missing, leave it missing; it stays unassessed.

For MORE the test raises the line by 0.5 and removes two assumed minutes.
For LESS it lowers the line by 0.5 and adds two. The simple minute perturbation
holds the scoring rate constant, including in the separately supplied teammate
scenario. It is neither a distribution nor a forecast with known error.
"Holds under test" only means every tested margin remained positive.
A paper group flags overlap by player, game, same player/market, and the same
teammate return within one game. No flags is not proof of independence.

Freeze the earliest eligible observation and input hash before tipoff, including
fragile and unassessed rows, rather than keeping just observations that hold.
Grade exact original lines using verified final box scores. Keep MORE and LESS
separate. Report the starting count, unassessed count, qualifying sample and
distinct games. Compare held and fragile groups on the same pregame universe
without changing the thresholds mid-trial. Do not report modeled correlation,
payouts, or profitability from this test alone.
