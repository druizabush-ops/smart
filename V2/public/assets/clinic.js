const state = {
  code: "",
  accessToken: "",
  clinic: null,
  services: [],
  requests: [],
  filter: "all",
};

const APP_BASE_PATH = detectAppBasePath("clinic");
const QUICK_LOGINS_KEY = "spravki.clinicQuickLogins";

const statusLabels = {
  sent_to_clinic: "Новая",
  in_progress: "В работе",
  ready: "Готово",
  delivered: "Выдано",
  cancelled: "Отменена",
};

const loginPanel = document.querySelector("#loginPanel");
const clinicWorkspace = document.querySelector("#clinicWorkspace");
const clinicLoginForm = document.querySelector("#clinicLoginForm");
const quickLoginList = document.querySelector("#quickLoginList");
const clinicTitle = document.querySelector("#clinicTitle");
const clinicStatus = document.querySelector("#clinicStatus");
const requestList = document.querySelector("#requestList");
const refreshButton = document.querySelector("#refreshButton");
const logoutButton = document.querySelector("#logoutButton");
const documentViewer = document.querySelector("#documentViewer");
const documentViewerImage = document.querySelector("#documentViewerImage");
const documentViewerCaption = document.querySelector("#documentViewerCaption");
const documentViewerClose = document.querySelector("#documentViewerClose");

renderQuickLogins();

clinicLoginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(clinicLoginForm);
  const code = String(formData.get("code") ?? "").trim();
  if (!code) return;
  await loginClinic(code, Boolean(formData.get("remember")));
});

quickLoginList.addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-delete-quick-login]");
  if (deleteButton) {
    event.stopPropagation();
    removeQuickLogin(deleteButton.dataset.deleteQuickLogin);
    return;
  }

  const card = event.target.closest("[data-quick-login]");
  if (!card) return;
  const saved = loadQuickLogins().find((item) => item.id === card.dataset.quickLogin);
  if (!saved) {
    renderQuickLogins();
    return;
  }
  await loginClinic(saved.code, false);
});

async function loginClinic(code, remember) {
  try {
    const result = await apiPost("/api/clinic/login", { password: code });
    state.code = code;
    state.accessToken = result.accessToken ?? "";
    state.clinic = result.clinic;
    await loadWorkspace();
    loginPanel.hidden = true;
    clinicWorkspace.hidden = false;
    refreshButton.hidden = false;
    logoutButton.hidden = false;
    clinicLoginForm.reset();
    if (remember) {
      saveQuickLogin({ code, clinic: result.clinic });
    }
  } catch (error) {
    alert(error.message);
  }
}

refreshButton.addEventListener("click", loadWorkspace);

logoutButton.addEventListener("click", () => {
  state.code = "";
  state.accessToken = "";
  state.clinic = null;
  state.services = [];
  state.requests = [];
  clinicTitle.textContent = "Клиника";
  clinicStatus.textContent = "Введите код клиники";
  clinicStatus.classList.remove("online", "offline");
  loginPanel.hidden = false;
  clinicWorkspace.hidden = true;
  refreshButton.hidden = true;
  logoutButton.hidden = true;
  renderQuickLogins();
});

document.querySelectorAll(".filters button").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.status;
    document.querySelectorAll(".filters button").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    renderRequests();
  });
});

requestList.addEventListener("click", async (event) => {
  const previewButton = event.target.closest("[data-view-document]");
  if (previewButton) {
    openDocumentViewer(
      previewButton.dataset.viewDocument,
      previewButton.dataset.documentTitle ?? "Документ",
      previewButton.dataset.documentFile ?? "",
    );
    return;
  }

  const statusButton = event.target.closest("[data-next-status]");
  if (statusButton) {
    try {
      const updated = await apiPatch(`/api/clinic/requests/${encodeURIComponent(statusButton.dataset.requestId)}/status`, {
        status: statusButton.dataset.nextStatus,
        actorRole: "clinic",
      });
      state.requests = state.requests.map((request) => request.id === updated.id ? updated : request);
      renderRequests();
    } catch (error) {
      alert(error.message);
    }
    return;
  }

  const row = event.target.closest("[data-open-request]");
  if (row) {
    row.closest(".request-row-wrap")?.classList.toggle("open");
  }
});

documentViewerClose.addEventListener("click", closeDocumentViewer);

documentViewer.addEventListener("click", (event) => {
  if (event.target === documentViewer) {
    closeDocumentViewer();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !documentViewer.hidden) {
    closeDocumentViewer();
  }
});

async function loadWorkspace() {
  const data = await apiGet("/api/clinic/bootstrap");
  state.clinic = data.clinic;
  state.services = data.services ?? [];
  state.requests = data.requests ?? [];
  clinicTitle.textContent = state.clinic.name;
  clinicStatus.textContent = "Сервер доступен";
  clinicStatus.classList.add("online");
  clinicStatus.classList.remove("offline");
  renderRequests();
}

function renderRequests() {
  const visible = state.filter === "ready"
    ? state.requests.filter((request) => request.status === "ready")
    : state.requests.filter((request) => !["delivered", "cancelled"].includes(request.status));

  if (visible.length === 0) {
    requestList.innerHTML = `<div class="empty">Заявок пока нет</div>`;
    return;
  }

  requestList.innerHTML = groupRequestsByService(visible).map((group) => `
    <section class="request-service-group">
      <h3>${escapeHtml(group.serviceName)}</h3>
      ${renderRequestBlock("В работе", group.work)}
      ${renderRequestBlock("Готово", group.ready)}
    </section>
  `).join("");
}

function groupRequestsByService(requests) {
  const groups = new Map();
  for (const request of requests) {
    const service = state.services.find((item) => item.id === request.serviceId);
    const key = service?.id ?? "unknown";
    if (!groups.has(key)) {
      groups.set(key, { serviceName: service?.name ?? "Услуга не выбрана", work: [], ready: [] });
    }
    const group = groups.get(key);
    if (request.status === "ready") {
      group.ready.push(request);
    } else {
      group.work.push(request);
    }
  }
  return Array.from(groups.values());
}

function renderRequestBlock(title, requests) {
  if (requests.length === 0) return "";
  return `
    <div class="request-block">
      <div class="request-block-title">${escapeHtml(title)} · ${requests.length}</div>
      <div class="request-rows">${requests.map(renderRequestRow).join("")}</div>
    </div>
  `;
}

function renderRequestRow(request) {
  const service = state.services.find((item) => item.id === request.serviceId);
  return `
    <article class="request-row-wrap">
      <button type="button" class="request-row" data-open-request="${escapeHtml(request.id)}">
        <strong>${escapeHtml(request.number)}</strong>
        <span>${escapeHtml(request.patientName)}</span>
        <span>${escapeHtml(service?.name ?? "Услуга")}</span>
        <span class="request-alerts">${renderRequestAlertBadges(request)}</span>
        <span class="status">${statusLabels[request.status] ?? request.status}</span>
      </button>
      <div class="request-details">
        <div class="request-details-grid">
          <div>
            <h4>Заявка</h4>
            <p><strong>Пациент:</strong> ${escapeHtml(request.patientName)}</p>
            ${request.patientPhone ? `<p><strong>Телефон:</strong> ${escapeHtml(request.patientPhone)}</p>` : ""}
            <p><strong>Услуга:</strong> ${escapeHtml(service?.name ?? "Услуга не выбрана")}</p>
            <p><strong>Статус:</strong> ${statusLabels[request.status] ?? request.status}</p>
            ${renderRequestAlertLines(request)}
            ${renderRequestFields(request, service)}
            ${request.comment ? `<p><strong>Комментарий:</strong> ${escapeHtml(request.comment)}</p>` : ""}
            ${renderActions(request)}
          </div>
          <div>
            <h4>Документы</h4>
            ${renderRequestDocuments(request)}
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderRequestAlertBadges(request) {
  const badges = [];
  if (request.fields?.afterDeprivation === true) {
    badges.push(`<span class="alert-badge danger">После лишения</span>`);
  }
  if (request.fields?.glasses === true) {
    badges.push(`<span class="alert-badge warning">Очки</span>`);
  }
  return badges.join("");
}

function renderRequestAlertLines(request) {
  const lines = [];
  if (request.fields?.afterDeprivation === true) {
    lines.push(`<p class="alert-line danger"><strong>Важно:</strong> после лишения</p>`);
  }
  if (request.fields?.glasses === true) {
    lines.push(`<p class="alert-line warning"><strong>Важно:</strong> очки</p>`);
  }
  return lines.join("");
}

function renderRequestFields(request, service) {
  const lines = (service?.fields ?? [])
    .filter((field) => request.fields && request.fields[field.key] !== undefined && request.fields[field.key] !== "")
    .map((field) => {
      const value = request.fields[field.key] === true ? "да" : request.fields[field.key];
      const textValue = Array.isArray(value) ? value.join(", ") : value;
      return `<span>${escapeHtml(field.label)}: ${escapeHtml(textValue)}</span>`;
    });
  return lines.length > 0 ? `<div class="meta-list">${lines.join("")}</div>` : "";
}

function renderRequestDocuments(request) {
  const documents = request.documents ?? [];
  if (documents.length === 0) return `<p>Документы: нет</p>`;
  return `
    <div class="document-preview-list">
      ${documents.map((document) => `
        <figure class="document-preview">
          ${renderDocumentPreview(document)}
          <figcaption>${escapeHtml(document.label)}<br><small>${escapeHtml(document.fileName)}</small></figcaption>
        </figure>
      `).join("")}
    </div>
  `;
}

function renderDocumentPreview(document) {
  const source = document.id ? appPath(`/api/request-documents/${encodeURIComponent(document.id)}/content`) : "";
  if (source && String(document.mimeType ?? "").startsWith("image/")) {
    return `
      <button type="button" class="document-preview-button" data-view-document="${escapeHtml(source)}" data-document-title="${escapeHtml(document.label)}" data-document-file="${escapeHtml(document.fileName)}">
        <img src="${escapeHtml(source)}" alt="${escapeHtml(document.label)}" loading="lazy" />
      </button>
    `;
  }
  return `<div class="file-placeholder">Файл</div>`;
}

function renderActions(request) {
  if (request.status === "sent_to_clinic") {
    return `
      <div class="card-actions">
        <button type="button" data-request-id="${escapeHtml(request.id)}" data-next-status="in_progress">Принять в работу</button>
        <button type="button" data-request-id="${escapeHtml(request.id)}" data-next-status="ready">Готово</button>
      </div>
    `;
  }
  if (request.status === "in_progress") {
    return `
      <div class="card-actions">
        <button type="button" data-request-id="${escapeHtml(request.id)}" data-next-status="ready">Готово</button>
      </div>
    `;
  }
  return "";
}

function openDocumentViewer(source, title, fileName) {
  if (!source) return;
  documentViewerImage.src = source;
  documentViewerImage.alt = title;
  documentViewerCaption.textContent = fileName ? `${title} · ${fileName}` : title;
  documentViewer.hidden = false;
}

function closeDocumentViewer() {
  documentViewer.hidden = true;
  documentViewerImage.removeAttribute("src");
  documentViewerImage.alt = "";
  documentViewerCaption.textContent = "";
}

async function apiGet(path) {
  const response = await fetch(appPath(path), { headers: clinicHeaders() });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

async function apiPost(path, payload) {
  const response = await fetch(appPath(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...clinicHeaders() },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

async function apiPatch(path, payload) {
  const response = await fetch(appPath(path), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...clinicHeaders() },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

function clinicHeaders() {
  return {
    ...(state.code ? { "X-Clinic-Code": state.code } : {}),
    ...(state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {}),
  };
}

function detectAppBasePath(pageName) {
  const pathname = window.location.pathname.replace(/\/+$/, "");
  const suffix = `/${pageName}`;
  return pathname.endsWith(suffix) ? pathname.slice(0, -suffix.length) : "";
}

function appPath(path) {
  return `${APP_BASE_PATH}${path}`;
}

function loadQuickLogins() {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUICK_LOGINS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQuickLogin(input) {
  const quickLogins = loadQuickLogins().filter((item) => item.code !== input.code);
  quickLogins.unshift({
    id: crypto.randomUUID(),
    code: input.code,
    clinicName: input.clinic.name,
    savedAt: new Date().toISOString(),
  });
  localStorage.setItem(QUICK_LOGINS_KEY, JSON.stringify(quickLogins.slice(0, 6)));
  renderQuickLogins();
}

function removeQuickLogin(id) {
  localStorage.setItem(QUICK_LOGINS_KEY, JSON.stringify(loadQuickLogins().filter((item) => item.id !== id)));
  renderQuickLogins();
}

function renderQuickLogins() {
  const quickLogins = loadQuickLogins();
  if (quickLogins.length === 0) {
    quickLoginList.innerHTML = `<div class="empty">Сохраненных быстрых входов пока нет</div>`;
    return;
  }

  quickLoginList.innerHTML = quickLogins.map((item) => `
    <div class="quick-login-card">
      <button type="button" class="quick-login-open" data-quick-login="${escapeHtml(item.id)}">
        <strong>${escapeHtml(item.clinicName ?? "Клиника")}</strong>
        <span>Кабинет клиники</span>
      </button>
      <button type="button" class="quick-login-delete" data-delete-quick-login="${escapeHtml(item.id)}" title="Удалить быстрый вход">×</button>
    </div>
  `).join("");
}

async function responseError(response) {
  const body = await response.json().catch(() => ({}));
  return new Error(body.message ?? "Ошибка сервера");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
