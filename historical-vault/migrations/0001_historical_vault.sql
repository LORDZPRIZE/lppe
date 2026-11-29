PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('fanduel','draftkings')),
  sport TEXT NOT NULL CHECK (sport IN ('NBA','NFL','CFB','MLB')),
  dataset_type TEXT NOT NULL CHECK (dataset_type IN ('leaderboard','salary','projection')),
  slate_key TEXT,
  size_bytes INTEGER NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  contest_count INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS import_log (
  id TEXT PRIMARY KEY,
  dataset_id TEXT REFERENCES datasets(id),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('accepted','duplicate','rejected','failed')),
  sha256 TEXT NOT NULL,
  original_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  sport TEXT NOT NULL,
  dataset_type TEXT NOT NULL,
  message TEXT
);

CREATE TABLE IF NOT EXISTS contests (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  contest_key TEXT NOT NULL,
  name TEXT,
  slate TEXT,
  start_time TEXT,
  contest_value TEXT,
  entry_fee REAL,
  UNIQUE(dataset_id, contest_key)
);

CREATE TABLE IF NOT EXISTS player_records (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  contest_id TEXT REFERENCES contests(id) ON DELETE CASCADE,
  external_player_id TEXT,
  player_name TEXT NOT NULL,
  team TEXT,
  positions TEXT,
  salary REAL,
  projection REAL,
  actual_points REAL,
  ownership REAL,
  captured_at TEXT,
  lock_at TEXT,
  source_kind TEXT NOT NULL,
  raw_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS lineup_records (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  contest_id TEXT REFERENCES contests(id) ON DELETE CASCADE,
  entry_id TEXT,
  entry_name TEXT,
  owner_username TEXT,
  is_owner INTEGER NOT NULL DEFAULT 0,
  rank INTEGER,
  actual_points REAL,
  payout REAL,
  lineup_hash TEXT NOT NULL,
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  players_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_contests_dataset ON contests(dataset_id);
CREATE INDEX IF NOT EXISTS idx_player_records_dataset ON player_records(dataset_id);
CREATE INDEX IF NOT EXISTS idx_lineups_dataset_owner ON lineup_records(dataset_id, is_owner);
CREATE INDEX IF NOT EXISTS idx_import_log_time ON import_log(started_at DESC);
