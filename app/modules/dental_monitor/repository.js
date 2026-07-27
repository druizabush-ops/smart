import { sqlNow } from "../../core/storage/database.js";

export class DentalMonitorRepository {
  constructor(storage) {
    this.storage = storage;
  }

  settings() {
    const row = this.storage.prepare(`SELECT doctor_external_id AS doctorExternalId, doctor_name AS doctorName,
      consultation_service_ids_json AS consultationServiceIdsJson,
      impression_service_ids_json AS impressionServiceIdsJson,
      prosthesis_service_ids_json AS prosthesisServiceIdsJson,
      crown_service_ids_json AS crownServiceIdsJson,
      consultation_wait_days AS consultationWaitDays, impression_wait_days AS impressionWaitDays,
      lookback_days AS lookbackDays, updated_at AS updatedAt
      FROM dental_monitor_settings WHERE id = 1`).get();
    return {
      ...row,
      consultationServiceIds: parseIds(row.consultationServiceIdsJson),
      impressionServiceIds: parseIds(row.impressionServiceIdsJson),
      prosthesisServiceIds: parseIds(row.prosthesisServiceIdsJson),
      crownServiceIds: parseIds(row.crownServiceIdsJson),
      consultationServiceIdsJson: undefined,
      impressionServiceIdsJson: undefined,
      prosthesisServiceIdsJson: undefined,
      crownServiceIdsJson: undefined
    };
  }

  saveSettings(input, userId) {
    this.storage.prepare(`UPDATE dental_monitor_settings
      SET doctor_external_id = ?, doctor_name = ?, consultation_wait_days = ?,
          impression_wait_days = ?, lookback_days = ?, updated_at = ?, updated_by_user_id = ?
      WHERE id = 1`)
      .run(input.doctorExternalId, input.doctorName, input.consultationWaitDays,
        input.impressionWaitDays, input.lookbackDays, sqlNow(), userId);
  }

  followups() {
    return this.storage.prepare(`SELECT patient_external_id AS patientId, next_contact_date AS nextContactDate,
      note, archived, updated_at AS updatedAt
      FROM dental_monitor_followups`).all()
      .map((row) => ({ ...row, archived: Boolean(row.archived) }));
  }

  saveFollowup(patientId, input, userId) {
    this.storage.prepare(`INSERT INTO dental_monitor_followups
      (patient_external_id, next_contact_date, note, archived, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(patient_external_id) DO UPDATE SET
        next_contact_date = excluded.next_contact_date, note = excluded.note,
        archived = excluded.archived, updated_at = excluded.updated_at,
        updated_by_user_id = excluded.updated_by_user_id`)
      .run(patientId, input.nextContactDate, input.note, Number(input.archived), sqlNow(), userId);
  }
}

function parseIds(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
