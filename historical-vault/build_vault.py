#!/usr/bin/env python3
"""Validate and import historical DFS CSV files into a private SQLite vault.

This local importer mirrors the D1 schema and validation rules used by LPPE's
Worker. Original files are not copied into SQLite; the authenticated Worker
keeps originals in private R2 storage.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sqlite3
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MIGRATION = ROOT / "migrations" / "0001_historical_vault.sql"
OWNER = "stayonthesidelinez"
PLATFORMS = {"fanduel", "draftkings"}
SPORTS = {"NBA", "NFL", "CFB", "MLB"}
KINDS = {"leaderboard", "salary", "projection"}


def slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").strip().lower())


ALIASES = {
    "rank": {"rank", "place", "finishposition"},
    "entry_id": {"entryid", "entrykey", "contestentryid"},
    "entry_name": {"entryname", "entry", "username"},
    "points": {"points", "fpts", "fantasypoints", "score", "totalpoints"},
    "lineup": {"lineup", "roster", "players"},
    "player": {"player", "playername", "name", "nickname"},
    "player_id": {"playerid", "id", "fandid", "dkid"},
    "position": {"rosterposition", "position", "positions", "pos"},
    "salary": {"salary", "cost"},
    "team": {"team", "teamabbrev", "teamname"},
    "projection": {"projection", "projectedpoints", "projectedfantasypoints", "proj", "fppg"},
    "actual": {"actualpoints", "actualfantasypoints", "fpts", "fantasypoints"},
    "ownership": {"ownership", "own", "draftpercentage", "drafted"},
    "captured_at": {"capturedat", "capturetime", "projectioncapturedat", "observedat"},
    "lock_at": {"lockat", "slatelock", "locktime", "gamelock"},
}


def find_column(headers: list[str], field: str) -> int | None:
    accepted = ALIASES[field]
    for index, name in enumerate(headers):
        if slug(name) in accepted:
            return index
    return None


def number(value: str | None) -> float | None:
    if value is None:
        return None
    text = value.strip().replace("$", "").replace(",", "")
    if text.endswith("%"):
        text = text[:-1]
    try:
        return float(text) if text else None
    except ValueError:
        return None


def parse_lineup(text: str) -> list[dict[str, str | None]]:
    result = []
    pattern = re.compile(r"(?:^|,\s*)([A-Z/]+)\s+(.+?)\s+\(([^()]*)\)")
    for match in pattern.finditer(text or ""):
        label, name, external_id = match.groups()
        result.append({"position": label, "name": name.strip(), "external_player_id": external_id.strip()})
    return result


def validate(headers: list[str], kind: str) -> dict[str, int | None]:
    fields = {name: find_column(headers, name) for name in ALIASES}
    if kind == "leaderboard":
        needed = ["rank", "entry_id", "entry_name", "points", "lineup"]
    elif kind == "salary":
        needed = ["player", "salary"]
    else:
        needed = ["player", "projection"]
    missing = [name for name in needed if fields[name] is None]
    if missing:
        raise ValueError(f"Missing required {kind} columns: {', '.join(missing)}")
    return fields


def open_csv(path: Path):
    # utf-8-sig handles Excel's BOM; strict parsing prevents silent replacements.
    handle = path.open("r", encoding="utf-8-sig", newline="")
    reader = csv.reader(handle)
    headers = next(reader, None)
    if not headers:
        handle.close()
        raise ValueError("CSV is empty")
    return handle, reader, headers


def parse_dataset(path: Path, platform: str, sport: str, kind: str) -> dict:
    handle, reader, headers = open_csv(path)
    try:
        # FanDuel leaderboard exports carry contest details in repeated metadata
        # cells and player scoring rows alongside entry rows.
        if kind == "leaderboard" and headers[:5] == ["Rank", "EntryId", "EntryName", "Points", "Lineup"]:
            return parse_fanduel_leaderboard(reader, platform, sport, headers)
        fields = validate(headers, kind)
        players = []
        entries = []
        for row in reader:
            if not any(cell.strip() for cell in row):
                continue
            if kind == "leaderboard":
                entry = {key: cell(row, index) for key, index in fields.items() if index is not None}
                entry["rank"] = integer(entry.get("rank"))
                entry["actual_points"] = number(entry.pop("points", None))
                entry["players"] = parse_lineup(entry.pop("lineup", ""))
                entry["lineup_hash"] = lineup_hash(entry["players"])
                entry["payout"] = None
                entry["owner_username"] = owner_name(entry.get("entry_name")) if platform == "fanduel" else None
                entries.append(entry)
            else:
                player = {key: cell(row, index) for key, index in fields.items() if index is not None}
                player.update({
                    "player_name": player.pop("player", ""),
                    "external_player_id": player.pop("player_id", None),
                    "salary": number(player.pop("salary", None)),
                    "projection": number(player.pop("projection", None)),
                    "actual_points": number(player.pop("actual", None)),
                    "ownership": number(player.pop("ownership", None)),
                    "captured_at": player.pop("captured_at", None),
                    "lock_at": player.pop("lock_at", None),
                    "team": player.get("team"), "positions": player.get("position"),
                })
                players.append(player)
        warnings = []
        if kind == "projection":
            def valid_cutoff(player):
                try:
                    captured = datetime.fromisoformat(str(player.get("captured_at", "")).replace("Z", "+00:00"))
                    lock = datetime.fromisoformat(str(player.get("lock_at", "")).replace("Z", "+00:00"))
                    return captured.tzinfo is not None and lock.tzinfo is not None and captured < lock
                except (TypeError, ValueError):
                    return False
            if any(not valid_cutoff(player) for player in players):
                warnings.append("Some projection rows lack zone-qualified capture/lock timestamps or were captured at/after lock; exclude them from pregame accuracy analysis.")
        return {"entries": entries, "players": players, "contest": {}, "warnings": warnings}
    finally:
        handle.close()


def cell(row: list[str], index: int | None) -> str | None:
    return row[index].strip() if index is not None and index < len(row) else None


def integer(value) -> int | None:
    try:
        return int(float(value)) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def owner_name(entry_name: str | None) -> str | None:
    base = re.sub(r"\s+\(\d+\s*/\s*\d+\)\s*$", "", entry_name or "").strip().casefold()
    return OWNER if base == OWNER else None


def lineup_hash(players: list[dict]) -> str:
    canonical = "|".join(sorted(str(p.get("external_player_id") or p.get("name", "")).casefold() for p in players))
    return hashlib.sha256(canonical.encode()).hexdigest()


def parse_fanduel_leaderboard(reader, platform: str, sport: str, headers: list[str]) -> dict:
    validate(headers, "leaderboard")
    entries, players, info = [], [], {}
    for row in reader:
        key = cell(row, 13)
        value = cell(row, 14)
        if key in {"Contest Name", "Slate", "Start Time", "Contest Value"} and value:
            info[key] = value
        rank, entry_id, entry_name, points, lineup = (cell(row, i) for i in range(5))
        if entry_id and entry_name and points and lineup:
            roster = parse_lineup(lineup)
            if not roster:
                continue
            entries.append({"entry_id": entry_id, "entry_name": entry_name,
                "owner_username": owner_name(entry_name) if platform == "fanduel" else None,
                "rank": integer(rank), "actual_points": number(points),
                "payout": number(cell(row, 5)), "players": roster,
                "lineup_hash": lineup_hash(roster)})
        player = cell(row, 7)
        if player and player != "Player":
            item = parse_fanduel_player(player, row)
            if item:
                players.append(item)
    if info.get("Start Time"):
        # Preserve source text; do not infer a time zone or lock cutoff.
        info["start_time"] = info["Start Time"]
    fee_match = re.search(r"\$([\d,.]+)\s+to\s+enter", info.get("Contest Name", ""), re.I)
    return {"entries": entries, "players": players, "contest": {
        "name": info.get("Contest Name"), "slate": info.get("Slate"),
        "start_time": info.get("start_time"), "contest_value": info.get("Contest Value"),
        "entry_fee": number(fee_match.group(1)) if fee_match else None},
        "warnings": ["Pregame projection data was not present in this leaderboard export.",
                     "Actual scores and contest results are retrospective, not predictive validation."]}


def parse_fanduel_player(name: str, row: list[str]) -> dict | None:
    match = re.match(r"^(.*?)\s*\(([^()]*)\)\s*$", name)
    player_name, external_id = (match.group(1), match.group(2)) if match else (name, None)
    if len(row) < 12:
        return None
    return {"player_name": player_name, "external_player_id": external_id,
        "positions": cell(row, 8), "ownership": number(cell(row, 9)),
        "actual_points": number(cell(row, 10)), "salary": number(cell(row, 11)),
        "team": None, "projection": None}


def initialize(db: sqlite3.Connection) -> None:
    db.executescript(MIGRATION.read_text(encoding="utf-8"))


def import_file(path: Path, database: Path, platform: str, sport: str, kind: str, owner: str | None = None, slate_key: str | None = None) -> dict:
    if platform not in PLATFORMS or sport not in SPORTS or kind not in KINDS:
        raise ValueError("Invalid platform, sport, or dataset type")
    if owner and (platform != "fanduel" or owner.casefold() != OWNER):
        raise ValueError("Only stayonthesidelinez may be linked, and only on FanDuel imports")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    parsed = parse_dataset(path, platform, sport, kind)
    db = sqlite3.connect(database)
    db.row_factory = sqlite3.Row
    try:
        initialize(db)
        now = datetime.now(timezone.utc).isoformat()
        existing = db.execute("SELECT id FROM datasets WHERE sha256=?", (digest,)).fetchone()
        if existing:
            db.execute("INSERT INTO import_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), existing["id"], now, now, "duplicate", digest, path.name,
                 platform, sport, kind, f"Duplicate of dataset {existing['id']}"))
            db.commit()
            return {"status": "duplicate", "sha256": digest, "dataset_id": existing["id"],
                    "entries": 0, "players": 0}
        dataset_id = str(uuid.uuid4())
        row_count = len(parsed["entries"]) + len(parsed["players"])
        contest = parsed["contest"]
        contest_count = 1 if kind == "leaderboard" and (parsed["entries"] or parsed["players"]) else 0
        db.execute("INSERT INTO datasets VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            dataset_id, digest, path.name, platform, sport, kind, slate_key, path.stat().st_size,
            row_count, contest_count, now, "local-not-r2/" + digest, json.dumps({"warnings": parsed["warnings"]})))
        db.execute("INSERT INTO import_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (str(uuid.uuid4()), dataset_id, now, now, "accepted", digest, path.name,
             platform, sport, kind, "Local SQLite import; raw source retained by caller"))
        contest_id = None
        if contest_count:
            contest_id = str(uuid.uuid4())
            db.execute("INSERT INTO contests VALUES(?,?,?,?,?,?,?,?)", (contest_id, dataset_id, path.stem,
                contest.get("name"), contest.get("slate"), contest.get("start_time"), contest.get("contest_value"), contest.get("entry_fee")))
        seen = set()
        duplicate_count = 0
        for entry in parsed["entries"]:
            duplicate = entry["lineup_hash"] in seen
            seen.add(entry["lineup_hash"])
            duplicate_count += int(duplicate)
            is_owner = int(bool(entry.get("owner_username")))
            db.execute("INSERT INTO lineup_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                str(uuid.uuid4()), dataset_id, contest_id, entry.get("entry_id"), entry.get("entry_name"),
                entry.get("owner_username") if platform == "fanduel" else None, is_owner,
                entry.get("rank"), entry.get("actual_points"), entry.get("payout"),
                entry["lineup_hash"], int(duplicate), json.dumps(entry["players"])))
        for player in parsed["players"]:
            db.execute("INSERT INTO player_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                str(uuid.uuid4()), dataset_id, contest_id, player.get("external_player_id"),
                player.get("player_name") or player.get("name") or "Unknown", player.get("team"),
                player.get("positions") or player.get("position"), player.get("salary"),
                player.get("projection"), player.get("actual_points"), player.get("ownership"),
                player.get("captured_at"), player.get("lock_at"), kind,
                json.dumps(player, ensure_ascii=False)))
        check = db.execute("PRAGMA integrity_check").fetchone()[0]
        if check != "ok":
            raise RuntimeError(f"SQLite integrity check failed: {check}")
        db.commit()
        return {"status": "accepted", "dataset_id": dataset_id, "sha256": digest,
            "entries": len(parsed["entries"]), "owner_entries": sum(bool(e.get("owner_username")) for e in parsed["entries"]),
            "players": len(parsed["players"]), "duplicate_lineups": duplicate_count,
            "contest": contest, "warnings": parsed["warnings"], "integrity": check,
            "storage": "local SQLite only; private R2 is configured by the authenticated Worker"}
    finally:
        db.close()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--database", type=Path, default=Path("LPPE_Historical_Vault.sqlite"))
    parser.add_argument("--platform", required=True, choices=sorted(PLATFORMS))
    parser.add_argument("--sport", required=True, choices=sorted(SPORTS))
    parser.add_argument("--kind", required=True, choices=sorted(KINDS))
    parser.add_argument("--owner-username", help="FanDuel-only; must equal stayonthesidelinez")
    parser.add_argument("--slate-key", help="Stable key shared by projections and results from the same slate")
    args = parser.parse_args(argv)
    try:
        print(json.dumps(import_file(args.csv, args.database, args.platform, args.sport, args.kind,
                                     args.owner_username, args.slate_key), indent=2))
    except (ValueError, OSError, sqlite3.Error) as exc:
        print(f"Import rejected: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
