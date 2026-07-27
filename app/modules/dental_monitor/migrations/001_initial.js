export const migration001 = {
  version: 1,
  name: "dental_monitor_initial",
  sql: `
    CREATE TABLE dental_monitor_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      doctor_external_id TEXT NOT NULL,
      doctor_name TEXT NOT NULL,
      consultation_service_ids_json TEXT NOT NULL,
      impression_service_ids_json TEXT NOT NULL,
      prosthesis_service_ids_json TEXT NOT NULL,
      consultation_wait_days INTEGER NOT NULL CHECK (consultation_wait_days BETWEEN 1 AND 365),
      impression_wait_days INTEGER NOT NULL CHECK (impression_wait_days BETWEEN 1 AND 365),
      lookback_days INTEGER NOT NULL CHECK (lookback_days BETWEEN 30 AND 1825),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER
    );
    INSERT INTO dental_monitor_settings (
      id, doctor_external_id, doctor_name, consultation_service_ids_json,
      impression_service_ids_json, prosthesis_service_ids_json,
      consultation_wait_days, impression_wait_days, lookback_days, updated_at
    ) VALUES (
      1, '48946', 'Лепаев Андрей Николаевич', '[2600230]', '[2625651]',
      '[2600282,2600283,2600284,2625661,2625662,2625663]',
      14, 21, 365, datetime('now')
    );

    CREATE TABLE dental_monitor_followups (
      patient_external_id TEXT PRIMARY KEY,
      next_contact_date TEXT,
      note TEXT NOT NULL DEFAULT '',
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL
    );
    CREATE INDEX idx_dental_monitor_followups_contact
      ON dental_monitor_followups(archived, next_contact_date);
  `
};
