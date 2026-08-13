export const migration007 = {
  version: 7,
  name: "spravki_partners_finance",
  sql: `
    ALTER TABLE spravki_clinics ADD COLUMN is_partner INTEGER NOT NULL DEFAULT 0 CHECK (is_partner IN (0,1));
    ALTER TABLE spravki_clinics ADD COLUMN contact_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_clinics ADD COLUMN phone TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_clinics ADD COLUMN partner_comment TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_clinics ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

    CREATE TABLE spravki_partner_tariffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id INTEGER NOT NULL REFERENCES spravki_clinics(id),
      external_service_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (clinic_id, external_service_id)
    );
    CREATE TABLE spravki_partner_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id INTEGER NOT NULL REFERENCES spravki_clinics(id),
      request_id INTEGER REFERENCES spravki_requests(id),
      operation_type TEXT NOT NULL CHECK (operation_type IN ('charge','payment','reversal')),
      amount_minor INTEGER NOT NULL CHECK (amount_minor != 0),
      tariff_snapshot_json TEXT NOT NULL DEFAULT '{}',
      comment TEXT NOT NULL DEFAULT '',
      reverses_entry_id INTEGER REFERENCES spravki_partner_ledger(id),
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX idx_spravki_partner_charge_once ON spravki_partner_ledger(request_id)
      WHERE operation_type='charge';
    CREATE INDEX idx_spravki_partner_ledger_clinic ON spravki_partner_ledger(clinic_id, occurred_at, id);
    ALTER TABLE spravki_requests ADD COLUMN partner_clinic_id INTEGER REFERENCES spravki_clinics(id);
    ALTER TABLE spravki_requests ADD COLUMN partner_charge_id INTEGER REFERENCES spravki_partner_ledger(id);
  `
};
