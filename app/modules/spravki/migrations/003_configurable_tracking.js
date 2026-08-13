export const migration003 = {
  version: 3,
  name: "spravki_configurable_tracking",
  sql: `
    CREATE TABLE spravki_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sync_past_days INTEGER NOT NULL DEFAULT 30 CHECK (sync_past_days BETWEEN 1 AND 365),
      sync_future_days INTEGER NOT NULL DEFAULT 30 CHECK (sync_future_days BETWEEN 0 AND 365),
      sync_interval_minutes INTEGER NOT NULL DEFAULT 10 CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
      last_catalog_sync_at TEXT,
      last_catalog_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL
    );
    INSERT INTO spravki_settings(id, updated_at, updated_by_user_id) VALUES (1, CURRENT_TIMESTAMP, 1);

    CREATE TABLE spravki_template_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_service_id TEXT NOT NULL,
      version_number INTEGER NOT NULL CHECK (version_number > 0),
      name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
      default_route TEXT NOT NULL DEFAULT 'ask' CHECK (default_route IN ('internal','external','ask')),
      required_patient_fields_json TEXT NOT NULL DEFAULT '[]',
      published_at TEXT,
      published_by_user_id INTEGER,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (external_service_id, version_number)
    );
    CREATE INDEX idx_spravki_template_service_status
      ON spravki_template_versions(external_service_id, status, version_number DESC);

    CREATE TABLE spravki_template_elements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_version_id INTEGER NOT NULL REFERENCES spravki_template_versions(id),
      element_code TEXT NOT NULL,
      element_type TEXT NOT NULL CHECK (element_type IN ('document','checkbox','text','textarea','single_choice','multi_choice','date')),
      label TEXT NOT NULL,
      hint TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_required INTEGER NOT NULL DEFAULT 0 CHECK (is_required IN (0,1)),
      reception_visible INTEGER NOT NULL DEFAULT 1 CHECK (reception_visible IN (0,1)),
      doctor_visible INTEGER NOT NULL DEFAULT 1 CHECK (doctor_visible IN (0,1)),
      partner_text_visible INTEGER NOT NULL DEFAULT 1 CHECK (partner_text_visible IN (0,1)),
      condition_json TEXT NOT NULL DEFAULT '{}',
      options_json TEXT NOT NULL DEFAULT '[]',
      document_rules_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      UNIQUE (template_version_id, element_code)
    );
    CREATE INDEX idx_spravki_template_elements_order
      ON spravki_template_elements(template_version_id, sort_order, id);

    CREATE TABLE spravki_mis_doctors (
      external_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
      is_selected INTEGER NOT NULL DEFAULT 0 CHECK (is_selected IN (0,1)),
      catalog_updated_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO spravki_mis_doctors(external_id, name, is_active, is_selected, catalog_updated_at, updated_at, updated_by_user_id)
      VALUES ('45317', '01 Лаборатория', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1);

    CREATE TABLE spravki_mis_services (
      external_id TEXT PRIMARY KEY,
      external_code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
      is_hidden INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0,1)),
      is_selected INTEGER NOT NULL DEFAULT 0 CHECK (is_selected IN (0,1)),
      local_service_id INTEGER REFERENCES spravki_services(id),
      published_template_version_id INTEGER REFERENCES spravki_template_versions(id),
      catalog_updated_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX idx_spravki_mis_services_selected ON spravki_mis_services(is_selected, is_active, name);
    CREATE INDEX idx_spravki_mis_services_code ON spravki_mis_services(external_code);

    CREATE TABLE spravki_legacy_service_codes (
      normalized_code TEXT PRIMARY KEY,
      display_name TEXT NOT NULL
    );
    INSERT INTO spravki_legacy_service_codes(normalized_code, display_name) VALUES
      ('by_1', 'Справка на ВУ'),
      ('by_2', 'Справка на ВУ (Трактора)'),
      ('mkc_1', 'Медкомиссия (Работа / учеба)'),
      ('mkc_2', 'МедКнижка + медкомиссия');

    CREATE TABLE spravki_catalog_sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL CHECK (status IN ('success','error')),
      doctors_count INTEGER NOT NULL DEFAULT 0,
      services_count INTEGER NOT NULL DEFAULT 0,
      safe_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
    CREATE INDEX idx_spravki_catalog_sync_runs_time ON spravki_catalog_sync_runs(created_at DESC);

    ALTER TABLE spravki_requests ADD COLUMN doctor_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN doctor_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN author_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN original_author_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN author_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN assigned_staff_id INTEGER;
    ALTER TABLE spravki_requests ADD COLUMN assigned_user_id INTEGER;
    ALTER TABLE spravki_requests ADD COLUMN assignment_locked INTEGER NOT NULL DEFAULT 0 CHECK (assignment_locked IN (0,1));
    ALTER TABLE spravki_requests ADD COLUMN patient_data_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE spravki_requests ADD COLUMN legal_snapshot_json TEXT;
    ALTER TABLE spravki_requests ADD COLUMN template_version_id INTEGER REFERENCES spravki_template_versions(id);
    ALTER TABLE spravki_requests ADD COLUMN workflow_stage TEXT NOT NULL DEFAULT 'new'
      CHECK (workflow_stage IN ('new','reception_in_progress','awaiting_doctor','doctor_in_progress','ready','delivered',
        'returned_reception','external_created','external_sent','external_waiting_receipt','external_received','cancelled'));
    ALTER TABLE spravki_requests ADD COLUMN route_type TEXT NOT NULL DEFAULT 'internal'
      CHECK (route_type IN ('internal','external'));
    ALTER TABLE spravki_requests ADD COLUMN route_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (route_confirmed IN (0,1));
    ALTER TABLE spravki_requests ADD COLUMN documents_checked INTEGER NOT NULL DEFAULT 0 CHECK (documents_checked IN (0,1));
    ALTER TABLE spravki_requests ADD COLUMN attention_required INTEGER NOT NULL DEFAULT 0 CHECK (attention_required IN (0,1));
    ALTER TABLE spravki_requests ADD COLUMN attention_reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_requests ADD COLUMN started_at TEXT;
    UPDATE spravki_requests SET workflow_stage = CASE workflow_status
      WHEN 'doctor' THEN 'awaiting_doctor'
      WHEN 'ready' THEN 'ready'
      WHEN 'delivered' THEN 'delivered'
      WHEN 'cancelled' THEN 'cancelled'
      ELSE 'new' END;
    CREATE INDEX idx_spravki_requests_stage_assignee
      ON spravki_requests(workflow_stage, assigned_user_id, attention_required, updated_at DESC);
  `
};
