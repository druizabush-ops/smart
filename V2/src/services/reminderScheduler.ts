import { Keyboard } from "@maxhub/max-bot-api";
import type { Api } from "@maxhub/max-bot-api";
import type { AppDatabase } from "../storage/database.js";
import { ReminderService, type DueReminder } from "./reminderService.js";

export function startReminderScheduler(database: AppDatabase, maxApi: Api | null): void {
  if (!maxApi) {
    return;
  }

  const reminderService = new ReminderService(database);
  const run = async () => {
    const reminders = reminderService.dueReminders();
    for (const reminder of reminders) {
      try {
        await sendReminder(maxApi, reminder);
        reminderService.markSent(reminder);
      } catch (error: unknown) {
        console.error("Failed to send reminder.", error);
      }
    }
  };

  setTimeout(() => {
    void run();
  }, 15_000);
  setInterval(() => {
    void run();
  }, 60_000);
}

async function sendReminder(maxApi: Api, reminder: DueReminder): Promise<void> {
  const userId = Number(reminder.maxUserId);
  if (!Number.isFinite(userId)) {
    return;
  }

  const isClinicReminder = reminder.kind === "clinic_unaccepted";
  const text = [
    isClinicReminder
      ? "⏰ Напоминание клинике: новая заявка ещё не принята."
      : "⏰ Напоминание ресепшену: клиника ещё не приняла заявку.",
    "",
    `🧾 ${reminder.requestNumber}`,
    `👤 Пациент: ${reminder.patientName}`,
    reminder.patientPhone ? `☎️ Телефон: ${reminder.patientPhone}` : null,
    `🏥 Клиника: ${reminder.clinicName}`,
    `⏱️ Прошло: ${reminder.minutes} мин.`,
  ].filter(Boolean).join("\n");

  await maxApi.sendMessageToUser(userId, text, {
    attachments: [Keyboard.inlineKeyboard([
      [
        Keyboard.button.callback("🔎 Открыть", `${isClinicReminder ? "clinic" : "reception"}_request:${reminder.requestId}`),
      ],
      isClinicReminder
        ? [
          Keyboard.button.callback("📥 Принять", `clinic_status:in_progress:${reminder.requestId}`),
          Keyboard.button.callback("✅ Готово", `clinic_status:ready:${reminder.requestId}`),
        ]
        : [
          Keyboard.button.callback("🛠️ В работу", `reception_status:in_progress:${reminder.requestId}`),
          Keyboard.button.callback("✅ Готово", `reception_status:ready:${reminder.requestId}`),
        ],
      [Keyboard.button.callback("🏠 Главная", "home")],
    ])],
  });
}
