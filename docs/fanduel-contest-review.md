# LPPE FanDuel contest review

This module audits historical FanDuel contest entries and player exposure for a specific username. It is **post-slate descriptive research**, not a projection model. It does not modify the deployed optimizer, and no live decision weights are changed until validated against pre-lock inputs on held-out slates.

Run:

```bash
python3 scripts/fanduel_contest_review.py leaderboard_136799-281589257.csv --username Stayonthesidelinez --output review.json
```

The leaderboard provides gross payouts but does not itself establish contest entry fees or net ROI. Player outcomes and top-20 lineup appearances are hindsight only. Historical results must not be used as pre-lock inputs. The source file is FanDuel, regardless of older local report labels.


## Saved results history

When a user reviews a leaderboard, LPPE saves one contest summary in that browser's local storage. The history panel also accepts several prior leaderboard CSVs in one batch. Re-uploading the same contest entries updates that record instead of counting them twice. The summary reports entry fees, gross prizes, net return, ROI, cash rate, best rank, and entry IDs. Attach the LPPE lineup review CSV to keep its projection source and timestamp coverage with the contest record. Use **Export history JSON** and **Restore history** to back up or move the history to another browser. This client-side history does not upload user data or change projection weights; use settled contests and pre-lock inputs for separate, validated model calibration.

## Private Historical Vault database

For permanent storage, run the SQLite importer with Python 3.9 or newer. Pass only
FanDuel leaderboard exports named `<slate-id>-<contest-id>.csv` or
`leaderboard_<slate-id>-<contest-id>.csv`. The IDs come from the filename.
Sport comes from the CSV sport field or a recognized token in the contest name.
The start time is stored as written by FanDuel.

```bash
python3 scripts/fanduel_history_vault.py vault.sqlite3 leaderboard_137125-281697798.csv \
  --username STAYONTHESIDELINEZ --export-history lppe-fanduel-contest-history.json
```

Keep the database private. It contains the full field, including entry names and
raw exports. Each import is atomic. Matching source SHA-256 values are skipped,
and a different export for an existing contest is reported for reconciliation
before it can replace any results. The `sources` table retains gzip-compressed,
byte-for-byte originals. `entries` retains FanDuel roster slots and player IDs
as JSON, and `players` retains salary, ownership and actual points. Missing
lineups or values stay null.

Query `verified_contest_roi` for contest returns and `cumulative_roi` for
cost-weighted totals, using the lowercase FanDuel handle. Money columns use
integer cents. Missing fees or unsettled results are excluded from verified ROI.
The JSON export includes only the selected user's entries. Load it in
**Historical Vault → Restore history** on the FanDuel dashboard.

## Automatic NBA projection archive

The scheduled LPPE Worker checks the existing public Daily Fantasy Fuel NBA
projection source every 15 minutes from 9 a.m. Eastern. It saves snapshots
within four hours of a verified upcoming lock, with the source update time,
capture time and slate lock time. The source update must be at most two hours
old. Repeated downloads of the same source version for a slate reuse its
existing archive record.

A verified FanDuel Main snapshot uses official player IDs from the existing
salary cache. The public preview uses the projection feed's IDs and its
ESPN-confirmed upcoming games. Use official-ID snapshots for direct FanDuel
contest replay. Treat preview snapshots as coverage for player-level research
until their IDs and slate are reconciled. The scheduled job uses the public
projection and schedule sources plus the cache-only salary recovery route.
Missing projections stay null. No final scores enter this archive.

Find saved JSON under **FanDuel → Review → Historical Vault → Archived NBA
pre-lock projections**. The date uses Eastern time, and the snapshot labels
display in the browser's time zone. Automatic capture starts at deployment and
covers NBA. Previously closed contests require separate, timestamped originals
for replay.
