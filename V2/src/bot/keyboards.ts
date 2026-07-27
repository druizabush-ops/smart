import { Keyboard } from "@maxhub/max-bot-api";
import type { UserRole } from "../domain/types.js";

type KeyboardRow = ReturnType<typeof Keyboard.button.callback>[];

export function menuKeyboard(role: UserRole, extraRows: KeyboardRow[] = []) {
  if (role === "admin") {
    return Keyboard.inlineKeyboard([
      [Keyboard.button.callback("📋 Все заявки", "admin_requests")],
      [Keyboard.button.callback("🏥 Клиники", "admin_clinics"), Keyboard.button.callback("💰 Финансы", "admin_finance")],
      [Keyboard.button.callback("🧭 Супер-режим", "admin_clinic_mode")],
      [Keyboard.button.callback("👥 Пользователи", "admin_users")],
      testMediaRow(),
      ...extraRows,
      systemRow(),
    ]);
  }

  if (role === "reception") {
    return Keyboard.inlineKeyboard([
      [Keyboard.button.callback("📝 Создать заявку", "reception_create_request")],
      [Keyboard.button.callback("📤 Отправить файлы на сервер", "reception_intermediate_documents")],
      [Keyboard.button.callback("📋 Мои заявки", "reception_requests")],
      [Keyboard.button.callback("🛠️ В работе", "reception_in_progress"), Keyboard.button.callback("✅ Готовые", "reception_ready")],
      [Keyboard.button.callback("🤝 Выданные", "reception_delivered")],
      [Keyboard.button.callback("🗄️ Архив", "reception_archive")],
      [Keyboard.button.callback("⏰ Напоминания", "reminder_settings")],
      testMediaRow(),
      ...extraRows,
      systemRow(),
    ]);
  }

  return Keyboard.inlineKeyboard([
    [Keyboard.button.callback("🔥 Активные заявки", "clinic_active_requests")],
    [Keyboard.button.callback("✅ Выполненные", "clinic_completed_requests")],
    [Keyboard.button.callback("🗄️ Архив", "clinic_archive")],
    [Keyboard.button.callback("⏰ Напоминания", "reminder_settings")],
    testMediaRow(),
    ...extraRows,
    systemRow(),
  ]);
}

export function navigationKeyboard(backAction?: string) {
  const row = [];
  if (backAction) {
    row.push(Keyboard.button.callback("⬅️ Назад", backAction));
  }
  row.push(Keyboard.button.callback("🏠 Главная", "home"));
  row.push(Keyboard.button.callback("🚪 Выйти", "logout"));
  return Keyboard.inlineKeyboard([row]);
}

export function systemRow() {
  return [
    Keyboard.button.callback("🏠 Главная", "home"),
    Keyboard.button.callback("🚪 Выйти", "logout"),
  ];
}

function testMediaRow() {
  return [
    Keyboard.button.callback("🖼️ Тест фото", "test_photo"),
    Keyboard.button.callback("📄 Тест PDF", "test_pdf"),
  ];
}
