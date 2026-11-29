import csv
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_vault import import_file, parse_dataset


class VaultImportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.csv_path = self.root / "leaderboard.csv"
        rows = [
            ["Rank", "EntryId", "EntryName", "Points", "Lineup", "Won", "", "Player", "Roster Position", "%Drafted", "FPTS", "Salary", "", "Contest Info", "Contest Value", "", "Prize Rank", "Prize Payout"],
            ["1", "e1", "stayonthesidelinez (1/2)", "150.5", "PG A Player (1), SG B Player (2)", "$0.75", "", "", "", "", "", "", "", "Contest Name", "$10K NBA (Only $0.25 to Enter)", "", "", ""],
            ["2", "e2", "stayonthesidelinez (2/2)", "140", "SG B Player (2), PG A Player (1)", "$0.00", "", "A Player (1)", "PG", "31.5%", "32", "7000", "", "Slate", "Main", "", "", ""],
        ]
        with self.csv_path.open("w", newline="", encoding="utf-8") as handle:
            csv.writer(handle).writerows(rows)

    def tearDown(self):
        self.temp.cleanup()

    def test_fanduel_owner_linkage_and_duplicate_detection(self):
        db_path = self.root / "vault.sqlite"
        result = import_file(self.csv_path, db_path, "fanduel", "NBA", "leaderboard")
        self.assertEqual(result["status"], "accepted")
        self.assertEqual(result["entries"], 2)
        self.assertEqual(result["owner_entries"], 2)
        self.assertEqual(result["duplicate_lineups"], 1)
        db = sqlite3.connect(db_path)
        owner_rows = db.execute("SELECT count(*) FROM lineup_records WHERE owner_username='stayonthesidelinez' AND is_owner=1").fetchone()[0]
        fees = db.execute("SELECT entry_fee FROM contests").fetchone()[0]
        self.assertEqual(owner_rows, 2)
        self.assertEqual(fees, 0.25)
        db.close()
        duplicate = import_file(self.csv_path, db_path, "fanduel", "NBA", "leaderboard")
        self.assertEqual(duplicate["status"], "duplicate")
        db = sqlite3.connect(db_path)
        self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(db.execute("SELECT status FROM import_log ORDER BY started_at DESC LIMIT 1").fetchone()[0], "duplicate")
        db.close()

    def test_draftkings_never_associates_owner(self):
        parsed = parse_dataset(self.csv_path, "draftkings", "NBA", "leaderboard")
        self.assertTrue(parsed["entries"])
        self.assertTrue(all(row["owner_username"] is None for row in parsed["entries"]))
        with self.assertRaisesRegex(ValueError, "only on FanDuel"):
            import_file(self.csv_path, self.root / "dk.sqlite", "draftkings", "NBA", "leaderboard", "stayonthesidelinez")

    def test_projection_time_fields_are_preserved(self):
        path = self.root / "projections.csv"
        path.write_text("Name,Projection,ProjectionCapturedAt,SlateLock,Salary\nA Player,22.5,2026-11-01T12:00:00Z,2026-11-01T17:00:00Z,7000\n", encoding="utf-8")
        parsed = parse_dataset(path, "fanduel", "NBA", "projection")
        self.assertEqual(parsed["players"][0]["captured_at"], "2026-11-01T12:00:00Z")
        self.assertEqual(parsed["players"][0]["lock_at"], "2026-11-01T17:00:00Z")

    def test_schema_validation_rejects_missing_required_columns(self):
        path = self.root / "invalid.csv"
        path.write_text("Name,Cost\nA Player,5000\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Missing required projection columns"):
            parse_dataset(path, "fanduel", "NBA", "projection")


if __name__ == "__main__":
    unittest.main()
