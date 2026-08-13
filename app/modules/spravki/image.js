import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import sharp from "sharp";

const PIXEL_LIMIT = 80_000_000;

export async function inspectDocumentImage(file, mimeType) {
  if (!String(mimeType).startsWith("image/")) return;
  await withDecodedImage(file, mimeType, async (decoded) => {
    const metadata = await sharp(decoded, { failOn: "error", limitInputPixels: PIXEL_LIMIT }).metadata();
    if (!Number(metadata.width) || !Number(metadata.height)) throw new Error("missing dimensions");
    if (Number(metadata.width) * Number(metadata.height) > PIXEL_LIMIT) throw new Error("pixel limit");
  });
}

export async function renderDocumentImageBuffer(file, mimeType, { rotation = 0, width, height, quality = 90 }) {
  return withDecodedImage(file, mimeType, (decoded) => sharp(decoded,
    { failOn: "error", limitInputPixels: PIXEL_LIMIT }).autoOrient().rotate(Number(rotation || 0))
    .resize({ width, height, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true }).toBuffer());
}

export async function renderDocumentImageFile(file, mimeType, target, { rotation = 0, width = 4000, height = 4000 }) {
  await withDecodedImage(file, mimeType, async (decoded) => {
    let pipeline = sharp(decoded, { failOn: "error", limitInputPixels: PIXEL_LIMIT }).autoOrient()
      .rotate(Number(rotation || 0)).resize({ width, height, fit: "inside", withoutEnlargement: true });
    if (target.endsWith(".png")) pipeline = pipeline.png({ compressionLevel: 8 });
    else if (target.endsWith(".webp")) pipeline = pipeline.webp({ quality: 94 });
    else pipeline = pipeline.jpeg({ quality: 94, chromaSubsampling: "4:4:4" });
    await pipeline.toFile(target);
  });
  fs.chmodSync(target, 0o600);
}

async function withDecodedImage(file, mimeType, callback) {
  if (mimeType !== "image/heic" || process.platform !== "darwin") return callback(file);
  const temporary = path.join(os.tmpdir(), `smart-spravki-heic-${randomUUID()}.jpg`);
  try {
    await execFilePromise("sips", ["-s", "format", "jpeg", file, "--out", temporary]);
    fs.chmodSync(temporary, 0o600);
    return await callback(temporary);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function execFilePromise(command, args) {
  return new Promise((resolve, reject) => execFile(command, args, { maxBuffer: 1024 * 1024 },
    (error) => error ? reject(error) : resolve()));
}
