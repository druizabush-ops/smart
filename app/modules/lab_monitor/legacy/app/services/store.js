const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_CONFIG = {
  apiBaseUrl: "https://app.rnova.org/api/public",
  apiKey: "",
  appointmentsApiVersion: "",
  doctorName: "Лаборатория",
  doctorId: "",
  clinicId: "",
  labId: "",
  labWidgetBaseUrl: "https://labs.rnova.org/v0",
  labFilesBaseUrl: "https://files.rnova.org",
  labWidgetClientId: "3",
  labWidgetClinicId: "438000341",
  labWidgetAlias: "gemotest",
  labWidgetFormInit: 1,
  labWidgetTimeoutMs: 20000,
  labPdfTimeoutMs: 30000,
  labResultPdfUrlTemplate: "",
  resultPdfRetentionDays: 1,
  showStatsDashboard: true,
  labAttentionDays: 3,
  weaponSendDeadlineDays: 2,
  weaponGiveDeadlineDays: 7,
  visitsDateFrom: "",
  internalDetailUrlTemplate: "https://app.rnova.org/appointments/api/default/filter/detail?id={appointmentId}",
  internalCookie: "",
  internalCookieUpdatedAt: "",
  internalCookieSource: "",
  internalRequestDelayMs: 250,
  internalDetailTimeoutMs: 8000,
  misRequestTimeoutMs: 15000,
  syncConcurrency: 3,
  labRequestLookupLimitEnabled: true,
  labRequestLookupMaxAttempts: 5,
  lookbackDays: 14,
  lookaheadDays: 7,
  pollIntervalMinutes: 10,
  labServiceKeywords: ["лаборат", "анализ", "кров", "моч", "пцр", "биоматериал"],
  messengerUrl: "https://web.max.ru",
  messengerMessageTemplate: "Добрый день, {patientFirstMiddle}! Направляем результаты лабораторных исследований.",
  messengerMessageExtra: "",
  defaultEmailSubject: "Результаты лабораторных исследований СМАРТ",
  defaultEmailBody: "Здравствуйте! Во вложении результаты лабораторных исследований.",
  smtp: {
    host: "",
    port: 587,
    secure: false,
    user: "",
    pass: "",
    from: "",
  },
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function atomicWriteJson(file, value, options = {}) {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  const backupFile = `${file}.backup`;
  const fd = fs.openSync(tempFile, "w", 0o600);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  try {
    JSON.parse(fs.readFileSync(tempFile, "utf8"));
    if (options.backup !== false && fs.existsSync(file)) {
      fs.copyFileSync(file, backupFile);
    }
    fs.renameSync(tempFile, file);
  } catch (error) {
    try {
      fs.unlinkSync(tempFile);
    } catch {}
    throw error;
  }
}

function readJsonWithRecovery(file, fallback) {
  try {
    return { value: JSON.parse(fs.readFileSync(file, "utf8")), recovered: false };
  } catch (primaryError) {
    const backupFile = `${file}.backup`;
    try {
      const value = JSON.parse(fs.readFileSync(backupFile, "utf8"));
      atomicWriteJson(file, value, { backup: false });
      return { value, recovered: true, primaryError: primaryError.message };
    } catch (backupError) {
      if (!fs.existsSync(file) && !fs.existsSync(backupFile)) {
        return { value: fallback, recovered: false, missing: true };
      }
      const error = new Error(`Cannot read ${path.basename(file)} or its backup`);
      error.cause = { primary: primaryError.message, backup: backupError.message };
      throw error;
    }
  }
}

function deepMerge(base, extra) {
  const result = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    if (value && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value)) {
      result[key] = deepMerge(base[key] || {}, value);
    } else if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

function normalizeConfig(input) {
  const merged = deepMerge(DEFAULT_CONFIG, input || {});
  delete merged.visitsDateTo;
  return {
    ...merged,
    doctorName: String(merged.doctorName || "").trim(),
    doctorId: String(merged.doctorId || "").trim(),
    clinicId: String(merged.clinicId || "").trim(),
    labId: String(merged.labId || "").trim(),
    labWidgetBaseUrl: String(merged.labWidgetBaseUrl || "").trim(),
    labFilesBaseUrl: String(merged.labFilesBaseUrl || "").trim(),
    labWidgetClientId: String(merged.labWidgetClientId || "").trim(),
    labWidgetClinicId: String(merged.labWidgetClinicId || "").trim(),
    labWidgetAlias: String(merged.labWidgetAlias || "").trim(),
    labWidgetFormInit: Number(merged.labWidgetFormInit ?? 1),
    labWidgetTimeoutMs: Math.max(1000, Number(merged.labWidgetTimeoutMs || 20000)),
    labPdfTimeoutMs: Math.max(1000, Number(merged.labPdfTimeoutMs || 30000)),
    labResultPdfUrlTemplate: String(merged.labResultPdfUrlTemplate || "").trim(),
    resultPdfRetentionDays: Math.max(0, Number(merged.resultPdfRetentionDays ?? 1)),
    showStatsDashboard: merged.showStatsDashboard !== false && merged.showStatsDashboard !== "false",
    labAttentionDays: Math.max(1, Number(merged.labAttentionDays ?? 3)),
    weaponSendDeadlineDays: Math.max(1, Number(merged.weaponSendDeadlineDays ?? 2)),
    weaponGiveDeadlineDays: Math.max(1, Number(merged.weaponGiveDeadlineDays ?? 7)),
    visitsDateFrom: String(merged.visitsDateFrom || "").trim(),
    internalDetailUrlTemplate: String(merged.internalDetailUrlTemplate || "").trim(),
    internalCookie: String(merged.internalCookie || "").trim(),
    internalCookieUpdatedAt: String(merged.internalCookieUpdatedAt || "").trim(),
    internalCookieSource: String(merged.internalCookieSource || "").trim(),
    internalRequestDelayMs: Math.max(0, Number(merged.internalRequestDelayMs || 250)),
    internalDetailTimeoutMs: Math.max(1000, Number(merged.internalDetailTimeoutMs || 8000)),
    misRequestTimeoutMs: Math.max(1000, Number(merged.misRequestTimeoutMs || 15000)),
    syncConcurrency: Math.max(1, Math.min(5, Number(merged.syncConcurrency || 3))),
    labRequestLookupLimitEnabled: merged.labRequestLookupLimitEnabled !== false && merged.labRequestLookupLimitEnabled !== "false",
    labRequestLookupMaxAttempts: Math.max(1, Number(merged.labRequestLookupMaxAttempts || 5)),
    pollIntervalMinutes: Math.max(1, Number(merged.pollIntervalMinutes || 10)),
    lookbackDays: Math.max(0, Number(merged.lookbackDays || 14)),
    lookaheadDays: Math.max(0, Number(merged.lookaheadDays || 7)),
    messengerUrl: String(merged.messengerUrl || "").trim(),
    messengerMessageTemplate: String(merged.messengerMessageTemplate || DEFAULT_CONFIG.messengerMessageTemplate),
    messengerMessageExtra: String(merged.messengerMessageExtra || ""),
    labServiceKeywords: Array.isArray(merged.labServiceKeywords)
      ? merged.labServiceKeywords
      : String(merged.labServiceKeywords || "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
    smtp: {
      ...DEFAULT_CONFIG.smtp,
      ...(merged.smtp || {}),
      port: Number(merged.smtp?.port || 587),
      secure: merged.smtp?.secure === true || merged.smtp?.secure === "true",
    },
  };
}

function parseVisitDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const ru = text.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (ru) {
    const [, day, month, year, hour = "00", minute = "00"] = ru;
    return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  }
  const iso = new Date(text);
  return Number.isNaN(iso.getTime()) ? null : iso;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function startOfWeek(date) {
  const result = startOfDay(date);
  const day = result.getDay() || 7;
  result.setDate(result.getDate() - day + 1);
  return result;
}

function periodRange(query = {}) {
  const now = new Date();
  const period = query.period || "";
  if (period === "smart_days") {
    const days = Math.max(1, Math.min(365, Number(query.days || 7)));
    const from = startOfDay(now);
    from.setDate(from.getDate() - days);
    return { from, to: endOfDay(now) };
  }
  if (period === "today") return { from: startOfDay(now), to: endOfDay(now) };
  if (period === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return { from: startOfDay(yesterday), to: endOfDay(yesterday) };
  }
  if (period === "current_week" || period === "since_prev_week") {
    const week = startOfDay(now);
    week.setDate(week.getDate() - 7);
    return { from: week, to: endOfDay(now) };
  }
  if (period === "current_month") {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfDay(now) };
  }
  if (period === "last_month") {
    return {
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
      to: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (period === "custom") {
    const customTo = parseVisitDate(query.dateTo);
    return { from: parseVisitDate(query.dateFrom), to: customTo ? endOfDay(customTo) : null };
  }
  return { from: null, to: null };
}

function phoneDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function sentAt(visit) {
  return (
    visit.firstSentAt ||
    visit.emailSentAt ||
    visit.messengerPdfCopiedAt ||
    visit.messengerOpenedAt ||
    visit.manualSentAt ||
    visit.printedAt ||
    visit.noGemotestRequestSkippedAt ||
    ""
  );
}

function isClinicPickupPending(visit) {
  return Boolean(visit.clinicPickupAt && !visit.receivedInClinicAt && !visit.manualSentAt && !visit.printedAt);
}

function shouldIgnorePeriod(visit) {
  return Boolean(
    visit.labWaitingAttention ||
      visit.labSendOverdue ||
      visit.weaponSendOverdue ||
      visit.weaponGiveOverdue,
  );
}

function filterByPeriod(visits, query = {}) {
  const range = periodRange(query);
  if (!range.from && !range.to) return visits;
  const strictPeriod =
    query.period === "smart_days" ||
    query.strictPeriod === "true" ||
    query.strictPeriod === true;
  return visits.filter((visit) => {
    if (!strictPeriod && shouldIgnorePeriod(visit)) return true;
    const date = parseVisitDate(visit.timeStart || visit.dateCreated);
    if (!date) return false;
    if (range.from && date < range.from) return false;
    if (range.to && date > range.to) return false;
    return true;
  });
}

function filterBySearch(visits, query = {}) {
  let result = visits;
  if (query.q) {
    const term = String(query.q).toLowerCase();
    const digits = phoneDigits(term);
    result = result.filter((visit) =>
      [
        visit.patientName,
        visit.patientEmail,
        visit.patientPhone,
        visit.labRequestNumber,
        visit.orderId,
        visit.invoiceIds?.join(","),
        visit.invoiceNumbers?.join(","),
        visit.id,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term)) ||
      (digits && phoneDigits(visit.patientPhone).includes(digits)),
    );
  }
  if (query.phone) {
    const digits = phoneDigits(query.phone);
    if (digits) result = result.filter((visit) => phoneDigits(visit.patientPhone).includes(digits));
  }
  return result;
}

function isCanceledVisit(visit) {
  const status = String(visit.status || "").toLowerCase();
  return (
    visit.isCanceled === true ||
    String(visit.statusId || "") === "5" ||
    status === "refused" ||
    status === "canceled" ||
    status === "cancelled" ||
    status.includes("отмен")
  );
}

function serviceText(service) {
  return [service.code, service.title, service.name].filter(Boolean).join(" ");
}

function isWeaponVisit(visit) {
  if (visit.isWeapon === true) return true;
  return (visit.services || []).some((service) => {
    const text = serviceText(service);
    return text.includes("ОР_ЛБ1") || text.includes("ОР_ЛБ2") || text.includes("Оружие -");
  });
}

function olderThanDays(dateValue, days, now = new Date()) {
  const date = parseVisitDate(dateValue);
  if (!date) return false;
  return now.getTime() - date.getTime() > Number(days) * 24 * 60 * 60 * 1000;
}

function isBeforeToday(dateValue, now = new Date()) {
  const date = parseVisitDate(dateValue);
  if (!date) return false;
  return startOfDay(date).getTime() < startOfDay(now).getTime();
}

function decorateVisit(visit, config) {
  const now = new Date();
  const canceled = isCanceledVisit(visit);
  const weapon = isWeaponVisit(visit);
  const visitDate = visit.timeStart || visit.dateCreated || visit.createdAt;
  const firstSent = sentAt(visit);
  const resultReadyAt = visit.resultReadyAt || visit.resultDate || visit.lastCheckedAt || "";

  const weaponSendOverdue = weapon && !canceled && !visit.weaponSentToLabAt && olderThanDays(visitDate, config.weaponSendDeadlineDays, now);
  const weaponGiveOverdue =
    weapon &&
    !canceled &&
    Boolean(visit.weaponSentToLabAt) &&
    !visit.weaponGivenToPatientAt &&
    olderThanDays(visit.weaponSentToLabAt, config.weaponGiveDeadlineDays, now);
  const labWaitingAttention =
    !weapon &&
    !canceled &&
    Boolean(visit.labRequestNumber) &&
    !visit.ready &&
    olderThanDays(visitDate, config.labAttentionDays, now);
  const labSendOverdue = !weapon && !canceled && Boolean(visit.ready) && !firstSent && isBeforeToday(resultReadyAt, now);
  const clinicPickup = isClinicPickupPending(visit);

  return {
    ...visit,
    isCanceled: canceled,
    isWeapon: weapon,
    firstSentAtEffective: firstSent,
    labWaitingAttention,
    labSendOverdue: labSendOverdue && !clinicPickup,
    weaponSendOverdue,
    weaponGiveOverdue,
    isOverdue: labWaitingAttention || (labSendOverdue && !clinicPickup) || weaponSendOverdue || weaponGiveOverdue,
    weaponStage: weapon
      ? visit.weaponGivenToPatientAt
        ? "done"
        : visit.weaponSentToLabAt
          ? "sent_to_lab"
          : "new"
      : "",
  };
}

function createStore(dataDir) {
  ensureDir(dataDir);
  const resultsDir = path.join(dataDir, "results");
  ensureDir(resultsDir);
  const configFile = path.join(dataDir, "config.json");
  const stateFile = path.join(dataDir, "state.json");
  const databaseFile = path.join(dataDir, "smart-lab.sqlite");

  const configRead = readJsonWithRecovery(configFile, DEFAULT_CONFIG);
  let config = normalizeConfig(configRead.value);
  const databaseWasPresent = fs.existsSync(databaseFile);
  const db = new DatabaseSync(databaseFile);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS visits (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ready INTEGER NOT NULL DEFAULT 0,
      is_canceled INTEGER NOT NULL DEFAULT 0,
      is_weapon INTEGER NOT NULL DEFAULT 0,
      time_start TEXT NOT NULL DEFAULT '',
      patient_name TEXT NOT NULL DEFAULT '',
      lab_request_number TEXT NOT NULL DEFAULT '',
      first_sent_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS visits_updated_at_idx ON visits(updated_at);
    CREATE TABLE IF NOT EXISTS logs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      meta TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS logs_at_idx ON logs(at DESC);
    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS result_files (
      visit_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      path TEXT NOT NULL,
      name TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      saved_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (visit_id, ordinal),
      FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS result_files_sha256_idx ON result_files(sha256);
    CREATE TABLE IF NOT EXISTS delivery_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      visit_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      recipient TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS delivery_events_visit_idx ON delivery_events(visit_id, at DESC);
  `);

  const requiredVisitColumns = {
    ready: "INTEGER NOT NULL DEFAULT 0",
    is_canceled: "INTEGER NOT NULL DEFAULT 0",
    is_weapon: "INTEGER NOT NULL DEFAULT 0",
    time_start: "TEXT NOT NULL DEFAULT ''",
    patient_name: "TEXT NOT NULL DEFAULT ''",
    lab_request_number: "TEXT NOT NULL DEFAULT ''",
    first_sent_at: "TEXT NOT NULL DEFAULT ''",
  };
  const existingVisitColumns = new Set(db.prepare("PRAGMA table_info(visits)").all().map((column) => column.name));
  let visitSchemaUpgraded = false;
  for (const [column, definition] of Object.entries(requiredVisitColumns)) {
    if (existingVisitColumns.has(column)) continue;
    db.exec(`ALTER TABLE visits ADD COLUMN ${column} ${definition}`);
    visitSchemaUpgraded = true;
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS visits_ready_idx ON visits(ready);
    CREATE INDEX IF NOT EXISTS visits_category_idx ON visits(is_weapon, is_canceled, ready);
    CREATE INDEX IF NOT EXISTS visits_time_start_idx ON visits(time_start DESC);
    CREATE INDEX IF NOT EXISTS visits_lab_request_idx ON visits(lab_request_number);
  `);

  function indexedVisitValues(visit) {
    return [
      visit.ready ? 1 : 0,
      isCanceledVisit(visit) ? 1 : 0,
      isWeaponVisit(visit) ? 1 : 0,
      String(visit.timeStart || visit.dateCreated || ""),
      String(visit.patientName || ""),
      String(visit.labRequestNumber || visit.orderId || ""),
      String(sentAt(visit) || ""),
    ];
  }

  const visitCount = Number(db.prepare("SELECT COUNT(*) AS count FROM visits").get().count);
  const legacyRead = !databaseWasPresent || visitCount === 0
    ? readJsonWithRecovery(stateFile, { visits: {}, logs: [], lastSyncAt: null, visitLoad: null })
    : { value: { visits: {}, logs: [], lastSyncAt: null, visitLoad: null }, recovered: false };

  if (visitCount === 0 && Object.keys(legacyRead.value.visits || {}).length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const insertVisit = db.prepare(`
        INSERT INTO visits
          (id, data, updated_at, ready, is_canceled, is_weapon, time_start, patient_name, lab_request_number, first_sent_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const [id, visit] of Object.entries(legacyRead.value.visits || {})) {
        const normalizedVisit = { ...visit, id: String(id) };
        insertVisit.run(
          String(id),
          JSON.stringify(normalizedVisit),
          visit.updatedLocalAt || new Date().toISOString(),
          ...indexedVisitValues(normalizedVisit),
        );
      }
      const insertLog = db.prepare("INSERT INTO logs (at, level, message, meta) VALUES (?, ?, ?, ?)");
      for (const log of [...(legacyRead.value.logs || [])].reverse()) {
        insertLog.run(log.at || new Date().toISOString(), log.level || "info", log.message || "", JSON.stringify(log.meta || {}));
      }
      const setMeta = db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)");
      if (legacyRead.value.lastSyncAt) setMeta.run("lastSyncAt", JSON.stringify(legacyRead.value.lastSyncAt));
      if (legacyRead.value.visitLoad) setMeta.run("visitLoad", JSON.stringify(legacyRead.value.visitLoad));
      setMeta.run("migratedFromJsonAt", JSON.stringify(new Date().toISOString()));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const state = {
    visits: Object.fromEntries(
      db.prepare("SELECT id, data FROM visits").all().map((row) => [String(row.id), JSON.parse(row.data)]),
    ),
    logs: db.prepare("SELECT at, level, message, meta FROM logs ORDER BY seq DESC LIMIT 200").all().map((row) => ({
      at: row.at,
      level: row.level,
      message: row.message,
      meta: JSON.parse(row.meta || "{}"),
    })),
    lastSyncAt: JSON.parse(db.prepare("SELECT value FROM metadata WHERE key = 'lastSyncAt'").get()?.value || "null"),
    visitLoad: JSON.parse(db.prepare("SELECT value FROM metadata WHERE key = 'visitLoad'").get()?.value || "null"),
  };
  state.visits = state.visits || {};
  state.logs = state.logs || [];
  let migratedPdfCount = 0;

  const upsertVisitStatement = db.prepare(`
    INSERT INTO visits
      (id, data, updated_at, ready, is_canceled, is_weapon, time_start, patient_name, lab_request_number, first_sent_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at,
      ready = excluded.ready,
      is_canceled = excluded.is_canceled,
      is_weapon = excluded.is_weapon,
      time_start = excluded.time_start,
      patient_name = excluded.patient_name,
      lab_request_number = excluded.lab_request_number,
      first_sent_at = excluded.first_sent_at
  `);
  const deleteResultFilesStatement = db.prepare("DELETE FROM result_files WHERE visit_id = ?");
  const insertResultFileStatement = db.prepare(`
    INSERT INTO result_files
      (visit_id, ordinal, path, name, size, sha256, source_url, saved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const setMetadataStatement = db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)");

  function persistVisit(visit) {
    db.exec("BEGIN IMMEDIATE");
    try {
      upsertVisitStatement.run(
        String(visit.id),
        JSON.stringify(visit),
        visit.updatedLocalAt || new Date().toISOString(),
        ...indexedVisitValues(visit),
      );
      deleteResultFilesStatement.run(String(visit.id));
      for (const [index, file] of (visit.pdfFiles || []).entries()) {
        if (!file?.path) continue;
        insertResultFileStatement.run(
          String(visit.id),
          index,
          String(file.path),
          String(file.name || ""),
          Number(file.size || 0),
          String(file.sha256 || ""),
          String(file.sourceUrl || ""),
          String(file.savedAt || ""),
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const resultFilesNeedBackfill = Number(db.prepare("SELECT COUNT(*) AS count FROM result_files").get().count) === 0;

  function persistPdfFiles(visitId, pdfFiles) {
    if (!Array.isArray(pdfFiles)) return pdfFiles;
    const visitDir = path.join(resultsDir, String(visitId).replace(/[^a-zA-Z0-9._-]/g, "_"));
    const persisted = [];
    for (const [index, file] of pdfFiles.entries()) {
      if (!file?.base64) {
        persisted.push(file);
        continue;
      }
      const buffer = Buffer.from(file.base64, "base64");
      if (!buffer.subarray(0, 5).toString("utf8").startsWith("%PDF")) {
        throw new Error(`Visit ${visitId}: result file ${index + 1} is not a PDF`);
      }
      ensureDir(visitDir);
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      const fileName = `${String(index + 1).padStart(2, "0")}-${sha256.slice(0, 16)}.pdf`;
      const absolutePath = path.join(visitDir, fileName);
      if (!fs.existsSync(absolutePath)) {
        const tempPath = `${absolutePath}.${process.pid}.tmp`;
        fs.writeFileSync(tempPath, buffer, { mode: 0o600 });
        fs.renameSync(tempPath, absolutePath);
      }
      persisted.push({
        name: file.name || fileName,
        path: path.relative(dataDir, absolutePath),
        size: buffer.length,
        sha256,
        sourceUrl: file.sourceUrl || "",
        savedAt: file.savedAt || new Date().toISOString(),
      });
    }
    return persisted;
  }

  function prepareVisit(visitId, value) {
    if (!Object.prototype.hasOwnProperty.call(value || {}, "pdfFiles")) return value;
    return { ...value, pdfFiles: persistPdfFiles(visitId, value.pdfFiles) };
  }

  function deleteVisitPdfs(id) {
    const visit = state.visits[String(id)];
    for (const file of visit?.pdfFiles || []) {
      if (!file?.path) continue;
      const absolutePath = path.resolve(dataDir, file.path);
      if (!absolutePath.startsWith(`${path.resolve(resultsDir)}${path.sep}`)) continue;
      try {
        fs.unlinkSync(absolutePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (visit) updateVisit(id, { pdfFiles: [] });
  }

  for (const visit of Object.values(state.visits)) {
    if (visit.pdfFiles?.some((file) => file?.base64)) {
      visit.pdfFiles = persistPdfFiles(visit.id, visit.pdfFiles);
      visit.updatedLocalAt = new Date().toISOString();
      persistVisit(visit);
      migratedPdfCount += 1;
    }
    if (visit.ready && !visit.resultReadyAt) {
      visit.resultReadyAt = visit.lastCheckedAt || visit.updatedLocalAt || new Date().toISOString();
    }
    visit.isCanceled = isCanceledVisit(visit);
    visit.isWeapon = isWeaponVisit(visit);
    if (visitSchemaUpgraded || (resultFilesNeedBackfill && visit.pdfFiles?.length)) persistVisit(visit);
  }
  if (migratedPdfCount > 0) {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
  }

  function flushState() {
    db.exec("PRAGMA wal_checkpoint(FULL)");
    return true;
  }

  function saveConfig(nextConfig) {
    config = normalizeConfig(deepMerge(config, nextConfig));
    atomicWriteJson(configFile, config);
    return config;
  }

  function upsertVisit(visit) {
    const id = String(visit.id);
    const previous = state.visits[id] || {};
    state.visits[id] = {
      ...previous,
      ...prepareVisit(id, visit),
      id,
      updatedLocalAt: new Date().toISOString(),
    };
    persistVisit(state.visits[id]);
    return state.visits[id];
  }

  function updateVisit(id, patch) {
    const key = String(id);
    if (!state.visits[key]) return null;
    state.visits[key] = {
      ...state.visits[key],
      ...prepareVisit(key, patch),
      updatedLocalAt: new Date().toISOString(),
    };
    persistVisit(state.visits[key]);
    return state.visits[key];
  }

  function addLog(level, message, meta = {}) {
    const entry = {
      at: new Date().toISOString(),
      level,
      message,
      meta,
    };
    state.logs.unshift(entry);
    state.logs = state.logs.slice(0, 200);
    db.prepare("INSERT INTO logs (at, level, message, meta) VALUES (?, ?, ?, ?)").run(
      entry.at,
      entry.level,
      entry.message,
      JSON.stringify(entry.meta),
    );
    db.exec("DELETE FROM logs WHERE seq NOT IN (SELECT seq FROM logs ORDER BY seq DESC LIMIT 200)");
  }

  function addDeliveryEvent(visitId, channel, status, details = {}) {
    const entry = {
      visitId: String(visitId),
      channel: String(channel),
      status: String(status),
      recipient: String(details.recipient || ""),
      note: String(details.note || ""),
      at: details.at || new Date().toISOString(),
      meta: details.meta || {},
    };
    db.prepare(`
      INSERT INTO delivery_events (visit_id, channel, status, recipient, note, at, meta)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(entry.visitId, entry.channel, entry.status, entry.recipient, entry.note, entry.at, JSON.stringify(entry.meta));
    return entry;
  }

  function listVisits(query = {}) {
    const where = [];
    const params = [];
    if (query.view === "weapon") where.push("is_weapon = 1", "is_canceled = 0");
    else if (query.view === "canceled") where.push("is_canceled = 1");
    else if (query.view === "all" || query.view === "status") {
      where.push("is_weapon = 0");
      if (query.hideCanceled === "true") where.push("is_canceled = 0");
    } else if (query.hideCanceled === "true") where.push("is_canceled = 0");
    if (query.ready === "true") where.push("ready = 1");
    if (query.ready === "false") where.push("ready = 0");
    const sql = `SELECT id FROM visits${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
    let visits = db.prepare(sql).all(...params).map((row) => state.visits[String(row.id)]).filter(Boolean).map((visit) => decorateVisit(visit, config));
    if (query.view === "weapon") visits = visits.filter((visit) => visit.isWeapon && !visit.isCanceled);
    else if (query.view === "canceled") visits = visits.filter((visit) => visit.isCanceled);
    else if (query.view === "clinic-pickup") {
      visits = visits.filter((visit) => !visit.isWeapon && !visit.isCanceled && isClinicPickupPending(visit));
    }
    else if (query.view === "all" || query.view === "status") {
      visits = visits.filter((visit) => !visit.isWeapon);
      if (query.hideCanceled === "true") visits = visits.filter((visit) => !visit.isCanceled);
    } else if (query.hideCanceled === "true") {
      visits = visits.filter((visit) => !visit.isCanceled);
    }
    if (query.ready === "true") visits = visits.filter((visit) => visit.ready);
    if (query.ready === "false") visits = visits.filter((visit) => !visit.ready);
    if (query.view !== "weapon") visits = filterByPeriod(visits, query);
    visits = filterBySearch(visits, query);
    if (query.view === "weapon") {
      const rank = (visit) => {
        if (visit.weaponSendOverdue || visit.weaponGiveOverdue) return 0;
        if (!visit.weaponSentToLabAt) return 1;
        if (!visit.weaponGivenToPatientAt) return 2;
        return 3;
      };
      return visits.sort(
        (a, b) => rank(a) - rank(b) || String(b.dateCreated || b.timeStart || "").localeCompare(String(a.dateCreated || a.timeStart || "")),
      );
    }
    if (query.view === "clinic-pickup") {
      return visits.sort((a, b) => String(b.clinicPickupAt || "").localeCompare(String(a.clinicPickupAt || "")));
    }
    if (query.view === "status") {
      const rank = (visit) => {
        if (visit.isCanceled) return 6;
        if (visit.labSendOverdue) return 0;
        if (visit.labWaitingAttention) return 1;
        if (isClinicPickupPending(visit)) return 4;
        if (visit.ready && !sentAt(visit)) return 2;
        if (!visit.ready) return 3;
        return 5;
      };
      return visits.sort(
        (a, b) =>
          rank(a) - rank(b) ||
          String(b.resultDate || b.timeStart || "").localeCompare(String(a.resultDate || a.timeStart || "")),
      );
    }
    return visits.sort(
      (a, b) => String(b.dateCreated || b.timeStart || "").localeCompare(String(a.dateCreated || a.timeStart || "")),
    );
  }

  function getStats(query = {}) {
    let visits = Object.values(state.visits).map((visit) => decorateVisit(visit, config));
    visits = filterByPeriod(visits, query);
    visits = filterBySearch(visits, query);
    const pickupVisits = visits.filter((visit) => !visit.isCanceled && !visit.isWeapon && isClinicPickupPending(visit));
    const labVisits = visits.filter((visit) => !visit.isCanceled && !visit.isWeapon && !isClinicPickupPending(visit));
    return {
      total: visits.length,
      canceled: visits.filter((visit) => visit.isCanceled).length,
      weapon: visits.filter((visit) => visit.isWeapon && !visit.isCanceled).length,
      weaponOverdue: visits.filter((visit) => visit.isWeapon && !visit.isCanceled && (visit.weaponSendOverdue || visit.weaponGiveOverdue)).length,
      ready: labVisits.filter((visit) => visit.ready).length,
      pending: labVisits.filter((visit) => !visit.ready).length,
      labRequests: labVisits.filter((visit) => visit.labRequestNumber).length,
      labAttention: labVisits.filter((visit) => visit.labWaitingAttention).length,
      labSendOverdue: labVisits.filter((visit) => visit.labSendOverdue).length,
      readyUnsent: labVisits.filter((visit) => visit.ready && !sentAt(visit)).length,
      readySent: labVisits.filter((visit) => visit.ready && sentAt(visit)).length,
      localPdfFiles: labVisits.filter((visit) => visit.pdfFiles?.length).length,
      emailSent: labVisits.filter((visit) => visit.emailSentAt).length,
      messengerOpened: labVisits.filter((visit) => visit.messengerOpenedAt).length,
      manualSent: labVisits.filter((visit) => visit.manualSentAt).length,
      printed: labVisits.filter((visit) => visit.printedAt).length,
      clinicPickup: pickupVisits.length,
      lastSyncAt: state.lastSyncAt,
      visitLoad: state.visitLoad || null,
    };
  }

  return {
    getConfig: () => config,
    saveConfig,
    getState: () => state,
    setVisitLoad: (meta) => {
      state.visitLoad = {
        ...(state.visitLoad || {}),
        ...meta,
        at: new Date().toISOString(),
      };
      setMetadataStatement.run("visitLoad", JSON.stringify(state.visitLoad));
    },
    markSync: () => {
      state.lastSyncAt = new Date().toISOString();
      setMetadataStatement.run("lastSyncAt", JSON.stringify(state.lastSyncAt));
    },
    upsertVisit,
    updateVisit,
    getVisit: (id) => state.visits[String(id)] || null,
    listVisits,
    addLog,
    addDeliveryEvent,
    getDeliveryEvents: (visitId, limit = 100) => db.prepare(`
      SELECT visit_id AS visitId, channel, status, recipient, note, at, meta
      FROM delivery_events WHERE visit_id = ? ORDER BY seq DESC LIMIT ?
    `).all(String(visitId), Math.max(1, Math.min(500, Number(limit || 100)))).map((row) => ({
      ...row,
      meta: JSON.parse(row.meta || "{}"),
    })),
    getLogs: () => state.logs,
    getStats,
    deleteVisitPdfs,
    resolveDataPath: (relativePath) => path.resolve(dataDir, relativePath),
    flush: flushState,
    close: () => {
      flushState();
      db.close();
    },
    recovery: {
      state: legacyRead.recovered ? { recovered: true, error: legacyRead.primaryError } : { recovered: false },
      config: configRead.recovered ? { recovered: true, error: configRead.primaryError } : { recovered: false },
    },
    storage: {
      engine: "sqlite",
      databaseFile,
      migratedFromJson: visitCount === 0 && Object.keys(legacyRead.value.visits || {}).length > 0,
      migratedPdfCount,
    },
    health: () => {
      const startedAt = Date.now();
      const result = db.prepare("SELECT 1 AS ok").get();
      return {
        ok: result?.ok === 1,
        engine: "sqlite",
        responseTimeMs: Date.now() - startedAt,
        visits: Object.keys(state.visits).length,
        logs: state.logs.length,
        databaseBytes: fs.statSync(databaseFile).size,
        resultFiles: Number(db.prepare("SELECT COUNT(*) AS count FROM result_files").get().count),
        deliveryEvents: Number(db.prepare("SELECT COUNT(*) AS count FROM delivery_events").get().count),
      };
    },
  };
}

module.exports = { createStore, atomicWriteJson, readJsonWithRecovery, normalizeConfig };
