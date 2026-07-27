export const migration003 = {
  version: 3,
  name: "dental_monitor_all_impression_types",
  sql: `
    UPDATE dental_monitor_settings
    SET impression_service_ids_json = '[2625651,2625653,2625654]',
        updated_at = datetime('now')
    WHERE id = 1;
  `
};
