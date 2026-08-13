import { badRequest } from "./errors.js";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { finished } from "node:stream/promises";
import busboy from "busboy";

export async function readJson(req, { limit = 1024 * 1024 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw badRequest("Тело запроса превышает допустимый размер.");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw badRequest("Некорректный JSON.");
  }
}

export function readMultipartFile(req, { destination, limit = 10 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let parser;
    try { parser = busboy({ headers: req.headers, limits: { files: 1, fields: 20, fileSize: limit, fieldSize: 10_000 } }); }
    catch { reject(badRequest("Ожидалась форма загрузки файла.")); return; }
    const fields = {};
    let fileInfo = null;
    let writePromise = null;
    let failure = null;
    parser.on("field", (name, value) => { fields[String(name)] = String(value); });
    parser.on("file", (name, stream, info) => {
      if (name !== "file" || fileInfo) { failure ||= badRequest("Разрешён только один файл."); stream.resume(); return; }
      const hash = createHash("sha256");
      let sizeBytes = 0;
      const output = fs.createWriteStream(destination, { flags: "wx", mode: 0o600 });
      stream.on("data", (chunk) => { sizeBytes += chunk.length; hash.update(chunk); });
      stream.on("limit", () => { failure ||= badRequest("Размер файла не должен превышать 10 МБ."); });
      stream.on("error", (error) => { failure ||= error; output.destroy(error); });
      output.on("error", (error) => { failure ||= error; });
      stream.pipe(output);
      fileInfo = { originalName: info.filename, declaredMimeType: info.mimeType };
      writePromise = finished(output).then(() => { fileInfo.sizeBytes = sizeBytes; fileInfo.sha256 = hash.digest("hex"); });
    });
    parser.on("filesLimit", () => { failure ||= badRequest("Разрешён только один файл."); });
    parser.on("fieldsLimit", () => { failure ||= badRequest("Слишком много полей формы."); });
    parser.on("error", (error) => reject(badRequest(error.message || "Не удалось прочитать файл.")));
    parser.on("close", async () => {
      try {
        if (writePromise) await writePromise;
        if (failure) throw failure;
        if (!fileInfo?.sizeBytes) throw badRequest("Выберите непустой файл.");
        resolve({ fields, file: fileInfo });
      } catch (error) { reject(error); }
    });
    req.pipe(parser);
  });
}
