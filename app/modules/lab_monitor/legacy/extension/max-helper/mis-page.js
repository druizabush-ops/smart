(function () {
  const ROOT_ID = "rnova-mis-session-widget";
  const LOCAL_ORIGIN_KEY = "rnovaLocalOrigin";
  const DEFAULT_LOCAL_ORIGIN = "http://127.0.0.1:4280/lab-monitor-app";
  const BATCH_LIMIT = 40;
  const RESULT_BATCH_LIMIT = 20;
  const AUTO_START_DELAY_MS = 4000;
  const AUTO_INTERVAL_MS = 10 * 60 * 1000;
  const AUTO_FAILURE_COOLDOWN_MS = 30 * 60 * 1000;
  let autoTimer = null;
  let autoPausedUntil = 0;
  let bridgeRunning = false;
  let widgetRoot = null;
  let activeLocalOrigin = DEFAULT_LOCAL_ORIGIN;
  const SETTINGS_API = globalThis.RNOVAExtensionSettings;
  let extensionSettings = SETTINGS_API.normalize();

  function normalizeLocalOrigin(origin) {
    try {
      const url = new URL(String(origin || DEFAULT_LOCAL_ORIGIN).replace(/\/+$/, ""));
      const allowed = url.protocol === "http:" && url.port === "4280" && Boolean(url.hostname);
      return allowed ? `${url.origin}/lab-monitor-app` : DEFAULT_LOCAL_ORIGIN;
    } catch {
      return DEFAULT_LOCAL_ORIGIN;
    }
  }

  function removeExisting() {
    document.getElementById(ROOT_ID)?.remove();
  }

  function getStorage(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  async function loadExtensionSettings() {
    const data = await getStorage(SETTINGS_API.key);
    return SETTINGS_API.normalize(data[SETTINGS_API.key]);
  }

  async function loadLocalOrigin() {
    const data = await getStorage(LOCAL_ORIGIN_KEY);
    return normalizeLocalOrigin(data[LOCAL_ORIGIN_KEY]);
  }

  function setActiveLocalOrigin(origin) {
    activeLocalOrigin = normalizeLocalOrigin(origin);
    chrome.storage.local.set({ [LOCAL_ORIGIN_KEY]: activeLocalOrigin }, () => {
      try {
        void chrome.runtime.lastError;
      } catch {}
    });
    return activeLocalOrigin;
  }

  function updatePanelVisibility(root, state = root?.dataset?.state || "idle") {
    if (!root) return;
    const shouldShow =
      !extensionSettings.misPanelQuiet ||
      (extensionSettings.misPanelShowErrors && state === "error");
    root.dataset.hidden = shouldShow ? "false" : "true";
  }

  function applyExtensionSettings(root) {
    updatePanelVisibility(root);
  }

  function openExtensionSettings() {
    chrome.runtime.sendMessage({ type: "RNOVA_OPEN_EXTENSION_OPTIONS" }, () => {
      try {
        void chrome.runtime.lastError;
      } catch {}
    });
  }

  function setState(root, state, message, details = "") {
    const indicator = root.querySelector("[data-rnova-indicator]");
    const text = root.querySelector("[data-rnova-message]");
    const detailsNode = root.querySelector("[data-rnova-details]");
    const button = root.querySelector("[data-rnova-refresh]");

    root.dataset.state = state;
    indicator.textContent = state === "ok" ? "✓" : state === "error" ? "×" : state === "loading" ? "…" : "?";
    text.textContent = message;
    detailsNode.textContent = details;
    detailsNode.hidden = !details;
    button.disabled = state === "loading";
    updatePanelVisibility(root, state);
  }

  function setStatusLine(root, message) {
    const statusNode = root.querySelector("[data-rnova-auto-status]");
    if (!statusNode) return;
    statusNode.textContent = message || "";
    statusNode.hidden = !message;
  }

  function summaryText(summary) {
    return [
      `очередь: ${summary.queued}/${summary.totalPending}`,
      `обработано: ${summary.processed}`,
      `detail ok: ${summary.detailOk}`,
      `найдено: ${summary.found}`,
      `пусто: ${summary.empty}`,
      `ошибки: ${summary.errors}`,
      summary.firstError ? `первая ошибка: ${summary.firstError}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function labResultSummaryText(summary) {
    return [
      `очередь PDF: ${summary.queued}/${summary.totalPending}`,
      `проверено: ${summary.processed}`,
      `виджет ok: ${summary.checked}`,
      `готово PDF: ${summary.ready}`,
      `ожидает: ${summary.pending}`,
      `есть дата без PDF: ${summary.seenNoPdf}`,
      `заявка не найдена: ${summary.notFound}`,
      `ошибки PDF: ${summary.errors}`,
      summary.firstError ? `первая ошибка PDF: ${summary.firstError}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function combinedSummaryText(detailResult, labResult) {
    return [
      detailResult?.summary ? `Заявки МИС:\n${summaryText(detailResult.summary)}` : "",
      labResult?.summary ? `\nГемотест/PDF:\n${labResultSummaryText(labResult.summary)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function formatTime(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  }

  function delayText(ms) {
    const minutes = Math.max(1, Math.round(ms / 60000));
    if (minutes < 60) return `${minutes} мин`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
  }

  async function getBridgeQueue(localOrigin = activeLocalOrigin) {
    const response = await chrome.runtime.sendMessage({
      type: "RNOVA_GET_MIS_DETAIL_QUEUE",
      localOrigin,
      limit: BATCH_LIMIT,
    });
    if (!response?.ok) throw new Error(response?.error || "Не удалось получить очередь из SMART");
    return response;
  }

  async function getLabResultQueue(localOrigin = activeLocalOrigin) {
    const response = await chrome.runtime.sendMessage({
      type: "RNOVA_GET_LAB_RESULT_QUEUE",
      localOrigin,
      limit: RESULT_BATCH_LIMIT,
    });
    if (!response?.ok) throw new Error(response?.error || "Не удалось получить очередь PDF из SMART");
    return response;
  }

  function createMisError(message, sessionError = false) {
    const error = new Error(message);
    error.sessionError = sessionError;
    return error;
  }

  function cookieValue(name) {
    const needle = `${name}=`;
    return document.cookie
      .split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(needle))
      ?.slice(needle.length) || "";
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

  function buildDetailUrl(detailPathTemplate, appointmentId) {
    const fallback = "/appointments/api/default/detail?id={appointmentId}";
    const template = String(detailPathTemplate || fallback);
    const path = (template.includes("{appointmentId}") ? template : fallback).replaceAll(
      "{appointmentId}",
      encodeURIComponent(appointmentId),
    );
    if (!path.startsWith("/appointments/")) {
      throw createMisError("SMART передал небезопасный detail URL");
    }
    return path;
  }

  async function fetchMisDetail(appointmentId, detailPathTemplate) {
    const csrfToken = cookieValue("YII_CSRF_TOKEN");
    const headers = {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
    };
    if (csrfToken) headers["X-CSRF-Token"] = decodeURIComponent(csrfToken);

    const response = await fetch(buildDetailUrl(detailPathTemplate, appointmentId), {
      method: "GET",
      credentials: "include",
      headers,
    });
    const text = await response.text();

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      if (looksLikeLoginResponse(response, text)) {
        throw createMisError("МИС вернула страницу входа вместо JSON. Проверьте вход администратора в этой вкладке.", true);
      }
      throw createMisError(`МИС вернула не JSON: HTTP ${response.status || "unknown"}`);
    }

    if (!response.ok) {
      const desc = describeMisPayload(response, payload, `HTTP ${response.status}`);
      throw createMisError(String(desc), response.status === 401 || response.status === 403);
    }

    if (Number(payload.error) !== 0) {
      const desc = describeMisPayload(response, payload, "МИС вернула ошибку detail");
      throw createMisError(String(desc));
    }

    const detail = payload.data?.appointment || payload.data || payload;
    if (!detail || typeof detail !== "object") {
      throw createMisError("МИС вернула detail без appointment");
    }
    return detail;
  }

  async function saveBridgeResult(appointmentId, detail, error, localOrigin = activeLocalOrigin) {
    const response = await chrome.runtime.sendMessage({
      type: "RNOVA_SAVE_MIS_DETAIL_RESULT",
      localOrigin,
      appointmentId,
      detail: detail || null,
      error: error ? error.message || String(error) : "",
      countAttempt: error?.sessionError !== true,
    });
    if (!response?.ok) throw new Error(response?.error || "SMART не сохранил результат detail");
    return response;
  }

  async function fetchLabResult(visit, config, localOrigin = activeLocalOrigin) {
    const response = await chrome.runtime.sendMessage({
      type: "RNOVA_CHECK_AND_SAVE_LAB_RESULT",
      localOrigin,
      visit,
      config,
    });
    if (!response?.ok) throw new Error(response?.error || "Не удалось проверить результат Гемотест");
    return response.result || {};
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function runBridge(root, options = {}) {
    if (bridgeRunning) return null;
    bridgeRunning = true;
    const localOrigin = setActiveLocalOrigin(options.localOrigin || activeLocalOrigin);

    const summary = {
      totalPending: 0,
      queued: 0,
      processed: 0,
      detailOk: 0,
      found: 0,
      empty: 0,
      errors: 0,
      firstError: "",
    };
    const result = {
      summary,
      sessionError: false,
      queueEmpty: false,
    };

    setState(root, "loading", options.auto ? "Автопроверка: получаю очередь из SMART..." : "Получаю очередь из SMART...");
    setStatusLine(root, options.auto ? "Статус: автопроверка выполняется." : "Статус: ручная проверка выполняется.");
    try {
      const queue = await getBridgeQueue(localOrigin);
      const visits = Array.isArray(queue.visits) ? queue.visits : [];
      const requestDelayMs = Math.max(0, Math.min(3000, Number(queue.requestDelayMs || 250)));
      const detailPathTemplate = queue.detailPathTemplate || "";
      summary.totalPending = Number(queue.totalPending || visits.length);
      summary.queued = visits.length;

      if (!visits.length) {
        result.queueEmpty = true;
        setState(root, "ok", `Очередь пуста. Автопроверка активна${formatTime() ? `, ${formatTime()}` : ""}.`, summaryText(summary));
        setStatusLine(root, `Статус: последняя проверка ${formatTime()}, очередь пуста.`);
        return result;
      }

      for (let index = 0; index < visits.length; index += 1) {
        const visit = visits[index];
        setState(
          root,
          "loading",
          `${options.auto ? "Автопроверка" : "Запрашиваю detail"} ${index + 1}/${visits.length}...`,
          summaryText(summary),
        );

        try {
          const detail = await fetchMisDetail(visit.id, detailPathTemplate);
          summary.detailOk += 1;
          const saved = await saveBridgeResult(visit.id, detail, null, localOrigin);
          if (saved.found) summary.found += 1;
          else summary.empty += 1;
        } catch (error) {
          summary.errors += 1;
          if (!summary.firstError) summary.firstError = error.message || String(error);
          await saveBridgeResult(visit.id, null, error, localOrigin).catch((saveError) => {
            if (!summary.firstError) summary.firstError = saveError.message || String(saveError);
          });

          if (error.sessionError) {
            result.sessionError = true;
            summary.processed += 1;
            setState(root, "error", "МИС не отдала detail через текущую вкладку.", summaryText(summary));
            return result;
          }
        }

        summary.processed += 1;
        if (requestDelayMs && index < visits.length - 1) {
          await sleep(requestDelayMs);
        }
      }

      const message = summary.errors
        ? `Готово с ошибками: найдено ${summary.found}, ошибок ${summary.errors}.`
        : `Готово: найдено заявок ${summary.found}.`;
      setState(root, summary.errors ? "error" : "ok", message, summaryText(summary));
      setStatusLine(root, `Статус: последняя проверка ${formatTime()}, обработано ${summary.processed}.`);
      return result;
    } catch (error) {
      if (!summary.firstError) summary.firstError = error.message || String(error);
      setState(root, "error", error.message || String(error), summaryText(summary));
      setStatusLine(root, `Статус: ошибка проверки ${formatTime()}.`);
      return result;
    } finally {
      bridgeRunning = false;
    }
  }

  async function runLabResultBridge(root, options = {}) {
    if (bridgeRunning) return null;
    bridgeRunning = true;
    const localOrigin = setActiveLocalOrigin(options.localOrigin || activeLocalOrigin);

    const summary = {
      totalPending: 0,
      queued: 0,
      processed: 0,
      checked: 0,
      ready: 0,
      pending: 0,
      seenNoPdf: 0,
      notFound: 0,
      errors: 0,
      firstError: "",
    };
    const result = { summary };

    setState(root, "loading", options.auto ? "Автопроверка: проверяю Гемотест/PDF..." : "Проверяю Гемотест/PDF...");
    setStatusLine(root, options.auto ? "Статус: автопроверка PDF выполняется." : "Статус: ручная проверка PDF выполняется.");

    try {
      const queue = await getLabResultQueue(localOrigin);
      const visits = Array.isArray(queue.visits) ? queue.visits : [];
      const config = queue.config || {};
      const requestDelayMs = Math.max(0, Math.min(3000, Number(config.requestDelayMs || 250)));
      summary.totalPending = Number(queue.totalPending || visits.length);
      summary.queued = visits.length;

      if (!visits.length) {
        setState(root, "ok", "Очередь PDF пуста: нечего проверять.", labResultSummaryText(summary));
        setStatusLine(root, `Статус: PDF проверены ${formatTime()}, очередь пуста.`);
        return result;
      }

      for (let index = 0; index < visits.length; index += 1) {
        const visit = visits[index];
        setState(root, "loading", `Проверяю PDF ${index + 1}/${visits.length}...`, labResultSummaryText(summary));

        try {
          const labResult = await fetchLabResult(visit, config, localOrigin);
          summary.checked += 1;
          if (labResult.status === "ready") summary.ready += 1;
          else if (labResult.status === "result_seen_no_pdf") summary.seenNoPdf += 1;
          else if (labResult.status === "lab_request_not_found") summary.notFound += 1;
          else summary.pending += 1;
        } catch (error) {
          summary.errors += 1;
          if (!summary.firstError) summary.firstError = error.message || String(error);
        }

        summary.processed += 1;
        if (requestDelayMs && index < visits.length - 1) {
          await sleep(requestDelayMs);
        }
      }

      const message = summary.errors
        ? `PDF проверены с ошибками: готово ${summary.ready}, ошибок ${summary.errors}.`
        : `PDF проверены: готово ${summary.ready}.`;
      setState(root, summary.errors ? "error" : "ok", message, labResultSummaryText(summary));
      setStatusLine(root, `Статус: PDF проверены ${formatTime()}, обработано ${summary.processed}.`);
      return result;
    } catch (error) {
      summary.errors += 1;
      if (!summary.firstError) summary.firstError = error.message || String(error);
      setState(root, "error", error.message || String(error), labResultSummaryText(summary));
      setStatusLine(root, `Статус: ошибка PDF проверки ${formatTime()}.`);
      return result;
    } finally {
      bridgeRunning = false;
    }
  }

  async function runFullBridge(root, options = {}) {
    const localOrigin = setActiveLocalOrigin(options.localOrigin || activeLocalOrigin);
    options = { ...options, localOrigin };
    const detailResult = await runBridge(root, options);
    const labResult = await runLabResultBridge(root, options);
    const detailSummary = detailResult?.summary;
    const labSummary = labResult?.summary;
    const errors = Number(detailSummary?.errors || 0) + Number(labSummary?.errors || 0);
    const found = Number(detailSummary?.found || 0);
    const ready = Number(labSummary?.ready || 0);
    const message = errors
      ? `Автопроверка завершена с ошибками: заявок ${found}, PDF ${ready}, ошибок ${errors}.`
      : `Автопроверка завершена: заявок ${found}, PDF ${ready}.`;

    setState(root, errors ? "error" : "ok", message, combinedSummaryText(detailResult, labResult));
    setStatusLine(root, `Статус: последняя полная проверка ${formatTime()}.`);
    return { detail: detailResult, lab: labResult };
  }

  function scheduleAutoRun(root, delayMs = AUTO_INTERVAL_MS) {
    if (autoTimer) clearTimeout(autoTimer);
    const safeDelay = Math.max(1000, delayMs);
    const nextAt = new Date(Date.now() + safeDelay);
    setStatusLine(root, `Статус: следующая автопроверка ${formatTime(nextAt)} (${delayText(safeDelay)}).`);
    autoTimer = setTimeout(() => runAutoBridge(root), safeDelay);
  }

  async function runAutoBridge(root) {
    if (!document.documentElement.contains(root)) return;
    if (bridgeRunning) {
      scheduleAutoRun(root, 30 * 1000);
      return;
    }

    const now = Date.now();
    if (autoPausedUntil > now) {
      const retryAt = formatTime(new Date(autoPausedUntil));
      setState(root, "error", `Автопроверка на паузе до ${retryAt}.`, root.querySelector("[data-rnova-details]")?.textContent || "");
      setStatusLine(root, `Статус: пауза до ${retryAt}, затем попробую снова.`);
      scheduleAutoRun(root, autoPausedUntil - now);
      return;
    }

    const result = await runFullBridge(root, { auto: true });
    if (!result) {
      scheduleAutoRun(root, 30 * 1000);
      return;
    }

    const detailSummary = result.detail?.summary;
    const labSummary = result.lab?.summary;
    const detailAllFailed =
      detailSummary?.processed > 0 && detailSummary.detailOk === 0 && detailSummary.errors === detailSummary.processed;
    const labAllFailed = labSummary?.processed > 0 && labSummary.checked === 0 && labSummary.errors === labSummary.processed;

    if ((result.detail?.sessionError || labAllFailed || (detailAllFailed && !labSummary?.processed)) && (detailSummary?.errors || labSummary?.errors)) {
      autoPausedUntil = Date.now() + AUTO_FAILURE_COOLDOWN_MS;
      setState(
        root,
        "error",
        `Автопроверка остановлена до ${formatTime(new Date(autoPausedUntil))}.`,
        combinedSummaryText(result.detail, result.lab),
      );
      setStatusLine(root, `Статус: пауза после ошибок до ${formatTime(new Date(autoPausedUntil))}.`);
      scheduleAutoRun(root, AUTO_FAILURE_COOLDOWN_MS);
      return;
    }

    scheduleAutoRun(root, AUTO_INTERVAL_MS);
  }

  function render() {
    removeExisting();

    const root = document.createElement("section");
    widgetRoot = root;
    root.id = ROOT_ID;
    root.dataset.state = "idle";
    root.innerHTML = `
      <style>
        #${ROOT_ID} {
          position: fixed;
          left: 50%;
          top: 50%;
          transform: translate(-50%, -50%);
          z-index: 2147483647;
          width: min(420px, calc(100vw - 32px));
          box-sizing: border-box;
          padding: 12px;
          border: 1px solid rgba(20, 27, 37, 0.16);
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.96);
          box-shadow: 0 18px 50px rgba(15, 23, 42, 0.24);
          color: #172033;
          font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        #${ROOT_ID}[data-hidden="true"] {
          display: none;
        }
        #${ROOT_ID} header {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
        }
        #${ROOT_ID} strong {
          font-size: 13px;
          font-weight: 700;
        }
        #${ROOT_ID} [data-rnova-indicator] {
          display: inline-grid;
          place-items: center;
          width: 24px;
          height: 24px;
          border-radius: 50%;
          background: #e5e7eb;
          color: #374151;
          font-weight: 800;
          font-size: 15px;
          flex: 0 0 auto;
        }
        #${ROOT_ID}[data-state="ok"] [data-rnova-indicator] {
          background: #16a34a;
          color: white;
        }
        #${ROOT_ID}[data-state="error"] [data-rnova-indicator] {
          background: #dc2626;
          color: white;
        }
        #${ROOT_ID}[data-state="loading"] [data-rnova-indicator] {
          background: #2563eb;
          color: white;
        }
        #${ROOT_ID} [data-rnova-message] {
          min-height: 18px;
          margin: 0 0 10px;
          color: #4b5563;
          word-break: break-word;
        }
        #${ROOT_ID} [data-rnova-auto-status] {
          margin: -4px 0 10px;
          padding: 6px 8px;
          border-radius: 6px;
          background: #eef2ff;
          color: #334155;
          font-size: 11px;
          line-height: 1.3;
        }
        #${ROOT_ID} [data-rnova-details] {
          margin: -2px 0 10px;
          padding: 8px;
          border-radius: 6px;
          background: #f3f4f6;
          color: #4b5563;
          white-space: pre-wrap;
          font: 11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          max-height: 180px;
          overflow: auto;
        }
        #${ROOT_ID} button {
          width: 100%;
          border: 0;
          border-radius: 6px;
          padding: 9px 10px;
          background: #172033;
          color: white;
          font: inherit;
          font-weight: 700;
          cursor: pointer;
        }
        #${ROOT_ID} button:disabled {
          opacity: 0.62;
          cursor: default;
        }
        #${ROOT_ID} .rnova-close {
          margin-left: 0;
          width: 24px;
          height: 24px;
          padding: 0;
          border-radius: 50%;
          background: transparent;
          color: #6b7280;
          font-size: 16px;
        }
        #${ROOT_ID} .rnova-settings {
          margin-left: auto;
          width: 24px;
          height: 24px;
          padding: 0;
          border-radius: 50%;
          background: transparent;
          color: #6b7280;
          font-size: 16px;
        }
      </style>
      <header>
        <span data-rnova-indicator>?</span>
        <strong>SMART: заявки и PDF</strong>
        <button class="rnova-settings" type="button" title="Настройки расширения">⚙</button>
        <button class="rnova-close" type="button" title="Скрыть">×</button>
      </header>
      <p data-rnova-message>Автопроверка работает в фоне через расширение. Эту кнопку можно использовать для ручной проверки.</p>
      <div data-rnova-auto-status>Статус: фоновая проверка работает без привязки к этой странице.</div>
      <pre data-rnova-details hidden></pre>
      <button type="button" data-rnova-refresh>Проверить сейчас</button>
    `;

    root.querySelector("[data-rnova-refresh]").addEventListener("click", () => {
      autoPausedUntil = 0;
      runFullBridge(root, { auto: false });
    });
    root.querySelector(".rnova-settings").addEventListener("click", openExtensionSettings);
    root.querySelector(".rnova-close").addEventListener("click", () => {
      if (autoTimer) clearTimeout(autoTimer);
      widgetRoot = null;
      root.remove();
    });
    applyExtensionSettings(root);
    document.documentElement.append(root);
    return root;
  }

  function ensureWidgetRoot() {
    if (widgetRoot && document.documentElement.contains(widgetRoot)) return widgetRoot;
    return render();
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "RNOVA_RUN_FULL_BRIDGE") return false;
    const root = ensureWidgetRoot();
    autoPausedUntil = 0;
    runFullBridge(root, { auto: false, remote: true, localOrigin: message.localOrigin })
      .then((result) => {
        sendResponse({ ok: true, result });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error.message || String(error) });
      });
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[SETTINGS_API.key]) return;
    extensionSettings = SETTINGS_API.normalize(changes[SETTINGS_API.key].newValue);
    if (widgetRoot) applyExtensionSettings(widgetRoot);
  });

  async function boot() {
    extensionSettings = await loadExtensionSettings().catch(() => SETTINGS_API.normalize());
    activeLocalOrigin = await loadLocalOrigin().catch(() => DEFAULT_LOCAL_ORIGIN);
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
