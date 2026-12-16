# LPPE data source registry

## Existing reads and restrictions

- [PropLine documentation](https://prop-line.com/docs) covers the existing sports feed. Reuse the configured key within the existing free schedule, cooldown and per-slot budgets. Price polling includes PrizePicks as the line source only. The requested comparison set is DraftKings, FanDuel, BetMGM, Fanatics, BetRivers, Pinnacle and Hard Rock. A configured book can return no qualifying pair. Exclude plan-gated Caesars and bet365. Cached NBA supplemental quotes must pass identity, time, event, book deduplication and two-sided checks.
- Scheduled injury reads use the existing eight league mappings. KV holds live evidence. D1 stores current status and changes. Historical D1 rows alone cannot establish new participation. NBA, NFL and NHL also use existing game lineups. A projected lineup cannot clear a player. Require an explicit fresh game record and no conflicting holds. NHL saves need a confirmed starting goalie. Check exact report time, event, team and player where supplied. The live guard uses a 30-minute maximum. Additional source-specific tuning awaits validation.
- Existing ESPN NBA summaries, rosters and final boxes supply game-specific reports, minutes, DNP lists and roles. Cache reuse and bounded rotation limit history. Conference reports can link an explicit event and ESPN ID. Missing fields remain unknown.
- PropLine game logs and event stats support bounded research and final grading. Prioritize qualifying missing history and rotate leagues. Respect the free request allowance and provider cooldown. Never call a paid fallback on a cache miss.
- Cloudflare KV holds the retained board and tracker. Archive segments preserve past results separately from the 30-day active window. Avoid rewrites of prior published inputs. Archived counts start when recorded. Licensing and retention limits still apply.

## Coverage of the scheduled free board

| Leagues | Requested markets |
|---|---|
| NBA, WNBA, men's and women's college basketball | Points, rebounds, assists, threes, PRA |
| NFL, college football | Passing, rushing and receiving yards, receptions |
| MLB | Pitcher strikeouts, hits, total bases |
| NHL | Shots on goal, points, assists, goals, saves |
| Esports | Map 1 kills, research only without participation evidence |

Soccer, tennis, golf, MMA/UFC and unlisted sports lack an established complete free board, market, participant and result mapping here. Do not represent them as verified coverage. No new scraping, subscription or paid odds refresh. An empty slate cannot establish that a sport is unsupported year-round.


## December 15 · Expanded PropLine integration

Provider documentation: [market / official stat keys and period semantics](https://prop-line.com/docs), [tennis player markets](https://prop-line.com/tennis-odds-api), [soccer player markets](https://prop-line.com/soccer-odds-api), [shots on target](https://prop-line.com/odds-api/epl/shots-on-target), [pricing](https://prop-line.com/pricing).

- The existing bulk odds request now includes 31 additional research-only market keys across basketball, football, hockey and baseball, plus the documented goalie-saves alias. This does not add separate core odds requests.
- One exploratory read can replace one of three normal history reads, rotating EPL, La Liga and tennis. Skip during near-lock focus or reserved close review, missing quota headers, paid-plan quota, cooldown or fewer than 25 remaining requests. Read only the existing provider's documented odds endpoint; no paid resolution, historical odds or new API keys.
- Soccer adds shots, shots on target, fouls committed/drawn, and goalkeeper saves. Tennis adds per-player aces, double faults, games won and break points won. Exclude match totals and period/milestone markets from full-game player grading. These are prospective research integrations, not evidence that PrizePicks posts those sides.
- Bovada and BetOnline comparison quotes join the seven existing requested books. Reject source-declared copies, gated Caesars/bet365/Circa, DFS synthetic odds, stale prices, unmatched lines and one-sided markets. All comparisons retain existing freshness, exact event/player/line/period and no-vig checks.
- Free tier advertised at 1,000 daily requests; the actual account entitlement and returned data are not inferred from the documentation. No live paid-provider probe. Golf, combat sports, and additional leagues/markets remain unvalidated.

## December 15 · Remaining sport coverage discovery

- MMA/UFC: documented PropLine fighter significant strikes and takedowns, full-fight only, exact bout participant matching. Research-only; missing athlete IDs prevent paper grading. No MMA probabilities without fresh exact comparison quotes.
- Golf, cricket and motorsports: documented sport keys rotate through the free aggregate market coverage endpoint (three-day window, periods separated), replacing one existing exploratory history read. The inventory is not a live PrizePicks board or a recommendation. Unknown golf round-specific identifiers, tournament totals, racing and cricket stat/participant mappings are not guessed.
- Retain aggregate counts and latest/last-positive timestamps in the existing tracker write. Cache-only `/api/prizepicks/coverage` cannot initiate a provider request. No added quota, refresh slots, subscriptions or paid endpoint calls.
- UFC, golf, cricket and other non-team sports can have null athlete IDs in provider odds. Do not infer identity or grade unmatched records. Live delivered market coverage and settlement evidence remain to be observed.
