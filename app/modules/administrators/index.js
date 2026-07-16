let stylesLoaded = false;
let state = null;

function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/administrators/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}

export async function mount(ctx) {
  loadStyles();
  state = { ctx, month: monthFromUrl() };
  await refresh();
  return () => { state = null; };
}

async function refresh() {
  if (!state) return;
  state.data = await state.ctx.api(`/api/modules/administrators/overview?month=${encodeURIComponent(state.month)}`);
  render();
}

function render() {
  const { ctx, data } = state;
  ctx.app.innerHTML = `<header class="page-header admin-header"><div><p class="eyebrow">Операционный контур</p><h1>Администраторы</h1><p>График работы, показатели KPI, расчет зарплаты и подключение к МИС Renovatio.</p></div>
    <div class="admin-month"><button class="icon-button" data-month="-1" type="button" title="Предыдущий месяц" aria-label="Предыдущий месяц">‹</button><input id="adminMonth" type="month" value="${escapeValue(data.month)}"><button class="icon-button" data-month="1" type="button" title="Следующий месяц" aria-label="Следующий месяц">›</button></div></header>
    <section class="admin-summary">
      <div><strong>${money(data.payroll.totals.payroll)}</strong><span>Фонд зарплаты</span></div>
      <div><strong>${formatNumber(data.payroll.totals.conditionalShifts)}</strong><span>Условных смен</span></div>
      <div><strong>${formatNumber(data.payroll.totals.visitPlanPerShift)}</strong><span>Визитов на смену</span></div>
      <div><strong>${money(data.payroll.totals.labPlanPerShift)}</strong><span>Анализов на смену</span></div>
    </section>
    <div class="settings-tabs admin-tabs" role="tablist">
      <button class="active" data-tab="schedule">График</button>
      <button data-tab="payroll">Расчет ЗП</button>
      <button data-tab="staff">Администраторы</button>
      <button data-tab="mis">Интеграция МИС</button>
    </div>
    <section id="adminBody"></section>`;
  document.querySelector("#adminMonth").addEventListener("change", async (event) => { state.month = event.target.value; await refresh(); });
  document.querySelectorAll("[data-month]").forEach((button) => button.addEventListener("click", async () => {
    state.month = shiftMonth(state.month, Number(button.dataset.month));
    await refresh();
  }));
  document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => {
    document.querySelectorAll("[data-tab]").forEach((item) => item.classList.toggle("active", item === button));
    renderTab(button.dataset.tab);
  }));
  renderTab("schedule");
}

function renderTab(tab) {
  const body = document.querySelector("#adminBody");
  if (tab === "schedule") renderSchedule(body);
  if (tab === "payroll") renderPayroll(body);
  if (tab === "staff") renderStaff(body);
  if (tab === "mis") renderMis(body);
}

function renderSchedule(body) {
  const days = monthDays(state.data.month);
  const shiftsByDate = groupBy(state.data.schedule, "workDate");
  body.innerHTML = `<div class="admin-calendar">${days.map((day) => {
    const shifts = shiftsByDate.get(day.date) || [];
    return `<button class="calendar-day ${day.outside ? "outside" : ""}" data-date="${day.date}" type="button">
      <span>${day.label}</span><strong>${day.day}</strong><div>${shifts.map((shift) => `<em>${escapeValue(staffName(shift.staffId))} · ${shift.shiftType === "full" ? "П" : "К"}</em>`).join("") || "<small>Нет смен</small>"}</div>
    </button>`;
  }).join("")}</div>`;
  document.querySelectorAll("[data-date]").forEach((button) => button.addEventListener("click", () => openDayEditor(button.dataset.date)));
}

function renderPayroll(body) {
  const { data, ctx } = state;
  body.innerHTML = `<div class="admin-grid">
    <section class="section compact"><header><h2>Планы месяца</h2></header>
      <form id="payrollSettingsForm" class="stack-form">
        <label>Общий план оплаченных визитов<input name="clinicVisitPlan" type="number" min="1" step="1" value="${data.settings.clinicVisitPlan}"></label>
        <label>Общий план выручки по анализам<input name="clinicLabRevenuePlan" type="number" min="1" step="100" value="${data.settings.clinicLabRevenuePlan}"></label>
        <label>Полная смена, ₽<input name="fullShiftRate" type="number" min="1" step="1" value="${data.settings.fullShiftRate}"></label>
        <label>Короткая смена, ₽<input name="halfShiftRate" type="number" min="1" step="1" value="${data.settings.halfShiftRate}"></label>
        <button type="submit" ${ctx.can("administrators.payroll") ? "" : "disabled"}>Сохранить планы</button>
      </form></section>
    <section class="section"><header><h2>Расчет</h2><span>${data.payroll.rows.length}</span></header>
      <div class="table-wrap"><table class="admin-payroll-table"><thead><tr><th>Администратор</th><th>Смены</th><th>Переписка</th><th>Визиты</th><th>Анализы</th><th>Премия</th><th>Итого</th><th></th></tr></thead>
      <tbody>${data.payroll.rows.map((row) => `<tr><td><strong>${escapeValue(row.displayName)}</strong><small>${formatNumber(row.conditionalShifts)} усл. смен</small></td><td>${money(row.shiftPay)}<small>${row.fullShifts} полн. / ${row.halfShifts} кор.</small></td><td>${money(row.dialogAward)}<small>${formatPercent(row.dialogPercent)}</small></td><td>${money(row.visitAward)}<small>${formatNumber(row.paidVisits)} / ${formatNumber(row.personalVisitPlan)}</small></td><td>${money(row.labAward)}<small>${money(row.labRevenue)} / ${money(row.personalLabPlan)}</small></td><td>${money(row.bonusAward)}</td><td><strong>${money(row.total)}</strong></td><td><button class="icon-button" data-kpi="${row.staffId}" title="Редактировать KPI" aria-label="Редактировать KPI" type="button">✎</button></td></tr>`).join("")}</tbody></table></div>
    </section></div>`;
  document.querySelector("#payrollSettingsForm").addEventListener("submit", savePayrollSettings);
  document.querySelectorAll("[data-kpi]").forEach((button) => button.addEventListener("click", () => openKpiEditor(Number(button.dataset.kpi))));
}

function renderStaff(body) {
  body.innerHTML = `<section class="section"><header><h2>Пользователи с должностью Администратор</h2><span>логины 1, 2, 3 · пароль 1</span></header>
    <div class="staff-list">${state.data.staff.map((staff) => `<article><form data-staff-form="${staff.id}" class="staff-form">
      <div><strong>${escapeValue(staff.displayName)}</strong><small>Логин: ${escapeValue(staff.username)} · ${staff.isActive ? "активен" : "выключен"}</small></div>
      <input name="displayName" value="${escapeValue(staff.displayName)}" required>
      <input name="renovatioUserId" value="${escapeValue(staff.renovatioUserId)}" placeholder="ID в Renovatio">
      <label class="check-row"><input name="isActive" type="checkbox" ${staff.isActive ? "checked" : ""}> В графике</label>
      <button type="submit" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Сохранить</button>
    </form></article>`).join("")}</div></section>`;
  document.querySelectorAll("[data-staff-form]").forEach((form) => form.addEventListener("submit", saveStaff));
}

function renderMis(body) {
  const { mis } = state.data;
  body.innerHTML = `<div class="admin-grid">
    <section class="section compact"><header><h2>Renovatio API</h2><span>${mis?.hasApiKey ? "ключ сохранен" : "ключ не задан"}</span></header>
      <form id="misForm" class="stack-form">
        <label>Base URL<input name="baseUrl" value="${escapeValue(mis?.baseUrl || "https://app.rnova.org/api/public")}" required></label>
        <label>Версия API<input name="apiVersion" value="${escapeValue(mis?.apiVersion || "")}" placeholder="например v1"></label>
        <label>API key<input name="apiKey" value="" placeholder="${mis?.hasApiKey ? "оставьте пустым, чтобы не показывать ключ" : "вставьте ключ"}"></label>
        <div class="method-grid">
          ${methodInput("clinicsMethod", "Клиники", mis?.clinicsMethod || "getClinics")}
          ${methodInput("usersMethod", "Пользователи", mis?.usersMethod || "getUsers")}
          ${methodInput("appointmentsMethod", "Записи", mis?.appointmentsMethod || "getAppointments")}
          ${methodInput("paymentsMethod", "Платежи", mis?.paymentsMethod || "getPayments")}
          ${methodInput("invoicesMethod", "Счета", mis?.invoicesMethod || "getInvoices")}
          ${methodInput("servicesMethod", "Услуги", mis?.servicesMethod || "getServices")}
          ${methodInput("serviceCategoriesMethod", "Категории услуг", mis?.serviceCategoriesMethod || "getServiceCategories")}
        </div>
        <div class="form-actions"><button type="submit" ${state.ctx.can("administrators.integration") ? "" : "disabled"}>Сохранить интеграцию</button><button id="misTest" type="button" ${state.ctx.can("administrators.integration") ? "" : "disabled"}>Проверить параметры</button></div>
      </form></section>
    <section class="section"><header><h2>Что будет синхронизироваться</h2></header>
      <div class="mis-map"><div><strong>Пользователи</strong><span>сопоставление администраторов по ID Renovatio</span></div><div><strong>Записи и визиты</strong><span>оплаченные визиты за месяц, закрепленные за администратором</span></div><div><strong>Счета, платежи, услуги</strong><span>выручка категории «Анализы» без отмен и возвратов</span></div></div>
      <pre id="misResult"></pre></section></div>`;
  document.querySelector("#misForm").addEventListener("submit", saveMis);
  document.querySelector("#misTest").addEventListener("click", testMis);
}

function methodInput(name, label, value) {
  return `<label>${label}<input name="${name}" value="${escapeValue(value)}"></label>`;
}

async function savePayrollSettings(event) {
  event.preventDefault();
  await state.ctx.api("/api/modules/administrators/payroll/settings", { method: "PUT", body: JSON.stringify({ month: state.month, ...Object.fromEntries(new FormData(event.currentTarget)) }) });
  state.ctx.notify("Планы месяца сохранены");
  await refresh();
}

async function saveStaff(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  data.isActive = event.currentTarget.elements.isActive.checked;
  await state.ctx.api(`/api/modules/administrators/staff/${event.currentTarget.dataset.staffForm}`, { method: "PUT", body: JSON.stringify(data) });
  state.ctx.notify("Администратор обновлен");
  await refresh();
}

async function saveMis(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  if (!data.apiKey && state.data.mis?.hasApiKey) delete data.apiKey;
  await state.ctx.api("/api/modules/administrators/mis/settings", { method: "PUT", body: JSON.stringify({ ...state.data.mis, ...data }) });
  state.ctx.notify("Настройки МИС сохранены");
  await refresh();
}

async function testMis() {
  const result = await state.ctx.api("/api/modules/administrators/mis/test", { method: "POST", body: "{}" });
  document.querySelector("#misResult").textContent = JSON.stringify(result, null, 2);
}

function openDayEditor(date) {
  const existing = state.data.schedule.filter((shift) => shift.workDate === date);
  const html = `<div class="modal-backdrop"><form id="dayForm" class="modal-panel"><header><h2>${formatDate(date)}</h2><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header>
    <div id="shiftRows">${shiftRows(existing)}</div><button type="button" id="addShift">Добавить смену</button><div class="form-actions"><button type="submit" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Сохранить день</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.querySelector("#addShift").addEventListener("click", () => modal.querySelector("#shiftRows").insertAdjacentHTML("beforeend", shiftRow()));
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector("#dayForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const rows = [...modal.querySelectorAll(".shift-row")];
    const shifts = rows.map((row) => ({ staffId: row.querySelector("[name=staffId]").value, shiftType: row.querySelector("[name=shiftType]").value, note: row.querySelector("[name=note]").value }));
    await state.ctx.api("/api/modules/administrators/schedule/day", { method: "PUT", body: JSON.stringify({ date, shifts }) });
    modal.remove();
    state.ctx.notify("График дня сохранен");
    await refresh();
  });
}

function shiftRows(shifts) {
  return shifts.map(shiftRow).join("") || shiftRow();
}

function shiftRow(shift = {}) {
  return `<div class="shift-row"><select name="staffId">${state.data.staff.filter((staff) => staff.isActive).map((staff) => `<option value="${staff.id}" ${Number(shift.staffId) === staff.id ? "selected" : ""}>${escapeValue(staff.displayName)}</option>`).join("")}</select><select name="shiftType"><option value="full" ${shift.shiftType === "full" ? "selected" : ""}>Полная</option><option value="half" ${shift.shiftType === "half" ? "selected" : ""}>Короткая</option></select><input name="note" value="${escapeValue(shift.note || "")}" placeholder="Комментарий"><button class="icon-button danger" type="button" onclick="this.closest('.shift-row').remove()" aria-label="Удалить" title="Удалить">×</button></div>`;
}

function openKpiEditor(staffId) {
  const person = state.data.staff.find((item) => item.id === staffId);
  const input = state.data.inputs.find((item) => item.staffId === staffId) || { checkedDialogs: 10, correctDialogs: 0, paidVisits: 0, labRevenue: 0 };
  const html = `<div class="modal-backdrop"><form id="kpiForm" class="modal-panel"><header><h2>${escapeValue(person.displayName)}</h2><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header>
    <div class="kpi-grid"><label>Проверено диалогов<input name="checkedDialogs" type="number" min="1" max="100" value="${input.checkedDialogs}"></label><label>Зачтено диалогов<input name="correctDialogs" type="number" min="0" max="100" value="${input.correctDialogs}"></label><label>Оплаченные визиты<input name="paidVisits" type="number" min="0" step="1" value="${input.paidVisits}"></label><label>Выручка по анализам<input name="labRevenue" type="number" min="0" step="100" value="${input.labRevenue}"></label></div>
    <div class="flag-grid">${flagInput("criticalViolation", "Критическое нарушение", input.criticalViolation)}${flagInput("hasComplaints", "Жалобы", input.hasComplaints)}${flagInput("upsellViolation", "Навязывание", input.upsellViolation)}${flagInput("medicalAdviceViolation", "Медицинские рекомендации", input.medicalAdviceViolation)}${flagInput("dataError", "Ошибки в данных", input.dataError)}${flagInput("manipulationViolation", "Манипуляции", input.manipulationViolation)}</div>
    <label>Комментарий<textarea name="note" rows="3">${escapeValue(input.note || "")}</textarea></label><div class="form-actions"><button type="submit" ${state.ctx.can("administrators.payroll") ? "" : "disabled"}>Сохранить KPI</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector("#kpiForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    [...event.currentTarget.querySelectorAll("input[type=checkbox]")].forEach((input) => { payload[input.name] = input.checked; });
    await state.ctx.api("/api/modules/administrators/payroll/input", { method: "PUT", body: JSON.stringify({ month: state.month, staffId, ...payload }) });
    modal.remove();
    state.ctx.notify("KPI сохранены");
    await refresh();
  });
}

function flagInput(name, label, value) {
  return `<label class="check-row"><input name="${name}" type="checkbox" ${value ? "checked" : ""}> ${label}</label>`;
}

function monthFromUrl() {
  return new Date().toISOString().slice(0, 7);
}

function shiftMonth(month, delta) {
  const [year, index] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, index - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthDays(month) {
  const [year, monthIndex] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, monthIndex - 1, 1));
  const start = new Date(first);
  start.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    const iso = date.toISOString().slice(0, 10);
    return { date: iso, day: date.getUTCDate(), label: date.toLocaleDateString("ru-RU", { weekday: "short" }), outside: iso.slice(0, 7) !== month };
  });
}

function groupBy(items, key) {
  const map = new Map();
  for (const item of items) map.set(item[key], [...(map.get(item[key]) || []), item]);
  return map;
}

function staffName(id) {
  return state.data.staff.find((staff) => staff.id === Number(id))?.displayName || "Администратор";
}

function formatDate(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}

function money(value) {
  return `${Math.round(Number(value || 0)).toLocaleString("ru-RU")} ₽`;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
}

function formatPercent(value) {
  return `${formatNumber(value)}%`;
}

function escapeValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
