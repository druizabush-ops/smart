const express = require("express");
const fs = require("fs");
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { createStore } = require("./services/store");
const { MisClient } = require("./services/misClient");
const { createMonitor } = require("./services/monitor");
const { createMailer } = require("./services/mailer");

const PORT = Number(process.env.PORT || 4187);
const HOST = process.env.HOST || "127.0.0.1";
const ACCESS_TOKEN = String(process.env.SMART_ACCESS_TOKEN || "").trim();
const DISABLE_MONITOR = process.env.SMART_DISABLE_MONITOR === "1";
const NETWORK_MODE = HOST === "0.0.0.0" || HOST === "::";
if (NETWORK_MODE && !ACCESS_TOKEN) {
  throw new Error("SMART_ACCESS_TOKEN is required when HOST exposes SMART to the local network");
}
const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = process.env.SMART_DATA_DIR ? path.resolve(process.env.SMART_DATA_DIR) : path.join(__dirname, "data");
const EXTENSION_DIR = path.join(ROOT_DIR, "extension", "max-helper");
const WINDOWS_LAUNCHER_PATH = path.join(ROOT_DIR, "Запустить SMART Лаборатория.vbs");
const MAC_LAUNCHER_PATH = path.join(ROOT_DIR, "launcher", "smart-lab-mac.sh");
const MAC_LAUNCH_AGENT_LABEL = "ru.smart-lab-monitor";
const CLIPBOARD_DIR = path.join(DATA_DIR, "clipboard");
const APP_ICON_PATH = path.join(__dirname, "static", "assets", "smart-lab-icon.ico");

const store = createStore(DATA_DIR);
const app = express();
const mailer = createMailer(nodemailer);

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "static")));
app.use("/api", (req, res, next) => {
  if (!ACCESS_TOKEN) return next();
  const authorization = String(req.get("authorization") || "");
  const supplied = String(req.get("x-smart-token") || authorization.replace(/^Bearer\s+/i, ""));
  const expectedBuffer = Buffer.from(ACCESS_TOKEN);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length === suppliedBuffer.length && crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) return next();
  res.status(401).json({ error: "Требуется токен доступа SMART", code: "ACCESS_TOKEN_REQUIRED" });
});

function getClient() {
  return new MisClient(store.getConfig());
}

function isRnovaCookie(cookie) {
  const domain = String(cookie?.domain || "").replace(/^\./, "").toLowerCase();
  return domain === "rnova.org" || domain === "app.rnova.org" || domain.endsWith(".rnova.org");
}

function cookieDomainMatchesHost(cookie, host) {
  const domain = String(cookie?.domain || "").replace(/^\./, "").toLowerCase();
  const targetHost = String(host || "").toLowerCase();
  if (!domain || !targetHost) return false;
  if (cookie.hostOnly) return domain === targetHost;
  return targetHost === domain || targetHost.endsWith(`.${domain}`);
}

function cookiePathMatchesPath(cookiePath, requestPath) {
  const pathValue = String(cookiePath || "/");
  const targetPath = String(requestPath || "/");
  if (targetPath === pathValue) return true;
  if (!targetPath.startsWith(pathValue)) return false;
  return pathValue.endsWith("/") || targetPath[pathValue.length] === "/";
}

function cookieHeaderFromBrowserCookies(cookies, targetUrl = "https://app.rnova.org/appointments/api/default/filter/detail") {
  const values = Array.isArray(cookies) ? cookies : [];
  const url = new URL(targetUrl);
  const pairs = values
    .filter(
      (cookie) =>
        cookie &&
        isRnovaCookie(cookie) &&
        cookieDomainMatchesHost(cookie, url.hostname) &&
        cookiePathMatchesPath(cookie.path, url.pathname) &&
        cookie.name &&
        cookie.value !== undefined,
    )
    .sort((a, b) => String(b.path || "/").length - String(a.path || "/").length)
    .map((cookie) => `${String(cookie.name).trim()}=${String(cookie.value)}`)
    .filter((pair) => pair && !/[\r\n]/.test(pair));
  return pairs.join("; ");
}

function findMisSessionTestVisits(limit = 5) {
  const visits = Object.values(store.getState().visits || {})
    .filter((visit) => visit?.id && visit.hasLabRequest && !visit.clinicPickupAt && !visit.isCanceled && !visit.isWeapon)
    .sort((a, b) => String(b.dateCreated || b.timeStart || "").localeCompare(String(a.dateCreated || a.timeStart || "")));
  const preferred = visits.filter((visit) => !visit.labRequestNumber);
  const ordered = [...preferred, ...visits];
  return [...new Map(ordered.map((visit) => [String(visit.id), visit])).values()].slice(0, limit);
}

function isInternalLoginRedirect(location) {
  return /\/site\/(?:login|logout)/i.test(String(location || ""));
}

async function validateInternalCookieOnce(cookieHeader, appointmentId, template) {
  const config = store.getConfig();
  const url = template.replace("{appointmentId}", encodeURIComponent(appointmentId));
  const response = await fetch(url, {
    method: "GET",
    redirect: "manual",
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: cookieHeader,
    },
    signal: AbortSignal.timeout(Number(config.internalDetailTimeoutMs || 8000)),
  });

  const location = response.headers.get("location") || "";
  if (response.status >= 300 && response.status < 400) {
    if (isInternalLoginRedirect(location)) {
      const error = new Error("detail отправляет на login/logout");
      error.sessionError = true;
      throw error;
    }
    throw new Error(`detail вернул редирект HTTP ${response.status}`);
  }

  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("detail вернул не JSON");
  }

  if (!response.ok) {
    const desc = payload?.data?.desc || payload?.data?.message || `HTTP ${response.status}`;
    throw new Error(desc);
  }

  if (Number(payload.error) !== 0) {
    const desc = payload?.data?.desc || payload?.data?.message || "unknown error";
    throw new Error(desc);
  }

  const detail = payload.data?.appointment || payload.data || payload;
  return {
    appointmentId: String(appointmentId),
    hasAppointment: Boolean(detail),
    hasLabRequestData: Boolean(detail?.lab_request_data),
  };
}

async function validateInternalCookie(cookieHeader, appointmentIds) {
  const config = store.getConfig();
  const template = String(config.internalDetailUrlTemplate || "").trim();
  if (!template) throw new Error("Detail URL fallback не настроен");
  if (!cookieHeader) throw new Error("Chrome не передал Cookie МИС");
  if (!/(?:^|;\s*)PHPSESSID=/i.test(cookieHeader)) {
    throw new Error("Chrome-сессия МИС неполная: не передан PHPSESSID. Перезагрузите расширение и разрешите доступ к cookies app.rnova.org.");
  }
  const ids = Array.isArray(appointmentIds) ? appointmentIds.filter(Boolean) : [appointmentIds].filter(Boolean);
  if (!ids.length) throw new Error("Нет локального лабораторного визита для проверки Cookie МИС");

  const attempts = [];
  for (const appointmentId of ids) {
    try {
      const result = await validateInternalCookieOnce(cookieHeader, appointmentId, template);
      attempts.push({ appointmentId: String(appointmentId), ok: true, ...result });
    } catch (error) {
      attempts.push({
        appointmentId: String(appointmentId),
        ok: false,
        sessionError: Boolean(error.sessionError),
        error: error.message,
      });
    }
  }

  const sessionErrors = attempts.filter((attempt) => attempt.sessionError).length;
  if (sessionErrors > 0) {
    const error = new Error(`Chrome-сессия МИС не принята: detail отправляет на login/logout (${sessionErrors}/${attempts.length})`);
    error.attempts = attempts;
    throw error;
  }

  const accepted = attempts.filter((attempt) => attempt.ok);
  if (!accepted.length) {
    const error = new Error(`Chrome-сессия МИС не принята: ${attempts[0]?.error || "нет успешных detail-проверок"}`);
    error.attempts = attempts;
    throw error;
  }

  return {
    appointmentId: accepted[0].appointmentId,
    checked: attempts.length,
    accepted: accepted.length,
    attempts,
  };
}

function publicConfig(config) {
  return {
    ...config,
    apiKey: "",
    apiKeyConfigured: Boolean(config.apiKey),
    internalCookie: "",
    internalCookieConfigured: Boolean(config.internalCookie),
    smtp: {
      ...config.smtp,
      pass: "",
      passConfigured: Boolean(config.smtp?.pass),
    },
  };
}

function preserveSecretConfig(current, patch = {}) {
  const next = { ...patch, smtp: patch.smtp ? { ...patch.smtp } : undefined };
  if (!String(next.apiKey || "").trim()) delete next.apiKey;
  if (!String(next.internalCookie || "").trim()) delete next.internalCookie;
  if (next.smtp && !String(next.smtp.pass || "").trim()) delete next.smtp.pass;
  if (next.smtp && Object.keys(next.smtp).length === 0) delete next.smtp;
  return next;
}

function publicVisit(visit) {
  const {
    rawAppointment,
    servicesV2,
    labRequestData,
    labSamples,
    results,
    ...summary
  } = visit;
  return {
    ...summary,
    services: asArray(summary.services).map((service) => ({
      code: service?.code || "",
      title: service?.title || "",
      name: service?.name || "",
    })),
  };
}

function publicVisitUpdate(visit) {
  return {
    id: visit.id,
    ready: Boolean(visit.ready),
    isWeapon: Boolean(visit.isWeapon),
    isCanceled: Boolean(visit.isCanceled),
    resultStatus: visit.resultStatus || "",
    resultDate: visit.resultDate || "",
    resultReadyAt: visit.resultReadyAt || "",
    lastCheckedAt: visit.lastCheckedAt || "",
    lastError: visit.lastError || "",
    labWaitingAttention: Boolean(visit.labWaitingAttention),
    labSendOverdue: Boolean(visit.labSendOverdue),
    firstSentAt: visit.firstSentAt || "",
    firstSentAtEffective: visit.firstSentAtEffective || "",
    emailSentAt: visit.emailSentAt || "",
    messengerPdfCopiedAt: visit.messengerPdfCopiedAt || "",
    messengerOpenedAt: visit.messengerOpenedAt || "",
    manualSentAt: visit.manualSentAt || "",
    printedAt: visit.printedAt || "",
    noGemotestRequestSkippedAt: visit.noGemotestRequestSkippedAt || "",
    clinicPickupAt: visit.clinicPickupAt || "",
    clinicPickupNote: visit.clinicPickupNote || "",
    receivedInClinicAt: visit.receivedInClinicAt || "",
  };
}

function visitListResult(query = {}) {
  const visits = store.listVisits(query).map(publicVisit);
  const offset = Math.max(0, Number(query.offset || 0));
  const requestedLimit = Number(query.limit || 0);
  if (!requestedLimit && !offset) return { items: visits, total: visits.length, offset: 0, limit: visits.length };
  const limit = Math.max(1, Math.min(500, requestedLimit || 100));
  return { items: visits.slice(offset, offset + limit), total: visits.length, offset, limit };
}

function visitList(query = {}) {
  return visitListResult(query).items;
}

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function unique(values) {
  return [...new Set(values.filter((value) => value !== undefined && value !== null && value !== ""))];
}

function isCanceledStoredVisit(visit) {
  const status = String(visit?.status || "").toLowerCase();
  return (
    visit?.isCanceled === true ||
    String(visit?.statusId || "") === "5" ||
    status === "refused" ||
    status === "canceled" ||
    status === "cancelled" ||
    status.includes("отмен")
  );
}

function serviceText(service) {
  return [service?.code, service?.title, service?.name].filter(Boolean).join(" ");
}

function isWeaponStoredVisit(visit) {
  if (visit?.isWeapon === true) return true;
  return asArray(visit?.services).some((service) => {
    const text = serviceText(service);
    return text.includes("ОР_ЛБ1") || text.includes("ОР_ЛБ2") || text.includes("Оружие -");
  });
}

function extractLabDetailPatch(detail) {
  const services = asArray(detail.services);
  const labRequests = unique([
    detail.lab_request_data?.number,
    ...services.map((service) => service.lab_request),
  ]);
  const labs = [
    ...new Map(
      services
        .filter((service) => service.lab_data)
        .map((service) => [service.lab_data.id, service.lab_data]),
    ).values(),
  ];
  const sampleList = asArray(detail.lab_request_data?.sampleList);

  return {
    labRequestNumber: labRequests[0] || "",
    labRequestNumbers: labRequests,
    labRequestData: detail.lab_request_data || null,
    labSamples: sampleList,
    labId: labs[0]?.id || services.find((service) => service.lab_id)?.lab_id || "",
    labTitle: labs[0]?.title || "",
    labDate: detail.lab_date || "",
    labDays: detail.lab_days || "",
    invoiceIds: unique([detail.invoice_id, detail.invoice?.id]),
    invoiceNumbers: unique([detail.invoice?.number]),
    rawInternalDetailLoadedAt: new Date().toISOString(),
  };
}

function mergeUniquePatch(existing, patch) {
  return {
    ...patch,
    invoiceIds: unique([...(existing.invoiceIds || []), ...(patch.invoiceIds || [])]),
    invoiceNumbers: unique([...(existing.invoiceNumbers || []), ...(patch.invoiceNumbers || [])]),
  };
}

function stripHtml(value) {
  return String(value || "")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function isPdfBase64(value) {
  try {
    return Buffer.from(String(value || "").slice(0, 32), "base64").subarray(0, 5).toString("utf8").startsWith("%PDF");
  } catch {
    return false;
  }
}

function misDetailBridgeCandidateVisits() {
  const config = store.getConfig();
  const limitEnabled = config.labRequestLookupLimitEnabled !== false;
  const maxAttempts = Math.max(1, Number(config.labRequestLookupMaxAttempts || 5));
  return Object.values(store.getState().visits || {})
    .filter(
      (visit) =>
        visit?.id &&
        visit.hasLabRequest &&
        !visit.clinicPickupAt &&
        !visit.labRequestNumber &&
        (!limitEnabled || Number(visit.labRequestLookupAttempts || 0) < maxAttempts) &&
        !isCanceledStoredVisit(visit) &&
        !isWeaponStoredVisit(visit),
    )
    .sort((a, b) => String(b.dateCreated || b.timeStart || "").localeCompare(String(a.dateCreated || a.timeStart || "")));
}

function labResultBridgeCandidateVisits() {
  return Object.values(store.getState().visits || {})
    .filter(
      (visit) =>
        visit?.id &&
        visit.hasLabRequest &&
        !visit.clinicPickupAt &&
        !visit.ready &&
        visit.patientId &&
        (visit.labRequestNumber || visit.orderId) &&
        !isCanceledStoredVisit(visit) &&
        !isWeaponStoredVisit(visit),
    )
    .sort(
      (a, b) =>
        String(a.lastCheckedAt || "").localeCompare(String(b.lastCheckedAt || "")) ||
        String(b.dateCreated || b.timeStart || "").localeCompare(String(a.dateCreated || a.timeStart || "")),
    );
}

function applyMisDetailBridgeResult(appointmentId, detail) {
  const visit = store.getVisit(appointmentId);
  if (!visit) throw new Error(`Visit not found: ${appointmentId}`);

  const patch = extractLabDetailPatch(detail || {});
  const now = new Date().toISOString();
  const config = store.getConfig();
  const attempts = patch.labRequestNumber ? 0 : Number(visit.labRequestLookupAttempts || 0) + 1;
  const maxAttempts = Math.max(1, Number(config.labRequestLookupMaxAttempts || 5));
  const updated = store.updateVisit(visit.id, {
    ...mergeUniquePatch(visit, patch),
    labRequestLookupAttempts: attempts,
    labRequestLookupLimitReachedAt: patch.labRequestNumber
      ? ""
      : attempts >= maxAttempts
        ? visit.labRequestLookupLimitReachedAt || now
        : visit.labRequestLookupLimitReachedAt || "",
    lastLabRequestCheckedAt: now,
    labRequestError: patch.labRequestNumber ? null : "Detail получен через открытую МИС, но номер заявки не найден",
    internalDetailBridgeUpdatedAt: now,
  });

  return {
    id: String(visit.id),
    found: Boolean(patch.labRequestNumber),
    labRequestNumber: updated?.labRequestNumber || "",
  };
}

function misDetailBridgePathTemplate() {
  const fallback = "/appointments/api/default/detail?id={appointmentId}";
  const template = String(store.getConfig().internalDetailUrlTemplate || "").trim() || fallback;

  try {
    const url = new URL(template, "https://app.rnova.org");
    if (url.hostname !== "app.rnova.org") return fallback;
    const pathTemplate = `${url.pathname}${url.search}`;
    return pathTemplate.includes("{appointmentId}") ? pathTemplate : fallback;
  } catch {
    return fallback;
  }
}

function labResultBridgeConfig() {
  const config = store.getConfig();
  return {
    labWidgetBaseUrl: config.labWidgetBaseUrl,
    labFilesBaseUrl: config.labFilesBaseUrl,
    labWidgetClientId: config.labWidgetClientId,
    labWidgetClinicId: config.labWidgetClinicId,
    labWidgetAlias: config.labWidgetAlias,
    labWidgetFormInit: config.labWidgetFormInit,
    labResultPdfUrlTemplate: config.labResultPdfUrlTemplate,
    requestDelayMs: Math.max(0, Number(config.internalRequestDelayMs || 250)),
  };
}

function applyLabResultBridgeResult(appointmentId, result) {
  const visit = store.getVisit(appointmentId);
  if (!visit) throw new Error(`Visit not found: ${appointmentId}`);

  const now = new Date().toISOString();
  const status = String(result?.status || "pending");
  const orderNumber = String(result?.orderNumber || visit.labRequestNumber || visit.orderId || "");
  const dateList = result?.dateList && typeof result.dateList === "object" ? result.dateList : null;
  const resultDate = stripHtml(result?.resultDate || dateList?.result || dateList?.lastAction);
  const pdfFiles = asArray(result?.pdfFiles)
    .filter((item) => item?.base64 && isPdfBase64(item.base64))
    .map((item, index) => ({
      name: index === 0 ? resultFilename(visit) : resultFilename({ ...visit, patientName: `${visit.patientName || "Пациент"} ${index + 1}` }),
      base64: item.base64,
      sourceUrl: item.sourceUrl || "",
    }));

  const basePatch = {
    labRequestNumber: orderNumber || visit.labRequestNumber || "",
    labMessageId: result?.messageId || visit.labMessageId || "",
    labWidgetState: result?.widgetState || visit.labWidgetState || "",
    labWidgetStatus: result?.widgetStatus || null,
    labWidgetDateList: dateList,
    labResultDate: resultDate,
    resultDate: resultDate || visit.resultDate || "",
    lastCheckedAt: now,
    labResultBridgeUpdatedAt: now,
    lastError: null,
  };

  let patch;
  if (status === "lab_request_not_found") {
    patch = {
      ...basePatch,
      ready: false,
      resultStatus: "lab_request_not_found",
      lastError: `Lab request ${orderNumber || visit.labRequestNumber || visit.orderId} was not found in widget response`,
    };
  } else if (pdfFiles.length) {
    patch = {
      ...basePatch,
      ready: true,
      resultStatus: "ready",
      resultReadyAt: visit.resultReadyAt || now,
      resultUrl: result?.resultUrl || pdfFiles[0]?.sourceUrl || visit.resultUrl || "",
      pdfFiles,
    };
  } else {
    const hasResultDate = Boolean(resultDate);
    patch = {
      ...basePatch,
      ready: false,
      resultStatus: hasResultDate ? "result_seen_no_pdf" : "pending",
      resultUrl: result?.resultUrl || visit.resultUrl || "",
      lastError: hasResultDate ? "Lab widget has a result date, but no PDF URL. Need the PDF/download endpoint from Renovatio." : null,
    };
  }

  const updated = store.updateVisit(visit.id, patch);
  return {
    id: String(visit.id),
    ready: Boolean(updated?.ready),
    status: updated?.resultStatus || patch.resultStatus,
    pdfFiles: updated?.pdfFiles?.length || 0,
  };
}

function windowsStartupShortcutPath() {
  if (!process.env.APPDATA) return "";
  return path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "SMART Лаборатория.lnk");
}

function macLaunchAgentPath() {
  const home = os.homedir();
  return home ? path.join(home, "Library", "LaunchAgents", `${MAC_LAUNCH_AGENT_LABEL}.plist`) : "";
}

function startupEntryPath() {
  if (process.platform === "win32") return windowsStartupShortcutPath();
  if (process.platform === "darwin") return macLaunchAgentPath();
  return "";
}

function autostartSupported() {
  return process.platform === "win32" || process.platform === "darwin";
}

function autostartLauncherPath() {
  if (process.platform === "win32") return WINDOWS_LAUNCHER_PATH;
  if (process.platform === "darwin") return MAC_LAUNCHER_PATH;
  return "";
}

function autostartKind() {
  if (process.platform === "win32") return "Windows Startup";
  if (process.platform === "darwin") return "macOS LaunchAgent";
  return "";
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...options,
      env: { ...process.env, ...(options.env || {}) },
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
    });
  });
}

function runPowerShell(script, env = {}) {
  return runProcess("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    env,
    windowsHide: true,
  });
}

async function setWindowsAutostart(enabled) {
  const shortcutPath = windowsStartupShortcutPath();
  if (!shortcutPath) throw new Error("APPDATA is not available");

  if (!enabled) {
    fs.rmSync(shortcutPath, { force: true });
    return;
  }

  if (!fs.existsSync(WINDOWS_LAUNCHER_PATH)) {
    throw new Error(`Launcher file not found: ${WINDOWS_LAUNCHER_PATH}`);
  }

  const script = [
    "$shortcutPath = [Environment]::GetEnvironmentVariable('SMART_STARTUP_SHORTCUT')",
    "$targetPath = [Environment]::GetEnvironmentVariable('SMART_LAUNCHER_PATH')",
    "$workDir = [Environment]::GetEnvironmentVariable('SMART_ROOT_DIR')",
    "$folder = Split-Path -Parent $shortcutPath",
    "if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder -Force | Out-Null }",
    "$shell = New-Object -ComObject WScript.Shell",
    "$shortcut = $shell.CreateShortcut($shortcutPath)",
    "$shortcut.TargetPath = $targetPath",
    "$shortcut.WorkingDirectory = $workDir",
    "$shortcut.Description = 'SMART Лаборатория'",
    "$iconPath = [Environment]::GetEnvironmentVariable('SMART_ICON_PATH')",
    "if ($iconPath -and (Test-Path -LiteralPath $iconPath)) { $shortcut.IconLocation = $iconPath }",
    "$shortcut.Save()",
  ].join("; ");

  await runPowerShell(script, {
    SMART_STARTUP_SHORTCUT: shortcutPath,
    SMART_LAUNCHER_PATH: WINDOWS_LAUNCHER_PATH,
    SMART_ROOT_DIR: ROOT_DIR,
    SMART_ICON_PATH: APP_ICON_PATH,
  });
}

function plistEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function macLaunchAgentPlist() {
  const runtimeDir = path.join(ROOT_DIR, ".runtime");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${plistEscape(MAC_LAUNCH_AGENT_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>${plistEscape(MAC_LAUNCHER_PATH)}</string>
    <string>--no-open</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${plistEscape(ROOT_DIR)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>StandardOutPath</key>
  <string>${plistEscape(path.join(runtimeDir, "launchd.out.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${plistEscape(path.join(runtimeDir, "launchd.err.log"))}</string>
</dict>
</plist>
`;
}

function macLaunchctlDomain() {
  return typeof process.getuid === "function" ? `gui/${process.getuid()}` : "";
}

async function unloadMacLaunchAgent(plistPath) {
  const domain = macLaunchctlDomain();
  if (!domain) return;
  await runProcess("launchctl", ["bootout", domain, plistPath]);
}

async function loadMacLaunchAgent(plistPath) {
  const domain = macLaunchctlDomain();
  if (!domain) return;
  await runProcess("launchctl", ["bootstrap", domain, plistPath]);
}

async function setMacAutostart(enabled) {
  const launchAgentPath = macLaunchAgentPath();
  if (!launchAgentPath) throw new Error("Home directory is not available");

  if (!enabled) {
    await unloadMacLaunchAgent(launchAgentPath).catch(() => {});
    fs.rmSync(launchAgentPath, { force: true });
    return;
  }

  if (!fs.existsSync(MAC_LAUNCHER_PATH)) {
    throw new Error(`Launcher file not found: ${MAC_LAUNCHER_PATH}`);
  }

  fs.mkdirSync(path.dirname(launchAgentPath), { recursive: true });
  fs.mkdirSync(path.join(ROOT_DIR, ".runtime"), { recursive: true });
  fs.chmodSync(MAC_LAUNCHER_PATH, 0o755);
  fs.writeFileSync(launchAgentPath, macLaunchAgentPlist(), "utf8");

  await unloadMacLaunchAgent(launchAgentPath).catch(() => {});
  await loadMacLaunchAgent(launchAgentPath).catch(() => {});
}

async function setAutostart(enabled) {
  if (process.platform === "win32") return setWindowsAutostart(enabled);
  if (process.platform === "darwin") return setMacAutostart(enabled);
  throw new Error("Autostart is supported only on Windows and macOS");
}

function requireReadyVisit(req, res) {
  const visit = store.getVisit(req.params.id);
  if (!visit) {
    res.status(404).json({ error: "Visit not found" });
    return null;
  }
  if (!visit.ready) {
    res.status(409).json({ error: "Result PDF is not ready for this visit yet" });
    return null;
  }
  if (!visit.pdfFiles?.length && !visit.resultUrl) {
    res.status(409).json({ error: "Result PDF is ready, but no local file or source URL is available" });
    return null;
  }
  return visit;
}

function formatFilenameDate(value) {
  const fallback = new Date();
  const text = String(value || "").trim();
  const ru = text.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  const date = ru ? new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1])) : new Date(text || fallback);
  const valid = Number.isNaN(date.getTime()) ? fallback : date;
  const pad = (item) => String(item).padStart(2, "0");
  return `${pad(valid.getDate())}.${pad(valid.getMonth() + 1)}.${valid.getFullYear()}`;
}

function resultFilename(visit) {
  const patientName = visit.patientName || "Пациент";
  const date = formatFilenameDate(visit.timeStart || visit.dateCreated || visit.resultReadyAt || visit.resultDate);
  return `${safeFilename(`СМАРТ - Результаты ЛИ - ${patientName} - ${date}`)}.pdf`;
}

function safeFilename(value) {
  return String(value || "result.pdf")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

async function getResultPdf(visit) {
  const localFile = visit.pdfFiles?.[0];
  if (localFile?.path) {
    const absolutePath = store.resolveDataPath(localFile.path);
    const buffer = await fs.promises.readFile(absolutePath);
    if (!buffer.subarray(0, 5).toString("utf8").startsWith("%PDF")) {
      throw new Error("Stored result file is not a PDF");
    }
    return {
      filename: resultFilename(visit),
      buffer,
      source: "local-file",
    };
  }
  if (localFile?.base64) {
    return {
      filename: resultFilename(visit),
      buffer: Buffer.from(localFile.base64, "base64"),
      source: "local",
    };
  }

  if (!visit.resultUrl) {
    throw new Error("Result source URL is empty");
  }

  const buffer = await getClient().downloadPdf(visit.resultUrl);
  return {
    filename: resultFilename(visit),
    buffer,
    source: "remote",
  };
}

function copyFileToWindowsClipboard(filePath, options = {}) {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$path = [Environment]::GetEnvironmentVariable('RNOVA_CLIPBOARD_FILE')",
    "if (-not (Test-Path -LiteralPath $path)) { throw \"File not found: $path\" }",
    "$files = New-Object System.Collections.Specialized.StringCollection",
    "[void]$files.Add($path)",
    "[System.Windows.Forms.Clipboard]::SetFileDropList($files)",
    "if ([Environment]::GetEnvironmentVariable('RNOVA_SEND_PASTE') -eq '1') { Start-Sleep -Milliseconds 350; $shell = New-Object -ComObject WScript.Shell; $shell.SendKeys('^v') }",
  ].join("; ");

  return runProcess("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script], {
    env: { RNOVA_CLIPBOARD_FILE: filePath, RNOVA_SEND_PASTE: options.paste ? "1" : "0" },
    windowsHide: true,
  });
}

function copyFileToMacClipboard(filePath, options = {}) {
  if (!fs.existsSync(filePath)) {
    return Promise.reject(new Error(`File not found: ${filePath}`));
  }

  const script = [
    'set filePath to system attribute "RNOVA_CLIPBOARD_FILE"',
    "set the clipboard to (POSIX file filePath)",
    'if (system attribute "RNOVA_SEND_PASTE") is "1" then',
    "  delay 0.35",
    '  tell application "System Events" to keystroke "v" using command down',
    "end if",
  ].join("\n");

  return runProcess("osascript", ["-e", script], {
    env: { RNOVA_CLIPBOARD_FILE: filePath, RNOVA_SEND_PASTE: options.paste ? "1" : "0" },
  });
}

function copyFileToSystemClipboard(filePath, options = {}) {
  if (process.platform === "win32") return copyFileToWindowsClipboard(filePath, options);
  if (process.platform === "darwin") return copyFileToMacClipboard(filePath, options);
  return Promise.reject(new Error("Copying files to clipboard is supported only on Windows and macOS"));
}

async function writeResultPdfForClipboard(visit) {
  const file = await getResultPdf(visit);
  fs.mkdirSync(CLIPBOARD_DIR, { recursive: true });
  const filename = file.filename;
  const filePath = path.join(CLIPBOARD_DIR, filename);
  fs.writeFileSync(filePath, file.buffer);
  return { filePath, filename };
}

function sentPatch() {
  const now = new Date().toISOString();
  return { firstSentAt: now };
}

function renderTemplate(template, values = {}) {
  return String(template || "").replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "");
}

function patientFirstMiddle(patientName) {
  const parts = String(patientName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 3) return parts.slice(1, 3).join(" ");
  if (parts.length === 2) return parts[1];
  return parts[0] || "пациент";
}

function buildMessengerMessage(config, visit) {
  const base = renderTemplate(config.messengerMessageTemplate, {
    patientName: visit.patientName || "",
    patientFirstMiddle: patientFirstMiddle(visit.patientName),
    labRequestNumber: visit.labRequestNumber || visit.orderId || "",
    visitId: visit.id || "",
  }).trim();
  const extra = String(config.messengerMessageExtra || "").trim();
  return [base, extra].filter(Boolean).join("\n");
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

function visitOrderDate(visit) {
  return parseVisitDate(visit.dateCreated || visit.timeStart || visit.resultReadyAt || visit.updatedLocalAt);
}

function alreadySent(visit) {
  return Boolean(
    visit.firstSentAt ||
      visit.emailSentAt ||
      visit.messengerPdfCopiedAt ||
      visit.messengerOpenedAt ||
      visit.manualSentAt ||
      visit.printedAt,
  );
}

function findBulkSentAnchor(anchorText) {
  const needle = String(anchorText || "").trim().toLowerCase();
  if (!needle) return null;
  const visits = Object.values(store.getState().visits || {});
  return (
    visits.find((visit) => String(visit.id) === needle || String(visit.labRequestNumber || "") === needle) ||
    visits.find((visit) => String(visit.patientName || "").toLowerCase().includes(needle))
  );
}

function bulkSentCandidates(anchorText) {
  const anchor = findBulkSentAnchor(anchorText);
  if (!anchor) return { anchor: null, candidates: [] };
  const anchorDate = visitOrderDate(anchor);
  if (!anchorDate) return { anchor, candidates: [] };

  const candidates = Object.values(store.getState().visits || {})
    .filter((visit) => {
      if (visit.isWeapon || visit.isCanceled || visit.clinicPickupAt || !visit.ready || alreadySent(visit)) return false;
      const date = visitOrderDate(visit);
      return date && date.getTime() <= anchorDate.getTime();
    })
    .sort((a, b) => visitOrderDate(a).getTime() - visitOrderDate(b).getTime());

  return { anchor, candidates };
}

function bulkSentSummary(anchor, candidates) {
  return {
    anchor: anchor
      ? {
          id: anchor.id,
          patientName: anchor.patientName,
          timeStart: anchor.timeStart,
          dateCreated: anchor.dateCreated,
          labRequestNumber: anchor.labRequestNumber,
        }
      : null,
    count: candidates.length,
    withLocalPdf: candidates.filter((visit) => visit.pdfFiles?.length).length,
    withSourceUrl: candidates.filter((visit) => visit.resultUrl).length,
    withoutPdfSource: candidates.filter((visit) => !visit.pdfFiles?.length && !visit.resultUrl).length,
    first: candidates[0]
      ? {
          id: candidates[0].id,
          patientName: candidates[0].patientName,
          timeStart: candidates[0].timeStart,
          labRequestNumber: candidates[0].labRequestNumber,
        }
      : null,
    last: candidates.at(-1)
      ? {
          id: candidates.at(-1).id,
          patientName: candidates.at(-1).patientName,
          timeStart: candidates.at(-1).timeStart,
          labRequestNumber: candidates.at(-1).labRequestNumber,
        }
      : null,
  };
}

app.get("/api/config", (req, res) => {
  res.json(publicConfig(store.getConfig()));
});

app.post("/api/config", (req, res) => {
  const next = store.saveConfig(preserveSecretConfig(store.getConfig(), req.body || {}));
  monitor.restart();
  res.json(publicConfig(next));
});

app.get("/api/status", (req, res) => {
  res.json({
    now: new Date().toISOString(),
    monitor: monitor.status(),
    stats: store.getStats(req.query),
  });
});

app.get("/api/visits", (req, res) => {
  res.json(visitList(req.query));
});

app.get("/api/visits/:id/delivery-events", (req, res) => {
  if (!store.getVisit(req.params.id)) {
    res.status(404).json({ error: "Visit not found" });
    return;
  }
  res.json(store.getDeliveryEvents(req.params.id, req.query.limit));
});

app.get("/api/dashboard", (req, res) => {
  const currentQuery = { ...req.query, view: req.query.currentView || "status" };
  delete currentQuery.currentView;
  const statsQuery = { ...req.query };
  delete statsQuery.currentView;
  const currentPage = visitListResult(currentQuery);
  res.json({
    now: new Date().toISOString(),
    config: publicConfig(store.getConfig()),
    monitor: monitor.status(),
    stats: store.getStats(statsQuery),
    visits: currentPage.items,
    visitsTotal: currentPage.total,
    visitsOffset: currentPage.offset,
    visitsLimit: currentPage.limit,
    labVisits: store.listVisits({ view: "status", hideCanceled: "true" }).map(publicVisitUpdate),
    weaponVisits: visitList({ view: "weapon", hideCanceled: "true" }),
  });
});

function healthSnapshot() {
  const storage = store.health();
  const monitorStatus = monitor.status();
  const statfs = fs.statfsSync(DATA_DIR);
  const freeDiskBytes = Number(statfs.bavail) * Number(statfs.bsize);
  const lastSuccess = store.getState().lastSyncAt || "";
  const syncAgeMs = lastSuccess ? Date.now() - new Date(lastSuccess).getTime() : null;
  const degraded = Boolean(monitorStatus.lastError) || freeDiskBytes < 512 * 1024 * 1024;
  return {
    status: storage.ok ? (degraded ? "degraded" : "ok") : "failed",
    now: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    storage,
    monitor: monitorStatus,
    lastSuccessfulSyncAt: lastSuccess || null,
    syncAgeMs,
    freeDiskBytes,
  };
}

app.get("/api/health", (req, res) => {
  const health = healthSnapshot();
  res.status(health.status === "failed" ? 503 : 200).json(health);
});

app.get("/api/health/live", (req, res) => {
  res.json({ status: "ok", uptimeSeconds: Math.round(process.uptime()) });
});

app.get("/api/health/ready", (req, res) => {
  try {
    const storage = store.health();
    res.status(storage.ok ? 200 : 503).json({ status: storage.ok ? "ok" : "failed", storage });
  } catch (error) {
    res.status(503).json({ status: "failed", error: error.message });
  }
});

app.get("/api/diagnostics", (req, res) => {
  res.json({
    ...healthSnapshot(),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    memory: process.memoryUsage(),
    recovery: store.recovery,
    storageMigration: {
      engine: store.storage.engine,
      migratedFromJson: store.storage.migratedFromJson,
      migratedPdfCount: store.storage.migratedPdfCount,
    },
  });
});

app.get("/api/logs", (req, res) => {
  res.json(store.getLogs());
});

app.get("/api/extension-info", (req, res) => {
  res.json({
    path: EXTENSION_DIR,
    chromeExtensionsUrl: "chrome://extensions",
  });
});

app.post("/api/mis-session/from-browser", async (req, res) => {
  let cookieHeader = "";
  try {
    const testVisits = findMisSessionTestVisits(5);
    const testAppointmentIds = req.body?.appointmentId
      ? [req.body.appointmentId]
      : testVisits.map((visit) => visit.id);
    const config = store.getConfig();
    const targetUrl = String(config.internalDetailUrlTemplate || "").replace(
      "{appointmentId}",
      encodeURIComponent(testAppointmentIds[0] || ""),
    );
    cookieHeader =
      typeof req.body?.cookieHeader === "string"
        ? req.body.cookieHeader.trim()
        : cookieHeaderFromBrowserCookies(req.body?.cookies, targetUrl);
    const validation = await validateInternalCookie(cookieHeader, testAppointmentIds);
    const savedAt = new Date().toISOString();
    const next = store.saveConfig({
      internalCookie: cookieHeader,
      internalCookieUpdatedAt: savedAt,
      internalCookieSource: "chrome",
    });
    monitor.restart();
    store.addLog("mis-session", "MIS session cookie refreshed from Chrome", {
      source: "chrome",
      savedAt,
      appointmentId: validation.appointmentId,
      checked: validation.checked,
      accepted: validation.accepted,
      cookieCount: cookieHeader ? cookieHeader.split(";").filter(Boolean).length : 0,
    });

    res.json({
      ok: true,
      savedAt,
      appointmentId: validation.appointmentId,
      checked: validation.checked,
      accepted: validation.accepted,
      cookieCount: cookieHeader ? cookieHeader.split(";").filter(Boolean).length : 0,
      internalCookieUpdatedAt: next.internalCookieUpdatedAt || savedAt,
    });
  } catch (error) {
    const cookieCount = cookieHeader ? cookieHeader.split(";").filter(Boolean).length : 0;
    store.addLog("error", "MIS session cookie refresh failed", {
      source: "chrome",
      cookieCount,
      hasPhpSessid: /(?:^|;\s*)PHPSESSID=/i.test(cookieHeader),
      error: error.message,
      attempts: error.attempts || undefined,
    });
    res.status(400).json({ error: error.message, attempts: error.attempts || [] });
  }
});

app.get("/api/mis-detail-bridge/pending", (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit || 40)));
  const config = store.getConfig();
  const allPending = misDetailBridgeCandidateVisits();
  const visits = allPending.slice(0, limit).map((visit) => ({
    id: String(visit.id),
    timeStart: visit.timeStart || "",
    dateCreated: visit.dateCreated || "",
    lastLabRequestCheckedAt: visit.lastLabRequestCheckedAt || "",
    labRequestLookupAttempts: Number(visit.labRequestLookupAttempts || 0),
  }));

  res.json({
    ok: true,
    totalPending: allPending.length,
    limit,
    lookupLimitEnabled: config.labRequestLookupLimitEnabled !== false,
    lookupMaxAttempts: Math.max(1, Number(config.labRequestLookupMaxAttempts || 5)),
    requestDelayMs: Math.max(0, Number(config.internalRequestDelayMs || 250)),
    detailPathTemplate: misDetailBridgePathTemplate(),
    visits,
  });
});

app.post("/api/mis-detail-bridge/result", (req, res) => {
  const appointmentId = String(req.body?.appointmentId || "").trim();
  const errorMessage = String(req.body?.error || "").trim();

  try {
    if (!appointmentId) {
      res.status(400).json({ error: "appointmentId is required" });
      return;
    }

    if (!store.getVisit(appointmentId)) {
      res.status(404).json({ error: "Visit not found" });
      return;
    }

    if (errorMessage) {
      const now = new Date().toISOString();
      const shortError = errorMessage.slice(0, 500);
      const visit = store.getVisit(appointmentId);
      const countAttempt = req.body?.countAttempt !== false;
      const attempts = Number(visit?.labRequestLookupAttempts || 0) + (countAttempt ? 1 : 0);
      const config = store.getConfig();
      const maxAttempts = Math.max(1, Number(config.labRequestLookupMaxAttempts || 5));
      store.updateVisit(appointmentId, {
        labRequestLookupAttempts: attempts,
        labRequestLookupLimitReachedAt: attempts >= maxAttempts ? visit?.labRequestLookupLimitReachedAt || now : visit?.labRequestLookupLimitReachedAt || "",
        lastLabRequestCheckedAt: now,
        labRequestError: shortError,
        internalDetailBridgeUpdatedAt: now,
      });
      store.addLog("mis-detail-bridge", "MIS detail request failed in Chrome tab", {
        appointmentId,
        error: shortError,
      });
      res.json({ ok: true, id: appointmentId, found: false, savedError: true });
      return;
    }

    if (!req.body?.detail || typeof req.body.detail !== "object") {
      res.status(400).json({ error: "detail object is required" });
      return;
    }

    const result = applyMisDetailBridgeResult(appointmentId, req.body.detail);
    store.addLog(
      "mis-detail-bridge",
      result.found ? "MIS detail loaded from Chrome tab" : "MIS detail loaded from Chrome tab without lab request number",
      {
        appointmentId: result.id,
        found: result.found,
      },
    );
    res.json({ ok: true, id: result.id, found: result.found });
  } catch (error) {
    store.addLog("error", "MIS detail bridge save failed", {
      appointmentId: appointmentId || undefined,
      error: error.message,
    });
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/lab-result-bridge/pending", (req, res) => {
  const limit = Math.max(1, Math.min(100, Number(req.query.limit || 20)));
  const allPending = labResultBridgeCandidateVisits();
  const visits = allPending.slice(0, limit).map((visit) => ({
    id: String(visit.id),
    patientId: String(visit.patientId || ""),
    labRequestNumber: String(visit.labRequestNumber || visit.orderId || ""),
    orderId: String(visit.orderId || ""),
    labMessageId: String(visit.labMessageId || ""),
    timeStart: visit.timeStart || "",
    dateCreated: visit.dateCreated || "",
    lastCheckedAt: visit.lastCheckedAt || "",
  }));

  res.json({
    ok: true,
    totalPending: allPending.length,
    limit,
    config: labResultBridgeConfig(),
    visits,
  });
});

app.post("/api/lab-result-bridge/result", (req, res) => {
  const appointmentId = String(req.body?.appointmentId || "").trim();
  const errorMessage = String(req.body?.error || "").trim();

  try {
    if (!appointmentId) {
      res.status(400).json({ error: "appointmentId is required" });
      return;
    }

    if (!store.getVisit(appointmentId)) {
      res.status(404).json({ error: "Visit not found" });
      return;
    }

    if (errorMessage) {
      const now = new Date().toISOString();
      const shortError = errorMessage.slice(0, 500);
      store.updateVisit(appointmentId, {
        resultStatus: "error",
        lastCheckedAt: now,
        lastError: shortError,
        labResultBridgeUpdatedAt: now,
      });
      store.addLog("lab-result-bridge", "Lab result check failed in Chrome extension", {
        appointmentId,
        error: shortError,
      });
      res.json({ ok: true, id: appointmentId, ready: false, savedError: true });
      return;
    }

    if (!req.body?.result || typeof req.body.result !== "object") {
      res.status(400).json({ error: "result object is required" });
      return;
    }

    const result = applyLabResultBridgeResult(appointmentId, req.body.result);
    store.addLog(
      result.ready ? "ready" : "lab-result-bridge",
      result.ready ? "Lab result PDF loaded from Chrome extension" : "Lab result checked from Chrome extension",
      {
        appointmentId: result.id,
        ready: result.ready,
        status: result.status,
        pdfFiles: result.pdfFiles,
      },
    );
    res.json({ ok: true, id: result.id, ready: result.ready, status: result.status, pdfFiles: result.pdfFiles });
  } catch (error) {
    store.addLog("error", "Lab result bridge save failed", {
      appointmentId: appointmentId || undefined,
      error: error.message,
    });
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/open-extension-folder", (req, res) => {
  try {
    if (process.platform === "win32") {
      const child = spawn("explorer.exe", [EXTENSION_DIR], { detached: true, stdio: "ignore" });
      child.unref();
    } else if (process.platform === "darwin") {
      const child = spawn("open", [EXTENSION_DIR], { detached: true, stdio: "ignore" });
      child.unref();
    } else {
      const child = spawn("xdg-open", [EXTENSION_DIR], { detached: true, stdio: "ignore" });
      child.unref();
    }
    res.json({ path: EXTENSION_DIR });
  } catch (error) {
    res.status(500).json({ error: error.message, path: EXTENSION_DIR });
  }
});

app.get("/api/autostart", (req, res) => {
  const entryPath = startupEntryPath();
  res.json({
    supported: autostartSupported(),
    enabled: Boolean(entryPath && fs.existsSync(entryPath)),
    entryPath,
    shortcutPath: process.platform === "win32" ? entryPath : "",
    launchAgentPath: process.platform === "darwin" ? entryPath : "",
    launcherPath: autostartLauncherPath(),
    platform: process.platform,
    kind: autostartKind(),
  });
});

app.post("/api/autostart", async (req, res) => {
  try {
    await setAutostart(Boolean(req.body?.enabled));
    const entryPath = startupEntryPath();
    res.json({
      supported: autostartSupported(),
      enabled: Boolean(entryPath && fs.existsSync(entryPath)),
      entryPath,
      shortcutPath: process.platform === "win32" ? entryPath : "",
      launchAgentPath: process.platform === "darwin" ? entryPath : "",
      launcherPath: autostartLauncherPath(),
      platform: process.platform,
      kind: autostartKind(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/bulk-sent-preview", (req, res) => {
  const { anchor, candidates } = bulkSentCandidates(req.body.anchor);
  if (!anchor) {
    res.status(404).json({ error: "Контрольный пациент/визит не найден" });
    return;
  }
  res.json(bulkSentSummary(anchor, candidates));
});

app.post("/api/bulk-mark-sent", async (req, res) => {
  const { anchor, candidates } = bulkSentCandidates(req.body.anchor);
  if (!anchor) {
    res.status(404).json({ error: "Контрольный пациент/визит не найден" });
    return;
  }

  const sentAt = new Date().toISOString();
  const summary = {
    ...bulkSentSummary(anchor, candidates),
    marked: 0,
    downloaded: 0,
    downloadErrors: 0,
  };

  for (const visit of candidates) {
    const patch = {
      firstSentAt: sentAt,
      bulkSentAt: sentAt,
      bulkSentAnchorVisitId: anchor.id,
      bulkSentNote: "Initial reconciliation: marked as already sent before system adoption",
    };

    if (!visit.pdfFiles?.length && visit.resultUrl) {
      try {
        const file = await getResultPdf(visit);
        patch.pdfFiles = [
          {
            name: file.filename,
            base64: file.buffer.toString("base64"),
            sourceUrl: visit.resultUrl,
          },
        ];
        summary.downloaded += 1;
      } catch (error) {
        summary.downloadErrors += 1;
      }
    }

    store.updateVisit(visit.id, patch);
    store.addDeliveryEvent(visit.id, "reconciliation", "sent_before_adoption", {
      at: sentAt,
      note: patch.bulkSentNote,
      meta: { anchorVisitId: anchor.id },
    });
    summary.marked += 1;
  }

  store.addLog("bulk-sent", "Ready visits marked as already sent by initial reconciliation", summary);
  res.json(summary);
});

app.post("/api/load-visits", async (req, res) => {
  try {
    const result = await monitor.loadVisitsNow("manual");
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/enrich-lab-requests", async (req, res) => {
  try {
    const result = await monitor.enrichLabRequestsNow("manual");
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/sync", async (req, res) => {
  try {
    const result = await monitor.syncNow("manual");
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/refresh-information", async (req, res) => {
  try {
    const result = await monitor.refreshInformationNow("manual");
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/api/visits/:id/result.pdf", async (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  let file;
  try {
    file = await getResultPdf(visit);
  } catch (error) {
    res.status(502).json({ error: error.message });
    return;
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="result.pdf"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  );
  res.send(file.buffer);
});

app.post("/api/visits/:id/copy-result-file", async (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  let file;
  try {
    const paste = req.query.paste === "true" || req.body?.paste === true;
    file = await writeResultPdfForClipboard(visit);
    await copyFileToSystemClipboard(file.filePath, { paste });
  } catch (error) {
    res.status(502).json({ error: error.message });
    return;
  }

  store.addLog("clipboard", "Result PDF copied to system clipboard", {
    appointmentId: visit.id,
    filePath: file.filePath,
  });

  const now = new Date().toISOString();
  const updated = store.updateVisit(visit.id, {
    ...(!visit.firstSentAt ? { firstSentAt: now } : {}),
    messengerPdfCopiedAt: now,
    deliveryStatus: "sent_via_messenger",
  });
  store.addLog("messenger", "Result marked as sent after MAX PDF copy", { appointmentId: visit.id });
  store.addDeliveryEvent(visit.id, "messenger", "sent", { at: now, note: "PDF copied for MAX" });
  res.json({
    ok: true,
    visit: updated,
    filename: file.filename,
    filePath: file.filePath,
  });
});

app.patch("/api/visits/:id/weapon", (req, res) => {
  const visit = store.getVisit(req.params.id);
  if (!visit) {
    res.status(404).json({ error: "Visit not found" });
    return;
  }

  const patch = {};
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "weaponSentToLabAt")) {
    patch.weaponSentToLabAt = req.body.weaponSentToLabAt || "";
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "weaponGivenToPatientAt")) {
    patch.weaponGivenToPatientAt = req.body.weaponGivenToPatientAt || "";
  }
  patch.weaponUpdatedAt = new Date().toISOString();

  const updated = store.updateVisit(visit.id, patch);
  store.addLog("weapon", "Weapon visit dates updated", { appointmentId: visit.id });
  res.json(updated);
});

app.post("/api/visits/:id/email", async (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  const config = store.getConfig();
  if (!config.smtp?.host || !config.smtp?.from) {
    res.status(400).json({ error: "SMTP is not configured" });
    return;
  }

  const to = req.body.to || visit.patientEmail;
  if (!to) {
    res.status(400).json({ error: "Patient email is empty" });
    return;
  }

  const subject = req.body.subject || config.defaultEmailSubject;
  const body = req.body.body || config.defaultEmailBody;
  let file;
  try {
    file = await getResultPdf(visit);
  } catch (error) {
    res.status(502).json({ error: error.message });
    return;
  }

  const transporter = mailer.getTransport(config);

  let deliveryInfo;
  try {
    deliveryInfo = await transporter.sendMail({
      from: config.smtp.from,
      to,
      subject,
      text: body,
      attachments: [
        {
          filename: file.filename,
          content: file.buffer,
          contentType: "application/pdf",
        },
      ],
    });
  } catch (error) {
    store.addDeliveryEvent(visit.id, "email", "failed", {
      recipient: to,
      note: error.message,
    });
    store.addLog("error", "Email delivery failed", { appointmentId: visit.id, error: error.message });
    res.status(502).json({ error: `Не удалось отправить email: ${error.message}` });
    return;
  }

  const accepted = (deliveryInfo?.accepted || []).map(String);
  const rejected = (deliveryInfo?.rejected || []).map(String);
  if (!accepted.length || rejected.length) {
    const reason = rejected.length
      ? `Почтовый сервер отклонил адрес: ${rejected.join(", ")}`
      : "Почтовый сервер не подтвердил адрес получателя";
    store.addDeliveryEvent(visit.id, "email", "failed", {
      recipient: to,
      note: reason,
      accepted,
      rejected,
      response: deliveryInfo?.response || "",
    });
    store.addLog("error", "Email recipient was rejected", {
      appointmentId: visit.id,
      accepted,
      rejected,
      response: deliveryInfo?.response || "",
    });
    res.status(502).json({ error: reason });
    return;
  }

  const updated = store.updateVisit(visit.id, {
    ...(!visit.firstSentAt ? sentPatch() : {}),
    emailSentAt: new Date().toISOString(),
    patientEmail: to,
  });
  store.addLog("email", `Result sent to ${to}`, { appointmentId: visit.id });
  store.addDeliveryEvent(visit.id, "email", "sent", {
    recipient: to,
    at: updated.emailSentAt,
    accepted,
    messageId: deliveryInfo?.messageId || "",
    response: deliveryInfo?.response || "",
  });
  res.json({
    ...updated,
    emailDelivery: {
      status: "accepted",
      accepted,
      rejected,
      messageId: deliveryInfo?.messageId || "",
      response: deliveryInfo?.response || "",
    },
  });
});

app.post("/api/visits/:id/messenger-opened", (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  const updated = store.updateVisit(visit.id, {
    messengerFlowOpenedAt: new Date().toISOString(),
  });
  const config = store.getConfig();
  store.addLog("messenger", "Messenger send flow opened", { appointmentId: visit.id });
  store.addDeliveryEvent(visit.id, "messenger", "opened", { at: updated.messengerFlowOpenedAt });
  res.json({
    visit: updated,
    messengerUrl: config.messengerUrl,
    downloadUrl: `/api/visits/${encodeURIComponent(visit.id)}/result.pdf`,
    message: buildMessengerMessage(config, visit),
  });
});

app.post("/api/visits/:id/manual-sent", (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  const now = new Date().toISOString();
  const clinicPickupCompleted = Boolean(visit.clinicPickupAt);
  const note = req.body.note || (clinicPickupCompleted ? "Выдано пациенту в клинике" : "Marked as sent manually");
  const updated = store.updateVisit(visit.id, {
    ...(!visit.firstSentAt ? { firstSentAt: now } : {}),
    manualSentAt: now,
    manualSentNote: note,
    ...(clinicPickupCompleted ? { receivedInClinicAt: now, deliveryStatus: "received_in_clinic" } : {}),
  });
  store.addLog(
    clinicPickupCompleted ? "clinic-pickup" : "manual-sent",
    clinicPickupCompleted ? "Result collected by patient at the clinic" : "Result marked as sent manually",
    { appointmentId: visit.id },
  );
  store.addDeliveryEvent(
    visit.id,
    clinicPickupCompleted ? "clinic" : "manual",
    clinicPickupCompleted ? "received" : "sent",
    { at: now, note: updated.manualSentNote },
  );
  res.json(updated);
});

app.post("/api/visits/:id/clinic-pickup", (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;
  if (visit.isCanceled || visit.isWeapon) {
    res.status(409).json({ error: "Only regular lab visits can be marked for clinic pickup" });
    return;
  }

  const now = new Date().toISOString();
  const note = String(req.body?.note || "Заберёт сам в клинике").trim();
  const updated = store.updateVisit(visit.id, {
    clinicPickupAt: now,
    clinicPickupNote: note,
    deliveryStatus: "clinic_pickup_planned",
  });
  store.addLog("clinic-pickup", "Patient will collect the result at the clinic", {
    appointmentId: visit.id,
    patientName: visit.patientName,
  });
  store.addDeliveryEvent(visit.id, "clinic", "pickup_planned", { at: now, note });
  res.json(updated);
});

app.post("/api/visits/:id/skip-no-gemotest-request", (req, res) => {
  const visit = store.getVisit(req.params.id);
  if (!visit) {
    res.status(404).json({ error: "Visit not found" });
    return;
  }
  if (visit.isCanceled || visit.isWeapon) {
    res.status(409).json({ error: "Only regular lab visits can be skipped this way" });
    return;
  }

  const labRequestNumber = visit.labRequestNumber || visit.orderId || "";
  const skipAfterDays = Math.max(1, Number(store.getConfig().labAttentionDays || 3));
  const visitDate = parseVisitDate(visit.dateCreated || visit.timeStart || visit.updatedLocalAt);
  const oldEnough = visitDate && Date.now() - visitDate.getTime() >= skipAfterDays * 24 * 60 * 60 * 1000;
  const looksLikeNoGemotestRequest =
    !labRequestNumber &&
    visit.resultStatus === "needs_patient_key" &&
    String(visit.lastError || "").includes("patient_key");

  if (!looksLikeNoGemotestRequest || !oldEnough) {
    res.status(409).json({
      error: `Этот визит еще нельзя пропустить как "без заявки в Гемотест": заявка может быть оформлена позже. Порог: ${skipAfterDays} дн.`,
    });
    return;
  }

  const now = new Date().toISOString();
  const note = String(req.body?.note || "Без заявки в Гемотест").trim();
  const updated = store.updateVisit(visit.id, {
    ...(!visit.firstSentAt ? { firstSentAt: now } : {}),
    ready: true,
    resultStatus: "skipped_no_gemotest_request",
    resultReadyAt: visit.resultReadyAt || now,
    manualSentAt: visit.manualSentAt || now,
    manualSentNote: note,
    noGemotestRequestSkippedAt: now,
    noGemotestRequestSkipNote: note,
    deliveryStatus: "skipped_no_gemotest_request",
    lastError: null,
  });
  store.addLog("manual-sent", "Visit skipped without Gemotest request", {
    appointmentId: visit.id,
    patientName: visit.patientName,
    note,
  });
  store.addDeliveryEvent(visit.id, "manual", "skipped", { at: now, note });
  res.json(updated);
});

app.post("/api/visits/:id/printed", (req, res) => {
  const visit = requireReadyVisit(req, res);
  if (!visit) return;

  const now = new Date().toISOString();
  const updated = store.updateVisit(visit.id, {
    ...(!visit.firstSentAt ? { firstSentAt: now } : {}),
    printedAt: now,
    receivedInClinicAt: now,
    deliveryStatus: "received_in_clinic",
  });
  store.addLog("print", "Result PDF printed and marked as received in clinic", { appointmentId: visit.id });
  store.addDeliveryEvent(visit.id, "print", "received_in_clinic", { at: now });
  res.json({
    visit: updated,
    downloadUrl: `/api/visits/${encodeURIComponent(visit.id)}/result.pdf`,
  });
});

const monitor = createMonitor({
  store,
  getClient,
});

function localNetworkUrls(port, host = HOST) {
  const urls = [`http://127.0.0.1:${port}`];
  if (host !== "0.0.0.0" && host !== "::") return urls;
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return [...new Set(urls)];
}

let server = null;

function startMonitor() {
  if (!DISABLE_MONITOR) monitor.start();
}

function stopMonitor() {
  monitor.stop();
  mailer.close();
  store.flush();
}

if (require.main === module) {
  server = app.listen(PORT, HOST, () => {
    startMonitor();
    console.log(`SMART Лаборатория listening on ${HOST}:${PORT}`);
    console.log(`Open: ${localNetworkUrls(PORT, HOST).join(" | ")}`);
  });
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down safely`);
  monitor.stop();
  mailer.close();
  store.flush();
  if (!server) {
    store.close();
    return;
  }
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
    store.close();
  });
  server.closeIdleConnections?.();
}

if (require.main === module) {
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

module.exports = { app, startMonitor, stopMonitor, store };
