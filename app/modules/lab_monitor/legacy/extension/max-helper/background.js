importScripts("settings.js", "network.js");

const LOCAL_ORIGIN_KEY = "rnovaLocalOrigin";
const DEFAULT_MONITOR_URL = "http://127.0.0.1:4280/lab-monitor-app/";
const AUTONOMOUS_BRIDGE_ALARM = "rnovaAutonomousBridge";
const AUTONOMOUS_BRIDGE_INTERVAL_MINUTES = 10;
let autonomousBridgeRunning = false;
const { fetchWithResilience } = globalThis.RNOVANetwork;

function isAllowedLocalOrigin(origin) {
  try {
    const url = new URL(String(origin || "").replace(/\/+$/, ""));
    return url.protocol === "http:" && url.port === "4280" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function normalizeLocalOrigin(origin, fallback = DEFAULT_MONITOR_URL) {
  const candidate = String(origin || fallback).replace(/\/+$/, "");
  if (!isAllowedLocalOrigin(candidate)) {
    throw new Error("Неверный локальный адрес SMART PO. Откройте http://IP-компьютера:4280/lab-monitor-app.");
  }
  return `${new URL(candidate).origin}/lab-monitor-app`;
}

async function rememberLocalOrigin(origin) {
  const normalized = normalizeLocalOrigin(origin);
  await setStorage({ [LOCAL_ORIGIN_KEY]: normalized });
  return normalized;
}

async function getRememberedLocalOrigin() {
  const data = await getStorage(LOCAL_ORIGIN_KEY);
  try {
    return normalizeLocalOrigin(data[LOCAL_ORIGIN_KEY] || DEFAULT_MONITOR_URL);
  } catch {
    return DEFAULT_MONITOR_URL.replace(/\/+$/, "");
  }
}

function localApiUrl(localOrigin, path) {
  const origin = normalizeLocalOrigin(localOrigin);
  return `${origin}${path}`;
}

function validateLocalRequestUrl(value, matcher) {
  const url = new URL(String(value || ""));
  if (!isAllowedLocalOrigin(url.origin) || !matcher.test(url.pathname)) {
    throw new Error("Расширение получило неверный локальный адрес SMART.");
  }
  return url.toString();
}

const READY_NOTIFICATION_KEY = "rnovaReadyNotification";
const SETTINGS_API = globalThis.RNOVAExtensionSettings;

function normalizeReadyNotification(value) {
  const keys = Array.isArray(value?.keys) ? value.keys.map(String).filter(Boolean) : [];
  const dismissedKeys = Array.isArray(value?.dismissedKeys) ? value.dismissedKeys.map(String).filter(Boolean) : [];
  return {
    source: String(value?.source || ""),
    count: Math.max(0, Number(value?.count || keys.length || 0)),
    keys,
    dismissedKeys,
    monitorUrl: String(value?.monitorUrl || DEFAULT_MONITOR_URL),
    updatedAt: String(value?.updatedAt || ""),
    dismissedAt: String(value?.dismissedAt || ""),
  };
}

function keptDismissedKeys(dismissedKeys, keys) {
  const available = new Set(keys);
  return dismissedKeys.filter((key) => available.has(key));
}

function getStorage(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function setStorage(values) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(values, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function getExtensionSettings() {
  const data = await getStorage(SETTINGS_API.key);
  return SETTINGS_API.normalize(data[SETTINGS_API.key]);
}

async function setExtensionSettings(value) {
  const settings = SETTINGS_API.normalize(value);
  await setStorage({ [SETTINGS_API.key]: settings });
  return settings;
}

function openExtensionOptions() {
  return new Promise((resolve, reject) => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage(() => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve({ opened: true });
      });
      return;
    }

    chrome.tabs.create({ url: chrome.runtime.getURL("options.html") }, (tab) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve({ opened: true, tabId: tab?.id || null });
    });
  });
}

async function setReadyNotification(data) {
  const previous = normalizeReadyNotification((await getStorage(READY_NOTIFICATION_KEY))[READY_NOTIFICATION_KEY]);
  const keys = Array.isArray(data?.keys) ? data.keys.map(String).filter(Boolean) : [];
  const dismissedKeys = keptDismissedKeys(previous.dismissedKeys, keys);
  const monitorUrl = isAllowedLocalOrigin(data?.monitorUrl)
    ? normalizeLocalOrigin(data.monitorUrl)
    : previous.monitorUrl || DEFAULT_MONITOR_URL;
  const next = normalizeReadyNotification({
    ...previous,
    source: data?.source || "rnova-app",
    count: Math.max(0, Number(data?.count ?? keys.length)),
    keys,
    monitorUrl,
    updatedAt: data?.updatedAt || new Date().toISOString(),
    dismissedKeys,
    dismissedAt: dismissedKeys.length ? previous.dismissedAt : "",
  });
  await setStorage({ [READY_NOTIFICATION_KEY]: next });
  return next;
}

async function addReadyNotificationFromBridge(visit, result, localOrigin) {
  if (result?.status !== "ready") return null;
  const key = [visit?.id, "ready", result?.resultDate || result?.messageId || ""].map((item) => String(item || "")).join("|");
  if (!key || key === "|ready|") return null;

  const previous = normalizeReadyNotification((await getStorage(READY_NOTIFICATION_KEY))[READY_NOTIFICATION_KEY]);
  const keys = [...new Set([...previous.keys, key])];
  const dismissedKeys = keptDismissedKeys(previous.dismissedKeys, keys);
  const monitorUrl = isAllowedLocalOrigin(localOrigin) ? normalizeLocalOrigin(localOrigin) : previous.monitorUrl || DEFAULT_MONITOR_URL;
  const next = normalizeReadyNotification({
    ...previous,
    source: "chrome-extension",
    count: keys.length,
    keys,
    dismissedKeys,
    dismissedAt: dismissedKeys.length ? previous.dismissedAt : "",
    monitorUrl,
    updatedAt: new Date().toISOString(),
  });
  await setStorage({ [READY_NOTIFICATION_KEY]: next });
  return next;
}

async function dismissReadyNotification() {
  const current = normalizeReadyNotification((await getStorage(READY_NOTIFICATION_KEY))[READY_NOTIFICATION_KEY]);
  const next = normalizeReadyNotification({
    ...current,
    dismissedKeys: current.keys,
    dismissedAt: new Date().toISOString(),
  });
  await setStorage({ [READY_NOTIFICATION_KEY]: next });
  return next;
}

function ignoreRuntimeError() {
  try {
    void chrome.runtime.lastError;
  } catch {}
}

async function openMonitorTab(monitorUrl) {
  const url = isAllowedLocalOrigin(monitorUrl) ? `${normalizeLocalOrigin(monitorUrl)}/` : DEFAULT_MONITOR_URL;

  const tabs = await new Promise((resolve) => {
    chrome.tabs.query({ url: ["http://*/*"] }, (items) => {
      resolve(items || []);
    });
  });
  const preferredOrigin = new URL(url).origin;
  const tab =
    tabs.find((item) => {
      try {
        const origin = new URL(item.url || "").origin;
        return origin === preferredOrigin;
      } catch {
        return false;
      }
    }) ||
    tabs.find((item) => {
      try {
        return isAllowedLocalOrigin(new URL(item.url || "").origin);
      } catch {
        return false;
      }
    });
  if (tab?.id) {
    if (tab.windowId !== undefined) {
      chrome.windows.update(tab.windowId, { focused: true }, ignoreRuntimeError);
    }
    chrome.tabs.update(tab.id, { active: true }, ignoreRuntimeError);
    return { opened: false, tabId: tab.id };
  }

  const created = await new Promise((resolve) => chrome.tabs.create({ url }, resolve));
  return { opened: true, tabId: created?.id || null };
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response);
    });
  });
}

async function runFullBridgeInMisTab(localOrigin) {
  const normalizedOrigin = await rememberLocalOrigin(localOrigin);
  const tabs = await new Promise((resolve) => {
    chrome.tabs.query({ url: ["https://app.rnova.org/appointments*"] }, (items) => resolve(items || []));
  });
  const tab = tabs[0];
  if (!tab?.id) {
    throw new Error("Откройте вкладку МИС https://app.rnova.org/appointments и войдите под админом.");
  }

  const response = await sendTabMessage(tab.id, { type: "RNOVA_RUN_FULL_BRIDGE", localOrigin: normalizedOrigin });
  if (!response?.ok) throw new Error(response?.error || "Вкладка МИС не запустила проверку.");
  return response;
}

function getChromeCookies(details) {
  return new Promise((resolve, reject) => {
    chrome.cookies.getAll(details, (items) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(items || []);
    });
  });
}

function getCookieStores() {
  return new Promise((resolve) => {
    chrome.cookies.getAllCookieStores((stores) => {
      resolve(stores || []);
    });
  });
}

function hasPermission(request) {
  return new Promise((resolve) => {
    chrome.permissions.contains(request, (result) => {
      resolve(Boolean(result));
    });
  });
}

function cookieKey(cookie) {
  return [cookie.storeId || "", cookie.domain || "", cookie.path || "", cookie.name || ""].join("|");
}

function isRnovaCookie(cookie) {
  const domain = String(cookie?.domain || "").replace(/^\./, "").toLowerCase();
  return domain === "rnova.org" || domain === "app.rnova.org" || domain.endsWith(".rnova.org");
}

function countCookieHeader(cookieHeader) {
  return String(cookieHeader || "")
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean).length;
}

async function collectRnovaCookies() {
  const queries = [
    { label: "appointments", details: { url: "https://app.rnova.org/appointments" } },
    {
      label: "appointments-partition",
      details: {
        url: "https://app.rnova.org/appointments",
        partitionKey: { topLevelSite: "https://app.rnova.org" },
      },
    },
    { label: "detail", details: { url: "https://app.rnova.org/appointments/api/default/filter/detail" } },
    {
      label: "detail-partition",
      details: {
        url: "https://app.rnova.org/appointments/api/default/filter/detail",
        partitionKey: { topLevelSite: "https://app.rnova.org" },
      },
    },
    { label: "site", details: { url: "https://app.rnova.org/site/login" } },
    { label: "root", details: { url: "https://app.rnova.org/" } },
    { label: "domain-app", details: { domain: "app.rnova.org" } },
    { label: "domain-root", details: { domain: "rnova.org" } },
  ];
  const merged = new Map();
  const counts = {};
  const stores = await getCookieStores();
  const storeIds = ["", ...stores.map((store) => store.id).filter(Boolean)];
  const permissions = {
    cookies: await hasPermission({ permissions: ["cookies"] }),
    appOrigin: await hasPermission({ origins: ["https://app.rnova.org/*"] }),
    rnovaWildcard: await hasPermission({ origins: ["https://*.rnova.org/*"] }),
  };

  for (const query of queries) {
    for (const storeId of storeIds) {
      const label = storeId ? `${query.label}:${storeId}` : query.label;
      try {
        const details = storeId ? { ...query.details, storeId } : query.details;
        const cookies = await getChromeCookies(details);
        counts[label] = cookies.length;
        for (const cookie of cookies) {
          merged.set(cookieKey(cookie), cookie);
        }
      } catch (error) {
        counts[label] = `error: ${error.message}`;
      }
    }
  }

  try {
    const allCookies = await getChromeCookies({});
    const rnovaCookies = allCookies.filter(isRnovaCookie);
    counts["all-filtered"] = rnovaCookies.length;
    for (const cookie of rnovaCookies) {
      merged.set(cookieKey(cookie), cookie);
    }
  } catch (error) {
    counts["all-filtered"] = `error: ${error.message}`;
  }

  return {
    cookies: [...merged.values()],
    counts,
    permissions,
    stores: stores.map((store) => ({ id: store.id, tabCount: store.tabIds?.length || 0 })),
  };
}

async function refreshMisSession(message) {
  await rememberLocalOrigin(message.localOrigin);
  const { cookies, counts, permissions, stores } = await collectRnovaCookies();
  const pageCookieHeader = String(message.pageCookieHeader || "").trim();
  const pageCookieCount = countCookieHeader(pageCookieHeader);

  if (!cookies.length && !pageCookieHeader) {
    const error = new Error("В Chrome нет Cookie для app.rnova.org. Откройте МИС и войдите под админом.");
    error.debug = { cookieCount: 0, pageCookieCount, queryCounts: counts, permissions, stores };
    throw error;
  }

  const apiUrl = localApiUrl(message.localOrigin, "/api/mis-session/from-browser");
  const body = cookies.length
    ? {
        source: "chrome-extension",
        cookies: cookies.map((cookie) => ({
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path: cookie.path,
          hostOnly: cookie.hostOnly,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate,
        })),
      }
    : {
        source: "chrome-extension-page-cookie",
        cookieHeader: pageCookieHeader,
      };

  const response = await fetchWithResilience(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, { timeoutMs: 20000 });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Локальное приложение вернуло HTTP ${response.status}`);
    error.debug = {
      cookieCount: cookies.length,
      pageCookieCount,
      queryCounts: counts,
      permissions,
      stores,
      apiUrl,
      status: response.status,
      payload,
    };
    throw error;
  }
  return {
    ...payload,
    debug: {
      cookieCount: cookies.length,
      pageCookieCount,
      queryCounts: counts,
      permissions,
      stores,
      apiUrl,
      status: response.status,
    },
  };
}

async function getMisDetailBridgeQueue(message) {
  await rememberLocalOrigin(message.localOrigin);
  const limit = Math.max(1, Math.min(200, Number(message.limit || 40)));
  const response = await fetchWithResilience(
    localApiUrl(message.localOrigin, `/api/mis-detail-bridge/pending?limit=${limit}`),
    {},
    { attempts: 2, timeoutMs: 10000 },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Локальное приложение вернуло HTTP ${response.status}`);
  }
  return payload;
}

async function saveMisDetailBridgeResult(message) {
  await rememberLocalOrigin(message.localOrigin);
  const response = await fetchWithResilience(localApiUrl(message.localOrigin, "/api/mis-detail-bridge/result"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      appointmentId: message.appointmentId,
      detail: message.detail || null,
      error: message.error || "",
      countAttempt: message.countAttempt !== false,
    }),
  }, { timeoutMs: 15000 });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Локальное приложение вернуло HTTP ${response.status}`);
  }
  return payload;
}

function buildMisDetailUrl(detailPathTemplate, appointmentId) {
  const fallback = "/appointments/api/default/detail?id={appointmentId}";
  const template = String(detailPathTemplate || fallback);
  const path = (template.includes("{appointmentId}") ? template : fallback).replaceAll(
    "{appointmentId}",
    encodeURIComponent(appointmentId),
  );
  if (!path.startsWith("/appointments/")) {
    throw new Error("SMART передал небезопасный detail URL");
  }
  return new URL(path, "https://app.rnova.org").href;
}

function describeMisPayload(response, payload, fallback) {
  const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
  return [
    `HTTP ${response.status}`,
    payload?.error !== undefined ? `error=${payload.error}` : "",
    data.code ? `code=${data.code}` : "",
    data.desc || data.message || payload?.message || fallback,
  ]
    .filter(Boolean)
    .join("; ");
}

function looksLikeLoginResponse(response, text) {
  const finalUrl = String(response.url || "");
  const body = String(text || "").slice(0, 300).toLowerCase();
  return /\/site\/(?:login|logout)/i.test(finalUrl) || body.includes("<html") || body.includes("<!doctype");
}

async function getCookieValue(url, name) {
  try {
    const cookie = await new Promise((resolve, reject) => {
      chrome.cookies.get({ url, name }, (item) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(item || null);
      });
    });
    return cookie?.value || "";
  } catch {
    return "";
  }
}

async function fetchMisDetailInBackground(appointmentId, detailPathTemplate) {
  const url = buildMisDetailUrl(detailPathTemplate, appointmentId);
  const csrfToken = await getCookieValue("https://app.rnova.org/", "YII_CSRF_TOKEN");
  const headers = {
    Accept: "application/json, text/javascript, */*; q=0.01",
    "X-Requested-With": "XMLHttpRequest",
  };
  if (csrfToken) headers["X-CSRF-Token"] = decodeURIComponent(csrfToken);

  const response = await fetchWithResilience(url, {
    method: "GET",
    credentials: "include",
    headers,
  }, { attempts: 2, timeoutMs: 15000 });
  const text = await response.text();

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    if (looksLikeLoginResponse(response, text)) {
      const error = new Error("МИС вернула страницу входа. Откройте МИС и обновите сессию в настройках SMART.");
      error.sessionError = true;
      throw error;
    }
    throw new Error(`МИС вернула не JSON: HTTP ${response.status || "unknown"}`);
  }

  if (!response.ok) {
    const error = new Error(describeMisPayload(response, payload, `HTTP ${response.status}`));
    error.sessionError = response.status === 401 || response.status === 403;
    throw error;
  }

  if (Number(payload.error) !== 0) {
    throw new Error(describeMisPayload(response, payload, "МИС вернула ошибку detail"));
  }

  const detail = payload.data?.appointment || payload.data || payload;
  if (!detail || typeof detail !== "object") {
    throw new Error("МИС вернула detail без appointment");
  }
  return detail;
}

async function checkAndSaveMisDetailBridgeItem(message) {
  const appointmentId = String(message.appointmentId || message.visit?.id || "").trim();
  if (!appointmentId) throw new Error("appointmentId is required");
  try {
    const detail = await fetchMisDetailInBackground(appointmentId, message.detailPathTemplate || "");
    const saved = await saveMisDetailBridgeResult({
      localOrigin: message.localOrigin,
      appointmentId,
      detail,
    });
    return { saved, found: Boolean(saved?.found) };
  } catch (error) {
    await saveMisDetailBridgeResult({
      localOrigin: message.localOrigin,
      appointmentId,
      error: error.message || String(error),
      countAttempt: error.sessionError !== true,
    }).catch(() => {});
    throw error;
  }
}

function asObjectList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : Object.values(value);
}

function unique(values) {
  return [...new Set(values.filter((value) => value !== undefined && value !== null && value !== ""))];
}

function stripHtml(value) {
  return String(value || "")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function buildLabWidgetUrl(config, patientId) {
  const base = String(config?.labWidgetBaseUrl || "https://labs.rnova.org/v0").replace(/\/+$/, "");
  const url = new URL(`${base}/list.json`);
  url.searchParams.set("client_id", config?.labWidgetClientId || "3");
  url.searchParams.set("clinic_id", config?.labWidgetClinicId || "438000341");
  url.searchParams.set("patient_id", patientId);
  url.searchParams.set("lab", config?.labWidgetAlias || "gemotest");
  url.searchParams.set("form_init", String(config?.labWidgetFormInit ?? 1));
  return url.toString();
}

function buildLabFileUrl(fileName, config) {
  if (!fileName) return "";
  if (/^https?:\/\//i.test(fileName)) return String(fileName);
  const base = String(config?.labFilesBaseUrl || "https://files.rnova.org").replace(/\/+$/, "");
  return `${base}/${String(fileName).replace(/^\/+/, "")}`;
}

function fillTemplate(template, values) {
  if (!template) return "";
  return String(template).replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(values[key] || ""));
}

function findLabWidgetRequest(response, visit) {
  const requests = asObjectList(response?.requestList);
  const labRequestNumber = String(visit.labRequestNumber || visit.orderId || "");
  if (labRequestNumber) {
    const exact = requests.find((request) => String(request.orderNumber || "") === labRequestNumber);
    if (exact) return exact;
  }
  return requests.find((request) => String(request.messageId || "") === String(visit.labMessageId || ""));
}

async function responseArrayBufferToBase64(response) {
  const arrayBuffer = await response.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  if (!String.fromCharCode(...bytes.subarray(0, 5)).startsWith("%PDF")) {
    throw new Error("PDF download: response is not a PDF");
  }

  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function downloadPdfFiles(urls) {
  const pdfFiles = [];
  for (const url of unique(urls)) {
    const response = await fetchWithResilience(url, {
      method: "GET",
      headers: { Accept: "application/pdf,*/*" },
    }, { attempts: 2, timeoutMs: 30000 });
    if (!response.ok) throw new Error(`PDF не загрузился: HTTP ${response.status}`);
    pdfFiles.push({
      base64: await responseArrayBufferToBase64(response),
      sourceUrl: url,
    });
  }
  return pdfFiles;
}

async function getLabResultBridgeQueue(message) {
  await rememberLocalOrigin(message.localOrigin);
  const limit = Math.max(1, Math.min(100, Number(message.limit || 20)));
  const response = await fetchWithResilience(
    localApiUrl(message.localOrigin, `/api/lab-result-bridge/pending?limit=${limit}`),
    {},
    { attempts: 2, timeoutMs: 10000 },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Локальное приложение вернуло HTTP ${response.status}`);
  }
  return payload;
}

async function fetchLabResultBridgeItem(message) {
  const visit = message.visit || {};
  const config = message.config || {};
  if (!visit.patientId || !(visit.labRequestNumber || visit.orderId)) {
    throw new Error("Нет patientId или номера лабораторной заявки");
  }

  const response = await fetchWithResilience(buildLabWidgetUrl(config, visit.patientId), {
    method: "GET",
    headers: { Accept: "application/json, text/javascript, */*; q=0.01" },
  }, { attempts: 2, timeoutMs: Number(config.labWidgetTimeoutMs || 20000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Lab widget HTTP ${response.status}`);
  if (payload.error) throw new Error(payload.message || "Lab widget returned an error");

  const widgetResponse = payload.response || {};
  const request = findLabWidgetRequest(widgetResponse, visit);
  if (!request) {
    return {
      status: "lab_request_not_found",
      orderNumber: visit.labRequestNumber || visit.orderId || "",
      widgetState: widgetResponse.state,
    };
  }

  const orderNumber = String(request.orderNumber || visit.labRequestNumber || visit.orderId || "");
  const dateList = request.dateList || {};
  const resultDate = stripHtml(dateList.result || dateList.lastAction);
  const pdfUrls = asObjectList(request.filenamePDFList).map((fileName) => buildLabFileUrl(fileName, config));
  const templatedUrl = fillTemplate(config.labResultPdfUrlTemplate, {
    appointmentId: visit.id,
    patientId: visit.patientId,
    orderNumber,
    labRequestNumber: orderNumber,
    messageId: request.messageId,
  });
  if (templatedUrl) pdfUrls.push(templatedUrl);

  const filteredPdfUrls = pdfUrls.filter(Boolean);
  const pdfFiles = filteredPdfUrls.length ? await downloadPdfFiles(filteredPdfUrls) : [];
  return {
    status: pdfFiles.length ? "ready" : resultDate ? "result_seen_no_pdf" : "pending",
    orderNumber,
    messageId: request.messageId,
    widgetState: widgetResponse.state,
    widgetStatus: request.status || null,
    dateList,
    resultDate,
    resultUrl: filteredPdfUrls[0] || "",
    pdfFiles,
  };
}

async function saveLabResultBridgeResult(message) {
  await rememberLocalOrigin(message.localOrigin);
  const response = await fetchWithResilience(localApiUrl(message.localOrigin, "/api/lab-result-bridge/result"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      appointmentId: message.appointmentId,
      result: message.result || null,
      error: message.error || "",
    }),
  }, { timeoutMs: 15000 });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Локальное приложение вернуло HTTP ${response.status}`);
  }
  return payload;
}

async function checkAndSaveLabResultBridgeItem(message) {
  try {
    const result = await fetchLabResultBridgeItem(message);
    const saved = await saveLabResultBridgeResult({
      localOrigin: message.localOrigin,
      appointmentId: message.visit?.id,
      result,
    });
    await addReadyNotificationFromBridge(message.visit || {}, result, message.localOrigin).catch(() => {});
    return {
      saved,
      result: {
        status: result.status,
        pdfFiles: result.pdfFiles?.length || 0,
      },
    };
  } catch (error) {
    await saveLabResultBridgeResult({
      localOrigin: message.localOrigin,
      appointmentId: message.visit?.id,
      error: error.message || String(error),
    }).catch(() => {});
    throw error;
  }
}

async function runAutonomousMisDetailBridge(localOrigin) {
  const queue = await getMisDetailBridgeQueue({ localOrigin, limit: 40 });
  const visits = Array.isArray(queue.visits) ? queue.visits : [];
  const requestDelayMs = Math.max(0, Math.min(3000, Number(queue.requestDelayMs || 250)));
  const summary = {
    totalPending: Number(queue.totalPending || visits.length),
    queued: visits.length,
    processed: 0,
    detailOk: 0,
    found: 0,
    empty: 0,
    errors: 0,
    firstError: "",
  };

  for (let index = 0; index < visits.length; index += 1) {
    try {
      const saved = await checkAndSaveMisDetailBridgeItem({
        localOrigin,
        appointmentId: visits[index].id,
        detailPathTemplate: queue.detailPathTemplate || "",
      });
      summary.detailOk += 1;
      if (saved.found) summary.found += 1;
      else summary.empty += 1;
    } catch (error) {
      summary.errors += 1;
      if (!summary.firstError) summary.firstError = error.message || String(error);
      if (error.sessionError) break;
    }
    summary.processed += 1;
    if (requestDelayMs && index < visits.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, requestDelayMs));
    }
  }

  return { summary };
}

async function runAutonomousLabResultBridge(localOrigin) {
  const queue = await getLabResultBridgeQueue({ localOrigin, limit: 20 });
  const visits = Array.isArray(queue.visits) ? queue.visits : [];
  const config = queue.config || {};
  const requestDelayMs = Math.max(0, Math.min(3000, Number(config.requestDelayMs || 250)));
  const summary = {
    totalPending: Number(queue.totalPending || visits.length),
    queued: visits.length,
    processed: 0,
    checked: 0,
    ready: 0,
    pending: 0,
    seenNoPdf: 0,
    notFound: 0,
    errors: 0,
    firstError: "",
  };

  for (let index = 0; index < visits.length; index += 1) {
    try {
      const response = await checkAndSaveLabResultBridgeItem({ localOrigin, visit: visits[index], config });
      const status = response?.result?.status || "";
      summary.checked += 1;
      if (status === "ready") summary.ready += 1;
      else if (status === "result_seen_no_pdf") summary.seenNoPdf += 1;
      else if (status === "lab_request_not_found") summary.notFound += 1;
      else summary.pending += 1;
    } catch (error) {
      summary.errors += 1;
      if (!summary.firstError) summary.firstError = error.message || String(error);
    }
    summary.processed += 1;
    if (requestDelayMs && index < visits.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, requestDelayMs));
    }
  }

  return { summary };
}

async function runAutonomousFullBridge(localOrigin) {
  if (autonomousBridgeRunning) return { skipped: true };
  autonomousBridgeRunning = true;
  const origin = localOrigin ? await rememberLocalOrigin(localOrigin) : await getRememberedLocalOrigin();
  try {
    const detail = await runAutonomousMisDetailBridge(origin);
    const lab = await runAutonomousLabResultBridge(origin);
    await setStorage({
      rnovaAutonomousBridgeStatus: {
        ok: true,
        updatedAt: new Date().toISOString(),
        detail: detail.summary,
        lab: lab.summary,
      },
    }).catch(() => {});
    return { detail, lab };
  } catch (error) {
    await setStorage({
      rnovaAutonomousBridgeStatus: {
        ok: false,
        updatedAt: new Date().toISOString(),
        error: error.message || String(error),
      },
    }).catch(() => {});
    throw error;
  } finally {
    autonomousBridgeRunning = false;
  }
}

function scheduleAutonomousBridge() {
  if (!chrome.alarms) return;
  chrome.alarms.create(AUTONOMOUS_BRIDGE_ALARM, {
    delayInMinutes: 1,
    periodInMinutes: AUTONOMOUS_BRIDGE_INTERVAL_MINUTES,
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return false;

  if (message.type === "RNOVA_REFRESH_MIS_SESSION") {
    refreshMisSession(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error), debug: error.debug || null }));

    return true;
  }

  if (message.type === "RNOVA_GET_EXTENSION_SETTINGS") {
    getExtensionSettings()
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_SET_EXTENSION_SETTINGS") {
    setExtensionSettings(message.settings || {})
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_OPEN_EXTENSION_OPTIONS") {
    openExtensionOptions()
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_GET_MIS_DETAIL_QUEUE") {
    getMisDetailBridgeQueue(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_SAVE_MIS_DETAIL_RESULT") {
    saveMisDetailBridgeResult(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_CHECK_AND_SAVE_MIS_DETAIL") {
    checkAndSaveMisDetailBridgeItem(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_GET_LAB_RESULT_QUEUE") {
    getLabResultBridgeQueue(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_FETCH_LAB_RESULT") {
    fetchLabResultBridgeItem(message)
      .then((payload) => sendResponse({ ok: true, result: payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_CHECK_AND_SAVE_LAB_RESULT") {
    checkAndSaveLabResultBridgeItem(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_SAVE_LAB_RESULT") {
    saveLabResultBridgeResult(message)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_READY_RESULTS_UPDATE") {
    if (message.data?.monitorUrl) rememberLocalOrigin(message.data.monitorUrl).catch(() => {});
    setReadyNotification(message.data || {})
      .then((payload) => sendResponse({ ok: true, notification: payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_GET_READY_NOTIFICATION") {
    getStorage(READY_NOTIFICATION_KEY)
      .then((data) => sendResponse({ ok: true, notification: normalizeReadyNotification(data[READY_NOTIFICATION_KEY]) }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_DISMISS_READY_NOTIFICATION") {
    dismissReadyNotification()
      .then((payload) => sendResponse({ ok: true, notification: payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_OPEN_MONITOR") {
    openMonitorTab(message.monitorUrl)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_RUN_FULL_REFRESH") {
    runAutonomousFullBridge(message.localOrigin)
      .then((payload) => sendResponse({ ok: true, ...payload }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));

    return true;
  }

  if (message.type === "RNOVA_SET_QUEUE") {
    chrome.storage.local.set(
      {
        maxQueue: {
          ...(message.data || {}),
          source: "rnova-app",
          activeUntil: Date.now() + 10 * 60 * 1000,
          updatedAt: new Date().toISOString(),
        },
      },
      () => {
        const error = chrome.runtime.lastError;
        sendResponse(error ? { ok: false, error: error.message } : { ok: true });
      },
    );

    return true;
  }

  if (message.type === "RNOVA_COPY_PDF_FILE") {
    let url;
    try {
      url = validateLocalRequestUrl(message.url, /^\/api\/visits\/[^/]+\/copy-result-file$/);
    } catch (error) {
      sendResponse({ ok: false, error: error.message || String(error) });
      return true;
    }

    fetchWithResilience(url, { method: "POST" }, { timeoutMs: 30000 })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
        sendResponse({ ok: true, ...payload });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error.message || String(error) });
      });

    return true;
  }

  if (message.type !== "RNOVA_FETCH_PDF") return false;

  let pdfUrl;
  try {
    pdfUrl = validateLocalRequestUrl(message.url, /^\/api\/visits\/[^/]+\/result\.pdf$/);
  } catch (error) {
    sendResponse({ ok: false, error: error.message || String(error) });
    return true;
  }

  fetchWithResilience(pdfUrl, {}, { attempts: 2, timeoutMs: 30000 })
    .then(async (response) => {
      if (!response.ok) throw new Error(`PDF не загрузился: HTTP ${response.status}`);

      const contentType = response.headers.get("content-type") || "application/pdf";
      const arrayBuffer = await response.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const chunkSize = 0x8000;
      let binary = "";

      for (let index = 0; index < bytes.length; index += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
      }

      sendResponse({ ok: true, contentType, base64: btoa(binary) });
    })
    .catch((error) => {
      sendResponse({ ok: false, error: error.message || String(error) });
    });

  return true;
});

chrome.runtime.onInstalled?.addListener(() => {
  scheduleAutonomousBridge();
});

chrome.runtime.onStartup?.addListener(() => {
  scheduleAutonomousBridge();
});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm?.name !== AUTONOMOUS_BRIDGE_ALARM) return;
  runAutonomousFullBridge().catch(() => {});
});

scheduleAutonomousBridge();
