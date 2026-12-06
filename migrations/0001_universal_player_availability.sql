CREATE TABLE IF NOT EXISTS availability_sync_runs (
  snapshot_hour TEXT NOT NULL,
  league_key TEXT NOT NULL,
  league TEXT NOT NULL,
  label TEXT NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','error')),
  record_count INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  completed_at TEXT NOT NULL,
  PRIMARY KEY (snapshot_hour, league_key)
);
CREATE INDEX IF NOT EXISTS idx_availability_sync_runs_latest
  ON availability_sync_runs (snapshot_hour DESC, league_key);

CREATE TABLE IF NOT EXISTS player_availability_snapshots (
  snapshot_hour TEXT NOT NULL,
  sport TEXT NOT NULL,
  league_key TEXT NOT NULL,
  league TEXT NOT NULL,
  athlete_id TEXT NOT NULL,
  athlete TEXT NOT NULL,
  team_id TEXT NOT NULL DEFAULT '',
  team TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  status_category TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  PRIMARY KEY (snapshot_hour, league_key, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_availability_history_player
  ON player_availability_snapshots (league_key, athlete_id, snapshot_hour DESC);
CREATE INDEX IF NOT EXISTS idx_availability_history_status
  ON player_availability_snapshots (league_key, status_category, snapshot_hour DESC);

CREATE TABLE IF NOT EXISTS player_availability_current (
  league_key TEXT NOT NULL,
  sport TEXT NOT NULL,
  league TEXT NOT NULL,
  athlete_id TEXT NOT NULL,
  athlete TEXT NOT NULL,
  team_id TEXT NOT NULL DEFAULT '',
  team TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  status_category TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  last_seen_slot TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0,1)),
  PRIMARY KEY (league_key, athlete_id)
);
CREATE INDEX IF NOT EXISTS idx_availability_current_filter
  ON player_availability_current (is_current, league_key, status_category, team);
