export const schemaSql = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'reception', 'clinic')),
  name TEXT NOT NULL,
  max_user_id TEXT UNIQUE,
  clinic_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinics(id)
);

CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  name TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  documents_json TEXT NOT NULL DEFAULT '[]',
  purchase_price INTEGER NOT NULL DEFAULT 0,
  sale_price INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinics(id)
);

CREATE TABLE IF NOT EXISTS clinic_services (
  clinic_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (clinic_id, service_id),
  FOREIGN KEY (clinic_id) REFERENCES clinics(id),
  FOREIGN KEY (service_id) REFERENCES services(id)
);

CREATE TABLE IF NOT EXISTS request_cards (
  id TEXT PRIMARY KEY,
  local_id TEXT UNIQUE,
  number TEXT NOT NULL UNIQUE,
  patient_name TEXT NOT NULL,
  patient_phone TEXT,
  clinic_id TEXT NOT NULL,
  service_id TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('draft', 'created', 'sent_to_clinic', 'in_progress', 'ready', 'delivered', 'cancelled')
  ),
  fields_json TEXT NOT NULL DEFAULT '{}',
  comment TEXT,
  client_paid_at TEXT,
  clinic_paid_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  synced_at TEXT,
  edited_at TEXT,
  FOREIGN KEY (clinic_id) REFERENCES clinics(id),
  FOREIGN KEY (service_id) REFERENCES services(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS request_documents (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  document_key TEXT NOT NULL,
  label TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (request_id) REFERENCES request_cards(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  comment TEXT,
  paid_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinics(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS cash_expenses (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('collection')),
  amount INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  comment TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'reception', 'clinic')),
  display_name TEXT NOT NULL,
  clinic_id TEXT,
  expires_at TEXT,
  used_at TEXT,
  used_by TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinics(id),
  FOREIGN KEY (used_by) REFERENCES users(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS sync_events (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT
);

CREATE TABLE IF NOT EXISTS reminder_settings (
  user_id TEXT PRIMARY KEY,
  minutes INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reminder_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('clinic_unaccepted', 'reception_unaccepted')),
  sent_at TEXT NOT NULL,
  UNIQUE(request_id, user_id, kind),
  FOREIGN KEY (request_id) REFERENCES request_cards(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_users_max_user_id ON users(max_user_id);
CREATE INDEX IF NOT EXISTS idx_request_cards_clinic_status ON request_cards(clinic_id, status);
CREATE INDEX IF NOT EXISTS idx_request_cards_created_by ON request_cards(created_by);
CREATE INDEX IF NOT EXISTS idx_request_documents_request_id ON request_documents(request_id);
CREATE INDEX IF NOT EXISTS idx_clinic_services_service_id ON clinic_services(service_id);
CREATE INDEX IF NOT EXISTS idx_payments_clinic_id ON payments(clinic_id);
CREATE INDEX IF NOT EXISTS idx_cash_expenses_occurred_at ON cash_expenses(occurred_at);
CREATE INDEX IF NOT EXISTS idx_invite_codes_code ON invite_codes(code);
CREATE INDEX IF NOT EXISTS idx_sync_events_unsynced ON sync_events(synced_at);
CREATE INDEX IF NOT EXISTS idx_reminder_settings_active ON reminder_settings(active, minutes);
CREATE INDEX IF NOT EXISTS idx_reminder_events_request_user ON reminder_events(request_id, user_id);
`;
