import json, sqlite3, tempfile, unittest
from pathlib import Path
from fanduel_archive_audit import audit

class ArchiveAuditTest(unittest.TestCase):
    def test_observed_ranks_no_fabricated_prelock_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'fixture.sqlite'
            c=sqlite3.connect(path)
            c.executescript("""
            CREATE TABLE contests(contest_id TEXT,sport TEXT,seats_filled INTEGER,fee_cents INTEGER,starts_at TEXT);
            CREATE TABLE entries(contest_id TEXT,entry_id TEXT,handle TEXT,rank INTEGER,points REAL,payout_cents INTEGER,lineup_json TEXT);
            CREATE TABLE fd_optimizer_builds(payload_json TEXT);
            CREATE TABLE fd_pregame_projections(recorded_at TEXT,projection REAL);
            INSERT INTO contests VALUES('1','NBA',3,100,'2026-01-01');
            INSERT INTO fd_pregame_projections VALUES('',12),('2026-01-01T03:30:00Z',15);
            """)
            roster=json.dumps([{"playerId":"1-2"},{"playerId":"1-3"}])
            c.executemany("INSERT INTO entries VALUES (?,?,?,?,?,?,?)",[
                ('1','a','fixture',1,50,200,roster),('1','b','fixture',2,40,0,roster),
                ('1','c','other',3,None,0,None)])
            def add(entry,ids):
                c.execute("INSERT INTO fd_optimizer_builds VALUES (?)",(json.dumps(
                    {"header":["entry_id","contest_id","PG","SG"],"row":[entry,"99-1",*ids]}),))
            add("a",["1-2","1-3"]);add("a",["1-3","1-2"])
            add("b",["1-2","1-3"]);add("b",["1-2","1-4"])
            c.commit();c.close()
            r=audit(path,"FIXTURE")
            self.assertEqual(r["entries"],2)
            self.assertEqual(r["export_matches"],1)
            self.assertEqual(r["export_ambiguous"],1)
            self.assertEqual(r["projection_rows_with_timezone_timestamp"],1)
            self.assertFalse(r["contests"][0]["complete_field_scores"])
            self.assertEqual(r["contests"][0]["top_1_percent"],1)
            self.assertEqual(r["contests"][0]["duplicate_player_sets"],1)

    def test_reconciled_archive_keeps_sports_separate_and_deduplicates_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"research.sqlite"
            with sqlite3.connect(path) as db:
                db.executescript("""
                CREATE TABLE contests(id TEXT PRIMARY KEY,sport,start_time,fee_cents,entries);
                CREATE TABLE sources(contest_id,source,sha256);
                CREATE TABLE lineups(contest_id,entry_id,rank,username,points,won_cents,roster_key,PRIMARY KEY(contest_id,entry_id));
                INSERT INTO contests VALUES('a','NBA','day',25,10),('b','NFL','day',0,1),('c','NBA','day',25,2);
                INSERT INTO sources VALUES('a','original','hash'),('a','copy','hash');
                INSERT INTO lineups VALUES('b',1,1,'Demo',18,0,'line'),('c',1,1,'Demo',5,500,'line');
                """)
                db.executemany("INSERT INTO lineups VALUES ('a',?,?,?,?,?,?)",[
                    (n,n,"demo" if n<=2 else "other",100-n if n<10 else None,100 if n==1 else 0,"roster")
                    for n in range(1,11)])
            before=path.read_bytes()
            result=audit(path,"DEMO")
            self.assertEqual(before,path.read_bytes())
            self.assertEqual(result["entries"],3)
            self.assertEqual(result["by_sport"]["NBA"]["net_cents"],50)
            self.assertEqual(result["by_sport"]["NBA"]["roi"],1.0)
            self.assertIsNone(result["by_sport"]["NFL"]["roi"])
            self.assertEqual(result["by_sport"]["NBA"]["top_20_percent"],2)
            self.assertEqual(result["by_sport"]["NBA"]["top_10_percent"],1)
            self.assertEqual(result["contests"][0]["score_at_rank"]["20"],98)
            self.assertEqual(result["contests"][0]["duplicate_player_sets"],1)
            self.assertFalse(result["contests"][0]["complete_field_scores"])
            self.assertEqual(result["contests"][2]["status"],"incomplete_field")
            self.assertIsNone(result["export_matches"])

if __name__=="__main__": unittest.main()
