export const migration004 = {
  version: 4,
  name: "fixed_assistant_day",
  sql: `
    ALTER TABLE nurses_settings ADD COLUMN assistant_fixed_day_enabled INTEGER NOT NULL DEFAULT 0 CHECK (assistant_fixed_day_enabled IN (0, 1));
    ALTER TABLE nurses_settings ADD COLUMN assistant_fixed_day_rate REAL NOT NULL DEFAULT 0;
    ALTER TABLE nurses_assistant_assignments ADD COLUMN pay_mode TEXT NOT NULL DEFAULT 'hourly' CHECK (pay_mode IN ('hourly', 'fixed'));
    ALTER TABLE nurses_assistant_assignments ADD COLUMN fixed_pay_amount REAL;
  `
};
