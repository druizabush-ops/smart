import { Context, Keyboard } from "@maxhub/max-bot-api";
import type {
  Clinic,
  RequestCard,
  Service,
  ServiceDocumentDefinition,
  ServiceFieldDefinition,
  User,
  UserRole,
} from "../domain/types.js";
import { AuthService } from "../services/authService.js";
import type { CreateRequestDocumentInput } from "../services/requestService.js";
import { RequestService } from "../services/requestService.js";
import type { IntermediateDocumentsState } from "./intermediateDocumentsWizard.js";
import { menuKeyboard } from "./keyboards.js";

export type BotDialogState =
  | { kind: "auth"; step: "awaiting_invite_code" }
  | IntermediateDocumentsState
  | RequestWizardState;

type RequestWizardState = {
  kind: "create_request";
  step: "service" | "clinic" | "patient_name" | "patient_phone" | "client_paid" | "field_text" | "document" | "comment";
  fields: Record<string, unknown>;
  documents: CreateRequestDocumentInput[];
  fieldIndex: number;
  documentIndex: number;
  actorRole: Extract<UserRole, "admin" | "reception">;
  serviceId?: string;
  clinicId?: string;
  patientName?: string;
  patientPhone?: string;
  clientPaid?: boolean;
  currentFieldKey?: string;
  currentDocumentKey?: string;
};

type DialogMap = Map<string, BotDialogState>;

export async function startRequestWizard(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  states: DialogMap,
): Promise<void> {
  const user = requireReceptionUser(ctx, authService);
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    await ctx.reply("Не удалось определить MAX user id.");
    return;
  }

  states.set(maxUserId, {
    kind: "create_request",
    step: "service",
    actorRole: user.role === "admin" ? "admin" : "reception",
    fields: {},
    documents: [],
    fieldIndex: 0,
    documentIndex: 0,
  });
  await showServicePicker(ctx, requestService);
}

export async function handleRequestWizardAction(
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
  if (state?.kind !== "create_request") {
    return false;
  }

  requireReceptionUser(ctx, authService);

  if (action === "rw_cancel") {
    states.delete(maxUserId);
    await ctx.reply("❌ Создание заявки отменено.", { attachments: [menuKeyboard(state.actorRole)] });
    return true;
  }

  const serviceMatch = /^rw_service:(.+)$/.exec(action);
  if (serviceMatch) {
    state.serviceId = serviceMatch[1];
    state.step = "clinic";
    state.fieldIndex = 0;
    state.documentIndex = 0;
    state.fields = {};
    state.documents = [];
    await showClinicPicker(ctx, requestService, state);
    return true;
  }

  const clinicMatch = /^rw_clinic:(.+)$/.exec(action);
  if (clinicMatch) {
    state.clinicId = clinicMatch[1];
    state.step = "patient_name";
    await ctx.reply("👤 Введите ФИО пациента.", { attachments: [cancelKeyboard()] });
    return true;
  }

  const boolMatch = /^rw_bool:([^:]+):(true|false)$/.exec(action);
  if (boolMatch) {
    if (boolMatch[1] === "clientPaid") {
      state.clientPaid = boolMatch[2] === "true";
      await promptNextStep(ctx, requestService, states, maxUserId, state);
      return true;
    }
    state.fields[boolMatch[1]] = boolMatch[2] === "true";
    state.fieldIndex += 1;
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  const skipFieldMatch = /^rw_skip_field:(.+)$/.exec(action);
  if (skipFieldMatch) {
    delete state.fields[skipFieldMatch[1]];
    state.fieldIndex += 1;
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  const skipDocumentMatch = /^rw_skip_document:(.+)$/.exec(action);
  if (skipDocumentMatch) {
    state.documentIndex += 1;
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  if (action === "rw_skip_comment") {
    await finishRequest(ctx, requestService, states, maxUserId, state, "");
    return true;
  }

  return false;
}

export async function handleRequestWizardMessage(
  ctx: Context,
  authService: AuthService,
  requestService: RequestService,
  states: DialogMap,
): Promise<boolean> {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    return false;
  }
  const state = states.get(maxUserId);
  if (state?.kind !== "create_request") {
    return false;
  }

  requireReceptionUser(ctx, authService);
  const text = getMessageText(ctx)?.trim();

  if (text === "/cancel" || text?.toLowerCase() === "отмена") {
    states.delete(maxUserId);
    await ctx.reply("❌ Создание заявки отменено.", { attachments: [menuKeyboard(state.actorRole)] });
    return true;
  }

  if (state.step === "patient_name") {
    if (!text) {
      await ctx.reply("Введите ФИО текстом.");
      return true;
    }
    state.patientName = text;
    state.step = "patient_phone";
    await ctx.reply("☎️ Введите телефон пациента.", { attachments: [cancelKeyboard()] });
    return true;
  }

  if (state.step === "patient_phone") {
    if (!text) {
      await ctx.reply("Введите телефон текстом.");
      return true;
    }
    state.patientPhone = text;
    state.step = "client_paid";
    await ctx.reply("💳 Клиент уже оплатил заявку?", {
      attachments: [Keyboard.inlineKeyboard([
        [
          Keyboard.button.callback("✅ Оплатил", "rw_bool:clientPaid:true"),
          Keyboard.button.callback("➖ Нет", "rw_bool:clientPaid:false"),
        ],
        [Keyboard.button.callback("❌ Отмена", "rw_cancel")],
      ])],
    });
    return true;
  }

  if (state.step === "client_paid") {
    await ctx.reply("Выберите кнопкой: оплатил клиент или нет.");
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  if (state.step === "field_text") {
    const service = getSelectedService(requestService, state);
    const field = service?.fields.find((item) => item.key === state.currentFieldKey);
    if (!field) {
      await promptNextStep(ctx, requestService, states, maxUserId, state);
      return true;
    }
    if (!text && isFieldRequired(field, state.fields)) {
      await ctx.reply(`Поле "${field.label}" обязательно. Введите значение.`);
      return true;
    }
    if (text) {
      state.fields[field.key] = text;
    }
    state.fieldIndex += 1;
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  if (state.step === "document") {
    const service = getSelectedService(requestService, state);
    const document = service?.documents.find((item) => item.key === state.currentDocumentKey);
    if (!document) {
      await promptNextStep(ctx, requestService, states, maxUserId, state);
      return true;
    }

    const uploaded = await readIncomingDocument(ctx, document);
    if (!uploaded) {
      await ctx.reply(`Прикрепите файл для "${document.label}" одним сообщением. Можно отправить фото или документ.`);
      return true;
    }

    state.documents.push(uploaded);
    state.documentIndex += 1;
    await promptNextStep(ctx, requestService, states, maxUserId, state);
    return true;
  }

  if (state.step === "comment") {
    await finishRequest(ctx, requestService, states, maxUserId, state, text ?? "");
    return true;
  }

  return true;
}

async function promptNextStep(
  ctx: Context,
  requestService: RequestService,
  states: DialogMap,
  maxUserId: string,
  state: RequestWizardState,
): Promise<void> {
  const service = getSelectedService(requestService, state);
  if (!service) {
    state.step = "service";
    await showServicePicker(ctx, requestService);
    return;
  }

  const nextField = nextRelevantField(service.fields, state);
  if (nextField) {
    state.currentFieldKey = nextField.key;
    if (nextField.type === "checkbox") {
      await ctx.reply(nextField.label, {
        attachments: [Keyboard.inlineKeyboard([
          [
            Keyboard.button.callback("✅ Да", `rw_bool:${nextField.key}:true`),
            Keyboard.button.callback("➖ Нет", `rw_bool:${nextField.key}:false`),
          ],
          [Keyboard.button.callback("❌ Отмена", "rw_cancel")],
        ])],
      });
      return;
    }

    state.step = "field_text";
    const rows = isFieldRequired(nextField, state.fields)
      ? [[Keyboard.button.callback("❌ Отмена", "rw_cancel")]]
      : [[Keyboard.button.callback("⏭️ Пропустить", `rw_skip_field:${nextField.key}`)], [Keyboard.button.callback("❌ Отмена", "rw_cancel")]];
    await ctx.reply(`▫️ Введите: ${nextField.label}`, { attachments: [Keyboard.inlineKeyboard(rows)] });
    return;
  }

  const nextDocument = nextRelevantDocument(service.documents, state);
  if (nextDocument) {
    state.step = "document";
    state.currentDocumentKey = nextDocument.key;
    const required = isDocumentRequired(nextDocument, state.fields);
    const rows = required
      ? [[Keyboard.button.callback("❌ Отмена", "rw_cancel")]]
      : [[Keyboard.button.callback("⏭️ Пропустить", `rw_skip_document:${nextDocument.key}`)], [Keyboard.button.callback("❌ Отмена", "rw_cancel")]];
    await ctx.reply(`📎 ${required ? "Обязательный файл" : "Файл"}: ${nextDocument.label}\nПришлите фото или документ одним сообщением.`, {
      attachments: [Keyboard.inlineKeyboard(rows)],
    });
    return;
  }

  state.step = "comment";
  states.set(maxUserId, state);
  await ctx.reply("Комментарий к заявке, если нужен. Можно пропустить.", {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("💬 Без комментария", "rw_skip_comment")],
      [Keyboard.button.callback("❌ Отмена", "rw_cancel")],
    ])],
  });
}

async function finishRequest(
  ctx: Context,
  requestService: RequestService,
  states: DialogMap,
  maxUserId: string,
  state: RequestWizardState,
  comment: string,
): Promise<void> {
  if (!state.patientName || !state.patientPhone || !state.clinicId || !state.serviceId) {
    await ctx.reply("Не хватает данных для создания заявки. Начните заново.");
    states.delete(maxUserId);
    return;
  }

  const created = requestService.createRequest({
    localId: `max-${maxUserId}-${Date.now()}`,
    patientName: state.patientName,
    patientPhone: state.patientPhone,
    clinicId: state.clinicId,
    serviceId: state.serviceId,
    fields: state.fields,
    documents: state.documents,
    comment,
    clientPaid: state.clientPaid === true,
  });
  const sent = requestService.updateStatus(created.id, "sent_to_clinic", state.actorRole);
  states.delete(maxUserId);

  const { clinics, services } = requestService.receptionBootstrap();
  await ctx.reply(`✅ Заявка создана и передана в клинику.\n\n${formatRequestDetails(sent, clinics, services)}`, {
    attachments: [Keyboard.inlineKeyboard([
      [Keyboard.button.callback("🔎 Открыть заявку", `reception_request:${sent.id}`)],
      [Keyboard.button.callback("🏠 Главная", "home")],
    ])],
  });
}

async function showServicePicker(ctx: Context, requestService: RequestService): Promise<void> {
  const services = requestService.listServices();
  if (services.length === 0) {
    await ctx.reply("Активных услуг пока нет.");
    return;
  }
  await ctx.reply("🧪 Выберите услугу для новой заявки.", {
    attachments: [Keyboard.inlineKeyboard([
      ...services.map((service) => [Keyboard.button.callback(service.name, `rw_service:${service.id}`)]),
      [Keyboard.button.callback("❌ Отмена", "rw_cancel")],
    ])],
  });
}

async function showClinicPicker(
  ctx: Context,
  requestService: RequestService,
  state: RequestWizardState,
): Promise<void> {
  const service = getSelectedService(requestService, state);
  if (!service) {
    await showServicePicker(ctx, requestService);
    return;
  }
  const clinics = requestService.listClinics().filter((clinic) => service.clinicIds.includes(clinic.id));
  if (clinics.length === 0) {
    await ctx.reply("Для выбранной услуги нет доступных клиник.", { attachments: [cancelKeyboard()] });
    return;
  }
  await ctx.reply("🏥 Выберите клинику.", {
    attachments: [Keyboard.inlineKeyboard([
      ...clinics.map((clinic) => [Keyboard.button.callback(clinic.name, `rw_clinic:${clinic.id}`)]),
      [Keyboard.button.callback("❌ Отмена", "rw_cancel")],
    ])],
  });
}

function nextRelevantField(fields: ServiceFieldDefinition[], state: RequestWizardState): ServiceFieldDefinition | null {
  while (state.fieldIndex < fields.length) {
    const field = fields[state.fieldIndex];
    if (isFieldVisible(field, state.fields)) {
      return field;
    }
    state.fieldIndex += 1;
  }
  return null;
}

function nextRelevantDocument(documents: ServiceDocumentDefinition[], state: RequestWizardState): ServiceDocumentDefinition | null {
  while (state.documentIndex < documents.length) {
    const document = documents[state.documentIndex];
    if (isDocumentVisible(document, state.fields)) {
      return document;
    }
    state.documentIndex += 1;
  }
  return null;
}

async function readIncomingDocument(
  ctx: Context,
  definition: ServiceDocumentDefinition,
): Promise<CreateRequestDocumentInput | null> {
  const attachment = getIncomingAttachments(ctx).find((item) => item.type === "image" || item.type === "file");
  const url = readAttachmentUrl(attachment);
  if (!attachment || !url) {
    return null;
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`MAX не отдал файл: ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get("content-type") ?? guessMimeType(attachment);
  return {
    key: definition.key,
    label: definition.label,
    fileName: readAttachmentFileName(attachment, definition, mimeType),
    mimeType,
    dataBase64: `data:${mimeType};base64,${bytes.toString("base64")}`,
  };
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

function readAttachmentFileName(
  attachment: Record<string, unknown>,
  definition: ServiceDocumentDefinition,
  mimeType: string,
): string {
  const filename = attachment.filename;
  if (typeof filename === "string" && filename.trim()) {
    return filename.trim();
  }
  return `${definition.key}.${extensionByMime(mimeType)}`;
}

function guessMimeType(attachment: Record<string, unknown>): string {
  return attachment.type === "image" ? "image/jpeg" : "application/octet-stream";
}

function extensionByMime(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("pdf")) return "pdf";
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg";
  return "bin";
}

function getSelectedService(requestService: RequestService, state: RequestWizardState): Service | null {
  return requestService.listServices().find((service) => service.id === state.serviceId) ?? null;
}

function isFieldVisible(field: ServiceFieldDefinition, fields: Record<string, unknown>): boolean {
  if (!field.visibleWhen) {
    return true;
  }
  return fields[field.visibleWhen.field] === field.visibleWhen.equals;
}

function isFieldRequired(field: ServiceFieldDefinition, fields: Record<string, unknown>): boolean {
  if (field.required) {
    return true;
  }
  if (!field.requiredWhen) {
    return false;
  }
  return fields[field.requiredWhen.field] === field.requiredWhen.equals;
}

function isDocumentVisible(document: ServiceDocumentDefinition, fields: Record<string, unknown>): boolean {
  if (!document.requiredWhen) {
    return true;
  }
  return fields[document.requiredWhen.field] === document.requiredWhen.equals;
}

function isDocumentRequired(document: ServiceDocumentDefinition, fields: Record<string, unknown>): boolean {
  if (document.required) {
    return true;
  }
  if (!document.requiredWhen) {
    return false;
  }
  return fields[document.requiredWhen.field] === document.requiredWhen.equals;
}

function cancelKeyboard() {
  return Keyboard.inlineKeyboard([[Keyboard.button.callback("❌ Отмена", "rw_cancel")]]);
}

function requireReceptionUser(ctx: Context, authService: AuthService): Extract<User, { role: "admin" | "reception" }> | User {
  const maxUserId = getMaxUserId(ctx);
  if (!maxUserId) {
    throw new Error("MAX user id is missing.");
  }
  const user = authService.findByMaxUserId(maxUserId);
  if (!user) {
    throw new Error("Пользователь не авторизован. Нажмите /start и введите код доступа.");
  }
  if (user.role !== "reception" && user.role !== "admin") {
    throw new Error("Создание заявок доступно ресепшену и администратору.");
  }
  return user;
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

function formatRequestDetails(request: RequestCard, clinics: Clinic[], services: Service[]): string {
  const clinic = clinics.find((item) => item.id === request.clinicId);
  const service = services.find((item) => item.id === request.serviceId);
  return [
    `🧾 Заявка ${request.number}`,
    `👤 Пациент: ${request.patientName}`,
    request.patientPhone ? `☎️ Телефон: ${request.patientPhone}` : null,
    clinic ? `🏥 Клиника: ${clinic.name}` : null,
    service ? `🧪 Услуга: ${service.name}` : null,
    `📎 Документы: ${request.documents.length}`,
    "📤 Статус: передана в клинику",
  ].filter(Boolean).join("\n");
}
