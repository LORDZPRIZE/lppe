#!/usr/bin/env python3
"""Validate an explicitly reviewed FanDuel player crosswalk and emit D1 SQL."""

import argparse
import csv
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

FIELDS = {"sport", "slate_id", "provider_player_id", "athlete_id", "display_name", "evidence", "verified_at"}
SPORTS = {"NBA", "NFL", "MLB", "CFB", "NHL"}


def quote(value):
    return "'" + str(value).replace("'", "''") + "'"


def mapping_sql(database, csv_path):
    with csv_path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not FIELDS.issubset(reader.fieldnames or ()):
            raise ValueError("Crosswalk CSV is missing required reviewed mapping columns")
        rows = list(reader)
    if not rows:
        raise ValueError("Crosswalk CSV contains no mappings")

    db = sqlite3.connect(f"file:{database}?mode=ro", uri=True)
    try:
        seen_provider, athlete_names, seen_pairs, output = set(), {}, set(), [
            "-- Generated from an explicitly reviewed player crosswalk.",
            "PRAGMA foreign_keys = ON;",
            "BEGIN TRANSACTION;",
        ]
        for line, row in enumerate(rows, start=2):
            values = {key: (row.get(key) or "").strip() for key in FIELDS}
            sport = values["sport"].upper()
            if sport not in SPORTS or any(not values[k] for k in FIELDS - {"sport"}):
                raise ValueError(f"Crosswalk row {line} has a missing value or unsupported sport")
            try:
                verified = datetime.fromisoformat(values["verified_at"].replace("Z", "+00:00"))
            except ValueError as exc:
                raise ValueError(f"Crosswalk row {line} has an invalid verified_at timestamp") from exc
            if verified.tzinfo is None or verified.utcoffset() != timezone.utc.utcoffset(verified):
                raise ValueError(f"Crosswalk row {line} verified_at must be an explicit UTC timestamp")

            key = (sport, values["slate_id"], values["provider_player_id"])
            if key in seen_provider:
                raise ValueError(f"Crosswalk row {line} duplicates a provider player mapping")
            seen_provider.add(key)
            result = db.execute(
                "SELECT r.display_name FROM research_player_results r "
                "JOIN research_contests c USING(sport,contest_id) "
                "WHERE r.sport=? AND c.slate_id=? AND r.provider_player_id=?",
                (sport, values["slate_id"], values["provider_player_id"]),
            ).fetchall()
            if len(result) != 1 or result[0][0].strip().casefold() != values["display_name"].casefold():
                raise ValueError(f"Crosswalk row {line} does not exactly identify one imported player result")

            athlete_key = (sport, values["athlete_id"])
            display = values["display_name"]
            if athlete_key in athlete_names and athlete_names[athlete_key] != display:
                raise ValueError(f"Crosswalk row {line} gives one athlete ID conflicting display names")
            athlete_names[athlete_key] = display
            if athlete_key not in seen_pairs:
                output.append(
                    "INSERT OR IGNORE INTO research_athletes (sport,athlete_id,display_name) VALUES "
                    f"({quote(sport)},{quote(values['athlete_id'])},{quote(display)});"
                )
                seen_pairs.add(athlete_key)
            output.append(
                "INSERT OR IGNORE INTO research_player_map "
                "(sport,slate_id,provider_player_id,athlete_id,evidence,verified_at) VALUES "
                f"({quote(sport)},{quote(values['slate_id'])},{quote(values['provider_player_id'])},"
                f"{quote(values['athlete_id'])},{quote(values['evidence'])},{quote(verified.astimezone(timezone.utc).isoformat().replace('+00:00','Z'))});"
            )
        output.append("COMMIT;")
        return "\n".join(output) + "\n"
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("research_database", type=Path, help="Local SQLite copy of the imported research schema/data")
    parser.add_argument("crosswalk", type=Path, help="Reviewed CSV; this tool never guesses athlete identity")
    parser.add_argument("--output", type=Path, required=True, help="Private D1 SQL output path")
    args = parser.parse_args()
    sql = mapping_sql(args.research_database, args.crosswalk)
    args.output.write_text(sql, encoding="utf-8")
    print(f"Validated mapping SQL written: {args.output} ({len(sql.encode('utf-8')):,} bytes)")


if __name__ == "__main__":
    main()
