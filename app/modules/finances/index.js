let stylesLoaded = false;
let state = null;

function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/finances/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}

export async function mount(ctx) {
  loadStyles();
  state = { ctx, filters: { month: currentMonth(), source: "payments", limit: 100, ...filtersFromUrl() } };
  await refresh();
  return () => { state = null; };
}

async function refresh() {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(state.filters)) if (value !== undefined && value !== null && value !== "") query.set(key, value);
  state.data = await state.ctx.api(`/api/modules/finances/overview?${query}`);
  render();
}

function render() {
  const { ctx, data } = state;
  ctx.app.innerHTML = `<header class="page-header finances-header"><div><p class="eyebrow">Renovatio</p><h1>Финансы</h1><p>Платежи, счета, услуги счетов и связка с визитами через appointment_id.</p></div>
    <button id="syncFinances" type="button" ${ctx.can("finances.sync") ? "" : "disabled"}>Синхронизировать</button></header>
    <section class="finances-summary">
      <div><strong>${formatNumber(data.summary.payments.count)}</strong><span>платежей</span></div>
      <div><strong>${money(data.summary.payments.valueMinor)}</strong><span>сумма платежей</span></div>
      <div><strong>${formatNumber(data.summary.invoices.count)}</strong><span>счетов</span></div>
      <div><strong>${money(data.summary.invoices.valueMinor)}</strong><span>сумма счетов</span></div>
      <div><strong>${formatNumber(data.summary.services.count)}</strong><span>услуг счетов</span></div>
    </section>
    <section class="section compact"><header><h2>Фильтры</h2><span>${data.lastSync ? `загружено ${formatDateTime(data.lastSync.created_at)}` : "нет загрузок"}</span></header>${filtersForm()}</section>
    <section class="section finances-table-section"><header><h2>${sourceTitle(data.filters.source)}</h2><span>${data.rows.length} строк</span></header>${rowsTable()}</section>`;
  document.querySelector("#financeFilters").addEventListener("submit", applyFilters);
  document.querySelector("#resetFinanceFilters").addEventListener("click", async () => { state.filters = { month: state.filters.month || currentMonth(), source: "payments", limit: 100 }; await refresh(); });
  document.querySelector("#syncFinances").addEventListener("click", syncFinances);
}

function filtersForm() {
  const f = state.data.filters;
  return `<form id="financeFilters" class="finance-filters">
    <label>Месяц<input name="month" type="month" value="${escapeValue(f.month)}"></label>
    <label>Дата от<input name="dateFrom" type="date" value="${escapeValue(f.dateFrom)}"></label>
    <label>Дата до<input name="dateTo" type="date" value="${escapeValue(f.dateTo)}"></label>
    <label>Данные<select name="source">${option("payments", "Платежи", f.source)}${option("invoices", "Счета", f.source)}${option("services", "Услуги счетов", f.source)}</select></label>
    <label>Клиника<select name="clinicId"><option value="">Все</option>${facetOptions(state.data.facets.clinics, f.clinicId)}</select></label>
    <label>Пациент<input name="patient" value="${escapeValue(f.patient)}" placeholder="ФИО, ID, телефон"></label>
    <label>Счёт<input name="invoice" value="${escapeValue(f.invoice)}"></label>
    <label>ID визита<input name="appointmentId" value="${escapeValue(f.appointmentId)}"></label>
    <label>Автор<input name="authorId" value="${escapeValue(f.authorId)}"></label>
    <label>Статус счёта<select name="statusCode"><option value="">Все</option>${valueOptions(state.data.facets.statuses, f.statusCode)}</select></label>
    <label>Тип операции<select name="operationType"><option value="">Все</option>${valueOptions(state.data.facets.operationTypes, f.operationType)}</select></label>
    <label>Способ оплаты<select name="incomeType"><option value="">Все</option>${valueOptions(state.data.facets.incomeTypes, f.incomeType)}</select></label>
    <label>Поиск<input name="search" value="${escapeValue(f.search)}"></label>
    <label>Лимит<select name="limit">${[50, 100, 200, 500].map((limit) => option(limit, limit, f.limit)).join("")}</select></label>
    <div class="filter-actions"><button type="submit">Применить</button><button id="resetFinanceFilters" class="secondary" type="button">Сбросить</button></div>
  </form>`;
}

function rowsTable() {
  const rows = state.data.rows;
  if (!rows.length) return '<div class="empty-state">Данных пока нет. Запустите синхронизацию или измените фильтры.</div>';
  if (state.data.filters.source === "invoices") return invoicesTable(rows);
  if (state.data.filters.source === "services") return servicesTable(rows);
  return paymentsTable(rows);
}

function paymentsTable(rows) {
  return table(["Дата", "Платёж", "Пациент", "Клиника", "Автор", "JSON"], rows.map((row) => [
    `<strong>${escapeValue(row.operation_date_raw || row.operation_date)}</strong>`,
    `<strong>${money(row.value_minor)}</strong><small>${escapeValue(row.operation_type_name)} · ${escapeValue(row.income_type_name)} · счёт ${escapeValue(row.invoice_number || "—")}</small>`,
    `<strong>${escapeValue(row.patient_name || "—")}</strong><small>ID ${escapeValue(row.patient_id || "—")}</small>`,
    `<strong>${escapeValue(row.clinic_name || "—")}</strong><small>${escapeValue(row.clinic_inn || "")}</small>`,
    `<strong>${escapeValue(row.author_name || "—")}</strong><small>ID ${escapeValue(row.author_id || "—")}</small>`,
    rawDetails(row.raw)
  ]));
}

function invoicesTable(rows) {
  return table(["Счёт", "Визит", "Пациент", "Статус", "Оплата", "JSON"], rows.map((row) => [
    `<strong>${escapeValue(row.invoice_number)}</strong><small>${escapeValue(row.invoice_date)} · ${money(row.value_minor)}</small>`,
    `<strong>${escapeValue(row.appointment_id || "—")}</strong><small>${row.services_count} услуг</small>`,
    `<strong>${escapeValue(row.patient_name || "—")}</strong><small>ID ${escapeValue(row.patient_id || "—")}</small>`,
    `<strong>${escapeValue(row.status || "—")}</strong><small>код ${escapeValue(row.status_code ?? "—")}</small>`,
    `<strong>${escapeValue(row.payment_date_raw || "—")}</strong><small>${escapeValue(row.payment_type_name || row.payment_type || "—")}</small>`,
    rawDetails(row.raw)
  ]));
}

function servicesTable(rows) {
  return table(["Счёт", "Визит", "Услуга", "Сумма", "Исполнители", "JSON"], rows.map((row) => [
    `<strong>${escapeValue(row.invoice_number)}</strong>`,
    `<strong>${escapeValue(row.appointment_id || "—")}</strong>`,
    `<strong>ID ${escapeValue(row.service_id || "—")}</strong><small>врач ${escapeValue(row.doctor_id || "—")}</small>`,
    `<strong>${money(row.value_minor)}</strong><small>цена ${money(row.price_minor)}</small>`,
    `<strong>${escapeValue(row.recommendation_id || "—")}</strong><small>${escapeValue(row.provided_users_json || "[]")}</small>`,
    rawDetails(row.raw)
  ]));
}

function table(headers, rows) {
  return `<div class="table-wrap"><table class="finances-table"><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function rawDetails(raw) {
  return `<details><summary>Открыть</summary><pre>${escapeValue(JSON.stringify(raw, null, 2))}</pre></details>`;
}

async function applyFilters(event) {
  event.preventDefault();
  state.filters = Object.fromEntries(new FormData(event.currentTarget));
  await refresh();
}

async function syncFinances() {
  const payload = { month: state.filters.month || state.data.filters.month, dateFrom: state.filters.dateFrom || "", dateTo: state.filters.dateTo || "" };
  const result = await state.ctx.api("/api/modules/finances/sync", { method: "POST", body: JSON.stringify(payload) });
  state.ctx.notify(`Финансы загружены: платежи ${result.payments}, счета ${result.invoices}, услуги ${result.services}`);
  await refresh();
}

function facetOptions(items, selected) { return items.map((item) => option(item.id, `${item.label || item.id} (${item.count})`, selected)).join(""); }
function valueOptions(items, selected) { return items.map((item) => option(item.value ?? "", `${item.label || item.value || "—"} (${item.count})`, selected)).join(""); }
function option(value, label, selected) { return `<option value="${escapeValue(value)}" ${String(value) === String(selected) ? "selected" : ""}>${escapeValue(label)}</option>`; }
function sourceTitle(source) { return ({ payments: "Платежи", invoices: "Счета", services: "Услуги счетов" })[source] || "Финансы"; }
function currentMonth() { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`; }
function filtersFromUrl() {
  const params = new URLSearchParams(location.search);
  return Object.fromEntries([...params.entries()].filter(([, value]) => value !== ""));
}
function formatNumber(value) { return Number(value || 0).toLocaleString("ru-RU"); }
function money(value) { return `${Math.round(Number(value || 0) / 100).toLocaleString("ru-RU")} ₽`; }
function formatDateTime(value) { return value ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"; }
function escapeValue(value) { return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }
