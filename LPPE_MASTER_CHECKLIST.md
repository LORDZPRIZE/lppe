# LPPE master checklist

Updated 2026-12-10. Baseline verification pending; outstanding does not imply existing code is absent. No objectives newly certified. Zero paid sports API calls initiated in this session.

Phase order: prop reliability; multi-sport collection; verified outcomes; historical database; model validation; DFS availability; DFS tournament modeling; commercial release.

Checkpoint: main master context retrieved; PR #82 open, draft, unmerged and not mergeable; its description reports evidence gate not wired into dashboard. Historical Pages preview succeeded but Worker preview failed. Next action: locate current prop-sport-coverage.js and dashboard ingestion, compare with PR #82, reproduce failures, inspect CI and Cloudflare bindings without paid provider requests. Do not merge draft blindly.

| ID | Objective | Status | Implementation / files / PR | Tests | Deployment | Blocker | Updated |
|---|---|---|---|---|---|---|---|
| 1 | Automatically retrieve available PrizePicks prop lines | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 2 | Expand projection coverage to all supported sports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 3 | Integrate additional authorized research and projection sources | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 4 | Compare sportsbook lines against PrizePicks lines | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 5 | Calculate individual MORE and LESS probabilities | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 6 | Calculate no-vig probabilities and expected value | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 7 | Automatically screen injured and inactive players | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 8 | Display ranked research candidates daily when sufficient evidence exists | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 9 | Explain why each candidate qualifies or fails | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 10 | Prevent stale or unverified projections from appearing current | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 11 | NBA | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 12 | NFL | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 13 | MLB | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 14 | NHL | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 15 | College football | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 16 | College basketball | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 17 | WNBA | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 18 | Soccer | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 19 | Tennis | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 20 | Golf | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 21 | MMA and UFC | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 22 | NASCAR and motorsports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 23 | Esports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 24 | All other sports currently offered by PrizePicks | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 25 | Last 5, 10, 15 and 20 game performance | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 26 | Season and career averages | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 27 | Opponent-specific performance | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 28 | Home and away splits | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 29 | Rest days and back-to-back games | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 30 | Projected playing time and usage rates | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 31 | Defensive matchup analysis | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 32 | Pace and game environment adjustments | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 33 | Weather and venue effects | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 34 | Starting lineup and rotation changes | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 35 | Line movement tracking | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 36 | Monte Carlo probability simulations | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 37 | Regression and statistical outlier detection | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 38 | Projection source accuracy weighting | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 39 | Historically calibrated confidence scores | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 40 | Automatically import pregame projections | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 41 | Save timestamped pregame projections | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 42 | Automatically collect final player statistics | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 43 | Match predictions against actual outcomes | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 44 | Import and analyze historical FanDuel contest CSVs | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 45 | Build a permanent historical PrizePicks results database | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 46 | Prevent duplicate records and incorrect player matching | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 47 | Automatically synchronize Cloudflare databases | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 48 | Track reliability of individual data sources | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 49 | Maximize existing data without additional paid API credits | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 50 | Eliminate injured and inactive players | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 51 | Improve slate-specific player projections | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 52 | Repair automatic slate detection and loading | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 53 | Improve FanDuel player ID matching | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 54 | Optimize salary-cap utilization | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 55 | Improve player exposure controls | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 56 | Improve lineup diversification | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 57 | Analyze projected player ownership | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 58 | Improve team stacking and player correlations | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 59 | Model tournament scoring distributions | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 60 | Analyze winning historical lineups | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 61 | Track lineup performance and ROI | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 62 | Improve late-swap functionality | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 63 | Validate roster formatting before CSV export | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 64 | Expand DraftKings compatibility | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 65 | Verify historical prediction accuracy | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 66 | Measure accuracy separately for every sport | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 67 | Measure accuracy separately for every prop category | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 68 | Compare predicted probabilities against actual outcomes | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 69 | Calculate Brier scores and probability calibration | 🟡 | Partial draft evidence in PR #82 | Not verified | Not verified | Integration and CI verification | 2026-12-10 |
| 70 | Perform out-of-sample historical backtesting | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 71 | Prevent future information from contaminating historical tests | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 72 | Identify systematic projection errors | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 73 | Recalibrate underperforming statistical models | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 74 | Compare LPPE against independent projection benchmarks | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 75 | Automatically refresh available research data | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 76 | Monitor GitHub for failed tests | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 77 | Monitor Cloudflare deployment failures | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 78 | Automatically detect stale or unavailable data sources | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 79 | Improve mobile loading speeds | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 80 | Repair CSV import and export regressions | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 81 | Create automatic database backups | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 82 | Establish reliable deployment rollback procedures | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 83 | Build a system health dashboard | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 84 | Generate daily model performance reports | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 85 | Improve the mobile application interface | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 86 | Create individual user accounts | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 87 | Implement secure authentication | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 88 | Protect API keys and sensitive information | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 89 | Verify commercial data licensing rights | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 90 | Verify Google Play eligibility | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 91 | Develop subscription management | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 92 | Create onboarding tutorials | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 93 | Complete security and performance testing | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
| 94 | Prepare the application for public release | 🔴 | Baseline audit pending | Not verified | Not verified | Pending inspection | 2026-12-10 |
