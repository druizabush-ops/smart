export const migration001 = {
  version: 1,
  name: "spravki_initial",
  sql: `
    CREATE TABLE spravki_clinics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE spravki_services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      purchase_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price_minor >= 0),
      sale_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_minor >= 0),
      fields_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE spravki_clinic_services (
      clinic_id INTEGER NOT NULL REFERENCES spravki_clinics(id),
      service_id INTEGER NOT NULL REFERENCES spravki_services(id),
      PRIMARY KEY (clinic_id, service_id)
    );
    CREATE TABLE spravki_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      local_id TEXT UNIQUE,
      number TEXT NOT NULL UNIQUE,
      patient_name TEXT NOT NULL,
      patient_phone TEXT NOT NULL,
      clinic_id INTEGER NOT NULL REFERENCES spravki_clinics(id),
      service_id INTEGER NOT NULL REFERENCES spravki_services(id),
      status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('draft','created','sent_to_clinic','in_progress','ready','delivered','cancelled')),
      fields_json TEXT NOT NULL DEFAULT '{}',
      comment TEXT NOT NULL DEFAULT '',
      client_paid_at TEXT,
      clinic_paid_at TEXT,
      created_by_user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE spravki_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id INTEGER NOT NULL REFERENCES spravki_clinics(id),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      comment TEXT NOT NULL DEFAULT '',
      paid_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
    CREATE TABLE spravki_cash_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      occurred_at TEXT NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_spravki_requests_status ON spravki_requests(status, updated_at);
    CREATE INDEX idx_spravki_requests_clinic ON spravki_requests(clinic_id, status);
    CREATE INDEX idx_spravki_payments_clinic ON spravki_payments(clinic_id, paid_at);
  `
};
