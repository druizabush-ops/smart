import type { AppDatabase } from "../storage/database.js";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import type {
  Clinic,
  RequestCard,
  RequestDocument,
  RequestStatus,
  Service,
  ServiceDocumentDefinition,
  ServiceFieldDefinition,
  UserRole,
} from "../domain/types.js";
import { assertStatusTransition } from "./requestStatusPolicy.js";

export type CreateRequestInput = {
  localId?: string;
  patientName: string;
  patientPhone?: string;
  clinicId: string;
  serviceId?: string;
  fields?: Record<string, unknown>;
  documents?: CreateRequestDocumentInput[];
  comment?: string;
  clientPaid?: boolean;
};

export type UpdateRequestInput = CreateRequestInput & {
  editPassword: string;
  removeDocumentIds?: string[];
};

export type CreateRequestDocumentInput = {
  key: string;
  label?: string;
  fileName: string;
  mimeType?: string;
  dataBase64: string;
};

type ClinicRow = {
  id: string;
  name: string;
  active: number;
  created_at: string;
};

type ServiceRow = {
  id: string;
  clinic_id: string;
  name: string;
  fields_json: string;
  documents_json: string;
  purchase_price: number;
  sale_price: number;
  active: number;
  created_at: string;
};

type RequestRow = {
  id: string;
  local_id: string | null;
  number: string;
  patient_name: string;
  patient_phone: string | null;
  clinic_id: string;
  service_id: string | null;
  status: RequestCard["status"];
  fields_json: string;
  comment: string | null;
  client_paid_at: string | null;
  clinic_paid_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  synced_at: string | null;
  edited_at: string | null;
};

type RequestDocumentRow = {
  id: string;
  request_id: string;
  document_key: string;
  label: string;
  file_name: string;
  mime_type: string;
  size: number;
  storage_path: string;
  created_at: string;
};

export type SyncPushResult = {
  accepted: Array<{ localId: string; request: RequestCard }>;
  rejected: Array<{ localId: string; message: string }>;
};

export class RequestService {
  constructor(private readonly database: AppDatabase) {}

  receptionBootstrap(): { clinics: Clinic[]; services: Service[]; requests: RequestCard[] } {
    return {
      clinics: this.listClinics(),
      services: this.listServices(),
      requests: this.listRequests(),
    };
  }

  listClinics(): Clinic[] {
    const rows = this.database.raw.prepare(`
      SELECT id, name, active, created_at
      FROM clinics
      WHERE active = 1
      ORDER BY name ASC
    `).all() as ClinicRow[];

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      active: row.active === 1,
      createdAt: row.created_at,
    }));
  }

  listServices(): Service[] {
    const rows = this.database.raw.prepare(`
      SELECT id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at
      FROM services
      WHERE active = 1
      ORDER BY name ASC
    `).all() as ServiceRow[];

    const clinicIdsByService = this.clinicIdsByService();
    return rows.map((row) => mapServiceRow(row, clinicIdsByService.get(row.id) ?? [row.clinic_id]));
  }

  listVisibleRequestsForReception(statuses: RequestStatus[]): RequestCard[] {
    return this.listRequests()
      .filter((request) => statuses.includes(request.status))
      .filter((request) => !(request.status === "delivered" && request.clientPaidAt));
  }

  listArchiveRequestsForReception(): RequestCard[] {
    return this.listRequests()
      .filter((request) => request.status === "delivered" && Boolean(request.clientPaidAt));
  }

  listArchiveRequestsForClinic(clinicId: string): RequestCard[] {
    return this.listRequests()
      .filter((request) => request.clinicId === clinicId && Boolean(request.clinicPaidAt));
  }

  listRequests(): RequestCard[] {
    const rows = this.database.raw.prepare(`
      SELECT id, local_id, number, patient_name, patient_phone, clinic_id, service_id, status, fields_json, comment, client_paid_at, clinic_paid_at, created_by, created_at, updated_at, synced_at, edited_at
      FROM request_cards
      ORDER BY created_at DESC
      LIMIT 200
    `).all() as RequestRow[];

    return this.attachDocuments(rows.map(mapRequestRow));
  }

  listRequestsForClinic(clinicId: string, statuses: RequestStatus[]): RequestCard[] {
    if (statuses.length === 0) {
      return [];
    }

    const placeholders = statuses.map(() => "?").join(", ");
    const rows = this.database.raw.prepare(`
      SELECT id, local_id, number, patient_name, patient_phone, clinic_id, service_id, status, fields_json, comment, client_paid_at, clinic_paid_at, created_by, created_at, updated_at, synced_at, edited_at
      FROM request_cards
      WHERE clinic_id = ? AND status IN (${placeholders}) AND clinic_paid_at IS NULL
      ORDER BY created_at ASC
      LIMIT 50
    `).all(clinicId, ...statuses) as RequestRow[];

    return this.attachDocuments(rows.map(mapRequestRow));
  }

  createRequest(input: CreateRequestInput): RequestCard {
    const localId = input.localId?.trim() || null;
    if (localId) {
      const existing = this.findByLocalId(localId);
      if (existing) {
        return existing;
      }
    }

    const patientName = input.patientName.trim();
    const clinicId = input.clinicId.trim();
    const serviceId = input.serviceId?.trim() || null;
    const patientPhone = input.patientPhone?.trim() || null;
    const fields = normalizeFields(input.fields);
    const comment = input.comment?.trim() || null;

    if (!patientName) {
      throw new Error("patientName is required");
    }
    if (!patientPhone) {
      throw new Error("patientPhone is required");
    }
    if (!clinicId) {
      throw new Error("clinicId is required");
    }
    if (!serviceId) {
      throw new Error("serviceId is required");
    }

    this.requireClinic(clinicId);
    const service = this.requireService(serviceId);
    this.requireClinicService(clinicId, serviceId);
    this.validateFields(service, fields);
    this.validateDocuments(service, fields, input.documents ?? []);

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const number = this.nextRequestNumber();
    const createdBy = this.localActorUserId();

    this.database.raw.prepare(`
      INSERT INTO request_cards (
        id, local_id, number, patient_name, patient_phone, clinic_id, service_id, status, fields_json, comment, client_paid_at, clinic_paid_at, created_by, created_at, updated_at, synced_at
      )
      VALUES (
        @id, @localId, @number, @patientName, @patientPhone, @clinicId, @serviceId, 'created', @fieldsJson, @comment, @clientPaidAt, NULL, @createdBy, @now, @now, @now
      )
    `).run({
      id,
      localId,
      number,
      patientName,
      patientPhone,
      clinicId,
      serviceId,
      fieldsJson: JSON.stringify(fields),
      comment,
      clientPaidAt: input.clientPaid ? now : null,
      createdBy,
      now,
    });

    this.saveDocuments(id, service, input.documents ?? [], now);
    return this.getRequest(id);
  }

  syncPush(inputs: CreateRequestInput[]): SyncPushResult {
    const accepted: SyncPushResult["accepted"] = [];
    const rejected: SyncPushResult["rejected"] = [];

    for (const input of inputs) {
      const localId = input.localId?.trim();
      if (!localId) {
        rejected.push({ localId: "", message: "localId is required" });
        continue;
      }

      try {
        accepted.push({ localId, request: this.createRequest(input) });
      } catch (error: unknown) {
        rejected.push({
          localId,
          message: error instanceof Error ? error.message : "sync failed",
        });
      }
    }

    return { accepted, rejected };
  }

  getRequest(id: string): RequestCard {
    const row = this.database.raw.prepare(`
      SELECT id, local_id, number, patient_name, patient_phone, clinic_id, service_id, status, fields_json, comment, client_paid_at, clinic_paid_at, created_by, created_at, updated_at, synced_at, edited_at
      FROM request_cards
      WHERE id = ?
    `).get(id) as RequestRow | undefined;

    if (!row) {
      throw new Error("request not found");
    }
    return this.attachDocuments([mapRequestRow(row)])[0];
  }

  updateRequest(id: string, input: UpdateRequestInput): RequestCard {
    if (input.editPassword !== "0000") {
      throw new Error("Неверный пароль редактирования");
    }

    const current = this.getRequest(id);
    const patientName = input.patientName.trim();
    const clinicId = input.clinicId.trim();
    const serviceId = input.serviceId?.trim() || null;
    const patientPhone = input.patientPhone?.trim() || null;
    const fields = normalizeFields(input.fields);
    const comment = input.comment?.trim() || null;

    if (!patientName) {
      throw new Error("patientName is required");
    }
    if (!patientPhone) {
      throw new Error("patientPhone is required");
    }
    if (!clinicId) {
      throw new Error("clinicId is required");
    }
    if (!serviceId) {
      throw new Error("serviceId is required");
    }

    this.requireClinic(clinicId);
    const service = this.requireService(serviceId);
    this.requireClinicService(clinicId, serviceId);
    this.validateFields(service, fields);

    const newDocuments = input.documents ?? [];
    const removeDocumentIds = new Set(input.removeDocumentIds ?? []);
    const existingDocumentKeys = new Set(current.documents
      .filter((document) => !removeDocumentIds.has(document.id))
      .map((document) => document.key));
    this.validateDocuments(service, fields, newDocuments, existingDocumentKeys);

    const now = new Date().toISOString();
    this.database.raw.transaction(() => {
      this.database.raw.prepare(`
        UPDATE request_cards
        SET patient_name = @patientName,
            patient_phone = @patientPhone,
            clinic_id = @clinicId,
            service_id = @serviceId,
            fields_json = @fieldsJson,
            comment = @comment,
            client_paid_at = @clientPaidAt,
            updated_at = @now,
            edited_at = @now
        WHERE id = @id
      `).run({
        id,
        patientName,
        patientPhone,
        clinicId,
        serviceId,
        fieldsJson: JSON.stringify(fields),
        comment,
        clientPaidAt: input.clientPaid ? current.clientPaidAt ?? now : null,
        now,
      });

      this.deleteDocumentsByIds(id, removeDocumentIds);
      this.saveDocuments(id, service, newDocuments, now);
    })();

    return this.getRequest(id);
  }

  async rotateDocumentClockwise(documentId: string): Promise<RequestDocument> {
    const row = this.database.raw.prepare(`
      SELECT id, request_id, document_key, label, file_name, mime_type, size, storage_path, created_at
      FROM request_documents
      WHERE id = ?
    `).get(documentId) as RequestDocumentRow | undefined;
    if (!row) {
      throw new Error("document not found");
    }
    if (!row.mime_type.startsWith("image/")) {
      throw new Error("Повернуть можно только изображение");
    }

    const source = readFileSync(row.storage_path);
    const rotated = await sharp(source)
      .rotate(90)
      .toBuffer();
    writeFileSync(row.storage_path, rotated);

    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE request_documents
      SET size = @size
      WHERE id = @id
    `).run({ id: row.id, size: rotated.length });
    this.database.raw.prepare(`
      UPDATE request_cards
      SET updated_at = @now
      WHERE id = @requestId
    `).run({ requestId: row.request_id, now });

    return {
      ...mapDocumentRow(row),
      size: rotated.length,
    };
  }

  private findByLocalId(localId: string): RequestCard | null {
    const row = this.database.raw.prepare(`
      SELECT id, local_id, number, patient_name, patient_phone, clinic_id, service_id, status, fields_json, comment, client_paid_at, clinic_paid_at, created_by, created_at, updated_at, synced_at, edited_at
      FROM request_cards
      WHERE local_id = ?
    `).get(localId) as RequestRow | undefined;

    return row ? this.attachDocuments([mapRequestRow(row)])[0] : null;
  }

  updateStatus(id: string, nextStatus: RequestStatus, actorRole: UserRole): RequestCard {
    const current = this.getRequest(id);
    assertStatusTransition(actorRole, current.status, nextStatus);

    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE request_cards
      SET status = @status, updated_at = @now
      WHERE id = @id
    `).run({
      id,
      status: nextStatus,
      now,
    });

    return this.getRequest(id);
  }

  markClientPaid(id: string): RequestCard {
    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE request_cards
      SET client_paid_at = COALESCE(client_paid_at, @now), updated_at = @now
      WHERE id = @id
    `).run({ id, now });
    return this.getRequest(id);
  }

  markClinicPaid(id: string): RequestCard {
    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE request_cards
      SET clinic_paid_at = COALESCE(clinic_paid_at, @now), updated_at = @now
      WHERE id = @id
    `).run({ id, now });
    return this.getRequest(id);
  }

  private requireClinic(clinicId: string): void {
    const row = this.database.raw.prepare("SELECT id FROM clinics WHERE id = ? AND active = 1").get(clinicId);
    if (!row) {
      throw new Error("clinic not found");
    }
  }

  private requireService(serviceId: string): Service {
    const row = this.database.raw.prepare(`
      SELECT id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at
      FROM services
      WHERE id = ? AND active = 1
    `).get(serviceId) as ServiceRow | undefined;
    if (!row) {
      throw new Error("service not found");
    }
    return mapServiceRow(row, this.clinicIdsByService().get(row.id) ?? [row.clinic_id]);
  }

  private requireClinicService(clinicId: string, serviceId: string): void {
    const row = this.database.raw.prepare(`
      SELECT clinic_id
      FROM clinic_services
      WHERE clinic_id = ? AND service_id = ? AND active = 1
    `).get(clinicId, serviceId);
    if (!row) {
      throw new Error("clinic does not support selected service");
    }
  }

  private nextRequestNumber(): string {
    const datePart = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    const row = this.database.raw.prepare(`
      SELECT COUNT(*) AS count
      FROM request_cards
      WHERE number LIKE ?
    `).get(`REQ-${datePart}-%`) as { count: number };
    return `REQ-${datePart}-${String(row.count + 1).padStart(4, "0")}`;
  }

  private localActorUserId(): string {
    const admin = this.database.raw.prepare(`
      SELECT id
      FROM users
      WHERE role = 'admin' AND active = 1
      ORDER BY max_user_id IS NULL ASC, created_at DESC
      LIMIT 1
    `).get() as { id: string } | undefined;
    if (admin) {
      return admin.id;
    }

    const fallback = this.database.raw.prepare(`
      SELECT id
      FROM users
      WHERE active = 1
      ORDER BY created_at ASC
      LIMIT 1
    `).get() as { id: string } | undefined;
    if (!fallback) {
      throw new Error("Не найден пользователь для создания заявки");
    }
    return fallback.id;
  }

  private validateFields(service: Service, fields: Record<string, unknown>): void {
    for (const field of service.fields) {
      if (!isFieldRequired(field, fields)) {
        continue;
      }
      const value = fields[field.key];
      if (field.type === "checkbox") {
        if (value !== true) {
          throw new Error(`${field.label} is required`);
        }
      } else if (field.type === "checkboxGroup") {
        if ((Array.isArray(value) && value.length === 0) || (!Array.isArray(value) && (typeof value !== "string" || !value.trim()))) {
          throw new Error(`${field.label} is required`);
        }
      } else if (typeof value !== "string" || !value.trim()) {
        throw new Error(`${field.label} is required`);
      }
    }
  }

  private validateDocuments(
    service: Service,
    fields: Record<string, unknown>,
    documents: CreateRequestDocumentInput[],
    existingKeys = new Set<string>(),
  ): void {
    const uploadedKeys = new Set([
      ...existingKeys,
      ...documents.filter((document) => document.dataBase64).map((document) => document.key),
    ]);
    for (const document of service.documents) {
      if (isDocumentRequired(document, fields) && !uploadedKeys.has(document.key)) {
        throw new Error(`${document.label} is required`);
      }
    }
  }

  private deleteDocumentsByKeys(requestId: string, keys: Set<string>): void {
    for (const key of keys) {
      const rows = this.database.raw.prepare(`
        SELECT id, storage_path
        FROM request_documents
        WHERE request_id = ? AND document_key = ?
      `).all(requestId, key) as Array<{ id: string; storage_path: string }>;

      this.database.raw.prepare(`
        DELETE FROM request_documents
        WHERE request_id = ? AND document_key = ?
      `).run(requestId, key);

      for (const row of rows) {
        try {
          unlinkSync(row.storage_path);
        } catch {
          // Файл мог быть уже удален вручную; запись в БД уже очищена.
        }
      }
    }
  }

  private deleteDocumentsByIds(requestId: string, ids: Set<string>): void {
    if (ids.size === 0) {
      return;
    }

    for (const id of ids) {
      const row = this.database.raw.prepare(`
        SELECT id, storage_path
        FROM request_documents
        WHERE request_id = ? AND id = ?
      `).get(requestId, id) as { id: string; storage_path: string } | undefined;

      if (!row) {
        continue;
      }

      this.database.raw.prepare(`
        DELETE FROM request_documents
        WHERE request_id = ? AND id = ?
      `).run(requestId, id);

      try {
        unlinkSync(row.storage_path);
      } catch {
        // The file may have been removed manually; the database row is already gone.
      }
    }
  }

  private saveDocuments(
    requestId: string,
    service: Service,
    documents: CreateRequestDocumentInput[],
    now: string,
  ): void {
    const uploadDir = join(dirname(this.database.path), "uploads", requestId);
    mkdirSync(uploadDir, { recursive: true });
    const definitions = new Map(service.documents.map((document) => [document.key, document]));
    const savedByKey = new Map<string, number>();

    for (const document of documents) {
      if (!document.key || !document.fileName || !document.dataBase64) {
        continue;
      }

      const definition = definitions.get(document.key);
      const label = document.label?.trim() || definition?.label || document.key;
      const bytes = decodeBase64File(document.dataBase64);
      const id = crypto.randomUUID();
      const sequence = (savedByKey.get(document.key) ?? 0) + 1;
      savedByKey.set(document.key, sequence);
      const safeName = sanitizeFileName(document.fileName);
      const displayName = documents.filter((item) => item.key === document.key).length > 1
        ? appendFileNameSuffix(safeName, sequence)
        : safeName;
      const storedName = `${document.key}-${id}-${displayName}`;
      const storagePath = join(uploadDir, storedName);
      writeFileSync(storagePath, bytes);

      this.database.raw.prepare(`
        INSERT INTO request_documents (
          id, request_id, document_key, label, file_name, mime_type, size, storage_path, created_at
        )
        VALUES (
          @id, @requestId, @documentKey, @label, @fileName, @mimeType, @size, @storagePath, @now
        )
      `).run({
        id,
        requestId,
        documentKey: document.key,
        label,
        fileName: displayName,
        mimeType: document.mimeType?.trim() || "application/octet-stream",
        size: bytes.length,
        storagePath,
        now,
      });
    }
  }

  private attachDocuments(requests: RequestCard[]): RequestCard[] {
    if (requests.length === 0) {
      return requests;
    }
    const placeholders = requests.map(() => "?").join(", ");
    const rows = this.database.raw.prepare(`
      SELECT id, request_id, document_key, label, file_name, mime_type, size, storage_path, created_at
      FROM request_documents
      WHERE request_id IN (${placeholders})
      ORDER BY created_at ASC
    `).all(...requests.map((request) => request.id)) as RequestDocumentRow[];

    const byRequestId = new Map<string, RequestDocument[]>();
    for (const row of rows) {
      const documents = byRequestId.get(row.request_id) ?? [];
      documents.push(mapDocumentRow(row));
      byRequestId.set(row.request_id, documents);
    }

    return requests.map((request) => ({
      ...request,
      documents: byRequestId.get(request.id) ?? [],
    }));
  }

  private clinicIdsByService(): Map<string, string[]> {
    const rows = this.database.raw.prepare(`
      SELECT clinic_id, service_id
      FROM clinic_services
      WHERE active = 1
    `).all() as Array<{ clinic_id: string; service_id: string }>;
    const result = new Map<string, string[]>();
    for (const row of rows) {
      result.set(row.service_id, [...(result.get(row.service_id) ?? []), row.clinic_id]);
    }
    return result;
  }
}

function mapRequestRow(row: RequestRow): RequestCard {
  return {
    id: row.id,
    localId: row.local_id ?? undefined,
    number: row.number,
    patientName: row.patient_name,
    patientPhone: row.patient_phone ?? undefined,
    clinicId: row.clinic_id,
    serviceId: row.service_id ?? undefined,
    status: row.status,
    fields: parseJsonObject(row.fields_json),
    documents: [],
    comment: row.comment ?? undefined,
    clientPaidAt: row.client_paid_at ?? undefined,
    clinicPaidAt: row.clinic_paid_at ?? undefined,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    syncedAt: row.synced_at ?? undefined,
    editedAt: row.edited_at ?? undefined,
  };
}

function mapServiceRow(row: ServiceRow, clinicIds: string[]): Service {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    clinicIds,
    name: row.name,
    purchasePrice: row.purchase_price,
    salePrice: row.sale_price,
    fields: parseJsonArray<ServiceFieldDefinition>(row.fields_json),
    documents: parseJsonArray<ServiceDocumentDefinition>(row.documents_json),
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function mapDocumentRow(row: RequestDocumentRow): RequestDocument {
  return {
    id: row.id,
    requestId: row.request_id,
    key: row.document_key,
    label: row.label,
    fileName: row.file_name,
    mimeType: row.mime_type,
    size: row.size,
    storagePath: row.storage_path,
    createdAt: row.created_at,
  };
}

function normalizeFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (typeof value === "boolean") {
      result[key] = value;
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) => String(item).trim()).filter(Boolean);
    } else if (typeof value === "string") {
      result[key] = value.trim();
    }
  }
  return result;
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

function isDocumentRequired(document: ServiceDocumentDefinition, fields: Record<string, unknown>): boolean {
  if (document.required) {
    return true;
  }
  if (!document.requiredWhen) {
    return false;
  }
  return fields[document.requiredWhen.field] === document.requiredWhen.equals;
}

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}

function parseJsonObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function decodeBase64File(value: string): Buffer {
  const cleanValue = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  return Buffer.from(cleanValue, "base64");
}

function sanitizeFileName(fileName: string): string {
  const safe = fileName.replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]/g, "_").slice(0, 120);
  return safe || "document.bin";
}

function appendFileNameSuffix(fileName: string, sequence: number): string {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return `${fileName}-${sequence}`;
  }

  return `${fileName.slice(0, dotIndex)}-${sequence}${fileName.slice(dotIndex)}`;
}
