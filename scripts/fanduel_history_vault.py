#!/usr/bin/env python3
"""Import settled FanDuel leaderboards into a private, portable SQLite database."""

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import re
import sqlite3
from decimal import Decimal
from pathlib import Path


FILENAME = re.compile(r"(?:leaderboard_)?(\d+)-(\d+)\.csv", re.I)
PLAYER = re.compile(r"(.+?) \((\d+-\d+)\)")
PICK = re.compile(r"(\S+) (.+?) \((\d+-\d+)\)")
SPORT = re.compile(r"\b(NBA|WNBA|NFL|CFB|CBB|MLB|NHL|PGA|NASCAR|MMA|UFC|MLS|EPL)\b", re.I)

SCHEMA = """
CREATE TABLE IF NOT EXISTS contests (
    contest_id TEXT PRIMARY KEY, slate_id TEXT NOT NULL, name TEXT NOT NULL,
    sport TEXT, slate TEXT, starts_at TEXT, fee_cents INTEGER, seats_filled INTEGER,
    metadata_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sources (
    sha256 TEXT PRIMARY KEY, contest_id TEXT NOT NULL REFERENCES contests(contest_id),
    filename TEXT NOT NULL, original_gzip BLOB NOT NULL,
    imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS entries (
    contest_id TEXT NOT NULL REFERENCES contests(contest_id), entry_id TEXT NOT NULL,
    entry_name TEXT NOT NULL, handle TEXT NOT NULL, rank INTEGER, points REAL,
    payout_cents INTEGER, lineup_json TEXT,
    PRIMARY KEY (contest_id, entry_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS entries_handle ON entries(handle, contest_id);
CREATE TABLE IF NOT EXISTS players (
    contest_id TEXT NOT NULL REFERENCES contests(contest_id), player_id TEXT NOT NULL,
    name TEXT NOT NULL, position TEXT, salary INTEGER, ownership_pct REAL, actual_points REAL,
    PRIMARY KEY (contest_id, player_id)
) WITHOUT ROWID;
CREATE VIEW IF NOT EXISTS contest_performance AS
SELECT e.handle, e.contest_id, COUNT(*) AS entries, MIN(e.rank) AS best_rank,
       AVG(e.points) AS average_points,
       CASE WHEN COUNT(e.payout_cents) = COUNT(*) THEN SUM(e.payout_cents) END AS payout_cents,
       COUNT(CASE WHEN e.payout_cents > 0 THEN 1 END) AS cashes,
       c.fee_cents * COUNT(*) AS fees_cents,
       COUNT(e.points) = COUNT(*) AND COUNT(e.rank) = COUNT(*)
           AND COUNT(e.payout_cents) = COUNT(*) AS settled
FROM entries e JOIN contests c USING (contest_id)
GROUP BY e.handle, e.contest_id;
CREATE VIEW IF NOT EXISTS verified_contest_roi AS
SELECT *, payout_cents - fees_cents AS net_cents,
       1.0 * (payout_cents - fees_cents) / NULLIF(fees_cents, 0) AS roi
FROM contest_performance
WHERE settled AND fees_cents IS NOT NULL;
CREATE VIEW IF NOT EXISTS cumulative_roi AS
SELECT handle, COUNT(*) AS contests, SUM(fees_cents) AS fees_cents,
       SUM(payout_cents) AS payout_cents, SUM(net_cents) AS net_cents,
       1.0 * SUM(net_cents) / NULLIF(SUM(fees_cents), 0) AS roi
FROM verified_contest_roi GROUP BY handle;
"""


def normalize_handle(name):
    return re.sub(r"\s*\(\d+/\d+\)\s*$", "", name).strip().lower()


def money_cents(value):
    if not value.strip():
        return None
    cents = Decimal(value.replace("$", "").replace(",", "").strip()) * 100
    if not cents.is_finite() or cents != cents.to_integral_value() or cents < 0:
        raise ValueError(f"Invalid currency amount: {value!r}")
    return int(cents)


def number(value):
    text = value.strip()
    if text.lower() in {"", "null"}:
        return None
    result = float(text.removesuffix("%"))
    if not math.isfinite(result):
        raise ValueError(f"Invalid number: {value!r}")
    return result


def optional_int(value):
    return int(value.replace(",", "").strip()) if value.strip() else None


def parse_lineup(value):
    if not value.strip():
        return None
    picks = []
    for item in re.split(r"(?<=\)),\s+", value):
        match = PICK.fullmatch(item)
        if not match:
            raise ValueError(f"Unrecognized lineup slot: {item!r}")
        slot, name, player_id = match.groups()
        picks.append({"slot": slot, "name": name, "playerId": player_id})
    return json.dumps(picks, ensure_ascii=False, separators=(",", ":"))


def import_leaderboard(db, file):
    identity = FILENAME.fullmatch(file.name)
    if not identity:
        raise ValueError("Expected a FanDuel filename containing slate ID and contest ID.")
    slate_id, contest_id = identity.groups()
    original = file.read_bytes()
    digest = hashlib.sha256(original).hexdigest()
    same_source = db.execute("SELECT contest_id FROM sources WHERE sha256 = ?", (digest,)).fetchone()
    if same_source:
        if same_source[0] != contest_id:
            raise ValueError("These bytes are already linked to a different contest ID.")
        return False

    with io.TextIOWrapper(io.BytesIO(original), encoding="utf-8-sig", newline="") as stream, db:
        # The first write locks the contest identity for the entire import transaction.
        db.execute("INSERT OR IGNORE INTO contests VALUES (?, ?, '', NULL, NULL, NULL, NULL, NULL, '{}')",
                   (contest_id, slate_id))
        if db.execute("SELECT slate_id FROM contests WHERE contest_id = ?", (contest_id,)).fetchone()[0] != slate_id:
            raise ValueError("Contest ID is already associated with another slate.")
        if db.execute("SELECT 1 FROM sources WHERE contest_id = ?", (contest_id,)).fetchone():
            if db.execute("SELECT 1 FROM sources WHERE sha256 = ?", (digest,)).fetchone():
                return False
            raise ValueError("A different export already exists for this contest. Reconcile the two sources before replacing results.")

        rows = csv.DictReader(stream)
        required = {"Rank", "EntryId", "EntryName", "Points", "Lineup", "Won", "Contest Info",
                    "Contest Value", "Player", "Roster Position", "%Drafted", "FPTS", "Salary"}
        if not required.issubset(rows.fieldnames or ()):
            raise ValueError("Missing FanDuel leaderboard columns.")
        metadata = {}
        players = {}
        entry_count = 0

        def entries():
            nonlocal entry_count
            for row in rows:
                label = row["Contest Info"].strip()
                if label:
                    value = row["Contest Value"].strip()
                    if metadata.setdefault(label, value) != value:
                        raise ValueError(f"Conflicting contest metadata for {label}.")
                raw_player = row["Player"].strip()
                if raw_player:
                    match = PLAYER.fullmatch(raw_player)
                    if not match:
                        raise ValueError(f"Unrecognized player: {raw_player!r}")
                    name, player_id = match.groups()
                    player = (contest_id, player_id, name, row["Roster Position"].strip() or None,
                              optional_int(row["Salary"]), number(row["%Drafted"]), number(row["FPTS"]))
                    if players.setdefault(player_id, player) != player:
                        raise ValueError(f"Conflicting stats for player {player_id}.")
                if row["EntryId"].strip():
                    entry_count += 1
                    yield (contest_id, row["EntryId"].strip(), row["EntryName"].strip(),
                           normalize_handle(row["EntryName"]), optional_int(row["Rank"]), number(row["Points"]),
                           money_cents(row["Won"]), parse_lineup(row["Lineup"]))

        db.executemany("INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?)", entries())
        db.executemany("INSERT INTO players VALUES (?, ?, ?, ?, ?, ?, ?)", players.values())
        filled = optional_int(metadata.get("Seats Filled", ""))
        if not entry_count or (filled is not None and filled != entry_count):
            raise ValueError(f"Found {entry_count} entry rows, expected {filled or 'a nonempty leaderboard'}.")
        name = metadata.get("Contest Name") or file.stem
        sport = SPORT.search(name)
        db.execute("""UPDATE contests SET name=?, sport=?, slate=?, starts_at=?, fee_cents=?,
                   seats_filled=?, metadata_json=? WHERE contest_id=?""",
                   (name, metadata.get("Sport") or (sport[1].upper() if sport else None),
                    metadata.get("Slate"), metadata.get("Start Time"),
                    money_cents(metadata.get("Entry Fee", "")), filled if filled is not None else entry_count,
                    json.dumps(metadata, ensure_ascii=False), contest_id))
        db.execute("INSERT INTO sources (sha256, contest_id, filename, original_gzip) VALUES (?, ?, ?, ?)",
                   (digest, contest_id, file.name, gzip.compress(original, compresslevel=6, mtime=0)))
    return True


def to_dollars(cents):
    return cents / 100 if cents is not None else None


def history_records(db, username):
    handle = normalize_handle(username)
    for row in db.execute("""SELECT p.*, c.*, s.filename, s.imported_at
                             FROM contest_performance p JOIN contests c USING (contest_id)
                             JOIN sources s USING (contest_id) WHERE p.handle=?
                             ORDER BY c.starts_at DESC, c.contest_id DESC""", (handle,)):
        entries = [
            {"entryId": e["entry_id"], "entryName": e["entry_name"], "rank": e["rank"],
             "points": e["points"], "payout": to_dollars(e["payout_cents"]),
             "lineup": json.loads(e["lineup_json"]) if e["lineup_json"] is not None else None}
            for e in db.execute("SELECT * FROM entries WHERE contest_id=? AND handle=? ORDER BY rank, entry_id",
                                (row["contest_id"], handle))
        ]
        ids = sorted(e["entryId"] for e in entries)
        fees, payouts = row["fees_cents"], row["payout_cents"]
        net = payouts - fees if row["settled"] and fees is not None else None
        yield {
            "key": "|".join((row["name"].lower(), handle, ",".join(ids))),
            "contestId": row["contest_id"], "slateId": row["slate_id"], "contestName": row["name"],
            "sport": row["sport"], "slate": row["slate"], "startsAt": row["starts_at"], "username": handle,
            "leaderboardFile": row["filename"], "importedAt": row["imported_at"], "entryIds": ids,
            "entries": entries, "fieldSize": row["seats_filled"], "userEntries": len(ids),
            "entryFee": to_dollars(row["fee_cents"]), "totalEntryFees": to_dollars(fees),
            "grossWinnings": to_dollars(payouts), "net": to_dollars(net),
            "roi": net / fees if net is not None and fees > 0 else None,
            "cashRate": row["cashes"] / len(ids) if payouts is not None else None, "bestRank": row["best_rank"],
            "settled": bool(row["settled"]), "projectionReview": None,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("leaderboards", nargs="*", type=Path)
    parser.add_argument("--username", default="STAYONTHESIDELINEZ")
    parser.add_argument("--export-history", type=Path)
    args = parser.parse_args()
    failures = 0
    with sqlite3.connect(args.database) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(SCHEMA)
        for file in args.leaderboards:
            try:
                imported = import_leaderboard(db, file)
                print(f"{file.name}: {'imported' if imported else 'already imported'}")
            except (OSError, ValueError, ArithmeticError, csv.Error, sqlite3.IntegrityError) as exc:
                print(f"{file.name}: {exc}")
                failures += 1
        records = list(history_records(db, args.username))
        totals = db.execute("SELECT * FROM cumulative_roi WHERE handle=?",
                            (normalize_handle(args.username),)).fetchone()
        print(json.dumps({"contests": len(records), "contestsWithVerifiedCostsAndPayouts": totals["contests"] if totals else 0,
                          "fees": to_dollars(totals["fees_cents"]) if totals else None,
                          "net": to_dollars(totals["net_cents"]) if totals else None, "roi": totals["roi"] if totals else None}))
        if args.export_history:
            payload = {"format": "lppe-fanduel-contest-history", "version": 1, "records": records}
            args.export_history.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
