let stylesLoaded = false;
let state = null;
const PREFERENCES_KEY = "smart.visits.preferences.v1";

const FILTER_DEFINITIONS = [
  { key: "month", label: "Месяц", description: "Быстрый выбор расчетного месяца для списка и синхронизации." },
  { key: "dateFrom", label: "Дата от", description: "Начало произвольного периода визитов." },
  { key: "dateTo", label: "Дата до", description: "Конец произвольного периода визитов." },
  { key: "status", label: "Статус визита", description: "Предстоящие, завершенные или отмененные визиты." },
  { key: "paymentState", label: "Оплата", description: "Оплачен, есть долг, частичная оплата или нет счета." },
  { key: "clinicId", label: "Клиника", description: "Фильтр по филиалу приема." },
  { key: "doctorId", label: "Врач", description: "Фильтр по врачу приема." },
  { key: "authorId", label: "Автор", description: "Пользователь МИС, который создал или ведет визит." },
  { key: "originalAuthorId", label: "Первичный автор", description: "Первичный автор визита в МИС." },
  { key: "cancelUserId", label: "Отменил", description: "Пользователь МИС, отменивший визит." },
  { key: "patient", label: "Пациент", description: "Поиск по ФИО, ID или номеру карты пациента." },
  { key: "phone", label: "Телефон", description: "Поиск по телефону пациента." },
  { key: "room", label: "Кабинет", description: "Фильтр по кабинету приема." },
  { key: "channel", label: "Канал", description: "Канал записи визита." },
  { key: "source", label: "Источник", description: "Источник обращения или рекламный канал." },
  { key: "visitType", label: "Тип визита", description: "Тип приема из МИС." },
  { key: "isFirst", label: "Первичный", description: "Показывать первичные или повторные визиты." },
  { key: "isOutside", label: "Выезд", description: "Выездные визиты." },
  { key: "isTelemedicine", label: "Телемедицина", description: "Телемедицинские визиты." },
  { key: "isProf", label: "Профосмотр", description: "Визиты профосмотра." },
  { key: "amountMin", label: "Сумма от", description: "Минимальная сумма услуг по визиту." },
  { key: "amountMax", label: "Сумма до", description: "Максимальная сумма услуг по визиту." },
  { key: "invoice", label: "Счет", description: "Номер счета, связанного с визитом." },
  { key: "service", label: "Услуга", description: "Название или код услуги внутри визита." },
  { key: "search", label: "Поиск", description: "Общий поиск по визиту, пациенту, врачу, клинике и сырым данным." },
  { key: "limit", label: "Лимит", description: "Сколько карточек показать на странице." }
];

const CARD_FIELD_DEFINITIONS = [
  { key: "date", label: "Дата и время", description: "Дата, начало и окончание приема." },
  { key: "patient", label: "Пациент", description: "ФИО, ID и телефон пациента." },
  { key: "doctor", label: "Врач и клиника", description: "Врач, клиника и кабинет." },
  { key: "status", label: "Статус", description: "Статус визита и технический ID статуса." },
  { key: "author", label: "Автор", description: "Автор и первичный автор визита." },
  { key: "visitAmount", label: "Сумма визита", description: "Сумма услуг из карточки визита." },
  { key: "finance", label: "Финансы", description: "Начислено, оплачено, долг и номера счетов." },
  { key: "ids", label: "Идентификаторы", description: "ID визита, пациента, врача и клиники." },
  { key: "contacts", label: "Контакты", description: "Телефон, email, дата рождения и пол пациента." },
  { key: "sources", label: "Канал и источник", description: "Канал, источник, тип визита и UTM." },
  { key: "flags", label: "Признаки визита", description: "Первичный, выезд, телемедицина, профосмотр и очередь." },
  { key: "services", label: "Услуги визита", description: "Услуги из getAppointments." },
  { key: "financeDetails", label: "Счета и оплаты", description: "Детализация счетов и оплат по визиту." },
  { key: "technicalDates", label: "Технические даты", description: "Создание, обновление, завершение и отмена." },
  { key: "rawCurrent", label: "Сырой ответ getAppointments", description: "Полный ответ текущего метода МИС." },
  { key: "rawV2", label: "Сырой ответ getAppointments v2", description: "Полный ответ второго метода МИС." }
];

const DEFAULT_FILTER_KEYS = ["month", "dateFrom", "dateTo", "status", "paymentState", "clinicId", "doctorId", "authorId", "patient", "invoice", "search", "limit"];
const DEFAULT_COLLAPSED_FIELDS = ["date", "patient", "doctor", "status", "finance"];
const DEFAULT_EXPANDED_FIELDS = ["ids", "author", "contacts", "sources", "flags", "services", "financeDetails", "technicalDates"];

function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/visits/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}

export async function mount(ctx) {
  loadStyles();
  state = { ctx, filters: { month: currentMonth(), limit: 100 }, preferences: loadPreferences(), syncStatus: null };
  await refresh();
  return () => { state = null; };
}

async function refresh() {
  if (!state) return;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(state.filters)) {
    if (value !== undefined && value !== null && value !== "") query.set(key, value);
  }
  state.data = await state.ctx.api(`/api/modules/visits/overview?${query}`);
  render();
}

function render() {
  const { ctx, data } = state;
  ctx.app.innerHTML = `<header class="page-header visits-header"><div><p class="eyebrow">МИС Renovatio</p><h1>Визиты</h1><p>Единый журнал визитов: прием, пациент, счета, оплаты и технические данные МИС в одной карточке.</p></div>
    <div class="visits-actions"><button id="syncVisits" type="button" ${ctx.can("visits.sync") ? "" : "disabled"}>Синхронизировать визиты и финансы</button><button id="filterSettings" class="secondary" type="button">Настройка фильтров</button><button id="cardSettings" class="secondary" type="button">Настройка карточки визита</button></div></header>
    <section class="visits-summary">
      <div><strong>${formatNumber(data.summary.total.count)}</strong><span>визитов</span></div>
      <div><strong>${money(data.summary.total.sumValueMinor)}</strong><span>сумма услуг</span></div>
      <div><strong>${formatNumber(statusCount("completed"))}</strong><span>завершено</span></div>
      <div><strong>${formatNumber(statusCount("refused"))}</strong><span>отменено</span></div>
      <div><strong>${data.facets.lastSync ? formatDateTime(data.facets.lastSync.createdAt) : "нет"}</strong><span>последняя загрузка</span></div>
    </section>
    ${syncStatusPanel()}
    <section class="section compact visits-filter-section"><header><h2>Фильтры</h2><span>${data.visits.length} карточек</span></header>${configuredFiltersForm()}</section>
    <section class="section visits-table-section"><header><h2>Загруженные визиты</h2><span>лимит ${data.filters.limit}</span></header>${visitsCards()}</section>`;
  document.querySelector("#visitsFilters").addEventListener("submit", applyFilters);
  document.querySelector("#resetVisitsFilters").addEventListener("click", async () => { state.filters = { month: state.filters.month || currentMonth(), limit: 100 }; await refresh(); });
  document.querySelector("#syncVisits").addEventListener("click", syncVisits);
  document.querySelector("#filterSettings").addEventListener("click", openFilterSettings);
  document.querySelector("#cardSettings").addEventListener("click", openCardSettings);
  document.querySelectorAll(".finance-link").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    const target = new URL(link.href, location.href);
    state.ctx.navigate(`${target.pathname}${target.search}`);
  }));
}

function filtersForm() {
  const f = state.data.filters;
  return `<form id="visitsFilters" class="visits-filters">
    <label>Месяц<input name="month" type="month" value="${escapeValue(f.month)}"></label>
    <label>Дата от<input name="dateFrom" type="date" value="${escapeValue(f.dateFrom)}"></label>
    <label>Дата до<input name="dateTo" type="date" value="${escapeValue(f.dateTo)}"></label>
    <label>Статус<select name="status"><option value="">Все</option>${option("upcoming", "Предстоящие", f.status)}${option("completed", "Завершённые", f.status)}${option("refused", "Отменённые", f.status)}</select></label>
    <label>ID статуса<input name="statusId" value="${escapeValue(f.statusId)}" placeholder="1, 4, 5"></label>
    <label>Клиника<select name="clinicId"><option value="">Все</option>${facetOptions(state.data.facets.clinics, f.clinicId)}</select></label>
    <label>Врач<select name="doctorId"><option value="">Все</option>${facetOptions(state.data.facets.doctors, f.doctorId)}</select></label>
    <label>Автор<select name="authorId"><option value="">Все</option>${facetOptions(state.data.facets.authors, f.authorId)}</select></label>
    <label>Первичный автор<input name="originalAuthorId" value="${escapeValue(f.originalAuthorId)}" placeholder="ID"></label>
    <label>Отменил<input name="cancelUserId" value="${escapeValue(f.cancelUserId)}" placeholder="ID"></label>
    <label>Пациент<input name="patient" value="${escapeValue(f.patient)}" placeholder="ФИО, ID, карта"></label>
    <label>Телефон<input name="phone" value="${escapeValue(f.phone)}"></label>
    <label>Кабинет<select name="room"><option value="">Все</option>${valueOptions(state.data.facets.rooms, f.room)}</select></label>
    <label>Канал<select name="channel"><option value="">Все</option>${valueOptions(state.data.facets.channels, f.channel)}</select></label>
    <label>Источник<select name="source"><option value="">Все</option>${valueOptions(state.data.facets.sources, f.source)}</select></label>
    <label>Тип визита<select name="visitType"><option value="">Все</option>${valueOptions(state.data.facets.visitTypes, f.visitType)}</select></label>
    <label>Первичный<select name="isFirst">${boolOptions(f.isFirst)}</select></label>
    <label>Выезд<select name="isOutside">${boolOptions(f.isOutside)}</select></label>
    <label>Телемедицина<select name="isTelemedicine">${boolOptions(f.isTelemedicine)}</select></label>
    <label>Профосмотр<select name="isProf">${boolOptions(f.isProf)}</select></label>
    <label>Сумма от<input name="amountMin" type="number" min="0" step="1" value="${f.amountMin === null ? "" : f.amountMin / 100}"></label>
    <label>Сумма до<input name="amountMax" type="number" min="0" step="1" value="${f.amountMax === null ? "" : f.amountMax / 100}"></label>
    <label>Счёт<input name="invoice" value="${escapeValue(f.invoice)}" placeholder="invoice_number"></label>
    <label>Услуга<input name="service" value="${escapeValue(f.service)}" placeholder="название, код"></label>
    <label>Поиск<input name="search" value="${escapeValue(f.search)}" placeholder="любой текст"></label>
    <label>Лимит<select name="limit">${[50, 100, 200, 500].map((limit) => option(limit, limit, f.limit)).join("")}</select></label>
    <div class="filter-actions"><button type="submit">Применить</button><button id="resetVisitsFilters" class="secondary" type="button">Сбросить</button></div>
  </form>`;
}

function visitsTable() {
  if (!state.data.visits.length) return '<div class="empty-state">Визиты не найдены. Синхронизируйте месяц или измените фильтры.</div>';
  return `<div class="table-wrap"><table class="visits-table"><thead><tr><th>Дата</th><th>Пациент</th><th>Приём</th><th>Статус</th><th>Автор</th><th>Финансы</th><th>Детали</th></tr></thead>
    <tbody>${state.data.visits.map((visit) => `<tr>
      <td><strong>${escapeValue(visit.timeStartRaw || visit.visitDate)}</strong><small>${escapeValue(visit.timeEndRaw)}</small></td>
      <td><strong>${escapeValue(visit.patientName || "Без ФИО")}</strong><small>ID ${escapeValue(visit.patientId || "—")} · ${escapeValue(visit.patientPhone || "телефон не указан")}</small></td>
      <td><strong>${escapeValue(visit.doctorName || "Врач не указан")}</strong><small>${escapeValue(visit.clinicName || "Клиника не указана")} · ${escapeValue(visit.room || "кабинет не указан")}</small></td>
      <td><span class="status-pill ${escapeValue(visit.status)}">${statusLabel(visit.status)}</span><small>ID ${escapeValue(visit.statusId ?? "—")} ${visit.notHandled ? "· не обработан" : ""}</small></td>
      <td><strong>${escapeValue(visit.authorName || "—")}</strong><small>author ${escapeValue(visit.authorId || "—")} · original ${escapeValue(visit.originalAuthorId || "—")}</small></td>
      <td>${financeCell(visit)}</td>
      <td><details><summary>Открыть</summary><div class="visit-details">${detailGrid(visit)}<h3>getAppointments</h3><pre>${escapeValue(JSON.stringify(visit.raw, null, 2))}</pre><h3>getAppointments v2</h3><pre>${escapeValue(JSON.stringify(visit.rawV2, null, 2))}</pre></div></details></td>
    </tr>`).join("")}</tbody></table></div>`;
}

function configuredFiltersForm() {
  const f = state.data.filters;
  const visible = selectedDefinitions(FILTER_DEFINITIONS, state.preferences.filterKeys);
  return `<form id="visitsFilters" class="visits-filters">
    ${visible.map((definition) => renderFilterControl(definition, f)).join("")}
    <div class="filter-actions"><button type="submit">Применить</button><button id="resetVisitsFilters" class="secondary" type="button">Сбросить</button></div>
  </form>`;
}

function renderFilterControl(definition, f) {
  const key = definition.key;
  if (key === "month") return `<label>${escapeValue(definition.label)}<input name="month" type="month" value="${escapeValue(f.month)}"></label>`;
  if (key === "dateFrom") return `<label>${escapeValue(definition.label)}<input name="dateFrom" type="date" value="${escapeValue(f.dateFrom)}"></label>`;
  if (key === "dateTo") return `<label>${escapeValue(definition.label)}<input name="dateTo" type="date" value="${escapeValue(f.dateTo)}"></label>`;
  if (key === "status") return `<label>${escapeValue(definition.label)}<select name="status"><option value="">Все</option>${option("upcoming", "Предстоящие", f.status)}${option("completed", "Завершенные", f.status)}${option("refused", "Отмененные", f.status)}</select></label>`;
  if (key === "paymentState") return `<label>${escapeValue(definition.label)}<select name="paymentState"><option value="">Все</option>${option("paid", "Оплачен полностью", f.paymentState)}${option("partial", "Частичная оплата", f.paymentState)}${option("debt", "Есть долг", f.paymentState)}${option("unpaid", "Счет без оплаты", f.paymentState)}${option("no_invoice", "Нет счета", f.paymentState)}</select></label>`;
  if (key === "clinicId") return `<label>${escapeValue(definition.label)}<select name="clinicId"><option value="">Все</option>${facetOptions(state.data.facets.clinics, f.clinicId)}</select></label>`;
  if (key === "doctorId") return `<label>${escapeValue(definition.label)}<select name="doctorId"><option value="">Все</option>${facetOptions(state.data.facets.doctors, f.doctorId)}</select></label>`;
  if (key === "authorId") return `<label>${escapeValue(definition.label)}<select name="authorId"><option value="">Все</option>${facetOptions(state.data.facets.authors, f.authorId)}</select></label>`;
  if (key === "room") return `<label>${escapeValue(definition.label)}<select name="room"><option value="">Все</option>${valueOptions(state.data.facets.rooms, f.room)}</select></label>`;
  if (key === "channel") return `<label>${escapeValue(definition.label)}<select name="channel"><option value="">Все</option>${valueOptions(state.data.facets.channels, f.channel)}</select></label>`;
  if (key === "source") return `<label>${escapeValue(definition.label)}<select name="source"><option value="">Все</option>${valueOptions(state.data.facets.sources, f.source)}</select></label>`;
  if (key === "visitType") return `<label>${escapeValue(definition.label)}<select name="visitType"><option value="">Все</option>${valueOptions(state.data.facets.visitTypes, f.visitType)}</select></label>`;
  if (key === "isFirst" || key === "isOutside" || key === "isTelemedicine" || key === "isProf") return `<label>${escapeValue(definition.label)}<select name="${key}">${boolOptions(f[key])}</select></label>`;
  if (key === "amountMin" || key === "amountMax") return `<label>${escapeValue(definition.label)}<input name="${key}" type="number" min="0" step="1" value="${f[key] === null ? "" : f[key] / 100}"></label>`;
  if (key === "limit") return `<label>${escapeValue(definition.label)}<select name="limit">${[50, 100, 200, 500].map((limit) => option(limit, limit, f.limit)).join("")}</select></label>`;
  const placeholders = { originalAuthorId: "ID", cancelUserId: "ID", patient: "ФИО, ID, карта", phone: "телефон", invoice: "номер счета", service: "название, код", search: "любой текст" };
  return `<label>${escapeValue(definition.label)}<input name="${key}" value="${escapeValue(f[key])}" placeholder="${escapeValue(placeholders[key] || "")}"></label>`;
}

function visitsCards() {
  if (!state.data.visits.length) return '<div class="empty-state">Визиты не найдены. Синхронизируйте месяц или измените фильтры.</div>';
  return `<div class="visits-card-list">${state.data.visits.map(visitCard).join("")}</div>`;
}

function visitCard(visit) {
  const collapsed = selectedDefinitions(CARD_FIELD_DEFINITIONS, state.preferences.collapsedFields).map((definition) => cardField(definition, visit, "collapsed")).join("");
  const expanded = selectedDefinitions(CARD_FIELD_DEFINITIONS, state.preferences.expandedFields).map((definition) => cardField(definition, visit, "expanded")).join("");
  return `<article class="visit-card">
    <div class="visit-card-main">${collapsed}</div>
    <details class="visit-card-details"><summary>Открыть детали</summary><div class="visit-card-expanded">${expanded}</div></details>
  </article>`;
}

function cardField(definition, visit, mode) {
  const body = cardFieldBody(definition.key, visit);
  if (!body) return "";
  return `<section class="visit-card-field ${mode}"><span>${escapeValue(definition.label)}</span>${body}</section>`;
}

function cardFieldBody(key, visit) {
  const finance = visit.finance || {};
  if (key === "date") return `<strong>${escapeValue(visit.timeStartRaw || visit.visitDate || "—")}</strong><small>${escapeValue(visit.timeEndRaw || "")}</small>`;
  if (key === "patient") return `<strong>${escapeValue(visit.patientName || "Без ФИО")}</strong><small>ID ${escapeValue(visit.patientId || "—")} · ${escapeValue(visit.patientPhone || "телефон не указан")}</small>`;
  if (key === "doctor") return `<strong>${escapeValue(visit.doctorName || "Врач не указан")}</strong><small>${escapeValue(visit.clinicName || "Клиника не указана")} · ${escapeValue(visit.room || "кабинет не указан")}</small>`;
  if (key === "status") return `<strong><span class="status-pill ${escapeValue(visit.status)}">${statusLabel(visit.status)}</span></strong><small>ID ${escapeValue(visit.statusId ?? "—")} ${visit.notHandled ? "· не обработан" : ""}</small>`;
  if (key === "author") return `<strong>${escapeValue(visit.authorName || "—")}</strong><small>author ${escapeValue(visit.authorId || "—")} · original ${escapeValue(visit.originalAuthorId || "—")}</small>`;
  if (key === "visitAmount") return `<strong>${money(visit.sumValueMinor)}</strong><small>сумма услуг по визиту</small>`;
  if (key === "finance") return financeCell(visit);
  if (key === "ids") return compactGrid([["ID визита", visit.externalAppointmentId], ["ID пациента", visit.patientId], ["ID врача", visit.doctorId], ["ID клиники", visit.clinicId], ["Номер визита", visit.visitNumber]]);
  if (key === "contacts") return compactGrid([["Телефон", visit.patientPhone], ["Email", visit.patientEmail], ["Дата рождения", visit.patientBirthDate], ["Пол", visit.patientGender], ["Номер карты", visit.patientNumber]]);
  if (key === "sources") return compactGrid([["Канал", visit.channel], ["Источник", visit.source], ["Тип", visit.visitType], ["UTM", [visit.utmSource, visit.utmMedium, visit.utmCampaign].filter(Boolean).join(" / ")]]);
  if (key === "flags") return `<div class="visit-tags">${visitFlags(visit).map((item) => `<span>${escapeValue(item)}</span>`).join("") || "<span>нет признаков</span>"}</div>`;
  if (key === "services") return servicesList(visit.services);
  if (key === "financeDetails") return financeDetails(finance);
  if (key === "technicalDates") return compactGrid([["Создан", visit.dateCreatedRaw], ["Обновлен", visit.dateUpdatedRaw], ["Завершен", visit.dateCompletedRaw], ["Отменен", visit.dateCanceledRaw], ["Отменил", visit.cancelUserName || visit.cancelUserId]]);
  if (key === "rawCurrent") return `<pre>${escapeValue(JSON.stringify(visit.raw, null, 2))}</pre>`;
  if (key === "rawV2") return `<pre>${escapeValue(JSON.stringify(visit.rawV2, null, 2))}</pre>`;
  return "";
}

function compactGrid(rows) {
  return `<div class="visit-detail-grid">${rows.map(([label, value]) => `<span>${escapeValue(label)}</span><strong>${escapeValue(value || "—")}</strong>`).join("")}</div>`;
}

function visitFlags(visit) {
  return [
    ["Первичный", visit.isFirst], ["Первичный у врача", visit.isFirstDoctor], ["Первичный в клинике", visit.isFirstClinic],
    ["Выезд", visit.isOutside], ["Телемедицина", visit.isTelemedicine], ["Профосмотр", visit.isProf], ["Живая очередь", visit.isQueue]
  ].filter(([, enabled]) => enabled).map(([label]) => label);
}

function servicesList(services = []) {
  if (!services.length) return '<small>услуги не переданы</small>';
  return `<div class="visit-services">${services.map((service) => `<div><strong>${escapeValue(service.title || service.name || service.service || service.id || "Услуга")}</strong><small>${escapeValue(JSON.stringify(service))}</small></div>`).join("")}</div>`;
}

function financeDetails(finance = {}) {
  const invoices = finance.invoices || [];
  if (!invoices.length) return '<small>счета по визиту не найдены</small>';
  return `<div class="visit-invoices">${invoices.map((invoice) => `<div><strong>Счет ${escapeValue(invoice.invoiceNumber)}</strong><small>Начислено ${money(invoice.valueMinor)} · оплачено ${money(invoice.paidMinor)} · платежей ${formatNumber(invoice.paymentsCount)} · статус ${escapeValue(invoice.status || invoice.statusCode || "—")}</small></div>`).join("")}</div>`;
}

function detailGrid(visit) {
  const flags = [
    ["Первичный", visit.isFirst], ["Первичный у врача", visit.isFirstDoctor], ["Первичный в клинике", visit.isFirstClinic],
    ["Выезд", visit.isOutside], ["Телемедицина", visit.isTelemedicine], ["Профосмотр", visit.isProf], ["Живая очередь", visit.isQueue]
  ];
  return `<div class="visit-detail-grid">
    <span>ID визита</span><strong>${escapeValue(visit.externalAppointmentId)}</strong>
    <span>Создан</span><strong>${escapeValue(visit.dateCreatedRaw || "—")}</strong>
    <span>Обновлён</span><strong>${escapeValue(visit.dateUpdatedRaw || "—")}</strong>
    <span>Отмена</span><strong>${escapeValue(visit.dateCanceledRaw || "—")}</strong>
    <span>Канал</span><strong>${escapeValue(visit.channel || "—")}</strong>
    <span>Источник</span><strong>${escapeValue(visit.source || "—")}</strong>
    <span>Тип</span><strong>${escapeValue(visit.visitType || "—")}</strong>
    <span>Завершён</span><strong>${escapeValue(visit.dateCompletedRaw || "—")}</strong>
    <span>Категория расписания</span><strong>${escapeValue(visit.scheduleCategoryId || "—")}</strong>
    <span>UTM</span><strong>${escapeValue([visit.utmSource, visit.utmMedium, visit.utmCampaign].filter(Boolean).join(" / ") || "—")}</strong>
    <span>Признаки</span><strong>${flags.filter(([, enabled]) => enabled).map(([label]) => label).join(", ") || "—"}</strong>
  </div>`;
}

function financeCell(visit) {
  const finance = visit.finance || {};
  const billed = Number(finance.billedMinor || 0);
  const paid = Number(finance.paidMinor || 0);
  const debt = Number(finance.debtMinor || 0);
  const path = finance.financesPath || `/finances?source=invoices&appointmentId=${encodeURIComponent(visit.externalAppointmentId)}`;
  const invoiceText = (finance.invoiceNumbers || []).length ? `счета ${(finance.invoiceNumbers || []).join(", ")}` : (visit.invoiceNumbers ? `счета ${visit.invoiceNumbers}` : "счетов нет");
  return `<strong>${money(visit.sumValueMinor)}</strong><small>по визиту</small>
    <div class="visit-payment-mark ${debt > 0 ? "debt" : paid > 0 ? "paid" : "empty"}">
      <span>Начислено ${money(billed)}</span><span>Оплачено ${money(paid)}</span><span>${debt > 0 ? `Долг ${money(debt)}` : paid > 0 ? "Оплачено" : "Оплат нет"}</span>
    </div>
    <a class="finance-link" href="${escapeValue(path)}" data-link>${escapeValue(invoiceText)}</a>`;
}

function financePanel(result) {
  return `<section class="section compact finance-panel"><header><h2>Финансовые данные Renovatio</h2><span>${escapeValue(result.dateFrom)} — ${escapeValue(result.dateTo)}</span></header>
    <div class="finance-methods">${result.methods.map((method) => `<article><header><strong>${escapeValue(method.method)}</strong><span>${method.error ? "ошибка" : `${method.count} строк`}</span></header>
      ${method.error ? `<p>${escapeValue(method.error)}</p>` : `<p><strong>Поля:</strong> ${method.keys.map(escapeValue).join(", ") || "нет"}</p><pre>${escapeValue(JSON.stringify(method.sample, null, 2))}</pre>`}</article>`).join("")}</div>
    <div class="settings-note">${result.linkStrategy.map((item) => `<span>${escapeValue(item)}</span>`).join("")}</div></section>`;
}

function openFilterSettings() {
  openSettingsModal({
    title: "Настройка фильтров",
    formId: "filterSettingsForm",
    sections: [{ name: "Фильтры на странице", definitions: FILTER_DEFINITIONS, selected: new Set(state.preferences.filterKeys), inputName: "filterKeys" }],
    onSubmit: async (form) => {
      const filterKeys = checkedValues(form, "filterKeys");
      state.preferences.filterKeys = filterKeys.length ? filterKeys : DEFAULT_FILTER_KEYS;
      state.filters = clearHiddenFilters(state.filters, state.preferences.filterKeys);
      savePreferences();
      await refresh();
    }
  });
}

function openCardSettings() {
  openSettingsModal({
    title: "Настройка карточки визита",
    formId: "cardSettingsForm",
    sections: [
      { name: "Свернутый вид", definitions: CARD_FIELD_DEFINITIONS, selected: new Set(state.preferences.collapsedFields), inputName: "collapsedFields" },
      { name: "Развернутый вид", definitions: CARD_FIELD_DEFINITIONS, selected: new Set(state.preferences.expandedFields), inputName: "expandedFields" }
    ],
    onSubmit: async (form) => {
      const collapsedFields = checkedValues(form, "collapsedFields");
      const expandedFields = checkedValues(form, "expandedFields");
      state.preferences.collapsedFields = collapsedFields.length ? collapsedFields : DEFAULT_COLLAPSED_FIELDS;
      state.preferences.expandedFields = expandedFields.length ? expandedFields : DEFAULT_EXPANDED_FIELDS;
      savePreferences();
      render();
    }
  });
}

function openSettingsModal({ title, formId, sections, onSubmit }) {
  const html = `<div class="modal-backdrop"><form id="${formId}" class="modal-panel visits-settings-modal"><header><h2>${escapeValue(title)}</h2><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header>
    ${sections.map((section) => `<fieldset><legend>${escapeValue(section.name)}</legend><div class="settings-check-grid">${section.definitions.map((definition) => `<label><input name="${section.inputName}" type="checkbox" value="${escapeValue(definition.key)}" ${section.selected.has(definition.key) ? "checked" : ""}><span><strong>${escapeValue(definition.label)}</strong><small>${escapeValue(definition.description)}</small></span></label>`).join("")}</div></fieldset>`).join("")}
    <div class="form-actions"><button type="submit">Сохранить</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop:last-of-type");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector(`#${formId}`).addEventListener("submit", async (event) => {
    event.preventDefault();
    await onSubmit(event.currentTarget);
    modal.remove();
  });
}

function checkedValues(form, name) {
  return [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
}

function clearHiddenFilters(filters, visibleKeys) {
  const visible = new Set(visibleKeys);
  const next = { month: filters.month || currentMonth(), limit: filters.limit || 100 };
  for (const key of visible) if (filters[key] !== undefined) next[key] = filters[key];
  return next;
}

async function applyFilters(event) {
  event.preventDefault();
  state.filters = clearHiddenFilters(Object.fromEntries(new FormData(event.currentTarget)), state.preferences.filterKeys);
  await refresh();
}

async function syncVisits() {
  const payload = { month: state.filters.month || state.data.filters.month, dateFrom: state.filters.dateFrom || "", dateTo: state.filters.dateTo || "" };
  const period = syncPeriodLabel(payload);
  state.syncStatus = { type: "running", title: "Синхронизация запущена", message: `Загружаю визиты, счета и платежи за ${period}.` };
  render();
  try {
    const result = await state.ctx.api("/api/modules/visits/sync", { method: "POST", body: JSON.stringify(payload) });
    const invoices = result.financesSync?.invoices || 0;
    const payments = result.financesSync?.payments || 0;
    const services = result.financesSync?.services || 0;
    state.syncStatus = {
      type: "success",
      title: "Синхронизация завершена",
      message: `Период ${result.dateFrom} — ${result.dateTo}: визитов ${result.count}, счетов ${invoices}, платежей ${payments}, услуг счетов ${services}.`
    };
    state.ctx.notify(`Загружено: визитов ${result.count}, счетов ${invoices}, платежей ${payments}`);
    await refresh();
  } catch (error) {
    state.syncStatus = { type: "error", title: "Синхронизация не завершилась", message: `${period}: ${error.message}` };
    state.ctx.notify(error.message, "error");
    render();
  }
}

async function probeFinance() {
  const payload = { month: state.filters.month || state.data.filters.month, dateFrom: state.filters.dateFrom || "", dateTo: state.filters.dateTo || "" };
  state.finance = await state.ctx.api("/api/modules/visits/finance-probe", { method: "POST", body: JSON.stringify(payload) });
  render();
}

function syncStatusPanel() {
  if (!state.syncStatus) return "";
  return `<section class="sync-status ${escapeValue(state.syncStatus.type)}"><strong>${escapeValue(state.syncStatus.title)}</strong><span>${escapeValue(state.syncStatus.message)}</span></section>`;
}

function syncPeriodLabel(payload) {
  if (payload.dateFrom || payload.dateTo) return `${payload.dateFrom || "начало месяца"} — ${payload.dateTo || "конец месяца"}`;
  return payload.month || state.data.filters.month;
}

function statusCount(status) {
  return state.data.summary.byStatus.find((item) => item.status === status)?.count || 0;
}

function loadPreferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || "{}");
    return {
      filterKeys: validKeys(parsed.filterKeys, FILTER_DEFINITIONS, DEFAULT_FILTER_KEYS),
      collapsedFields: validKeys(parsed.collapsedFields, CARD_FIELD_DEFINITIONS, DEFAULT_COLLAPSED_FIELDS),
      expandedFields: validKeys(parsed.expandedFields, CARD_FIELD_DEFINITIONS, DEFAULT_EXPANDED_FIELDS)
    };
  } catch {
    return { filterKeys: DEFAULT_FILTER_KEYS, collapsedFields: DEFAULT_COLLAPSED_FIELDS, expandedFields: DEFAULT_EXPANDED_FIELDS };
  }
}

function savePreferences() {
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify(state.preferences));
}

function validKeys(values, definitions, fallback) {
  const allowed = new Set(definitions.map((definition) => definition.key));
  const keys = Array.isArray(values) ? values.filter((key) => allowed.has(key)) : [];
  return keys.length ? keys : fallback;
}

function selectedDefinitions(definitions, keys) {
  const selected = new Set(keys);
  return definitions.filter((definition) => selected.has(definition.key));
}

function facetOptions(items, selected) {
  return items.map((item) => option(item.id, `${item.label || item.id} (${item.count})`, selected)).join("");
}

function valueOptions(items, selected) {
  return items.map((item) => option(item.value, `${item.value} (${item.count})`, selected)).join("");
}

function boolOptions(selected) {
  return `<option value="">Все</option>${option("1", "Да", selected)}${option("0", "Нет", selected)}`;
}

function option(value, label, selected) {
  return `<option value="${escapeValue(value)}" ${String(value) === String(selected) ? "selected" : ""}>${escapeValue(label)}</option>`;
}

function statusLabel(status) {
  return ({ upcoming: "Предстоящий", completed: "Завершён", refused: "Отменён" })[status] || status || "—";
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("ru-RU");
}

function money(value) {
  return `${Math.round(Number(value || 0) / 100).toLocaleString("ru-RU")} ₽`;
}

function formatDateTime(value) {
  return value ? new Date(value).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
}

function escapeValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
