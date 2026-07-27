import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative } from "node:path";
import crypto from "node:crypto";
import type { Service, ServiceDocumentDefinition } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";

export type IntermediateDocumentRecord = {
  id: string;
  serviceId: string;
  serviceName: string;
  documentKey: string;
  documentLabel: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  size: number;
  createdAt: string;
};

export type IntermediateDocumentContent = IntermediateDocumentRecord & {
  dataBase64: string;
};

type SaveIncomingInput = {
  service: Service;
  document: ServiceDocumentDefinition;
  sourceUrl: string;
  fallbackFileName?: string;
  fallbackMimeType?: string;
};

export class IntermediateDocumentService {
  private readonly rootDir: string;
  private readonly indexPath: string;

  constructor(database: AppDatabase) {
    this.rootDir = join(dirname(database.path), "Промежуточные документы");
    this.indexPath = join(this.rootDir, "index.json");
    mkdirSync(this.rootDir, { recursive: true });
  }

  rootPath(): string {
    return this.rootDir;
  }

  list(): { rootPath: string; documents: IntermediateDocumentRecord[] } {
    const documents = this.readIndex().filter((record) => existsSync(join(this.rootDir, record.relativePath)));
    return {
      rootPath: this.rootDir,
      documents: documents.sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    };
  }

  async getContent(id: string): Promise<IntermediateDocumentContent> {
    const record = this.readIndex().find((item) => item.id === id);
    if (!record) {
      throw new Error("Промежуточный документ не найден");
    }

    const storagePath = join(this.rootDir, record.relativePath);
    const bytes = await readFile(storagePath);
    return {
      ...record,
      dataBase64: `data:${record.mimeType};base64,${bytes.toString("base64")}`,
    };
  }

  async delete(id: string): Promise<void> {
    const records = this.readIndex();
    const record = records.find((item) => item.id === id);
    if (!record) {
      return;
    }

    const storagePath = join(this.rootDir, record.relativePath);
    if (existsSync(storagePath)) {
      await unlink(storagePath);
    }
    await this.writeIndex(records.filter((item) => item.id !== id));
  }

  async saveIncoming(input: SaveIncomingInput): Promise<IntermediateDocumentRecord> {
    const response = await fetch(input.sourceUrl);
    if (!response.ok) {
      throw new Error(`MAX не отдал файл: ${response.status}`);
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    const mimeType = response.headers.get("content-type") ?? input.fallbackMimeType ?? "application/octet-stream";
    const serviceDirName = sanitizeFileName(input.service.name);
    const serviceDir = join(this.rootDir, serviceDirName);
    mkdirSync(serviceDir, { recursive: true });

    const extension = extensionFromName(input.fallbackFileName) || extensionByMime(mimeType);
    const fileName = nextAvailableFileName(serviceDir, sanitizeFileName(input.document.label), extension);
    const storagePath = join(serviceDir, fileName);
    await writeFile(storagePath, bytes);

    const now = new Date().toISOString();
    const record: IntermediateDocumentRecord = {
      id: crypto.randomUUID(),
      serviceId: input.service.id,
      serviceName: input.service.name,
      documentKey: input.document.key,
      documentLabel: input.document.label,
      fileName,
      relativePath: relative(this.rootDir, storagePath),
      mimeType,
      size: bytes.length,
      createdAt: now,
    };

    const index = this.readIndex().filter((item) => existsSync(join(this.rootDir, item.relativePath)));
    index.push(record);
    await this.writeIndex(index);
    return record;
  }

  private readIndex(): IntermediateDocumentRecord[] {
    if (!existsSync(this.indexPath)) {
      return [];
    }

    try {
      const raw = readFileSync(this.indexPath, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter(isIntermediateDocumentRecord)
        : [];
    } catch {
      return [];
    }
  }

  private async writeIndex(records: IntermediateDocumentRecord[]): Promise<void> {
    await writeFile(this.indexPath, JSON.stringify(records, null, 2), "utf-8");
  }
}

function isIntermediateDocumentRecord(value: unknown): value is IntermediateDocumentRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.serviceId === "string"
    && typeof record.documentKey === "string"
    && typeof record.relativePath === "string";
}

function nextAvailableFileName(directory: string, baseName: string, extension: string): string {
  let candidate = `${baseName}.${extension}`;
  let counter = 2;
  while (existsSync(join(directory, candidate))) {
    candidate = `${baseName} (${counter}).${extension}`;
    counter += 1;
  }
  return candidate;
}

function sanitizeFileName(fileName: string): string {
  const safe = basename(fileName)
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁ._ -]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return safe || "document";
}

function extensionFromName(fileName: string | undefined): string {
  if (!fileName) {
    return "";
  }
  const extension = extname(fileName).replace(".", "").toLowerCase();
  return extension.replace(/[^a-z0-9]/g, "").slice(0, 8);
}

function extensionByMime(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("pdf")) return "pdf";
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg";
  if (mimeType.includes("webp")) return "webp";
  return "bin";
}
