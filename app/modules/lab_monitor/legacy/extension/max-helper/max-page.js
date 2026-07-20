const RNOVA_PANEL_ID = "rnova-max-panel";
const RNOVA_PANEL_ROOT_ID = "rnova-max-panel-root";
const RNOVA_PANEL_POSITION_KEY = "maxPanelPosition";
const AUTO_FILL_TIMEOUT_MS = 8000;
let topLayerTimer = null;
let topLayerObserver = null;

function normalizePayload(payload) {
  return {
    source: String(payload?.source || ""),
    launchId: String(payload?.launchId || ""),
    activeUntil: Number(payload?.activeUntil || 0),
    visitId: String(payload?.visitId || ""),
    phone: String(payload?.phone || ""),
    message: String(payload?.message || ""),
    localOrigin: String(payload?.localOrigin || ""),
    pdfUrl: String(payload?.pdfUrl || ""),
    patientName: String(payload?.patientName || ""),
    updatedAt: String(payload?.updatedAt || ""),
  };
}

async function getQueue() {
  const data = await chrome.storage.local.get("maxQueue");
  return normalizePayload(data.maxQueue);
}

function launchIdFromUrl() {
  const query = new URLSearchParams(window.location.search).get("rnovaLaunch");
  if (query) return query;
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
  return new URLSearchParams(hash).get("rnovaLaunch") || "";
}

function isQueueActive(queue) {
  return Boolean(
    queue.source === "rnova-app" &&
      queue.launchId &&
      queue.launchId === launchIdFromUrl() &&
      queue.activeUntil &&
      queue.activeUntil > Date.now(),
  );
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

function base64ToBlob(base64, contentType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new Blob([bytes], { type: contentType || "application/pdf" });
}

async function fetchPdfViaBackground(pdfUrl) {
  const response = await chrome.runtime.sendMessage({ type: "RNOVA_FETCH_PDF", url: pdfUrl });
  if (!response?.ok) throw new Error(response?.error || "PDF не загрузился через расширение");
  return base64ToBlob(response.base64, response.contentType || "application/pdf");
}

function visitIdFromPdfUrl(pdfUrl) {
  const match = String(pdfUrl || "").match(/\/api\/visits\/([^/]+)\/result\.pdf/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function copyPdfFileViaLocalApp(queue, options = {}) {
  const visitId = queue.visitId || visitIdFromPdfUrl(queue.pdfUrl);
  if (!visitId) throw new Error("Не удалось определить визит для копирования PDF как файла.");

  const base = queue.localOrigin || queue.pdfUrl || "http://127.0.0.1:4280/lab-monitor-app/";
  const url = new URL(`/lab-monitor-app/api/visits/${encodeURIComponent(visitId)}/copy-result-file${options.paste ? "?paste=true" : ""}`, base).href;
  const response = await chrome.runtime.sendMessage({ type: "RNOVA_COPY_PDF_FILE", url });
  if (!response?.ok) throw new Error(response?.error || "Локальное приложение не смогло положить PDF в буфер.");
  return response;
}

async function copyPdfFile(queue) {
  if (!queue.pdfUrl) {
    throw new Error("PDF для этого пациента пока не найден.");
  }
  const result = await copyPdfFileViaLocalApp(queue);
  return { ...result, method: "system-file" };
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clampPanelPosition(left, top, panel) {
  const margin = 8;
  const width = panel.offsetWidth || 360;
  const height = panel.offsetHeight || 220;
  return {
    left: Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - width - margin)),
    top: Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - height - margin)),
  };
}

function applyPanelPosition(panel, position) {
  if (!position || !Number.isFinite(Number(position.left)) || !Number.isFinite(Number(position.top))) return;
  const next = clampPanelPosition(Number(position.left), Number(position.top), panel);
  panel.dataset.positioned = "true";
  panel.style.setProperty("left", `${next.left}px`, "important");
  panel.style.setProperty("top", `${next.top}px`, "important");
  panel.style.setProperty("right", "auto", "important");
  panel.style.setProperty("bottom", "auto", "important");
}

function savePanelPosition(panel) {
  const rect = panel.getBoundingClientRect();
  chrome.storage.local.set({
    [RNOVA_PANEL_POSITION_KEY]: {
      left: Math.round(rect.left),
      top: Math.round(rect.top),
    },
  });
}

function restorePanelPosition(panel) {
  chrome.storage.local.get(RNOVA_PANEL_POSITION_KEY, (data) => {
    applyPanelPosition(panel, data?.[RNOVA_PANEL_POSITION_KEY]);
  });
}

function makePanelDraggable(panel) {
  const handle = panel.querySelector("[data-drag-handle]");
  if (!handle) return;

  let dragging = null;
  const onMove = (event) => {
    if (!dragging) return;
    event.preventDefault();
    applyPanelPosition(panel, {
      left: dragging.left + event.clientX - dragging.pointerX,
      top: dragging.top + event.clientY - dragging.pointerY,
    });
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = null;
    document.removeEventListener("pointermove", onMove, true);
    document.removeEventListener("pointerup", onUp, true);
    panel.classList.remove("dragging");
    savePanelPosition(panel);
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    dragging = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: rect.left,
      top: rect.top,
    };
    panel.classList.add("dragging");
    handle.setPointerCapture?.(event.pointerId);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onUp, true);
    event.preventDefault();
  });

  window.addEventListener("resize", () => {
    if (panel.isConnected && panel.dataset.positioned === "true") {
      const rect = panel.getBoundingClientRect();
      applyPanelPosition(panel, { left: rect.left, top: rect.top });
      savePanelPosition(panel);
    }
  });
}

function isVisible(element) {
  if (!element) return false;
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
}

function phoneForMaxSearch(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) return digits.slice(1);
  return digits;
}

function setNativeInputValue(input, value) {
  const descriptor = Object.getOwnPropertyDescriptor(input.constructor.prototype, "value");
  if (descriptor?.set) descriptor.set.call(input, value);
  else input.value = value;

  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findMaxPhoneInput() {
  const selectors = [
    'form#findContact input[autocomplete="tel"]',
    'input[autocomplete="tel"]',
    'input[inputmode="decimal"]',
    'input[type="tel"]',
    'input[type="text"][autofocus]',
  ];

  for (const selector of selectors) {
    const input = [...document.querySelectorAll(selector)].find(isVisible);
    if (input) return input;
  }

  return null;
}

function clickSearchLauncher() {
  const controls = [
    ...document.querySelectorAll(
      'button, a, [role="button"], [tabindex], [data-whatever="button"], [data-visualinput="keyboard"], [class*="actionsMenuItem"]',
    ),
  ].filter(isVisible);
  const patterns = [/найти/i, /поиск/i, /контакт/i, /новый чат/i, /search/i, /contact/i];
  const control = controls.find((element) => {
    const parent = element.closest('[class*="actionsMenuItem"], [data-whatever="button"], [role="button"], button, a');
    const text = [
      element.textContent,
      parent?.textContent,
      element.getAttribute("aria-label"),
      parent?.getAttribute("aria-label"),
      element.getAttribute("title"),
      parent?.getAttribute("title"),
      element.getAttribute("data-testid"),
      parent?.getAttribute("data-testid"),
      element.getAttribute("href"),
    ]
      .filter(Boolean)
      .join(" ");
    return patterns.some((pattern) => pattern.test(text));
  });

  if (control) {
    control.click();
    return true;
  }

  return false;
}

async function waitForMaxPhoneInput() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < AUTO_FILL_TIMEOUT_MS) {
    const input = findMaxPhoneInput();
    if (input) return input;
    await sleep(250);
  }
  return null;
}

async function openAndFillMaxSearch(queue) {
  const phone = phoneForMaxSearch(queue.phone);
  if (!phone) return false;

  let input = findMaxPhoneInput();
  if (!input) {
    clickSearchLauncher();
    input = await waitForMaxPhoneInput();
  }
  if (!input) return false;

  input.focus();
  setNativeInputValue(input, phone);
  input.setSelectionRange?.(input.value.length, input.value.length);
  return true;
}

function renderPanel(queue) {
  stopKeepPanelOnTop();
  document.getElementById(RNOVA_PANEL_ROOT_ID)?.remove();
  const pasteShortcut = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || "") ? "Cmd+V" : "Ctrl+V";

  const root = document.createElement("div");
  root.id = RNOVA_PANEL_ROOT_ID;
  root.setAttribute("data-rnova-extension-root", "true");

  const panel = document.createElement("section");
  panel.id = RNOVA_PANEL_ID;
  panel.className = "rnova-max-panel";
  panel.innerHTML = `
    <header>
      <strong>Renovatio MAX</strong>
      <button class="close" type="button" data-action="close" aria-label="Закрыть">x</button>
    </header>
    <div class="rnova-grid">
      <code>${queue.phone || "Телефон не указан"}</code>
      <button type="button" data-action="copy-phone" ${queue.phone ? "" : "disabled"}>Копировать телефон</button>
      <button type="button" data-action="copy-message" ${queue.message ? "" : "disabled"}>
        <span>Скопировать текст сообщения</span>
        <span class="action-check" data-message-check aria-hidden="true"></span>
      </button>
      <button class="primary" type="button" data-action="copy-pdf-file" ${queue.pdfUrl ? "" : "disabled"}>
        <span>Скопировать PDF</span>
        <span class="action-check" data-pdf-check aria-hidden="true"></span>
      </button>
      <div class="paste-hint" data-paste-hint>Вставьте PDF в поле сообщения через ${pasteShortcut}.</div>
      <div class="hint">Расширение запущено из Renovatio. Номер будет вставлен в поиск MAX автоматически.</div>
    </div>
    <div class="rnova-drag-handle" data-drag-handle title="Нажмите, удерживайте и перемещайте">
      <span>Нажмите, удерживайте и перемещайте</span>
    </div>
  `;

  panel.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;

    try {
      if (action === "close") {
        stopKeepPanelOnTop();
        root.remove();
      }
      if (action === "copy-phone" && queue.phone) await copyText(queue.phone);
      if (action === "copy-message") {
        await copyText(queue.message);
        panel.querySelector("[data-message-check]")?.classList.add("done");
      }
      if (action === "copy-pdf-file") {
        const originalText = button.textContent;
        button.textContent = "Копирую PDF...";
        button.disabled = true;
        await copyPdfFile(queue);
        panel.querySelector("[data-pdf-check]")?.classList.add("done");
        panel.querySelector("[data-paste-hint]")?.classList.add("visible");
        button.textContent = "PDF скопирован";
        const hint = panel.querySelector(".hint");
        if (hint) {
          hint.textContent = `PDF лежит в системном буфере как файл. Вставьте его вручную в поле сообщения MAX через ${pasteShortcut}.`;
        }
        window.setTimeout(() => {
          button.textContent = originalText;
          button.disabled = false;
        }, 1600);
      }
    } catch (error) {
      button.disabled = false;
      alert(error.message);
    }
  });

  root.appendChild(panel);
  document.documentElement.appendChild(root);
  restorePanelPosition(panel);
  makePanelDraggable(panel);
  keepPanelOnTop(root, panel);
}

function stopKeepPanelOnTop() {
  if (topLayerTimer) {
    window.clearInterval(topLayerTimer);
    topLayerTimer = null;
  }
  if (topLayerObserver) {
    topLayerObserver.disconnect();
    topLayerObserver = null;
  }
}

function promotePanelToTopLayer(panel) {
  if (typeof panel.showPopover !== "function") return;
  try {
    if (!panel.matches(":popover-open")) panel.showPopover();
  } catch {}
}

function keepPanelOnTop(root, panel) {
  stopKeepPanelOnTop();

  const promote = () => {
    if (!root.isConnected) {
      stopKeepPanelOnTop();
      return;
    }
    if (root.parentElement !== document.documentElement || document.documentElement.lastElementChild !== root) {
      document.documentElement.appendChild(root);
    }
    promotePanelToTopLayer(panel);
  };

  if (typeof panel.showPopover === "function") {
    panel.setAttribute("popover", "manual");
  }
  promote();

  topLayerObserver = new MutationObserver(promote);
  topLayerObserver.observe(document.documentElement, { childList: true });
  if (document.body) topLayerObserver.observe(document.body, { childList: true });
  topLayerTimer = window.setInterval(promote, 1000);
}

async function activateQueue(queue) {
  renderPanel(queue);
  const filled = await openAndFillMaxSearch(queue);
  const hint = document.querySelector(`#${RNOVA_PANEL_ID} .hint`);
  if (hint) {
    hint.textContent = filled
      ? "Номер вставлен в поиск MAX. PDF можно скопировать отдельной кнопкой."
      : "Не удалось найти поле поиска MAX автоматически. Откройте поиск контакта, номер можно скопировать кнопкой.";
  }
}

async function init() {
  const queue = await getQueue();
  if (isQueueActive(queue)) activateQueue(queue);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.maxQueue) return;
  const queue = normalizePayload(changes.maxQueue.newValue);
  if (isQueueActive(queue)) activateQueue(queue);
});

init();
