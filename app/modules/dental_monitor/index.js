let state = null;
let stylesLoaded = false;

export async function mount(ctx) {
  loadStyles();
  state = {
    ctx, status: "", search: "", consultationDateFrom: "", consultationDateTo: "",
    view: new URLSearchParams(location.search).get("view") || "monitor"
  };
  await refresh();
  return () => { state = null; };
}

async function refresh() {
  if (!state) return;
  const query = new URLSearchParams();
  if (state.status) query.set("status", state.status);
  if (state.search) query.set("search", state.search);
  if (state.consultationDateFrom) query.set("consultationDateFrom", state.consultationDateFrom);
  if (state.consultationDateTo) query.set("consultationDateTo", state.consultationDateTo);
  state.data = await state.ctx.api(`/api/modules/dental-monitor/overview?${query}`);
  render();
}

function render() {
  const { ctx, data } = state;
  ctx.app.innerHTML = `<header class="page-header dental-header">
    <div><p class="eyebrow">Контроль ортопедических пациентов</p>
      <h1>Стоматологический монитор</h1>
      <p>${escapeValue(data.settings.doctorName)} · ID МИС ${escapeValue(data.settings.doctorExternalId)}</p>
    </div>
    ${ctx.can("dental_monitor.sync") ? '<button id="dentalSync" type="button">Обновить из МИС</button>' : ""}
  </header>
  <div class="settings-tabs dental-tabs">
    <button data-view="monitor" class="${state.view === "monitor" ? "active" : ""}">Пациенты</button>
    <button data-view="rules" class="${state.view === "rules" ? "active" : ""}">Правила этапов</button>
    ${ctx.can("dental_monitor.manage") ? `<button data-view="settings" class="${state.view === "settings" ? "active" : ""}">Настройки</button>` : ""}
  </div>
  <section id="dentalBody"></section>`;
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => {
    state.view = button.dataset.view;
    render();
  }));
  document.querySelector("#dentalSync")?.addEventListener("click", syncVisits);
  if (state.view === "monitor") renderMonitor();
  if (state.view === "rules") renderRules();
  if (state.view === "settings") renderSettings();
}

function renderMonitor() {
  const { data } = state;
  const body = document.querySelector("#dentalBody");
  body.innerHTML = `<section class="dental-summary">
    ${metric(data.summary.overdue, "Требуют внимания", "danger")}
    ${metric(data.summary.watch, "На контроле", "warning")}
    ${metric(data.summary.crowns, "Коронка установлена", "crown")}
    ${metric(data.summary.prostheses, "Протез установлен", "success")}
    ${metric(data.source.visits, "Визитов проанализировано", "")}
  </section>
  <section class="dental-toolbar">
    <label>Статус<select id="dentalStatus">
      <option value="">Активные пациенты</option>
      <option value="overdue" ${state.status === "overdue" ? "selected" : ""}>Требуют внимания</option>
      <option value="watch" ${state.status === "watch" ? "selected" : ""}>На контроле</option>
      <option value="completed" ${state.status === "completed" ? "selected" : ""}>Завершены</option>
      <option value="crown" ${state.status === "crown" ? "selected" : ""}>Коронка установлена</option>
      <option value="prosthesis" ${state.status === "prosthesis" ? "selected" : ""}>Протез установлен</option>
      <option value="all" ${state.status === "all" ? "selected" : ""}>Все, включая архив</option>
    </select></label>
    <label>Первая консультация с<input id="consultationDateFrom" type="date" value="${escapeValue(state.consultationDateFrom)}"></label>
    <label>Первая консультация по<input id="consultationDateTo" type="date" value="${escapeValue(state.consultationDateTo)}"></label>
    <label class="dental-search">Поиск<input id="dentalSearch" value="${escapeValue(state.search)}" placeholder="ФИО, телефон или № карты"></label>
  </section>
  <section class="dental-list">${data.patients.map(patientCard).join("") ||
    `<div class="section dental-empty"><h2>Пациенты не найдены</h2><p>Нажмите «Обновить из МИС» и выберите период с визитами врача.</p></div>`}</section>`;
  document.querySelector("#dentalStatus").addEventListener("change", async (event) => {
    state.status = event.target.value;
    await refresh();
  });
  document.querySelector("#dentalSearch").addEventListener("change", async (event) => {
    state.search = event.target.value.trim();
    await refresh();
  });
  document.querySelector("#consultationDateFrom").addEventListener("change", async (event) => {
    state.consultationDateFrom = event.target.value;
    await refresh();
  });
  document.querySelector("#consultationDateTo").addEventListener("change", async (event) => {
    state.consultationDateTo = event.target.value;
    await refresh();
  });
  document.querySelectorAll("[data-patient]").forEach((button) => button.addEventListener("click", () => {
    const patient = data.patients.find((item) => item.patientId === button.dataset.patient);
    openPatient(patient);
  }));
}

function patientCard(patient) {
  return `<article class="dental-card ${patient.state}">
    <div class="dental-patient">
      <span class="dental-state">${patient.state === "completed" ? escapeValue(patient.currentStageLabel) : stateLabel(patient.state)}</span>
      <h2>${escapeValue(patient.patientName)}</h2>
      <p>${escapeValue(patient.patientPhone || "Телефон не указан")} ${patient.patientNumber ? `· карта ${escapeValue(patient.patientNumber)}` : ""}</p>
      <small>Первая консультация: ${formatDate(patient.firstConsultationDate)}</small>
    </div>
    <div class="dental-progress">${progress(patient)}</div>
    <div class="dental-next">
      <small>Следующий шаг</small><strong>${escapeValue(patient.nextExpected)}</strong>
      <span>${patient.state === "completed" ? formatDate(patient.lastStageDate) :
        `до ${formatDate(patient.dueDate)} · ожидание ${patient.daysWaiting} дн.`}</span>
      ${patient.nextContactDate ? `<em>Связаться ${formatDate(patient.nextContactDate)}</em>` : ""}
    </div>
    <button class="secondary" type="button" data-patient="${escapeValue(patient.patientId)}">Открыть</button>
  </article>`;
}

function progress(patient) {
  const active = { consultation: 1, impression: 2, prosthesis: 3 }[patient.currentStage] || 0;
  const finalLabel = patient.currentStage === "crown" ? "Коронка" : patient.currentStage === "prosthesis" ? "Протез" : "Коронка / протез";
  const effectiveActive = patient.currentStage === "crown" ? 3 : active;
  return [["Консультация", 1], ["Слепок (если отражён)", 2], [finalLabel, 3]].map(([label, order]) =>
    `<span class="${effectiveActive >= order ? "done" : ""}"><i>${effectiveActive >= order ? "✓" : order}</i>${label}</span>`).join("");
}

function openPatient(patient) {
  const editable = state.ctx.can("dental_monitor.manage");
  document.body.insertAdjacentHTML("beforeend", `<div class="modal-backdrop dental-modal-backdrop">
    <form id="dentalPatientForm" class="modal-panel dental-modal">
      <header><div><p class="eyebrow">Пациент МИС ${escapeValue(patient.patientId)}</p>
        <h2>${escapeValue(patient.patientName)}</h2></div>
        <button class="icon-button" type="button" data-close>×</button></header>
      <div class="dental-timeline">${patient.events.map((event) => `<article>
        <i></i><div><strong>${escapeValue(event.stageLabel)}</strong>
        <span>${formatDate(event.date)} · ${escapeValue(event.serviceTitle)}</span>
        <small>Визит ${escapeValue(event.appointmentId)}${event.invoiceNumber ? ` · счёт ${escapeValue(event.invoiceNumber)}` : " · без номера счёта"}</small></div>
      </article>`).join("")}</div>
      <label>Дата следующего контакта<input name="nextContactDate" type="date" value="${escapeValue(patient.nextContactDate || "")}" ${editable ? "" : "disabled"}></label>
      <label>Заметка<textarea name="note" maxlength="2000" rows="4" ${editable ? "" : "disabled"}>${escapeValue(patient.note)}</textarea></label>
      <label class="check-row"><input name="archived" type="checkbox" ${patient.archived ? "checked" : ""} ${editable ? "" : "disabled"}> Убрать пациента из активного контроля</label>
      ${editable ? '<div class="form-actions"><button type="submit">Сохранить контроль</button></div>' : ""}
    </form></div>`);
  const modal = document.querySelector(".dental-modal-backdrop:last-child");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await state.ctx.api(`/api/modules/dental-monitor/patients/${encodeURIComponent(patient.patientId)}/followup`, {
      method: "PUT",
      body: JSON.stringify({
        nextContactDate: form.elements.nextContactDate.value,
        note: form.elements.note.value,
        archived: form.elements.archived.checked
      })
    });
    modal.remove();
    state.ctx.notify("Контроль пациента сохранён");
    await refresh();
  });
}

function renderRules() {
  const { data } = state;
  document.querySelector("#dentalBody").innerHTML = `<div class="dental-rule-grid">
    ${rule("1", "Консультация", "Начало маршрута", "Консультация стоматолога - ортопеда", data.source.consultationServiceIds)}
    ${rule("2", "Слепок, если отражён в МИС", `Ожидаем установку до ${data.settings.impressionWaitDays} дней`, "А-силикон, C-силикон или альгинатный материал", data.source.impressionServiceIds)}
    ${rule("3", "Полный или частичный протез", "Маршрут завершён", "Услуги съёмного протезирования", data.source.prosthesisServiceIds)}
    ${rule("3", "Коронка", "Маршрут завершён", "Цельнолитая, металлокерамическая или циркониевая коронка", data.source.crownServiceIds)}
  </div>
  <section class="section dental-api-note"><header><h2>Источник данных МИС</h2></header>
    <p><code>getAppointments v2</code> предоставляет ID пациента, врача, визита и статусы.
    Услуги берутся из состава визита/счёта; связь подтверждается полем <code>invoice_number</code>.
    Пациент объединяется по стабильному <code>patient_id</code>. Отсутствие слепка не исключает пациента:
    после консультации без установки он остаётся в очереди контроля и обзвона.</p>
  </section>`;
}

function renderSettings() {
  const settings = state.data.settings;
  document.querySelector("#dentalBody").innerHTML = `<section class="section compact dental-settings">
    <header><h2>Настройки прототипа</h2></header>
    <form id="dentalSettingsForm" class="stack-form">
      <label>ID врача Renovatio<input name="doctorExternalId" value="${escapeValue(settings.doctorExternalId)}" required></label>
      <label>ФИО врача<input name="doctorName" value="${escapeValue(settings.doctorName)}" required></label>
      <label>Допустимое ожидание после консультации, дней<input name="consultationWaitDays" type="number" min="1" max="365" value="${settings.consultationWaitDays}" required></label>
      <label>Допустимое ожидание после слепка, дней<input name="impressionWaitDays" type="number" min="1" max="365" value="${settings.impressionWaitDays}" required></label>
      <label>Период анализа, дней<input name="lookbackDays" type="number" min="30" max="1825" value="${settings.lookbackDays}" required></label>
      <button type="submit">Сохранить</button>
    </form>
  </section>`;
  document.querySelector("#dentalSettingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    await state.ctx.api("/api/modules/dental-monitor/settings", {
      method: "PUT", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))
    });
    state.ctx.notify("Настройки сохранены");
    await refresh();
  });
}

async function syncVisits() {
  const dateTo = new Date().toISOString().slice(0, 10);
  const dateFrom = shiftDate(dateTo, -state.data.settings.lookbackDays);
  const button = document.querySelector("#dentalSync");
  button.disabled = true;
  button.textContent = "Синхронизация…";
  try {
    const result = await state.ctx.api("/api/modules/dental-monitor/sync", {
      method: "POST", body: JSON.stringify({ dateFrom, dateTo })
    });
    state.ctx.notify(`МИС обновлена: ${result.count ?? 0} визитов, ${result.chunks?.length ?? 1} периодов`);
    await refresh();
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function rule(number, title, subtitle, service, ids) {
  return `<article class="section dental-rule"><i>${number}</i><div><h2>${title}</h2><p>${subtitle}</p>
    <strong>${service}</strong><small>ID услуг: ${ids.join(", ")}</small></div></article>`;
}
function metric(value, label, type) {
  return `<div class="${type}"><strong>${value}</strong><span>${label}</span></div>`;
}
function stateLabel(value) {
  return { overdue: "Требует внимания", watch: "На контроле", completed: "Завершён" }[value] || value;
}
function formatDate(value) {
  return value ? new Date(`${value}T00:00:00`).toLocaleDateString("ru-RU") : "—";
}
function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function escapeValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/dental_monitor/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}
