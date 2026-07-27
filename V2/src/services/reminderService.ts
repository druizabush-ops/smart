import type { User } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";

export type ReminderSetting = {
  userId: string;
  minutes: number;
  active: boolean;
  updatedAt: string;
};

export type DueReminder = {
  userId: string;
  maxUserId: string;
  kind: "clinic_unaccepted" | "reception_unaccepted";
  requestId: string;
  requestNumber: string;
  patientName: string;
  patientPhone?: string;
  clinicName: string;
  minutes: number;
};

type ReminderSettingRow = {
  user_id: string;
  minutes: number;
  active: number;
  updated_at: string;
};

type DueReminderRow = {
  user_id: string;
  max_user_id: string;
  kind: DueReminder["kind"];
  request_id: string;
  request_number: string;
  patient_name: string;
  patient_phone: string | null;
  clinic_name: string;
  minutes: number;
};

export class ReminderService {
  constructor(private readonly database: AppDatabase) {}

  getSetting(userId: string): ReminderSetting | null {
    const row = this.database.raw.prepare(`
      SELECT user_id, minutes, active, updated_at
      FROM reminder_settings
      WHERE user_id = ?
    `).get(userId) as ReminderSettingRow | undefined;

    return row ? mapSetting(row) : null;
  }

  setSetting(user: User, minutes: number | null): ReminderSetting {
    const now = new Date().toISOString();
    const active = minutes !== null && minutes > 0;
    const normalizedMinutes = active ? minutes : 0;

    this.database.raw.prepare(`
      INSERT INTO reminder_settings (user_id, minutes, active, updated_at)
      VALUES (@userId, @minutes, @active, @now)
      ON CONFLICT(user_id) DO UPDATE SET
        minutes = excluded.minutes,
        active = excluded.active,
        updated_at = excluded.updated_at
    `).run({
      userId: user.id,
      minutes: normalizedMinutes,
      active: active ? 1 : 0,
      now,
    });

    const setting = this.getSetting(user.id);
    if (!setting) {
      throw new Error("Не удалось сохранить настройки напоминаний.");
    }
    return setting;
  }

  dueReminders(now = new Date()): DueReminder[] {
    const nowMs = now.getTime();
    const rows = this.database.raw.prepare(`
      SELECT
        users.id AS user_id,
        users.max_user_id,
        CASE
          WHEN users.role = 'clinic' THEN 'clinic_unaccepted'
          ELSE 'reception_unaccepted'
        END AS kind,
        request_cards.id AS request_id,
        request_cards.number AS request_number,
        request_cards.patient_name,
        request_cards.patient_phone,
        clinics.name AS clinic_name,
        reminder_settings.minutes
      FROM reminder_settings
      JOIN users ON users.id = reminder_settings.user_id
      JOIN request_cards ON request_cards.status = 'sent_to_clinic'
      JOIN clinics ON clinics.id = request_cards.clinic_id
      LEFT JOIN reminder_events ON
        reminder_events.request_id = request_cards.id
        AND reminder_events.user_id = users.id
        AND reminder_events.kind = CASE
          WHEN users.role = 'clinic' THEN 'clinic_unaccepted'
          ELSE 'reception_unaccepted'
        END
      WHERE reminder_settings.active = 1
        AND users.active = 1
        AND users.max_user_id IS NOT NULL
        AND users.role IN ('clinic', 'reception')
        AND (users.role = 'reception' OR users.clinic_id = request_cards.clinic_id)
        AND reminder_events.id IS NULL
      ORDER BY request_cards.updated_at ASC
      LIMIT 100
    `).all() as DueReminderRow[];

    return rows
      .filter((row) => {
        const request = this.database.raw.prepare(`
          SELECT updated_at
          FROM request_cards
          WHERE id = ?
        `).get(row.request_id) as { updated_at: string } | undefined;
        if (!request) {
          return false;
        }
        return nowMs - new Date(request.updated_at).getTime() >= row.minutes * 60_000;
      })
      .map((row) => ({
        userId: row.user_id,
        maxUserId: row.max_user_id,
        kind: row.kind,
        requestId: row.request_id,
        requestNumber: row.request_number,
        patientName: row.patient_name,
        patientPhone: row.patient_phone ?? undefined,
        clinicName: row.clinic_name,
        minutes: row.minutes,
      }));
  }

  markSent(reminder: DueReminder): void {
    this.database.raw.prepare(`
      INSERT OR IGNORE INTO reminder_events (id, request_id, user_id, kind, sent_at)
      VALUES (@id, @requestId, @userId, @kind, @sentAt)
    `).run({
      id: crypto.randomUUID(),
      requestId: reminder.requestId,
      userId: reminder.userId,
      kind: reminder.kind,
      sentAt: new Date().toISOString(),
    });
  }
}

function mapSetting(row: ReminderSettingRow): ReminderSetting {
  return {
    userId: row.user_id,
    minutes: row.minutes,
    active: row.active === 1,
    updatedAt: row.updated_at,
  };
}
