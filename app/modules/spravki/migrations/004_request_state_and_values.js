export const migration004 = {
  version: 4,
  name: "spravki_request_state_and_values",
  sql: `
    CREATE TABLE spravki_request_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id),
      element_code TEXT NOT NULL,
      value_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (request_id, element_code)
    );
    CREATE INDEX idx_spravki_request_values_request ON spravki_request_values(request_id, element_code);

    CREATE TABLE spravki_request_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id),
      snapshot_type TEXT NOT NULL CHECK (snapshot_type IN ('doctor_handoff','partner_handoff','print')),
      sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      UNIQUE (request_id, snapshot_type, sequence_number)
    );
    CREATE INDEX idx_spravki_request_snapshots_request ON spravki_request_snapshots(request_id, snapshot_type, sequence_number DESC);
  `
};
