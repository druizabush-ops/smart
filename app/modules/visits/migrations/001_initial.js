export const migration001 = {
  version: 1,
  name: "visits_cache",
  sql: `
    CREATE TABLE visits_appointments (
      external_appointment_id TEXT PRIMARY KEY,
      visit_date TEXT NOT NULL,
      time_start_raw TEXT NOT NULL DEFAULT '',
      time_end_raw TEXT NOT NULL DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT '',
      clinic_name TEXT NOT NULL DEFAULT '',
      room TEXT NOT NULL DEFAULT '',
      doctor_id TEXT NOT NULL DEFAULT '',
      doctor_name TEXT NOT NULL DEFAULT '',
      patient_id TEXT NOT NULL DEFAULT '',
      patient_number TEXT NOT NULL DEFAULT '',
      patient_name TEXT NOT NULL DEFAULT '',
      patient_birth_date TEXT,
      patient_gender TEXT NOT NULL DEFAULT '',
      patient_phone TEXT NOT NULL DEFAULT '',
      patient_email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      status_id INTEGER,
      confirm_status TEXT,
      not_handled INTEGER NOT NULL DEFAULT 0 CHECK (not_handled IN (0, 1)),
      channel_id TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      visit_type TEXT NOT NULL DEFAULT '',
      is_first INTEGER NOT NULL DEFAULT 0 CHECK (is_first IN (0, 1)),
      is_first_doctor INTEGER NOT NULL DEFAULT 0 CHECK (is_first_doctor IN (0, 1)),
      is_first_clinic INTEGER NOT NULL DEFAULT 0 CHECK (is_first_clinic IN (0, 1)),
      is_outside INTEGER NOT NULL DEFAULT 0 CHECK (is_outside IN (0, 1)),
      is_telemedicine INTEGER NOT NULL DEFAULT 0 CHECK (is_telemedicine IN (0, 1)),
      is_prof INTEGER NOT NULL DEFAULT 0 CHECK (is_prof IN (0, 1)),
      moved_from TEXT NOT NULL DEFAULT '',
      moved_to TEXT NOT NULL DEFAULT '',
      author_id TEXT NOT NULL DEFAULT '',
      original_author_id TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      cancel_user_id TEXT NOT NULL DEFAULT '',
      cancel_user_name TEXT NOT NULL DEFAULT '',
      date_created_raw TEXT NOT NULL DEFAULT '',
      date_updated_raw TEXT NOT NULL DEFAULT '',
      date_canceled_raw TEXT NOT NULL DEFAULT '',
      sum_value_minor INTEGER NOT NULL DEFAULT 0,
      services_count INTEGER NOT NULL DEFAULT 0,
      invoice_numbers TEXT NOT NULL DEFAULT '',
      services_json TEXT NOT NULL DEFAULT '[]',
      patient_data_json TEXT NOT NULL DEFAULT '[]',
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_visits_appointments_visit_date ON visits_appointments(visit_date);
    CREATE INDEX idx_visits_appointments_status ON visits_appointments(status, status_id);
    CREATE INDEX idx_visits_appointments_clinic ON visits_appointments(clinic_id);
    CREATE INDEX idx_visits_appointments_doctor ON visits_appointments(doctor_id);
    CREATE INDEX idx_visits_appointments_author ON visits_appointments(author_id, original_author_id);
    CREATE INDEX idx_visits_appointments_patient ON visits_appointments(patient_name, patient_phone, patient_number);
    CREATE INDEX idx_visits_appointments_money ON visits_appointments(sum_value_minor);

    CREATE TABLE visits_sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_type TEXT NOT NULL,
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      items_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
    CREATE INDEX idx_visits_sync_runs_type_date ON visits_sync_runs(sync_type, created_at);
  `
};
