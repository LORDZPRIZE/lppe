PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS research_contests (
 sport TEXT NOT NULL CHECK(sport IN ('NBA','NFL','MLB','CFB','NHL')),
 contest_id TEXT NOT NULL, slate_id TEXT NOT NULL, source_sha256 TEXT NOT NULL,
 lock_at TEXT, field_size INTEGER NOT NULL CHECK(field_size >= 0),
 scored_count INTEGER NOT NULL CHECK(scored_count BETWEEN 0 AND field_size),
 PRIMARY KEY(sport,contest_id)
);
CREATE TABLE IF NOT EXISTS research_athletes (
 sport TEXT NOT NULL, athlete_id TEXT NOT NULL, display_name TEXT NOT NULL,
 PRIMARY KEY(sport,athlete_id)
);
CREATE TABLE IF NOT EXISTS research_player_map (
 sport TEXT NOT NULL, slate_id TEXT NOT NULL, provider_player_id TEXT NOT NULL,
 athlete_id TEXT NOT NULL, evidence TEXT NOT NULL CHECK(length(trim(evidence)) > 0),
 verified_at TEXT NOT NULL,
 PRIMARY KEY(sport,slate_id,provider_player_id),
 FOREIGN KEY(sport,athlete_id) REFERENCES research_athletes(sport,athlete_id)
);
CREATE TABLE IF NOT EXISTS research_player_results (
 sport TEXT NOT NULL, contest_id TEXT NOT NULL, provider_player_id TEXT NOT NULL,
 display_name TEXT NOT NULL, actual_points REAL, salary INTEGER,
 ownership_pct REAL CHECK(ownership_pct BETWEEN 0 AND 100),
 PRIMARY KEY(sport,contest_id,provider_player_id),
 FOREIGN KEY(sport,contest_id) REFERENCES research_contests(sport,contest_id)
);
CREATE INDEX IF NOT EXISTS research_map_athlete ON research_player_map(sport,athlete_id);
CREATE UNIQUE INDEX IF NOT EXISTS research_contest_source_sha256 ON research_contests(source_sha256);
CREATE VIEW IF NOT EXISTS research_coverage AS
WITH sports(sport) AS (VALUES ('NBA'),('NFL'),('MLB'),('CFB'),('NHL'))
SELECT sports.sport, count(c.contest_id) AS contests,
 coalesce(sum(c.field_size),0) AS field_entries,
 coalesce(sum(c.scored_count),0) AS scored_entries
FROM sports LEFT JOIN research_contests c ON c.sport=sports.sport GROUP BY sports.sport;
