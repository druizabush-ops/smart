import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { PDFDocument, degrees } from "pdf-lib";
import yazl from "yazl";
import { renderDocumentImageFile } from "./image.js";

const { ZipFile } = yazl;

export async function createPartnerExportPackage({ request, documents, text, snapshot, uploadDir, generatedDir, sequence }) {
  const patientName = sanitizeSegment(snapshot.patient?.fullName || request.patientName || "Пациент");
  const requestNumber = sanitizeSegment(request.number || `СП-${request.id}`);
  const folderName = sanitizeSegment(`${requestNumber}_${patientName}`);
  const token = randomUUID();
  const relativeRoot = path.join("spravki", String(request.id), "partner-exports", `v${sequence}-${token}`);
  const finalRoot = safeResolve(generatedDir, relativeRoot);
  const temporaryRoot = `${finalRoot}.partial`;
  const packageDirectory = path.join(temporaryRoot, folderName);
  const manifest = { version: 1, requestId: request.id, requestNumber: request.number, sequence,
    createdAt: new Date().toISOString(), files: [] };

  fs.mkdirSync(packageDirectory, { recursive: true, mode: 0o700 });
  try {
    const textName = sanitizeFileName(`Заявка_${requestNumber}.txt`, ".txt");
    const textPath = path.join(packageDirectory, textName);
    fs.writeFileSync(textPath, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
    manifest.files.push(fileEntry(textPath, textName, "request_text", null));

    for (let index = 0; index < documents.length; index += 1) {
      const document = documents[index];
      const source = safeResolve(uploadDir, document.storagePath);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`Файл документа ${document.id} не найден.`);
      const extension = exportExtension(document.mimeType);
      const label = sanitizeSegment(document.exportLabel || document.documentType || "Документ");
      const fileName = sanitizeFileName(`${String(index + 1).padStart(2, "0")}_${label}_${patientName}${extension}`, extension);
      const target = path.join(packageDirectory, fileName);
      await renderDocument(source, target, document);
      manifest.files.push(fileEntry(target, fileName, document.documentType, document.id));
    }

    fs.writeFileSync(path.join(packageDirectory, "manifest.json"), JSON.stringify(manifest, null, 2),
      { encoding: "utf8", mode: 0o600, flag: "wx" });
    const zipName = `${folderName}.zip`;
    const zipPath = path.join(temporaryRoot, zipName);
    await createZip(zipPath, packageDirectory, folderName);
    const zipStat = fs.statSync(zipPath);
    const zipSha256 = hashFile(zipPath);
    fs.mkdirSync(path.dirname(finalRoot), { recursive: true, mode: 0o700 });
    fs.renameSync(temporaryRoot, finalRoot);
    return {
      relativeDirectory: path.join(relativeRoot, folderName),
      relativeZip: path.join(relativeRoot, zipName),
      zipSha256,
      zipSizeBytes: zipStat.size,
      manifest,
      snapshot
    };
  } catch (error) {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

export function sanitizeSegment(value) {
  const cleaned = String(value || "").normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\.\.+/g, ".")
    .replace(/\s+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 120);
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "Документ";
}

function sanitizeFileName(value, extension) {
  const base = sanitizeSegment(String(value).slice(0, -extension.length));
  return `${base}${extension}`;
}

function safeResolve(root, relative) {
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, relative);
  if (!absolute.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error("Недопустимый путь файла.");
  return absolute;
}

function exportExtension(mimeType) {
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/png") return ".png";
  if (mimeType === "image/webp") return ".webp";
  return ".jpg";
}

async function renderDocument(source, target, document) {
  if (document.mimeType === "application/pdf") {
    const sourcePdf = await PDFDocument.load(fs.readFileSync(source));
    const outputPdf = await PDFDocument.create();
    const fallbackOrder = Array.from({ length: sourcePdf.getPageCount() }, (_, index) => index + 1);
    const pageOrder = validPageOrder(document.pageOrder, fallbackOrder.length) ? document.pageOrder : fallbackOrder;
    const pages = await outputPdf.copyPages(sourcePdf, pageOrder.map((page) => Number(page) - 1));
    pages.forEach((page, index) => {
      const sourcePage = pageOrder[index];
      page.setRotation(degrees((Number(page.getRotation().angle || 0)
        + Number(document.pageRotations?.[sourcePage] || 0)) % 360));
      outputPdf.addPage(page);
    });
    fs.writeFileSync(target, Buffer.from(await outputPdf.save()), { mode: 0o600, flag: "wx" });
    return;
  }
  await renderDocumentImageFile(source, document.mimeType, target,
    { rotation: document.rotationDegrees, width: 4000, height: 4000 });
}

function validPageOrder(value, pageCount) {
  return Array.isArray(value) && value.length === pageCount && new Set(value.map(Number)).size === pageCount
    && value.every((item) => Number(item) >= 1 && Number(item) <= pageCount);
}

function fileEntry(filePath, name, type, documentId) {
  const stat = fs.statSync(filePath);
  return { name, type, documentId, sizeBytes: stat.size, sha256: hashFile(filePath) };
}

function hashFile(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

async function createZip(zipPath, packageDirectory, folderName) {
  const zip = new ZipFile();
  const files = fs.readdirSync(packageDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile()).sort((left, right) => left.name.localeCompare(right.name, "ru"));
  for (const entry of files) zip.addFile(path.join(packageDirectory, entry.name), `${folderName}/${entry.name}`, { mode: 0o100600 });
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipPath, { mode: 0o600, flags: "wx" });
    output.on("close", resolve);
    output.on("error", reject);
    zip.outputStream.on("error", reject).pipe(output);
    zip.end();
  });
}
