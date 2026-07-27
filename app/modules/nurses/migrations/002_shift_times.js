export const migration002 = {
  version: 2,
  name: "shift_times",
  sql: `
    ALTER TABLE nurses_procedure_shifts ADD COLUMN start_time TEXT NOT NULL DEFAULT '07:00';
    ALTER TABLE nurses_procedure_shifts ADD COLUMN end_time TEXT NOT NULL DEFAULT '19:00';
  `
};
