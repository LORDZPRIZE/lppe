-- Separate from paid entry screenshots. Every forecast and correction is appended.
CREATE TABLE IF NOT EXISTS pp_paper_forecasts (
  prediction_key TEXT PRIMARY KEY,
  sport TEXT NOT NULL, league TEXT NOT NULL, event_id TEXT NOT NULL,
  event_start TEXT NOT NULL, player_id TEXT NOT NULL, player TEXT NOT NULL,
  market TEXT NOT NULL, period TEXT NOT NULL, tier TEXT NOT NULL CHECK(tier IN ('standard','goblin','demon')),
  side TEXT NOT NULL CHECK(side IN ('MORE','LESS')), line REAL NOT NULL,
  observed_at TEXT NOT NULL, captured_at INTEGER NOT NULL,
  model_version TEXT NOT NULL, market_probability REAL NOT NULL CHECK(market_probability>0 AND market_probability<1),
  books INTEGER NOT NULL CHECK(books>0), verified INTEGER NOT NULL CHECK(verified IN (0,1)),
  rank INTEGER NOT NULL CHECK(rank BETWEEN 1 AND 10), quotes_json TEXT NOT NULL,
  CHECK(unixepoch(observed_at)*1000<=captured_at AND captured_at<unixepoch(event_start)*1000)
);
CREATE INDEX IF NOT EXISTS pp_paper_forecasts_event_idx ON pp_paper_forecasts(sport,event_id,event_start);
CREATE TABLE IF NOT EXISTS pp_paper_settlements (
  prediction_key TEXT NOT NULL REFERENCES pp_paper_forecasts(prediction_key),
  graded_at INTEGER NOT NULL, actual REAL,
  result TEXT NOT NULL CHECK(result IN ('win','loss','push','void')),
  reason TEXT,
  PRIMARY KEY(prediction_key,graded_at)
);
CREATE VIEW IF NOT EXISTS pp_paper_latest_results AS
SELECT f.*,s.graded_at,s.actual,s.result,s.reason
FROM pp_paper_forecasts f LEFT JOIN pp_paper_settlements s
ON s.prediction_key=f.prediction_key AND s.graded_at=(SELECT MAX(t.graded_at) FROM pp_paper_settlements t WHERE t.prediction_key=f.prediction_key);
CREATE VIEW IF NOT EXISTS pp_paper_tier_performance AS
WITH ranked AS (
 SELECT *,ROW_NUMBER() OVER (PARTITION BY sport,event_id,event_start,tier,model_version ORDER BY captured_at,rank,prediction_key) AS event_rank
 FROM pp_paper_latest_results WHERE ABS(line-CAST(line AS INTEGER))=0.5
)
SELECT sport,tier,model_version,COUNT(*) AS events_recorded,
 SUM(CASE WHEN result IN ('win','loss') THEN 1 ELSE 0 END) AS graded_events,
 SUM(CASE WHEN result='win' THEN 1 ELSE 0 END) AS hits,
 AVG(CASE WHEN result IN ('win','loss') THEN (market_probability-(result='win'))*(market_probability-(result='win')) END) AS brier,
 AVG(CASE WHEN result IN ('win','loss') THEN market_probability END) AS mean_probability,
 AVG(CASE WHEN result IN ('win','loss') THEN 1.0*(result='win') END) AS hit_rate
FROM ranked WHERE event_rank=1 GROUP BY sport,tier,model_version;
CREATE TRIGGER IF NOT EXISTS pp_forecasts_no_update BEFORE UPDATE ON pp_paper_forecasts BEGIN SELECT RAISE(ABORT,'paper forecast is immutable'); END;
CREATE TRIGGER IF NOT EXISTS pp_forecasts_no_delete BEFORE DELETE ON pp_paper_forecasts BEGIN SELECT RAISE(ABORT,'paper forecast is immutable'); END;
CREATE TRIGGER IF NOT EXISTS pp_settlements_no_update BEFORE UPDATE ON pp_paper_settlements BEGIN SELECT RAISE(ABORT,'append a correction instead'); END;
CREATE TRIGGER IF NOT EXISTS pp_settlements_no_delete BEFORE DELETE ON pp_paper_settlements BEGIN SELECT RAISE(ABORT,'settlement audit is immutable'); END;
