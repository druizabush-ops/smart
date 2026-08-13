export const migration006 = {
  version: 6,
  name: "spravki_print_snapshots",
  sql: `
    CREATE TABLE spravki_print_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      paper_width_mm REAL NOT NULL,
      paper_height_mm REAL NOT NULL,
      offset_x_mm REAL NOT NULL DEFAULT 0,
      offset_y_mm REAL NOT NULL DEFAULT 0,
      config_json TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO spravki_print_profiles(profile_code,name,paper_width_mm,paper_height_mm,config_json,
      created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES('form003_hp_m402dn_a5_v1','003-В/у · HP LaserJet Pro M402dn · A5',148,210,
      '{"formWidthMm":209,"formHeightMm":148,"backgroundPrinted":false,"version":1}',
      CURRENT_TIMESTAMP,1,CURRENT_TIMESTAMP,1);

    CREATE TABLE spravki_print_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id),
      print_profile_id INTEGER NOT NULL REFERENCES spravki_print_profiles(id),
      sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
      storage_path TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
      snapshot_json TEXT NOT NULL,
      profile_snapshot_json TEXT NOT NULL,
      reprint_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      checked_at TEXT,
      checked_by_user_id INTEGER,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (request_id, sequence_number)
    );
    CREATE INDEX idx_spravki_print_runs_request ON spravki_print_runs(request_id, sequence_number DESC);
    ALTER TABLE spravki_requests ADD COLUMN latest_print_run_id INTEGER REFERENCES spravki_print_runs(id);
  `
};
