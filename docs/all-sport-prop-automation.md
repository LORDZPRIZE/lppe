# All-sport prop automation

The existing NBA PrizePicks refresh and evidence pipeline runs on its current budget. The separate **Board → Automatic all-sports research** panel reads a scheduled snapshot from an authorized no-cost source. Research rows never enter verified Picks or the NBA paper archive.

## Connect an authorized snapshot

Set `PROP_RESEARCH_FEED_URL` on the production Worker to an HTTPS JSON endpoint you or an authorized data partner publishes. Set `PROP_RESEARCH_FEED_TOKEN` as a Worker secret if the endpoint requires a bearer token. Only use this for lines you have permission to publish on LPPE. The existing 15-minute Worker schedule refreshes the research cache. The browser only reads the cache. No requests are made while the URL is unset. Use a separate endpoint and storage for previews.

The endpoint returns `{"offers":[...]}` with up to 2,000 sides and a body no larger than 1 MB. Each side supplies `league`, `player`, `market`, `period`, numeric `line`, `side` (`MORE` or `LESS`), `eventStart`, and the source's `observedAt` as ISO timestamps with time zones. `tier` is optional. The collector must preserve source observation times and distinguish full-game markets from quarters, halves, innings, maps, and other periods. The Worker ignores expired, started, malformed, and future-observed rows. Missing, stale, or failing sources have explicit states on the Board.

## Evidence needed before enabling a sport in Picks

- Exact board line, more/less side, tier, and observation time from an authorized source.
- Canonical athlete and event IDs and a sport-specific mapping for the stat and period. For esports, include match format and map scope. For combat sports, include the bout and round scope.
- Explicit pregame participation evidence for the same event. Team-sport injury reports can flag a hold. Individual sports and esports need draw, withdrawal, roster, or lineup evidence appropriate to the competition.
- Independent exact-line prices where available, or a separately evaluated, sport-specific forecast with a documented comparison baseline.
- Archived pregame forecasts matched to verified results, applying the platform rules for ties, voids, reboots, and stat definitions. Publish the sample size and calibration before promoting a model.

PrizePicks documents sport-specific rules in its Scoring Chart and identifies the official sources used for settlement. Start with one market at a time where results, availability, and same-line evidence can all be matched. Multi-sport ingestion does not establish forecast coverage or accuracy.
