export const migration002 = {
  version: 2,
  name: "spravki_mis_workflow",
  sql: `
    ALTER TABLE spravki_requests ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
    ALTER TABLE spravki_requests ADD COLUMN external_appointment_id TEXT;
    ALTER TABLE spravki_requests ADD COLUMN external_patient_id TEXT;
    ALTER TABLE spravki_requests ADD COLUMN external_service_id TEXT;
    ALTER TABLE spravki_requests ADD COLUMN external_service_code TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN visit_date TEXT;
    ALTER TABLE spravki_requests ADD COLUMN patient_birth_date TEXT;
    ALTER TABLE spravki_requests ADD COLUMN patient_number TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN workflow_status TEXT NOT NULL DEFAULT 'reception'
      CHECK (workflow_status IN ('reception','doctor','ready','delivered','cancelled'));
    ALTER TABLE spravki_requests ADD COLUMN categories_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE spravki_requests ADD COLUMN reception_completed_at TEXT;
    ALTER TABLE spravki_requests ADD COLUMN doctor_completed_at TEXT;
    ALTER TABLE spravki_requests ADD COLUMN delivered_at TEXT;
    ALTER TABLE spravki_requests ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
    CREATE UNIQUE INDEX idx_spravki_request_external_service
      ON spravki_requests(external_appointment_id, external_service_id)
      WHERE external_appointment_id IS NOT NULL AND external_service_id IS NOT NULL;
    CREATE INDEX idx_spravki_workflow_status ON spravki_requests(workflow_status, updated_at);

    CREATE TABLE spravki_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
      storage_path TEXT NOT NULL UNIQUE,
      created_by_user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_spravki_documents_request ON spravki_documents(request_id, created_at);

    CREATE TABLE spravki_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES spravki_requests(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      comment TEXT NOT NULL DEFAULT '',
      actor_user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_spravki_history_request ON spravki_history(request_id, created_at);

    CREATE TABLE spravki_sync_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      value_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL
    );
  `
};
