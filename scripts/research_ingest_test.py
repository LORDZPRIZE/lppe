import sqlite3
import tempfile
import unittest
import csv
from pathlib import Path

from scripts.export_research_mapping_sql import mapping_sql
from scripts.export_research_sql import render_sql

ROOT = Path(__file__).resolve().parents[1]


class ResearchImportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'fixture.sqlite3'
        self.db = sqlite3.connect(self.path)
        self.db.executescript('''
            CREATE TABLE contests(contest_id TEXT, slate_id TEXT, sport TEXT, seats_filled INTEGER);
            CREATE TABLE entries(contest_id TEXT, entry_id TEXT, entry_name TEXT, handle TEXT,
                                points REAL, rank INTEGER, payout_cents INTEGER, lineup_json TEXT);
            CREATE TABLE players(contest_id TEXT, player_id TEXT, name TEXT, actual_points REAL,
                                 salary INTEGER, ownership_pct REAL);
            CREATE TABLE sources(contest_id TEXT, sha256 TEXT);
        ''')
        self.db.execute('INSERT INTO contests VALUES (?, ?, ?, ?)', ('contest-1', 'slate-1', 'NBA', 3))
        self.db.executemany('INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
            ('contest-1', 'ENTRY_TEST_1', 'Sample Entry One', 'sample_handle_a', 10, 1, 0, '["sample selection"]'),
            ('contest-1', 'ENTRY_TEST_2', 'Sample Entry Two', 'sample_handle_b', None, None, None, None),
        ])
        self.db.execute('INSERT INTO players VALUES (?, ?, ?, ?, ?, ?)',
                        ('contest-1', 'slate-player-1', "O'Neil Player", 32.5, 8000, 12.5))
        self.db.execute('INSERT INTO sources VALUES (?, ?)', ('contest-1', 'a' * 64))
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def test_schema_initializes_and_coverage_has_all_five_sports(self):
        target = sqlite3.connect(':memory:')
        target.executescript((ROOT / 'research/schema.sql').read_text())
        sports = target.execute('SELECT sport, contests, field_entries, scored_entries FROM research_coverage ORDER BY sport').fetchall()
        self.assertEqual([row[0] for row in sports], ['CFB', 'MLB', 'NBA', 'NFL', 'NHL'])
        self.assertEqual(target.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name LIKE 'research_%'").fetchone()[0], 4)
        target.executescript((ROOT / 'research/schema.sql').read_text())
        self.assertEqual(target.execute('SELECT count(*) FROM research_coverage').fetchone()[0], 5)

    def test_export_is_private_filtered_valid_and_idempotent(self):
        sql = render_sql(self.path)
        for forbidden in ('sample_handle_a', 'sample_handle_b', 'ENTRY_TEST_1', 'Sample Entry One',
                          'sample selection', 'payout_cents', 'entry_name'):
            self.assertNotIn(forbidden, sql)
        self.assertIn("'O''Neil Player'", sql)
        target = sqlite3.connect(':memory:')
        target.executescript((ROOT / 'research/schema.sql').read_text())
        target.executescript(sql)
        first = target.execute('SELECT sport, contests, field_entries, scored_entries FROM research_coverage WHERE sport="NBA"').fetchone()
        self.assertEqual(first, ('NBA', 1, 3, 1))
        self.assertEqual(target.execute('SELECT count(*) FROM research_player_results').fetchone()[0], 1)
        target.executescript(sql)
        self.assertEqual(target.execute('SELECT count(*) FROM research_contests').fetchone()[0], 1)
        self.assertEqual(target.execute('SELECT count(*) FROM research_player_results').fetchone()[0], 1)

    def test_export_rejects_unsupported_sports(self):
        self.db.execute('UPDATE contests SET sport="PGA"')
        self.db.commit()
        with self.assertRaisesRegex(ValueError, 'Unsupported sport'):
            render_sql(self.path)

    def test_schema_enforces_foreign_keys_and_ownership_range(self):
        target = sqlite3.connect(':memory:')
        target.execute('PRAGMA foreign_keys=ON')
        target.executescript((ROOT / 'research/schema.sql').read_text())
        with self.assertRaises(sqlite3.IntegrityError):
            target.execute("INSERT INTO research_player_results VALUES ('NBA','missing','p','Player',1,1000,10)")
        target.execute("INSERT INTO research_contests VALUES ('NBA','c','s',?,NULL,1,1)", ('a' * 64,))
        with self.assertRaises(sqlite3.IntegrityError):
            target.execute("INSERT INTO research_player_results VALUES ('NBA','c','p','Player',1,1000,101)")

    def test_reviewed_crosswalk_requires_exact_imported_player_and_is_repeatable(self):
        target_path = Path(self.temp.name) / 'research.sqlite3'
        target = sqlite3.connect(target_path)
        target.executescript((ROOT / 'research/schema.sql').read_text())
        target.executescript(render_sql(self.path))
        target.close()
        crosswalk = Path(self.temp.name) / 'crosswalk.csv'
        fields = ['sport','slate_id','provider_player_id','athlete_id','display_name','evidence','verified_at']
        row = {'sport':'NBA','slate_id':'slate-1','provider_player_id':'slate-player-1',
               'athlete_id':'nba-athlete-123','display_name':"O'Neil Player",
               'evidence':'Reviewed against the official slate entry and season roster',
               'verified_at':'2026-12-10T12:00:00Z'}
        with crosswalk.open('w', newline='', encoding='utf-8') as stream:
            writer = csv.DictWriter(stream, fieldnames=fields)
            writer.writeheader()
            writer.writerow(row)
        sql = mapping_sql(target_path, crosswalk)
        check = sqlite3.connect(target_path)
        check.executescript(sql)
        check.executescript(sql)
        self.assertEqual(check.execute('SELECT count(*) FROM research_athletes').fetchone()[0], 1)
        self.assertEqual(check.execute('SELECT count(*) FROM research_player_map').fetchone()[0], 1)
        check.close()
        row['display_name'] = 'Different Person'
        with crosswalk.open('w', newline='', encoding='utf-8') as stream:
            writer = csv.DictWriter(stream, fieldnames=fields)
            writer.writeheader()
            writer.writerow(row)
        with self.assertRaisesRegex(ValueError, 'does not exactly identify'):
            mapping_sql(target_path, crosswalk)


if __name__ == '__main__':
    unittest.main()
