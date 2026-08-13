export const migration008 = {
  version: 8,
  name: "spravki_partner_exports",
  sql: `
    CREATE TABLE spravki_partner_exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id),
      sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
      directory_path TEXT NOT NULL UNIQUE,
      zip_path TEXT NOT NULL UNIQUE,
      zip_sha256 TEXT NOT NULL,
      zip_size_bytes INTEGER NOT NULL CHECK (zip_size_bytes > 0),
      snapshot_json TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      UNIQUE (request_id, sequence_number)
    );
    CREATE INDEX idx_spravki_partner_exports_request
      ON spravki_partner_exports(request_id, sequence_number DESC);
  `
};
