import { Bot, Context, Keyboard } from "@maxhub/max-bot-api";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import type { AppConfig } from "../config.js";
import { AuthService } from "../services/authService.js";
import { FinanceService } from "../services/financeService.js";
import { IntermediateDocumentService } from "../services/intermediateDocumentService.js";
import { ReminderService } from "../services/reminderService.js";
import { RequestService } from "../services/requestService.js";
import type { Clinic, RequestCard, RequestDocument, RequestStatus, Service, User } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";
import { menuKeyboard } from "./keyboards.js";
import {
  handleIntermediateDocumentsAction,
  handleIntermediateDocumentsMessage,
  startIntermediateDocumentsWizard,
} from "./intermediateDocumentsWizard.js";
import { messages } from "./messages.js";
import {
  BotDialogState,
  handleRequestWizardAction,
  handleRequestWizardMessage,
  startRequestWizard,
} from "./requestWizard.js";

let impersonationSessions = new Map<string, string>();
let financePaymentStates = new Map<string, string>();

export function createBot(config: AppConfig, database: AppDatabase) {
  if (!config.maxBotToken) {
    throw new Error("MAX_BOT_TOKEN is required when BOT_ENABLED is not 0");
  }
  const bot = new Bot(config.maxBotToken);
  const authService = new AuthService(database, config);
  const requestService = new RequestService(database);
  const financeService = new FinanceService(database);
  const intermediateDocumentService = new IntermediateDocumentService(database);
  const reminderService = new ReminderService(database);
  const states = new Map<string, BotDialogState>();
  impersonationSessions = new Map<string, string>();
  financePaymentStates = new Map<string, string>();

  bot.catch(async (error, ctx) => {
    console.error("MAX bot handler error.", error);
    try {
      await ctx.reply("Произошла ошибка в обработчике. Бот продолжает работать, попробуйте ещё раз или нажмите /menu.");
    } catch {
      // The original update may be stale or unavailable; keep polling alive anyway.
    }
  });

  bot.api.setMyCommands([
    { name: "start", description: "Открыть меню" },
    { name: "help", description: "Помощь" },
    { name: "menu", description: "Главная" },
    { name: "clear", description: "Очистить экран" },
    { name: "logout", description: "Выйти" },
  ]).catch((error: unknown) => {
    console.error("Failed to set MAX bot commands.", error);
  });

  bot.command("start", async (ctx) => {
    await showStart(ctx, authService, states);
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(messages.help);
  });

  bot.command("menu", async (ctx) => {
    const maxUserId = getMaxUserId(ctx);
    if (maxUserId) states.delete(maxUserId);
    await showHome(ctx, authService);
  });

  bot.command("clear", async (ctx) => {
    const maxUserId = getMaxUserId(ctx);
    if (maxUserId) states.delete(maxUserId);
    await showClearScreen(ctx, authService);
  });

  bot.command("logout", async (ctx) => {
    await confirmLogout(ctx, authService);
  });

  bot.on("message_callback", async (ctx, next) => {
    await answerCallback(ctx, "Открываю...");
    await next();
  });

  bot.action("home", async (ctx) => {
    const maxUserId = getMaxUserId(ctx);
    if (maxUserId) states.delete(maxUserId);
    await showHome(ctx, authService);
  });

  bot.action("logout", async (ctx) => {
    await confirmLogout(ctx, authService);
  });

  bot.action("admin_impersonation_exit", async (ctx) => {
    await exitImpersonation(ctx, authService);
  });

  bot.action("logout_confirm", async (ctx) => {
    await logout(ctx, authService, states);
  });

  bot.action("logout_cancel", async (ctx) => {
    await showHome(ctx, authService);
  });

  bot.action("test_photo", async (ctx) => {
    await sendTestPhoto(ctx, authService);
  });

  bot.action("test_pdf", async (ctx) => {
    await sendTestPdf(ctx, authService);
  });

  bot.action("reminder_settings", async (ctx) => {
    await showReminderSettings(ctx, authService, reminderService);
  });

  bot.action(/^reminder_set:(off|\d+)$/, async (ctx) => {
    const value = ctx.match?.[1];
    if (!value) return;
    await setReminderSettings(ctx, authService, reminderService, value);
  });

  bot.action(/^rw_.+$/, async (ctx) => {
    const action = ctx.match?.[0];
    if (!action) return;
    await handleRequestWizardAction(ctx, authService, requestService, states, action);
  });

  bot.action(/^idw_.+$/, async (ctx) => {
    const action = ctx.match?.[0];
    if (!action) return;
    await handleIntermediateDocumentsAction(ctx, authService, requestService, states, action);
  });

  bot.on("bot_started", async (ctx) => {
    await showStart(ctx, authService, states);
  });

  bot.on("message_created", async (ctx) => {
    const maxUserId = getMaxUserId(ctx);
    if (!maxUserId) {
      return;
    }

    const existing = authService.findByMaxUserId(maxUserId);
    const state = states.get(maxUserId);
    if (existing?.role === "admin" && financePaymentStates.has(maxUserId)) {
      await handleClinicPaymentAmount(ctx, authService, financeService);
      return;
    }
    if (existing && state?.kind === "create_request") {
      await handleRequestWizardMessage(ctx, authService, requestService, states);
      return;
    }
    if (existing && state?.kind === "intermediate_documents") {
      await handleIntermediateDocumentsMessage(ctx, authService, requestService, intermediateDocumentService, states);
      return;
    }

    const text = getMessageText(ctx)?.trim();
    if (!text || text.startsWith("/")) {
      return;
    }

    if (existing && state?.kind === "auth") {
      states.delete(maxUserId);
    }
    if (existing && !states.has(maxUserId)) {
      await ctx.reply(`Вы уже подключены как ${existing.name}.`, {
        attachments: [menuKeyboard(existing.role)],
      });
      return;
    }

    try {
      const user = authService.bindByInviteCode(maxUserId, text);
      states.delete(maxUserId);
      await ctx.reply(`Доступ подключен. Роль: ${roleLabel(user.role)}.`, {
        attachments: [menuKeyboard(user.role)],
      });
    } catch (error: unknown) {
      states.set(maxUserId, { kind: "auth", step: "awaiting_invite_code" });
      await ctx.reply(error instanceof Error ? error.message : "Не удалось проверить код доступа.");
    }
  });

  bot.action("admin_requests", async (ctx) => {
    await showAdminRequests(ctx, authService, requestService);
  });

  bot.action("admin_clinics", async (ctx) => {
    await showAdminClinics(ctx, authService, requestService);
  });

  bot.action("admin_finance", async (ctx) => {
    const maxUserId = getMaxUserId(ctx);
    if (maxUserId) financePaymentStates.delete(maxUserId);
    await showFinanceClinicPicker(ctx, authService, financeService);
  });

  bot.action(/^admin_finance_clinic:(.+)$/, async (ctx) => {
    const clinicId = ctx.match?.[1];
    if (!clinicId) return;
    await showFinanceClinicReport(ctx, authService, financeService, clinicId);
  });

  bot.action(/^admin_pay_clinic:(.+)$/, async (ctx) => {
    const clinicId = ctx.match?.[1];
    if (!clinicId) return;
    await startClinicPayment(ctx, authService, financeService, clinicId);
  });

  bot.action("admin_users", async (ctx) => {
    await showAdminUsers(ctx, authService);
  });

  bot.action(/^admin_impersonate:(.+)$/, async (ctx) => {
    const userId = ctx.match?.[1];
    if (!userId) return;
    await impersonateUser(ctx, authService, userId);
  });

  bot.action("admin_clinic_mode", async (ctx) => {
    await showAdminClinicMode(ctx, authService, requestService);
  });

  bot.action(/^admin_view_clinic:(.+)$/, async (ctx) => {
    const clinicId = ctx.match?.[1];
    if (!clinicId) return;
    await showAdminClinicModeMenu(ctx, authService, requestService, clinicId);
  });

  bot.action(/^admin_view_clinic_status:([^:]+):(.+)$/, async (ctx) => {
    const statusGroup = ctx.match?.[1];
    const clinicId = ctx.match?.[2];
    if (!statusGroup || !clinicId) return;
    await showAdminClinicModeRequests(ctx, authService, requestService, clinicId, statusGroup);
  });

  bot.action(/^admin_request:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await showAdminRequestDetails(ctx, authService, requestService, requestId);
  });

  bot.action(/^admin_documents:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await sendRequestPackage(ctx, authService, requestService, requestId, ["admin"]);
  });

  bot.action(/^admin_status:([^:]+):(.+)$/, async (ctx) => {
    const nextStatus = ctx.match?.[1] as RequestStatus | undefined;
    const requestId = ctx.match?.[2];
    if (!nextStatus || !requestId) return;
    await updateAdminRequestStatus(ctx, authService, requestService, requestId, nextStatus);
  });

  bot.action(/^admin_clinic:(.+)$/, async (ctx) => {
    const clinicId = ctx.match?.[1];
    if (!clinicId) return;
    await showAdminClinicRequests(ctx, authService, requestService, clinicId);
  });

  bot.action("reception_create_request", async (ctx) => {
    const user = requireAuthorizedUser(ctx, authService);
    if (user.role !== "reception") {
      await ctx.reply("📝 Создавать заявки можно только из пользователя ресепшена. Супер-админ может переключиться в ресепшен через 👥 Пользователи.");
      return;
    }
    await startRequestWizard(ctx, authService, requestService, states);
  });

  bot.action("reception_intermediate_documents", async (ctx) => {
    const user = requireAuthorizedUser(ctx, authService);
    if (user.role !== "reception") {
      await ctx.reply("📤 Загружать промежуточные документы можно только из пользователя ресепшена.");
      return;
    }
    await startIntermediateDocumentsWizard(ctx, authService, requestService, states);
  });

  bot.action("reception_requests", async (ctx) => {
    await showReceptionRequests(ctx, authService, requestService, ["created", "sent_to_clinic", "in_progress", "ready"], "Заявки ресепшена");
  });

  bot.action("reception_in_progress", async (ctx) => {
    await showReceptionRequests(ctx, authService, requestService, ["in_progress"], "Заявки в работе");
  });

  bot.action("reception_ready", async (ctx) => {
    await showReceptionRequests(ctx, authService, requestService, ["ready"], "Готовые заявки");
  });

  bot.action("reception_delivered", async (ctx) => {
    await showReceptionRequests(ctx, authService, requestService, ["delivered"], "Выданные заявки");
  });

  bot.action("reception_archive", async (ctx) => {
    await showReceptionArchive(ctx, authService, requestService);
  });

  bot.action(/^reception_request:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await showReceptionRequestDetails(ctx, authService, requestService, requestId);
  });

  bot.action(/^reception_documents:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await sendRequestPackage(ctx, authService, requestService, requestId, ["reception", "admin"]);
  });

  bot.action(/^reception_status:([^:]+):(.+)$/, async (ctx) => {
    const nextStatus = ctx.match?.[1] as RequestStatus | undefined;
    const requestId = ctx.match?.[2];
    if (!nextStatus || !requestId) return;
    await updateReceptionRequestStatus(ctx, authService, requestService, requestId, nextStatus);
  });

  bot.action(/^reception_paid:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await markReceptionClientPaid(ctx, authService, requestService, requestId);
  });

  bot.action("clinic_active_requests", async (ctx) => {
    await showClinicRequests(ctx, authService, requestService, ["sent_to_clinic", "in_progress"], "Активные заявки");
  });

  bot.action("clinic_completed_requests", async (ctx) => {
    await showClinicRequests(ctx, authService, requestService, ["ready", "delivered"], "Выполненные заявки");
  });

  bot.action("clinic_new_requests", async (ctx) => {
    await showClinicRequests(ctx, authService, requestService, ["sent_to_clinic", "in_progress"], "Активные заявки");
  });

  bot.action("clinic_in_progress", async (ctx) => {
    await showClinicRequests(ctx, authService, requestService, ["sent_to_clinic", "in_progress"], "Активные заявки");
  });

  bot.action("clinic_ready", async (ctx) => {
    await showClinicRequests(ctx, authService, requestService, ["ready", "delivered"], "Выполненные заявки");
  });

  bot.action("clinic_archive", async (ctx) => {
    await showClinicArchive(ctx, authService, requestService);
  });

  bot.action(/^clinic_request:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await showClinicRequestDetails(ctx, authService, requestService, requestId);
  });

  bot.action(/^clinic_documents:(.+)$/, async (ctx) => {
    const requestId = ctx.match?.[1];
    if (!requestId) return;
    await sendRequestPackage(ctx, authService, requestService, requestId, ["clinic", "admin"]);
  });

  bot.action(/^clinic_status:([^:]+):(.+)$/, async (ctx) => {
    const nextStatus = ctx.match?.[1] as RequestStatus | undefined;
    const requestId = ctx.match?.[2];
    if (!nextStatus || !requestId) return;
    await updateClinicRequestStatus(ctx, authService, requestService, requestId, nextStatus);
  });

  return bot;
}

async function showHome(ctx: Context, authService: AuthService): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id. Напишите /start в личный чат боту.");
    return;
  }

  const actualUser = authService.findByMaxUserId(maxUserId);
  const user = resolveEffectiveUser(maxUserId, authService) ?? actualUser;
  if (!user) {
    await ctx.reply("Вы не авторизованы. Введите код доступа или нажмите /start.");
    return;
  }

  const impersonationText = actualUser && actualUser.id !== user.id
    ? `\nРежим супер-админа: вы смотрите бота как ${user.name}.`
    : "";
  const extraRows = actualUser && actualUser.id !== user.id
    ? [[Keyboard.button.callback("🛡️ Вернуться к админу", "admin_impersonation_exit")]]
    : [];

  await ctx.reply(`Главная. Вы вошли как ${user.name}. Роль: ${roleLabel(user.role)}.${impersonationText}`, {
    attachments: [menuKeyboard(user.role, extraRows)],
  });
}

async function showClearScreen(ctx: Context, authService: AuthService): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id. Напишите /start в личный чат боту.");
    return;
  }

  const actualUser = authService.findByMaxUserId(maxUserId);
  const user = resolveEffectiveUser(maxUserId, authService) ?? actualUser;
  if (!user) {
    await ctx.reply("Вы не авторизованы. Введите код доступа или нажмите /start.");
    return;
  }

  const extraRows = actualUser && actualUser.id !== user.id
    ? [[Keyboard.button.callback("🛡️ Вернуться к админу", "admin_impersonation_exit")]]
    : [];

  await ctx.reply([
    "",
    "",
    "",
    "🧹 Чистый экран",
    "Рабочее меню ниже.",
  ].join("\n"), {
    attachments: [menuKeyboard(user.role, extraRows)],
  });
}

async function confirmLogout(ctx: Context, authService: AuthService): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  const user = maxUserId ? authService.findByMaxUserId(maxUserId) : null;
  if (!user) {
    await ctx.reply("Вы уже не авторизованы. Нажмите /start и введите код доступа.");
    return;
  }

  await ctx.reply(`Выйти из аккаунта ${user.name}? После выхода можно войти под другой ролью по новому коду.`, {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("🚪 Да, выйти", "logout_confirm")],
      [Keyboard.button.callback("↩️ Остаться", "logout_cancel")],
    ])],
  });
}

async function logout(
  ctx: Context,
  authService: AuthService,
  states: Map<string, BotDialogState>,
): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }

  authService.logoutMaxUser(maxUserId);
  states.set(maxUserId, { kind: "auth", step: "awaiting_invite_code" });
  await ctx.reply("Вы вышли из аккаунта. Теперь введите новый код доступа, чтобы зайти под другой ролью.");
}

async function showAdminRequests(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Все заявки доступны только администратору.");
    return;
  }

  const requests = requestService.listRequests();
  if (requests.length === 0) {
    await ctx.reply("Заявок пока нет.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`Все заявки: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("🔎 Открыть", `admin_request:${request.id}`)],
      ])],
    });
  }
}

async function showAdminRequestDetails(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Карточка заявки доступна только администратору.");
    return;
  }

  const request = requestService.getRequest(requestId);
  await sendRequestPackage(ctx, authService, requestService, requestId, ["admin"], {
    keyboard: adminRequestKeyboard(request),
  });
}

async function updateAdminRequestStatus(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
  nextStatus: RequestStatus,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Менять статус из этого меню может только администратор.");
    return;
  }

  try {
    const updated = requestService.updateStatus(requestId, nextStatus, "admin");
    const { clinics, services } = requestService.receptionBootstrap();
    await ctx.reply(`Статус обновлен: ${statusLabel(updated.status)}.\n\n${formatRequestDetails(updated, clinics, services)}`, {
      attachments: [adminRequestKeyboard(updated)],
    });
  } catch (error: unknown) {
    await ctx.reply(error instanceof Error ? error.message : "Не удалось изменить статус.");
  }
}

async function showAdminClinics(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Раздел клиник доступен только администратору.");
    return;
  }

  const clinics = requestService.listClinics();
  if (clinics.length === 0) {
    await ctx.reply("Клиник пока нет.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`Клиники: ${clinics.length}`);
  for (const clinic of clinics) {
    const requests = requestService.listRequests().filter((request) => request.clinicId === clinic.id);
    const activeCount = requests.filter((request) => request.status !== "delivered" && request.status !== "cancelled").length;
    const readyCount = requests.filter((request) => request.status === "ready").length;
    await ctx.reply([
      clinic.name,
      `Активные заявки: ${activeCount}`,
      `Готовые: ${readyCount}`,
    ].join("\n"), {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("📋 Заявки клиники", `admin_clinic:${clinic.id}`)],
      ])],
    });
  }
}

async function showAdminUsers(ctx: Context, authService: AuthService): Promise<void> {
  const user = requireActualAdmin(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Раздел пользователей доступен только администратору.");
    return;
  }

  const users = authService.listUsers();
  if (users.length > 0) {
    await ctx.reply("Пользователи системы:");
    for (const item of users.slice(0, 20)) {
      await ctx.reply([
        item.name,
        `Роль: ${roleLabel(item.role)}`,
        item.clinicId ? `Клиника: ${item.clinicId}` : null,
        item.maxUserId ? "MAX: подключен" : "MAX: не подключен",
      ].filter(Boolean).join("\n"), {
        attachments: [Keyboard.inlineKeyboard([
          [Keyboard.button.callback("🎭 Войти как пользователь", `admin_impersonate:${item.id}`)],
        ])],
      });
    }
  }

  const inviteCodes = authService.listInviteCodes();
  if (inviteCodes.length === 0) {
    await ctx.reply("Кодов доступа пока нет.", {
      attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback("🏠 Главная", "home")]])],
    });
    return;
  }

  await ctx.reply([
    "Коды доступа:",
    "",
    ...inviteCodes.map((invite) => [
      invite.code,
      `Роль: ${roleLabel(invite.role)}`,
      `Имя: ${invite.display_name}`,
      invite.used_at ? "Статус: использован" : "Статус: свободен",
    ].join("\n")),
  ].join("\n\n"));
}

async function impersonateUser(ctx: Context, authService: AuthService, targetUserId: string): Promise<void> {
  const actualUser = requireActualAdmin(ctx, authService);
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }

  const targetUser = authService.findById(targetUserId);
  if (!targetUser) {
    await ctx.reply("Пользователь не найден.");
    return;
  }

  if (targetUser.id === actualUser.id) {
    impersonationSessions.delete(maxUserId);
    await ctx.reply("Вы уже в режиме администратора.");
    await showHome(ctx, authService);
    return;
  }

  impersonationSessions.set(maxUserId, targetUser.id);
  await ctx.reply(`Режим переключен: ${targetUser.name}, роль ${roleLabel(targetUser.role)}.`);
  await showHome(ctx, authService);
}

async function exitImpersonation(ctx: Context, authService: AuthService): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }
  impersonationSessions.delete(maxUserId);
  await ctx.reply("Вы вернулись в режим администратора.");
  await showHome(ctx, authService);
}

async function showReminderSettings(
  ctx: Context,
  authService: AuthService,
  reminderService: ReminderService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "clinic") {
    await ctx.reply("⏰ Напоминания доступны ресепшену и клинике.");
    return;
  }

  const setting = reminderService.getSetting(user.id);
  const current = setting?.active ? `${setting.minutes} мин.` : "выключены";
  const roleText = user.role === "clinic"
    ? "Бот напомнит, если новая заявка не принята клиникой."
    : "Бот напомнит, если клиника не приняла заявку.";

  await ctx.reply([
    "⏰ Настройка напоминаний",
    `Текущее значение: ${current}`,
    "",
    roleText,
    "Время считается после передачи заявки в клинику.",
  ].join("\n"), {
    attachments: [Keyboard.inlineKeyboard([
      [
        Keyboard.button.callback("5 мин", "reminder_set:5"),
        Keyboard.button.callback("10 мин", "reminder_set:10"),
      ],
      [
        Keyboard.button.callback("15 мин", "reminder_set:15"),
        Keyboard.button.callback("30 мин", "reminder_set:30"),
      ],
      [
        Keyboard.button.callback("60 мин", "reminder_set:60"),
        Keyboard.button.callback("🚫 Выключить", "reminder_set:off"),
      ],
      [Keyboard.button.callback("🏠 Главная", "home")],
    ])],
  });
}

async function setReminderSettings(
  ctx: Context,
  authService: AuthService,
  reminderService: ReminderService,
  value: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "clinic") {
    await ctx.reply("⏰ Напоминания доступны ресепшену и клинике.");
    return;
  }

  const minutes = value === "off" ? null : Number(value);
  reminderService.setSetting(user, minutes);
  await ctx.reply(minutes ? `✅ Напоминание включено: через ${minutes} мин.` : "🚫 Напоминания выключены.", {
    attachments: [menuKeyboard(user.role)],
  });
}

async function showFinanceClinicPicker(
  ctx: Context,
  authService: AuthService,
  financeService: FinanceService,
): Promise<void> {
  requireActualAdmin(ctx, authService);
  const summaries = financeService.clinicSummaries();
  if (summaries.length === 0) {
    await ctx.reply("💰 Финансовых данных пока нет.");
    return;
  }

  await ctx.reply("💰 Выберите клинику для финансового отчета.", {
    attachments: [Keyboard.inlineKeyboard([
      ...summaries.map((item) => [Keyboard.button.callback(`🏥 ${item.clinicName} · долг ${rub(item.debtTotal)}`, `admin_finance_clinic:${item.clinicId}`)]),
      [Keyboard.button.callback("🏠 Главная", "home")],
    ])],
  });
}

async function showFinanceClinicReport(
  ctx: Context,
  authService: AuthService,
  financeService: FinanceService,
  clinicId: string,
): Promise<void> {
  requireActualAdmin(ctx, authService);
  const summary = financeService.clinicSummaries().find((item) => item.clinicId === clinicId);
  if (!summary) {
    await ctx.reply("Клиника не найдена.");
    return;
  }

  await ctx.reply([
    `💰 Финансы: ${summary.clinicName}`,
    `🏥 Закупка: ${rub(summary.purchaseTotal)}`,
    `💵 Продажа: ${rub(summary.saleTotal)}`,
    `📈 Маржа: ${rub(summary.marginTotal)}`,
    `✅ Оплачено клинике: ${rub(summary.paidTotal)}`,
    summary.debtTotal > 0 ? `⚠️ Долг клинике: ${rub(summary.debtTotal)}` : "✅ Долга клинике нет",
  ].join("\n"), {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("💸 Оплатить клинике", `admin_pay_clinic:${clinicId}`)],
      [Keyboard.button.callback("⬅️ К клиникам", "admin_finance"), Keyboard.button.callback("🏠 Главная", "home")],
    ])],
  });
}

async function startClinicPayment(
  ctx: Context,
  authService: AuthService,
  financeService: FinanceService,
  clinicId: string,
): Promise<void> {
  const user = requireActualAdmin(ctx, authService);
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }

  const summary = financeService.clinicSummaries().find((item) => item.clinicId === clinicId);
  if (!summary) {
    await ctx.reply("Клиника не найдена.");
    return;
  }

  financePaymentStates.set(maxUserId, clinicId);
  await ctx.reply([
    `💸 Оплата клинике: ${summary.clinicName}`,
    `⚠️ Текущий долг: ${rub(summary.debtTotal)}`,
    "",
    "Введите сумму оплаты числом. Например: 1500",
    `Платеж будет записан от ${user.name}.`,
  ].join("\n"), {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("❌ Отмена", "admin_finance")],
    ])],
  });
}

async function handleClinicPaymentAmount(
  ctx: Context,
  authService: AuthService,
  financeService: FinanceService,
): Promise<void> {
  const user = requireActualAdmin(ctx, authService);
  const maxUserId = getMaxUserId(ctx);
  const text = getMessageText(ctx)?.replace(",", ".").trim();
  if (!maxUserId) {
    return;
  }
  const clinicId = financePaymentStates.get(maxUserId);
  if (!clinicId) {
    return;
  }

  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0) {
    await ctx.reply("Введите положительную сумму числом. Например: 1500");
    return;
  }

  financePaymentStates.delete(maxUserId);
  financeService.createPayment({
    clinicId,
    amount,
    comment: "Оплата клинике из MAX",
    createdBy: user.id,
  });
  await ctx.reply(`✅ Оплата клинике записана: ${rub(amount)}.`);
  await showFinanceClinicReport(ctx, authService, financeService, clinicId);
}

async function showAdminClinicMode(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Супер-режим клиник доступен только администратору.");
    return;
  }

  const clinics = requestService.listClinics();
  if (clinics.length === 0) {
    await ctx.reply("Клиник пока нет.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply("Выберите клинику, чтобы смотреть MAX-бот её глазами:");
  for (const clinic of clinics) {
    const requests = requestService.listRequests().filter((request) => request.clinicId === clinic.id);
    const activeCount = requests.filter((request) => request.status === "sent_to_clinic" || request.status === "in_progress").length;
    const completedCount = requests.filter((request) => request.status === "ready" || request.status === "delivered").length;
    await ctx.reply([
      clinic.name,
      `Активные: ${activeCount}`,
      `Выполненные: ${completedCount}`,
    ].join("\n"), {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("👁️ Открыть как клиника", `admin_view_clinic:${clinic.id}`)],
      ])],
    });
  }
}

async function showAdminClinicModeMenu(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  clinicId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Супер-режим клиник доступен только администратору.");
    return;
  }

  const clinic = requestService.listClinics().find((item) => item.id === clinicId);
  if (!clinic) {
    await ctx.reply("Клиника не найдена.");
    return;
  }

  await ctx.reply(`Режим клиники: ${clinic.name}`, {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("🔥 Активные заявки", `admin_view_clinic_status:active:${clinic.id}`)],
      [Keyboard.button.callback("✅ Выполненные", `admin_view_clinic_status:completed:${clinic.id}`)],
      [Keyboard.button.callback("🏥 Все клиники", "admin_clinic_mode"), Keyboard.button.callback("💰 Финансы", "admin_finance")],
    ])],
  });
}

async function showAdminClinicModeRequests(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  clinicId: string,
  statusGroup: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Супер-режим клиник доступен только администратору.");
    return;
  }

  const clinic = requestService.listClinics().find((item) => item.id === clinicId);
  if (!clinic) {
    await ctx.reply("Клиника не найдена.");
    return;
  }

  const statusConfig = clinicStatusGroup(statusGroup);
  const requests = requestService.listRequestsForClinic(clinicId, statusConfig.statuses);
  if (requests.length === 0) {
    await ctx.reply(`${clinic.name}: ${statusConfig.title.toLowerCase()} заявок нет.`, {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("⬅️ Назад к клинике", `admin_view_clinic:${clinic.id}`)],
        [Keyboard.button.callback("💰 Финансы", "admin_finance")],
      ])],
    });
    return;
  }

  await ctx.reply(`${clinic.name}. ${statusConfig.title}: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("🔎 Открыть", `clinic_request:${request.id}`)],
      ])],
    });
  }
}

async function showAdminClinicRequests(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  clinicId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "admin") {
    await ctx.reply("Заявки клиники доступны только администратору.");
    return;
  }

  const clinics = requestService.listClinics();
  const clinic = clinics.find((item) => item.id === clinicId);
  if (!clinic) {
    await ctx.reply("Клиника не найдена.");
    return;
  }

  const requests = requestService.listRequests().filter((request) => request.clinicId === clinicId);
  if (requests.length === 0) {
    await ctx.reply(`${clinic.name}: заявок пока нет.`);
    return;
  }

  await ctx.reply(`${clinic.name}: заявки ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [Keyboard.inlineKeyboard([
        [Keyboard.button.callback("🔎 Открыть", `admin_request:${request.id}`)],
      ])],
    });
  }
}

async function showReceptionRequests(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  statuses: RequestStatus[],
  title: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "admin") {
    await ctx.reply("Раздел ресепшена доступен только ресепшену и администратору.");
    return;
  }

  const requests = requestService.listVisibleRequestsForReception(statuses);
  if (requests.length === 0) {
    await ctx.reply(`${title}: заявок нет.`, { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`${title}: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [receptionListKeyboard(request)],
    });
  }
}

async function showReceptionArchive(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "admin") {
    await ctx.reply("Архив ресепшена доступен только ресепшену и администратору.");
    return;
  }

  const requests = requestService.listArchiveRequestsForReception();
  if (requests.length === 0) {
    await ctx.reply("🗄️ Архив ресепшена пуст.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`🗄️ Архив ресепшена: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback("🔎 Открыть", `reception_request:${request.id}`)]])],
    });
  }
}

async function showReceptionRequestDetails(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "admin") {
    await ctx.reply("Карточка ресепшена доступна только ресепшену и администратору.");
    return;
  }

  const request = requestService.getRequest(requestId);
  await sendRequestPackage(ctx, authService, requestService, requestId, ["reception", "admin"], {
    keyboard: receptionRequestKeyboard(request),
  });
}

async function updateReceptionRequestStatus(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
  nextStatus: RequestStatus,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "admin") {
    await ctx.reply("Менять статус из ресепшена может только ресепшен или администратор.");
    return;
  }

  try {
    const updated = requestService.updateStatus(requestId, nextStatus, user.role === "admin" ? "admin" : "reception");
    const { clinics, services } = requestService.receptionBootstrap();
    await ctx.reply(`Статус обновлен: ${statusLabel(updated.status)}.\n\n${formatRequestDetails(updated, clinics, services)}`, {
      attachments: [receptionRequestKeyboard(updated)],
    });
  } catch (error: unknown) {
    await ctx.reply(error instanceof Error ? error.message : "Не удалось изменить статус.");
  }
}

async function markReceptionClientPaid(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (user.role !== "reception" && user.role !== "admin") {
    await ctx.reply("Отметить оплату клиента может только ресепшен или администратор.");
    return;
  }

  const updated = requestService.markClientPaid(requestId);
  const { clinics, services } = requestService.receptionBootstrap();
  await ctx.reply(`💳 Клиентская оплата отмечена.\n\n${formatRequestDetails(updated, clinics, services)}`, {
    attachments: [receptionRequestKeyboard(updated)],
  });
}

async function sendRequestPackage(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
  allowedRoles: Array<User["role"]>,
  options: { keyboard?: ReturnType<typeof Keyboard.inlineKeyboard> } = {},
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!allowedRoles.includes(user.role)) {
    await ctx.reply("У вас нет доступа к отправке этой заявки.");
    return;
  }

  const request = requestService.getRequest(requestId);
  if (user.role === "clinic" && (!user.clinicId || request.clinicId !== user.clinicId)) {
    await ctx.reply("Эта заявка относится к другой клинике.");
    return;
  }

  const { clinics, services } = requestService.receptionBootstrap();
  const detailsText = formatRequestDetails(request, clinics, services);

  if (request.documents.length === 0) {
    await ctx.reply(`${detailsText}\n\nВ этой заявке нет приложенных файлов.`, {
      attachments: options.keyboard ? [options.keyboard] : undefined,
    });
    return;
  }

  let sentDetails = false;
  for (const [index, document] of request.documents.entries()) {
    try {
      const attachment = await uploadDocumentAttachment(ctx.api, document);
      if (index === 0) {
        await ctx.reply(`${detailsText}\n\n${document.label}: ${document.fileName}`, {
          attachments: options.keyboard ? [attachment, options.keyboard] : [attachment],
        });
        sentDetails = true;
      } else {
        await ctx.reply(`${document.label}: ${document.fileName}`, {
          attachments: [attachment],
        });
      }
    } catch (error: unknown) {
      const errorText = `Не удалось отправить файл "${document.label}": ${error instanceof Error ? error.message : "ошибка загрузки"}`;
      if (!sentDetails) {
        await ctx.reply(`${detailsText}\n\n${errorText}`, {
          attachments: options.keyboard ? [options.keyboard] : undefined,
        });
        sentDetails = true;
      } else {
        await ctx.reply(errorText);
      }
    }
  }
}

async function showStart(
  ctx: Context,
  authService: AuthService,
  states: Map<string, BotDialogState>,
): Promise<void> {
  const maxUserId = getMaxUserId(ctx);
  await ctx.reply(messages.hello);

  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id. Попробуйте написать в личный чат боту.");
    return;
  }

  const user = authService.findByMaxUserId(maxUserId);
  if (user) {
    await ctx.reply(`Вы вошли как ${user.name}. Роль: ${roleLabel(user.role)}.`, {
      attachments: [menuKeyboard(user.role)],
    });
    return;
  }

  states.set(maxUserId, { kind: "auth", step: "awaiting_invite_code" });
  await ctx.reply(messages.unauthorized);
}

function getMaxUserId(ctx: Context): string | null {
  const candidate = (ctx as { user?: { user_id?: unknown; id?: unknown } }).user;
  const userId = candidate?.user_id ?? candidate?.id;
  return userId === undefined || userId === null ? null : String(userId);
}

function getMessageText(ctx: Context): string | null {
  const message = (ctx as { message?: { body?: { text?: unknown } } }).message;
  return typeof message?.body?.text === "string" ? message.body.text : null;
}

async function answerCallback(ctx: Context, notification: string): Promise<void> {
  try {
    await ctx.answerOnCallback({ notification });
  } catch {
    // MAX callback acknowledgement is a UX helper; the action itself should continue.
  }
}

function roleLabel(role: string): string {
  if (role === "admin") return "администратор";
  if (role === "reception") return "ресепшен";
  if (role === "clinic") return "клиника";
  return role;
}

function clinicStatusGroup(group: string): { title: string; statuses: RequestStatus[] } {
  if (group === "active") {
    return { title: "Активные заявки", statuses: ["sent_to_clinic", "in_progress"] };
  }
  if (group === "completed") {
    return { title: "Выполненные заявки", statuses: ["ready", "delivered"] };
  }
  if (group === "new") {
    return { title: "Новые заявки", statuses: ["sent_to_clinic"] };
  }
  if (group === "in_progress") {
    return { title: "Заявки в работе", statuses: ["in_progress"] };
  }
  if (group === "ready") {
    return { title: "Готовые заявки", statuses: ["ready"] };
  }
  return { title: "Заявки", statuses: ["sent_to_clinic", "in_progress", "ready"] };
}

async function showClinicRequests(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  statuses: RequestStatus[],
  title: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!canUseClinicInterface(user)) {
    await ctx.reply("Этот раздел доступен только клинике или администратору.");
    return;
  }

  const clinicId = resolveClinicIdForClinicMenu(user);
  if (!clinicId) {
    await ctx.reply("К пользователю клиники не привязана клиника. Создайте новый код доступа clinic в настройках и выберите клинику.");
    return;
  }

  const requests = requestService.listRequestsForClinic(clinicId, statuses);
  if (requests.length === 0) {
    await ctx.reply(`${title}: заявок нет.`, { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`${title}: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [clinicListKeyboard(request)],
    });
  }
}

async function showClinicArchive(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!canUseClinicInterface(user)) {
    await ctx.reply("Архив клиники доступен только клинике или администратору.");
    return;
  }

  const clinicId = resolveClinicIdForClinicMenu(user);
  if (!clinicId) {
    await ctx.reply("К пользователю клиники не привязана клиника.");
    return;
  }

  const requests = requestService.listArchiveRequestsForClinic(clinicId);
  if (requests.length === 0) {
    await ctx.reply("🗄️ Архив клиники пуст.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply(`🗄️ Архив клиники: ${requests.length}`);
  for (const request of requests.slice(0, 10)) {
    await ctx.reply(formatRequestLine(request), {
      attachments: [Keyboard.inlineKeyboard([[Keyboard.button.callback("🔎 Открыть", `clinic_request:${request.id}`)]])],
    });
  }
}

async function showClinicRequestDetails(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!canUseClinicInterface(user)) {
    await ctx.reply("Этот раздел доступен только клинике или администратору.");
    return;
  }

  const request = requestService.getRequest(requestId);
  if (user.role === "clinic" && user.clinicId && request.clinicId !== user.clinicId) {
    await ctx.reply("Эта заявка относится к другой клинике.");
    return;
  }

  const { clinics, services } = requestService.receptionBootstrap();
  await sendRequestPackage(ctx, authService, requestService, requestId, ["clinic", "admin"], {
    keyboard: clinicRequestKeyboard(request),
  });
}

async function sendClinicRequestDocuments(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!canUseClinicInterface(user)) {
    await ctx.reply("Этот раздел доступен только клинике или администратору.");
    return;
  }

  const request = requestService.getRequest(requestId);
  if (user.role === "clinic" && user.clinicId && request.clinicId !== user.clinicId) {
    await ctx.reply("Эта заявка относится к другой клинике.");
    return;
  }
  if (user.role === "clinic" && !user.clinicId) {
    await ctx.reply("К пользователю клиники не привязана клиника.");
    return;
  }
  if (request.documents.length === 0) {
    await ctx.reply("В этой заявке нет приложенных файлов.");
    return;
  }

  await ctx.reply(`Отправляю файлы по заявке ${request.number}: ${request.documents.length}`);
  for (const document of request.documents) {
    try {
      const attachment = await uploadDocumentAttachment(ctx.api, document);
      await ctx.reply(`${document.label}: ${document.fileName}`, {
        attachments: [attachment],
      });
    } catch (error: unknown) {
      await ctx.reply(`Не удалось отправить файл "${document.label}": ${error instanceof Error ? error.message : "ошибка загрузки"}`);
    }
  }
}

type MaxMessageAttachment = {
  type: "image" | "file";
  payload: Record<string, unknown>;
};

async function sendTestPhoto(ctx: Context, authService: AuthService): Promise<void> {
  requireAuthorizedUser(ctx, authService);
  const image = createTestPng();
  const attachment = await uploadNamedImageAttachment(ctx.api, "spravki-test.png", image, "image/png");
  await ctx.reply("Тестовое фото через MAX image attachment.", {
    attachments: [attachment],
  });
}

async function sendTestPdf(ctx: Context, authService: AuthService): Promise<void> {
  requireAuthorizedUser(ctx, authService);
  const pdf = createTestPdf();
  const attachment = await uploadNamedFileAttachment(ctx.api, "spravki-test.pdf", pdf, "application/pdf");
  await ctx.reply("Тестовый PDF через MAX file attachment.", {
    attachments: [attachment],
  });
}

async function uploadDocumentAttachment(api: Context["api"], document: RequestDocument): Promise<MaxMessageAttachment> {
  const source = await readFile(document.storagePath);

  if (document.mimeType.startsWith("image/")) {
    const imageUpload = await api.upload.image({ source } as never) as Record<string, unknown>;
    const imageAttachment = normalizeImageUpload(imageUpload);
    if (imageAttachment) {
      return imageAttachment;
    }
  }

  const fileUpload = await api.upload.file({ source } as never) as Record<string, unknown>;
  if (typeof fileUpload.token === "string" && fileUpload.token) {
    return { type: "file", payload: { token: fileUpload.token } };
  }

  throw new Error("MAX не вернул token для вложения");
}

async function uploadNamedFileAttachment(
  api: Context["api"],
  fileName: string,
  data: Buffer,
  mimeType: string,
): Promise<MaxMessageAttachment> {
  const upload = await uploadNamedFile(api, "file", fileName, data, mimeType);
  if (typeof upload.token === "string" && upload.token) {
    return { type: "file", payload: { token: upload.token } };
  }
  throw new Error(formatUploadError(upload));
}

async function uploadNamedImageAttachment(
  api: Context["api"],
  fileName: string,
  data: Buffer,
  mimeType: string,
): Promise<MaxMessageAttachment> {
  const upload = await uploadNamedFile(api, "image", fileName, data, mimeType);
  const attachment = normalizeImageUpload(upload);
  if (attachment) {
    return attachment;
  }
  throw new Error(formatUploadError(upload));
}

async function uploadNamedFile(
  api: Context["api"],
  type: "file" | "image",
  fileName: string,
  data: Buffer,
  mimeType: string,
): Promise<Record<string, unknown>> {
  const uploadTarget = await api.raw.uploads.getUploadUrl({ type });
  const formData = new FormData();
  formData.append("data", new Blob([Uint8Array.from(data)], { type: mimeType }), fileName);
  const response = await fetch(uploadTarget.url, {
    method: "POST",
    body: formData,
  });
  const result = await response.json() as Record<string, unknown>;
  if (response.status >= 400) {
    throw new Error(formatUploadError(result));
  }
  return result;
}

function createTestPng(): Buffer {
  const width = 320;
  const height = 180;
  const rowLength = 1 + width * 3;
  const raw = Buffer.alloc(rowLength * height);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * rowLength;
    raw[rowOffset] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = rowOffset + 1 + x * 3;
      raw[offset] = 40 + Math.floor((x / width) * 160);
      raw[offset + 1] = 120 + Math.floor((y / height) * 80);
      raw[offset + 2] = 220;
    }
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", Buffer.concat([
      uint32(width),
      uint32(height),
      Buffer.from([8, 2, 0, 0, 0]),
    ])),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, "ascii");
  return Buffer.concat([
    uint32(data.length),
    typeBytes,
    data,
    uint32(crc32(Buffer.concat([typeBytes, data]))),
  ]);
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value >>> 0, 0);
  return buffer;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createTestPdf(): Buffer {
  return Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    "4 0 obj << /Length 64 >> stream",
    "BT /F1 18 Tf 40 90 Td (SPRAVKI V2 MAX PDF TEST) Tj 0 -28 Td (file attachment) Tj ET",
    "endstream endobj",
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    "xref",
    "0 6",
    "0000000000 65535 f ",
    "trailer << /Root 1 0 R /Size 6 >>",
    "startxref",
    "0",
    "%%EOF",
  ].join("\n"), "utf-8");
}

function formatUploadError(upload: Record<string, unknown>): string {
  const message = typeof upload.message === "string" ? upload.message : null;
  const errorData = typeof upload.error_data === "string" ? upload.error_data : null;
  const code = typeof upload.code === "string" ? upload.code : typeof upload.error_code === "string" ? upload.error_code : null;
  return ["MAX upload не вернул token", code, message ?? errorData].filter(Boolean).join(": ");
}

function normalizeImageUpload(upload: Record<string, unknown>): MaxMessageAttachment | null {
  if (typeof upload.token === "string" && upload.token) {
    return { type: "image", payload: { token: upload.token } };
  }
  if (hasPayloadObject(upload.photos)) {
    return { type: "image", payload: { photos: upload.photos } };
  }
  if (typeof upload.url === "string" && upload.url) {
    return { type: "image", payload: { url: upload.url } };
  }
  return null;
}

function hasPayloadObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return Object.keys(value).length > 0;
}

async function updateClinicRequestStatus(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  requestId: string,
  nextStatus: RequestStatus,
): Promise<void> {
  const user = requireAuthorizedUser(ctx, authService);
  if (!canUseClinicInterface(user)) {
    await ctx.reply("Этот раздел доступен только клинике или администратору.");
    return;
  }

  try {
    const request = requestService.getRequest(requestId);
    if (user.role === "clinic" && user.clinicId && request.clinicId !== user.clinicId) {
      await ctx.reply("Эта заявка относится к другой клинике.");
      return;
    }

    const updated = requestService.updateStatus(requestId, nextStatus, user.role === "admin" ? "admin" : "clinic");
    const { clinics, services } = requestService.receptionBootstrap();
    await ctx.reply(`Статус обновлен: ${statusLabel(updated.status)}.\n\n${formatRequestDetails(updated, clinics, services)}`);
  } catch (error: unknown) {
    await ctx.reply(error instanceof Error ? error.message : "Не удалось изменить статус.");
  }
}

function requireAuthorizedUser(ctx: Context, authService: AuthService): User {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    throw new Error("MAX user id is missing.");
  }
  const user = resolveEffectiveUser(maxUserId, authService);
  if (!user) {
    throw new Error("Пользователь не авторизован. Нажмите /start и введите код доступа.");
  }
  return user;
}

function requireActualAdmin(ctx: Context, authService: AuthService): User {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    throw new Error("MAX user id is missing.");
  }
  const user = authService.findByMaxUserId(maxUserId);
  if (!user) {
    throw new Error("Пользователь не авторизован. Нажмите /start и введите код доступа.");
  }
  if (user.role !== "admin") {
    throw new Error("Доступно только супер-администратору.");
  }
  return user;
}

function resolveEffectiveUser(maxUserId: string, authService: AuthService): User | null {
  const actualUser = authService.findByMaxUserId(maxUserId);
  if (!actualUser) {
    return null;
  }
  if (actualUser.role !== "admin") {
    return actualUser;
  }

  const impersonatedUserId = impersonationSessions.get(maxUserId);
  if (!impersonatedUserId) {
    return actualUser;
  }

  return authService.findById(impersonatedUserId) ?? actualUser;
}

function canUseClinicInterface(user: User): boolean {
  return user.role === "clinic" || user.role === "admin";
}

function resolveClinicIdForClinicMenu(user: User): string | null {
  if (user.role === "clinic") {
    return user.clinicId ?? null;
  }
  return user.clinicId ?? "clinic-demo";
}

function clinicRequestKeyboard(request: RequestCard) {
  const rows = [];
  const backAction = request.status === "ready" || request.status === "delivered"
    ? "clinic_completed_requests"
    : "clinic_active_requests";
  if (request.documents.length > 0) {
    rows.push([Keyboard.button.callback("📎 Получить пакет", `clinic_documents:${request.id}`)]);
  }
  if (request.status === "sent_to_clinic") {
    rows.push([Keyboard.button.callback("🛠️ В работу", `clinic_status:in_progress:${request.id}`)]);
    rows.push([Keyboard.button.callback("✅ Готово", `clinic_status:ready:${request.id}`)]);
  }
  if (request.status === "in_progress") {
    rows.push([Keyboard.button.callback("✅ Готово", `clinic_status:ready:${request.id}`)]);
  }
  rows.push([Keyboard.button.callback("⬅️ Назад", backAction), Keyboard.button.callback("🏠 Главная", "home")]);
  rows.push([Keyboard.button.callback("🚪 Выйти", "logout")]);
  return Keyboard.inlineKeyboard(rows);
}

function clinicListKeyboard(request: RequestCard) {
  const rows = [[Keyboard.button.callback("🔎 Открыть", `clinic_request:${request.id}`)]];
  if (request.status === "sent_to_clinic") {
    rows.push([
      Keyboard.button.callback("📥 Принять", `clinic_status:in_progress:${request.id}`),
      Keyboard.button.callback("✅ Готово", `clinic_status:ready:${request.id}`),
    ]);
  }
  if (request.status === "in_progress") {
    rows.push([Keyboard.button.callback("✅ Готово", `clinic_status:ready:${request.id}`)]);
  }
  return Keyboard.inlineKeyboard(rows);
}

function receptionRequestKeyboard(request: RequestCard) {
  const rows = [];
  rows.push([Keyboard.button.callback("📎 Получить пакет", `reception_documents:${request.id}`)]);
  if (!request.clientPaidAt) {
    rows.push([Keyboard.button.callback("💳 Клиент оплатил", `reception_paid:${request.id}`)]);
  }
  if (request.status === "created" || request.status === "sent_to_clinic") {
    rows.push([Keyboard.button.callback("🛠️ В работу", `reception_status:in_progress:${request.id}`)]);
  }
  if (request.status === "sent_to_clinic" || request.status === "in_progress") {
    rows.push([Keyboard.button.callback("✅ Готово", `reception_status:ready:${request.id}`)]);
  }
  if (request.status === "ready") {
    rows.push([Keyboard.button.callback("🤝 Выдано", `reception_status:delivered:${request.id}`)]);
  }
  rows.push([Keyboard.button.callback("⬅️ Назад", "reception_requests"), Keyboard.button.callback("🏠 Главная", "home")]);
  rows.push([Keyboard.button.callback("🚪 Выйти", "logout")]);
  return Keyboard.inlineKeyboard(rows);
}

function receptionListKeyboard(request: RequestCard) {
  const rows = [[Keyboard.button.callback("🔎 Открыть", `reception_request:${request.id}`)]];
  if (!request.clientPaidAt) {
    rows.push([Keyboard.button.callback("💳 Оплатил", `reception_paid:${request.id}`)]);
  }
  if (request.status === "created" || request.status === "sent_to_clinic") {
    rows.push([Keyboard.button.callback("🛠️ В работу", `reception_status:in_progress:${request.id}`)]);
  }
  if (request.status === "sent_to_clinic" || request.status === "in_progress") {
    rows.push([Keyboard.button.callback("✅ Готово", `reception_status:ready:${request.id}`)]);
  }
  if (request.status === "ready") {
    rows.push([Keyboard.button.callback("🤝 Выдано клиенту", `reception_status:delivered:${request.id}`)]);
  }
  return Keyboard.inlineKeyboard(rows);
}

function adminRequestKeyboard(request: RequestCard) {
  const rows = [];
  rows.push([Keyboard.button.callback("📎 Получить пакет", `admin_documents:${request.id}`)]);
  if (request.status === "created") {
    rows.push([Keyboard.button.callback("📤 Отправить в клинику", `admin_status:sent_to_clinic:${request.id}`)]);
  }
  if (request.status === "sent_to_clinic") {
    rows.push([Keyboard.button.callback("🛠️ В работу", `admin_status:in_progress:${request.id}`)]);
    rows.push([Keyboard.button.callback("✅ Готово", `admin_status:ready:${request.id}`)]);
  }
  if (request.status === "in_progress") {
    rows.push([Keyboard.button.callback("✅ Готово", `admin_status:ready:${request.id}`)]);
  }
  if (request.status === "ready") {
    rows.push([Keyboard.button.callback("🤝 Выдано", `admin_status:delivered:${request.id}`)]);
  }
  if (request.status !== "delivered" && request.status !== "cancelled") {
    rows.push([Keyboard.button.callback("❌ Отменить", `admin_status:cancelled:${request.id}`)]);
  }
  rows.push([Keyboard.button.callback("⬅️ Назад", "admin_requests"), Keyboard.button.callback("🏠 Главная", "home")]);
  rows.push([Keyboard.button.callback("🚪 Выйти", "logout")]);
  return Keyboard.inlineKeyboard(rows);
}

function formatRequestLine(request: RequestCard): string {
  return [
    `🧾 ${request.number} - ${request.patientName}`,
    `${statusIcon(request.status)} Статус: ${statusLabel(request.status)}`,
    request.clientPaidAt ? "💳 Клиент: оплачено" : "⚠️ Клиент: не оплачено",
  ].join("\n");
}

function formatRequestDetails(request: RequestCard, clinics: Clinic[] = [], services: Service[] = []): string {
  const clinic = clinics.find((item) => item.id === request.clinicId);
  const service = services.find((item) => item.id === request.serviceId);
  const fieldLines = formatServiceFields(request, service);
  const documentLines = formatDocuments(request);
  return [
    `🧾 Заявка ${request.number}`,
    `👤 Пациент: ${request.patientName}`,
    request.patientPhone ? `☎️ Телефон: ${request.patientPhone}` : null,
    clinic ? `🏥 Клиника: ${clinic.name}` : null,
    service ? `🧪 Услуга: ${service.name}` : null,
    ...fieldLines,
    ...documentLines,
    request.clientPaidAt ? "💳 Клиент оплатил" : "⚠️ КЛИЕНТ НЕ ОПЛАТИЛ",
    request.clinicPaidAt ? "🏥 Клиника оплачена" : "🏥 Клиника: ожидает оплаты",
    request.status === "ready" && !request.clientPaidAt ? "⚠️ ВАЖНО: ГОТОВАЯ ЗАЯВКА ТРЕБУЕТ ОПЛАТЫ КЛИЕНТОМ" : null,
    `${statusIcon(request.status)} Статус: ${statusLabel(request.status)}`,
    request.comment ? `💬 Комментарий: ${request.comment}` : null,
  ].filter(Boolean).join("\n");
}

function formatServiceFields(request: RequestCard, service?: Service): string[] {
  if (!service) {
    return [];
  }
  return service.fields
    .filter((field) => request.fields[field.key] !== undefined && request.fields[field.key] !== "")
    .map((field) => {
      const value = request.fields[field.key] === true ? "да" : request.fields[field.key];
      const textValue = Array.isArray(value) ? value.join(", ") : value;
      const line = `▫️ ${field.label}: ${textValue}`;
      return field.important && request.fields[field.key] === true ? `⚠️ ВАЖНО: ${line}` : line;
    });
}

function formatDocuments(request: RequestCard): string[] {
  if (request.documents.length === 0) {
    return ["📎 Документы: нет"];
  }
  return [
    `📎 Документы: ${request.documents.length}`,
    ...request.documents.map((document) => `• ${document.label}: ${document.fileName}`),
  ];
}

function statusLabel(status: RequestStatus): string {
  const labels: Record<RequestStatus, string> = {
    draft: "черновик",
    created: "создана",
    sent_to_clinic: "передана в клинику",
    in_progress: "в работе",
    ready: "готово",
    delivered: "выдано",
    cancelled: "отменена",
  };
  return labels[status];
}

function statusIcon(status: RequestStatus): string {
  const icons: Record<RequestStatus, string> = {
    draft: "📝",
    created: "🆕",
    sent_to_clinic: "📤",
    in_progress: "🛠️",
    ready: "✅",
    delivered: "🤝",
    cancelled: "❌",
  };
  return icons[status];
}

function rub(value: number): string {
  return `${value.toLocaleString("ru-RU")} ₽`;
}
