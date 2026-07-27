import { Context, Keyboard } from "@maxhub/max-bot-api";
import type { Service, ServiceDocumentDefinition, User } from "../domain/types.js";
import { AuthService } from "../services/authService.js";
import { IntermediateDocumentService } from "../services/intermediateDocumentService.js";
import { RequestService } from "../services/requestService.js";
import type { BotDialogState } from "./requestWizard.js";
import { menuKeyboard } from "./keyboards.js";

export type IntermediateDocumentsState = {
  kind: "intermediate_documents";
  step: "service" | "document";
  serviceId?: string;
  documentIndex: number;
  savedCount: number;
  currentDocumentKey?: string;
};

type DialogMap = Map<string, BotDialogState>;

export async function startIntermediateDocumentsWizard(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  states: DialogMap,
): Promise<void> {
  const user = requireReceptionOrAdminUser(ctx, authService);
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }

  states.set(maxUserId, {
    kind: "intermediate_documents",
    step: "service",
    documentIndex: 0,
    savedCount: 0,
  });
  await showIntermediateServicePicker(ctx, requestService, user);
}

export async function handleIntermediateDocumentsAction(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  states: DialogMap,
  action: string,
): Promise<boolean> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    return false;
  }
  const state = states.get(maxUserId);
  if (state?.kind !== "intermediate_documents") {
    return false;
  }

  const user = requireReceptionOrAdminUser(ctx, authService);

  if (action === "idw_cancel") {
    states.delete(maxUserId);
    await ctx.reply("❌ Загрузка промежуточных документов отменена.", { attachments: [menuKeyboard(user.role)] });
    return true;
  }

  const serviceMatch = /^idw_service:(.+)$/.exec(action);
  if (serviceMatch) {
    state.serviceId = serviceMatch[1];
    state.step = "document";
    state.documentIndex = 0;
    state.savedCount = 0;
    await promptNextIntermediateDocument(ctx, requestService, states, maxUserId, state);
    return true;
  }

  const skipMatch = /^idw_skip:(.+)$/.exec(action);
  if (skipMatch) {
    state.documentIndex += 1;
    await promptNextIntermediateDocument(ctx, requestService, states, maxUserId, state);
    return true;
  }

  return false;
}

export async function handleIntermediateDocumentsMessage(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  intermediateDocumentService: IntermediateDocumentService,
  states: DialogMap,
): Promise<boolean> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    return false;
  }
  const state = states.get(maxUserId);
  if (state?.kind !== "intermediate_documents") {
    return false;
  }

  const user = requireReceptionOrAdminUser(ctx, authService);
  const text = getMessageText(ctx)?.trim();
  if (text === "/cancel" || text?.toLowerCase() === "отмена") {
    states.delete(maxUserId);
    await ctx.reply("❌ Загрузка промежуточных документов отменена.", { attachments: [menuKeyboard(user.role)] });
    return true;
  }

  if (state.step !== "document") {
    await ctx.reply("Выберите услугу кнопкой.");
    return true;
  }

  const service = getSelectedService(requestService, state);
  const document = getRequiredDocuments(service)[state.documentIndex];
  if (!service || !document) {
    await promptNextIntermediateDocument(ctx, requestService, states, maxUserId, state);
    return true;
  }

  const attachment = getIncomingAttachments(ctx).find((item) => item.type === "image" || item.type === "file");
  const url = readAttachmentUrl(attachment);
  if (!attachment || !url) {
    await ctx.reply(`Пришлите фото или документ для "${document.label}" одним сообщением.`);
    return true;
  }

  const saved = await intermediateDocumentService.saveIncoming({
    service,
    document,
    sourceUrl: url,
    fallbackFileName: readAttachmentFileName(attachment),
    fallbackMimeType: attachment.type === "image" ? "image/jpeg" : "application/octet-stream",
  });

  state.savedCount += 1;
  state.documentIndex += 1;
  await ctx.reply(`✅ Сохранено: ${saved.fileName}\nПапка: Промежуточные документы / ${service.name}`);
  await promptNextIntermediateDocument(ctx, requestService, states, maxUserId, state);
  return true;
}

async function showIntermediateServicePicker(
  ctx: Context,
  requestService: RequestService,
  user: User,
): Promise<void> {
  const services = requestService.listServices();
  if (services.length === 0) {
    await ctx.reply("Активных услуг пока нет.", { attachments: [menuKeyboard(user.role)] });
    return;
  }

  await ctx.reply("📤 Выберите услугу, для которой нужно загрузить промежуточные документы.", {
    attachments: [Keyboard.inlineKeyboard([
      ...services.map((service) => [Keyboard.button.callback(service.name, `idw_service:${service.id}`)]),
      [Keyboard.button.callback("❌ Отмена", "idw_cancel")],
    ])],
  });
}

async function promptNextIntermediateDocument(
  ctx: Context,
  requestService: RequestService,
  states: DialogMap,
  maxUserId: string,
  state: IntermediateDocumentsState,
): Promise<void> {
  const service = getSelectedService(requestService, state);
  if (!service) {
    state.step = "service";
    await ctx.reply("Услуга не найдена, выберите заново.");
    await showIntermediateServicePicker(ctx, requestService, { role: "reception" } as User);
    return;
  }

  const documents = getRequiredDocuments(service);
  const document = documents[state.documentIndex];
  if (!document) {
    states.delete(maxUserId);
    await ctx.reply(`✅ Готово. Сохранено файлов: ${state.savedCount}.\nОни уже доступны в локальном интерфейсе ресепшена после обновления промежуточных документов.`, {
      attachments: [menuKeyboard("reception")],
    });
    return;
  }

  state.step = "document";
  state.currentDocumentKey = document.key;
  const isConditional = Boolean(document.requiredWhen);
  await ctx.reply([
    `📎 ${isConditional ? "Условный документ" : "Нужный документ"}: ${document.label}`,
    `Услуга: ${service.name}`,
    "Пришлите фото или файл одним сообщением.",
  ].join("\n"), {
    attachments: [Keyboard.inlineKeyboard([
      ...(isConditional ? [[Keyboard.button.callback("⏭️ Пропустить", `idw_skip:${document.key}`)]] : []),
      [Keyboard.button.callback("❌ Отмена", "idw_cancel")],
    ])],
  });
}

function getRequiredDocuments(service: Service | null): ServiceDocumentDefinition[] {
  return (service?.documents ?? []).filter((document) => document.required || document.requiredWhen);
}

function getSelectedService(requestService: RequestService, state: IntermediateDocumentsState): Service | null {
  return requestService.listServices().find((service) => service.id === state.serviceId) ?? null;
}

function requireReceptionOrAdminUser(ctx: Context, authService: AuthService): User {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    throw new Error("MAX user id is missing.");
  }
  const user = authService.findByMaxUserId(maxUserId);
  if (!user) {
    throw new Error("Пользователь не авторизован. Нажмите /start и введите код доступа.");
  }
  if (user.role !== "reception" && user.role !== "admin") {
    throw new Error("Загрузка промежуточных документов доступна ресепшену.");
  }
  return user;
}

function getIncomingAttachments(ctx: Context): Array<Record<string, unknown>> {
  const message = (ctx as { message?: { body?: { attachments?: unknown } } }).message;
  return Array.isArray(message?.body?.attachments)
    ? message.body.attachments.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : [];
}

function readAttachmentUrl(attachment: Record<string, unknown> | undefined): string | null {
  const payload = attachment?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const url = (payload as Record<string, unknown>).url;
  return typeof url === "string" && url ? url : null;
}

function readAttachmentFileName(attachment: Record<string, unknown>): string | undefined {
  const filename = attachment.filename;
  return typeof filename === "string" && filename.trim() ? filename.trim() : undefined;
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
