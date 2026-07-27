export const migration002 = {
  version: 2,
  name: "dental_monitor_crown_track",
  sql: `
    ALTER TABLE dental_monitor_settings
      ADD COLUMN crown_service_ids_json TEXT NOT NULL DEFAULT '[2600277,2600278,2600279]';
  `
};
