export const migration002 = {
  version: 2,
  name: "v2_enrichment",
  sql: `
    ALTER TABLE visits_appointments ADD COLUMN date_completed_raw TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN wait_user_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN cancellation_reason_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN schedule_category_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN visit_number TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN is_queue INTEGER NOT NULL DEFAULT 0 CHECK (is_queue IN (0, 1));
    ALTER TABLE visits_appointments ADD COLUMN utm_source TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN utm_medium TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN utm_campaign TEXT NOT NULL DEFAULT '';
    ALTER TABLE visits_appointments ADD COLUMN raw_v2_json TEXT NOT NULL DEFAULT '{}';
    CREATE INDEX idx_visits_appointments_schedule_category ON visits_appointments(schedule_category_id);
    CREATE INDEX idx_visits_appointments_completed ON visits_appointments(date_completed_raw);
  `
};
