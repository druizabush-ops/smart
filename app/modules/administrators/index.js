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
  state = { ctx, month: monthFromUrl(), payrollTab: "all" };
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
  ctx.app.innerHTML = `<header class="page-header admin-header"><div><p class="eyebrow">Операционный контур</p><h1>Администраторы</h1><p>График работы, показатели KPI и расчет зарплаты.</p></div>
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
}

function renderSchedule(body) {
  const days = monthDays(state.data.month);
  const shiftsByDate = groupBy(state.data.schedule, "workDate");
  const holidaysByDate = new Map(state.data.holidays.map((holiday) => [holiday.workDate, holiday]));
  body.innerHTML = `<div class="schedule-actions"><div><strong>Правило автозаполнения</strong><span>${escapeValue(autofillDescription(state.data.autofillSettings, state.data.staff))}</span></div><div class="schedule-action-buttons"><button class="secondary" id="autofillSettings" type="button" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Настройки автозаполнения</button><button id="autofillSchedule" type="button" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Заполнить автоматически</button></div></div><div class="admin-calendar">${days.map((day) => {
    const shifts = shiftsByDate.get(day.date) || [];
    const displayShifts = [...shifts].sort((a, b) => (a.shiftType === "full" ? 0 : 1) - (b.shiftType === "full" ? 0 : 1));
    const holiday = holidaysByDate.get(day.date);
    return `<button class="calendar-day ${day.outside ? "outside" : ""} ${holiday ? "holiday" : ""}" style="${holiday ? "" : calendarDayStyle(shifts)}" data-date="${day.date}" type="button">
      <span>${day.label}</span><strong>${day.day}</strong><div>${holiday ? `<em class="holiday-label">ПРАЗДНИК</em>` : displayShifts.map((shift) => `<em class="shift-badge ${shift.shiftType}" style="${staffBadgeStyle(shift.staffId)}">${escapeValue(staffName(shift.staffId))} · ${shift.shiftType === "full" ? "П" : "К"}</em>`).join("") || "<small>Нет смен</small>"}</div>
    </button>`;
  }).join("")}</div>`;
  document.querySelectorAll("[data-date]").forEach((button) => button.addEventListener("click", () => openDayEditor(button.dataset.date)));
  document.querySelector("#autofillSchedule")?.addEventListener("click", openAutofillDialog);
  document.querySelector("#autofillSettings")?.addEventListener("click", openAutofillSettings);
}

function awardScaleInputs(name, scale = []) {
  return `<div class="award-scale">${scale.map((row) => `<label data-award-scale="${name}"><span>От, %<input data-award-threshold type="number" min="0" max="300" step="1" value="${row.threshold}"></span><span>Премия, ₽<input data-award-value type="number" min="0" step="100" value="${row.award}"></span></label>`).join("")}</div>`;
}

function doctorCheckboxes(doctors = [], selectedIds = []) {
  const selected = new Set(selectedIds.map(String));
  if (!doctors.length) return '<small>Врачи появятся после синхронизации визитов за выбранный месяц.</small>';
  return `<div class="doctor-check-list">${doctors.map((doctor) => `<label><input name="financeDoctorIds" type="checkbox" value="${escapeValue(doctor.id)}" ${selected.has(String(doctor.id)) ? "checked" : ""}><span>${escapeValue(doctor.label || doctor.id)} <small>${formatNumber(doctor.count)} визитов</small></span></label>`).join("")}</div>`;
}

function payrollShell(data, ctx) {
  return `<section class="section payroll-shell"><header><h2>Расчет ЗП</h2><div class="payroll-header-actions"><span>${data.payroll.rows.length}</span><button id="syncPayrollMis" class="secondary" type="button" ${ctx.can("administrators.payroll") ? "" : "disabled"}>Обновить из МИС</button></div></header>
    <div class="settings-tabs payroll-subtabs" role="tablist">
      ${payrollTabButton("settings", "Настройка расчета")}
      ${payrollTabButton("dialogs", "Сообщения")}
      ${payrollTabButton("visits", "Визиты")}
      ${payrollTabButton("finance", "Финансы")}
      ${payrollTabButton("all", "Вся информация")}
    </div>
    <div id="payrollPanel">${payrollPanel()}</div>
  </section>`;
}

function payrollTabButton(tab, label) {
  return `<button class="${state.payrollTab === tab ? "active" : ""}" data-payroll-tab="${tab}" type="button">${escapeValue(label)}</button>`;
}

function payrollPanel() {
  if (state.payrollTab === "settings") return payrollSettingsPanel();
  if (state.payrollTab === "dialogs") return payrollFocusedTable("dialogs");
  if (state.payrollTab === "visits") return payrollFocusedTable("visits");
  if (state.payrollTab === "finance") return payrollFocusedTable("finance");
  return payrollAllTable();
}

function payrollSettingsPanel() {
  const { data, ctx } = state;
  return `<form id="payrollSettingsForm" class="stack-form payroll-settings-form payroll-settings-wide">
    <fieldset><legend>Окладная часть</legend>
      <label>Полная смена, ₽<input name="fullShiftRate" type="number" min="0" step="1" value="${data.settings.fullShiftRate}"></label>
      <label>Половина смены, ₽<input name="halfShiftRate" type="number" min="0" step="1" value="${data.settings.halfShiftRate}"></label>
    </fieldset>
    <fieldset><legend>Сообщения</legend>${awardScaleInputs("dialogAwards", data.settings.dialogAwards)}</fieldset>
    <fieldset><legend>Визиты</legend>
      <label>Общий план оплаченных визитов<input name="clinicVisitPlan" type="number" min="1" step="1" value="${data.settings.clinicVisitPlan}"></label>
      ${awardScaleInputs("visitAwards", data.settings.visitAwards)}
    </fieldset>
    <fieldset><legend>Финансы</legend>
      <label>Общий финансовый план, ₽<input name="clinicLabRevenuePlan" type="number" min="1" step="100" value="${data.settings.clinicLabRevenuePlan}"></label>
      <label>Что учитывать<select name="financeScope"><option value="all" ${data.settings.financeScope === "all" ? "selected" : ""}>Вся клиника</option><option value="doctors" ${data.settings.financeScope === "doctors" ? "selected" : ""}>Только выбранные врачи</option></select></label>
      <div class="doctor-picker">${doctorCheckboxes(data.payrollDoctors || [], data.settings.financeDoctorIds || [])}</div>
      ${awardScaleInputs("financeAwards", data.settings.financeAwards)}
    </fieldset>
    <fieldset><legend>Премия</legend>
      <label>За выполнение сообщений, визитов и финансов, ₽<input name="bonusAward" type="number" min="0" step="100" value="${data.settings.bonusAward}"></label>
    </fieldset>
    <button type="submit" ${ctx.can("administrators.payroll") ? "" : "disabled"}>Сохранить настройки расчета</button>
  </form>`;
}

function payrollFocusedTable(kind) {
  const headersByKind = {
    dialogs: ["Администратор", "Сообщения", "Доля", "Начисление", ""],
    visits: ["Администратор", "Визиты", "Доля", "МИС", "Начисление", ""],
    finance: ["Администратор", "Финансы", "Доля", "МИС", "Начисление", ""]
  };
  const totals = payrollActualTotals();
  return `<div class="table-wrap"><table class="admin-payroll-table focused-payroll-table"><thead><tr>${headersByKind[kind].map((item) => `<th>${escapeValue(item)}</th>`).join("")}</tr></thead>
    <tbody>${state.data.payroll.rows.map((row) => payrollFocusedRow(row, kind, totals)).join("")}</tbody></table></div>`;
}

function payrollFocusedRow(row, kind, totals) {
  const fact = payrollFact(row.staffId);
  if (kind === "dialogs") return `<tr><td>${adminCell(row)}</td><td>${money(row.dialogAward)}<small>${formatPercent(row.dialogPercent)} выполнения<br>${formatNumber(row.correctDialogs)} из ${formatNumber(row.checkedDialogs)} диалогов</small></td><td>${contributionBlock(row.correctDialogs, totals.correctDialogs, "от зачтенных диалогов")}</td><td>${money(row.dialogAward)}</td><td>${editKpiButton(row.staffId)}</td></tr>`;
  if (kind === "visits") return `<tr><td>${adminCell(row)}</td><td>${money(row.visitAward)}<small>${formatNumber(row.paidVisits)} / ${formatNumber(row.personalVisitPlan)} нужно<br>${formatPercent(row.visitPercent)} личного плана</small></td><td>${contributionBlock(row.paidVisits, totals.paidVisits, "от оплаченных визитов")}${contributionBlock(row.personalVisitPlan, state.data.settings.clinicVisitPlan, "от общего плана")}</td><td>${misVisitCell(fact)}</td><td>${money(row.visitAward)}</td><td>${editKpiButton(row.staffId)}</td></tr>`;
  return `<tr><td>${adminCell(row)}</td><td>${money(row.labAward)}<small>${money(row.labRevenue)} / ${money(row.personalLabPlan)} нужно<br>${formatPercent(row.labPercent)} личного плана</small></td><td>${contributionBlock(row.labRevenue, totals.labRevenue, "от финансового факта")}${contributionBlock(row.personalLabPlan, state.data.settings.clinicLabRevenuePlan, "от общего плана")}</td><td>${misFinanceCell(fact)}</td><td>${money(row.labAward)}</td><td>${editKpiButton(row.staffId)}</td></tr>`;
}

function payrollAllTable() {
  return `<div class="table-wrap"><table class="admin-payroll-table"><thead><tr><th>Администратор</th><th>Смены</th><th>Сообщения</th><th>Визиты</th><th>Финансы</th><th>Премия</th><th>Итого</th><th></th></tr></thead>
    <tbody>${state.data.payroll.rows.map((row) => {
      const fact = payrollFact(row.staffId);
      return `<tr><td>${adminCell(row)}</td><td>${money(row.shiftPay)}<small>${row.fullShifts} полн. / ${row.halfShifts} кор.<br>${money(state.data.settings.fullShiftRate)} / ${money(state.data.settings.halfShiftRate)}</small></td><td>${money(row.dialogAward)}<small>${formatPercent(row.dialogPercent)}<br>${formatNumber(row.correctDialogs)} из ${formatNumber(row.checkedDialogs)} диалогов</small></td><td>${money(row.visitAward)}<small>${formatNumber(row.paidVisits)} / ${formatNumber(row.personalVisitPlan)} нужно${fact ? `<br>МИС: ${formatNumber(fact.totalVisits)} всего · ${formatNumber(fact.completedVisits)} заверш. · ${formatNumber(fact.paidVisits)} оплач.` : ""}</small></td><td>${money(row.labAward)}<small>${money(row.labRevenue)} / ${money(row.personalLabPlan)} нужно${fact ? `<br>МИС оплачено: ${moneyMinor(fact.paidMinor)}` : ""}</small></td><td>${money(row.bonusAward)}</td><td><strong>${money(row.total)}</strong><small>${row.kpiSource === "mis" ? "расчет от МИС" : "ручные KPI"}</small></td><td>${editKpiButton(row.staffId)}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}

function adminCell(row) {
  return `<strong>${escapeValue(row.displayName)}</strong><small>${formatNumber(row.conditionalShifts)} усл. смен · ${row.kpiSource === "mis" ? "МИС" : "ручные KPI"}</small>`;
}

function editKpiButton(staffId) {
  return `<button class="icon-button" data-kpi="${staffId}" title="Редактировать KPI" aria-label="Редактировать KPI" type="button">✎</button>`;
}

function contributionBlock(actual, total, label) {
  const percentValue = percentOf(actual, total);
  return `<div class="contribution-block"><div><strong>${formatNumber(actual)}</strong><span>${formatPercent(percentValue)}</span></div><small>${escapeValue(label)}</small><i style="width:${Math.max(0, Math.min(100, percentValue))}%"></i></div>`;
}

function misVisitCell(fact) {
  if (!fact?.authorId) return "<small>нет привязки МИС</small>";
  return `<small>${formatNumber(fact.totalVisits)} всего<br>${formatNumber(fact.completedVisits)} завершено<br>${formatNumber(fact.paidVisits)} оплачено</small>`;
}

function misFinanceCell(fact) {
  if (!fact?.authorId) return "<small>нет привязки МИС</small>";
  return `<small>${moneyMinor(fact.billedMinor)} начислено<br>${moneyMinor(fact.paidMinor)} оплачено<br>${moneyMinor(fact.debtMinor)} долг</small>`;
}

function payrollFact(staffId) {
  return (state.data.payrollFacts || []).find((item) => Number(item.staffId) === Number(staffId)) || null;
}

function payrollActualTotals() {
  return state.data.payroll.rows.reduce((totals, row) => ({
    paidVisits: totals.paidVisits + Number(row.paidVisits || 0),
    labRevenue: totals.labRevenue + Number(row.labRevenue || 0),
    checkedDialogs: totals.checkedDialogs + Number(row.checkedDialogs || 0),
    correctDialogs: totals.correctDialogs + Number(row.correctDialogs || 0)
  }), { paidVisits: 0, labRevenue: 0, checkedDialogs: 0, correctDialogs: 0 });
}

function renderPayroll(body) {
  const { data, ctx } = state;
  const factsByStaff = new Map((data.payrollFacts || []).map((item) => [Number(item.staffId), item]));
  state.payrollTab ||= "all";
  body.innerHTML = payrollShell(data, ctx);
  document.querySelectorAll("[data-payroll-tab]").forEach((button) => button.addEventListener("click", () => {
    state.payrollTab = button.dataset.payrollTab;
    renderPayroll(body);
  }));
  document.querySelector("#payrollSettingsForm")?.addEventListener("submit", savePayrollSettings);
  document.querySelectorAll("[data-kpi]").forEach((button) => button.addEventListener("click", () => openKpiEditor(Number(button.dataset.kpi))));
  document.querySelector("#syncPayrollMis")?.addEventListener("click", syncPayrollMis);
  return;
  body.innerHTML = `<div class="admin-grid">
    <section class="section compact payroll-settings-section"><header><h2>Настройка расчета</h2></header>
      <form id="payrollSettingsForm" class="stack-form payroll-settings-form">
        <fieldset><legend>Окладная часть</legend>
          <label>Полная смена, ₽<input name="fullShiftRate" type="number" min="0" step="1" value="${data.settings.fullShiftRate}"></label>
          <label>Половина смены, ₽<input name="halfShiftRate" type="number" min="0" step="1" value="${data.settings.halfShiftRate}"></label>
        </fieldset>
        <fieldset><legend>Переписка</legend>${awardScaleInputs("dialogAwards", data.settings.dialogAwards)}</fieldset>
        <fieldset><legend>Визиты</legend>
          <label>Общий план оплаченных визитов<input name="clinicVisitPlan" type="number" min="1" step="1" value="${data.settings.clinicVisitPlan}"></label>
          ${awardScaleInputs("visitAwards", data.settings.visitAwards)}
        </fieldset>
        <fieldset><legend>Финансы</legend>
          <label>Общий финансовый план, ₽<input name="clinicLabRevenuePlan" type="number" min="1" step="100" value="${data.settings.clinicLabRevenuePlan}"></label>
          <label>Что учитывать<select name="financeScope"><option value="all" ${data.settings.financeScope === "all" ? "selected" : ""}>Вся клиника</option><option value="doctors" ${data.settings.financeScope === "doctors" ? "selected" : ""}>Только выбранные врачи</option></select></label>
          <div class="doctor-picker">${doctorCheckboxes(data.payrollDoctors || [], data.settings.financeDoctorIds || [])}</div>
          ${awardScaleInputs("financeAwards", data.settings.financeAwards)}
        </fieldset>
        <fieldset><legend>Премия</legend>
          <label>За выполнение переписки, визитов и финансов, ₽<input name="bonusAward" type="number" min="0" step="100" value="${data.settings.bonusAward}"></label>
        </fieldset>
        <button type="submit" ${ctx.can("administrators.payroll") ? "" : "disabled"}>Сохранить настройки расчета</button>
      </form></section>
    <section class="section"><header><h2>Расчет</h2><div class="payroll-header-actions"><span>${data.payroll.rows.length}</span><button id="syncPayrollMis" class="secondary" type="button" ${ctx.can("administrators.payroll") ? "" : "disabled"}>Обновить из МИС</button></div></header>
      <div class="table-wrap"><table class="admin-payroll-table"><thead><tr><th>Администратор</th><th>Смены</th><th>Переписка</th><th>Визиты</th><th>Анализы</th><th>Премия</th><th>Итого</th><th></th></tr></thead>
      <tbody>${data.payroll.rows.map((row) => { const fact = factsByStaff.get(Number(row.staffId)); return `<tr><td><strong>${escapeValue(row.displayName)}</strong><small>${formatNumber(row.conditionalShifts)} усл. смен</small></td><td>${money(row.shiftPay)}<small>${row.fullShifts} полн. / ${row.halfShifts} кор.<br>${money(data.settings.fullShiftRate)} / ${money(data.settings.halfShiftRate)}</small></td><td>${money(row.dialogAward)}<small>${formatPercent(row.dialogPercent)}<br>${formatNumber(row.correctDialogs)} из ${formatNumber(row.checkedDialogs)} диалогов</small></td><td>${money(row.visitAward)}<small>${formatNumber(row.paidVisits)} / ${formatNumber(row.personalVisitPlan)} нужно${fact ? `<br>МИС: ${formatNumber(fact.totalVisits)} всего · ${formatNumber(fact.completedVisits)} заверш. · ${formatNumber(fact.paidVisits)} оплач.` : ""}</small></td><td>${money(row.labAward)}<small>${money(row.labRevenue)} / ${money(row.personalLabPlan)} нужно${fact ? `<br>МИС оплачено: ${moneyMinor(fact.paidMinor)}` : ""}</small></td><td>${money(row.bonusAward)}</td><td><strong>${money(row.total)}</strong><small>${row.kpiSource === "mis" ? "расчет от МИС" : "ручные KPI"}</small></td><td><button class="icon-button" data-kpi="${row.staffId}" title="Редактировать KPI" aria-label="Редактировать KPI" type="button">✎</button></td></tr>`; }).join("")}</tbody></table></div>
    </section></div>`;
  document.querySelector("#payrollSettingsForm").addEventListener("submit", savePayrollSettings);
  document.querySelectorAll("[data-kpi]").forEach((button) => button.addEventListener("click", () => openKpiEditor(Number(button.dataset.kpi))));
  document.querySelector("#syncPayrollMis")?.addEventListener("click", syncPayrollMis);
}

function renderStaff(body) {
  body.innerHTML = `<section class="section"><header><h2>Пользователи с должностью Администратор</h2><span>логины 1, 2, 3 · пароль 1</span></header>
    <div class="staff-list">${state.data.staff.map((staff) => `<article><form data-staff-form="${staff.id}" class="staff-form">
      <div><strong>${escapeValue(staff.displayName)}</strong><small>Логин: ${escapeValue(staff.username)} · ${staff.isActive ? "активен" : "выключен"}</small></div>
      <label>ФИО${staff.employeeLinked ? '<small>Из карточки сотрудника</small>' : '<small>Сотрудник не привязан</small>'}<input name="displayName" value="${escapeValue(staff.displayName)}" ${staff.employeeLinked ? "readonly" : ""} required></label>
      <label>ID МИС${staff.renovatioLinked ? `<small>${escapeValue(staff.renovatioName)}</small>` : '<small>Привяжите сотрудника в Настройки → Сотрудники</small>'}<input value="${escapeValue(staff.renovatioUserId)}" placeholder="Не связан" readonly></label>
      <input name="renovatioUserId" value="${escapeValue(staff.renovatioUserId)}" type="hidden">
      <label class="staff-color">Цвет<input name="scheduleColor" type="color" value="${escapeValue(staff.scheduleColor)}" title="Цвет администратора в графике"></label>
      <label class="check-row"><input name="isActive" type="checkbox" ${staff.isActive ? "checked" : ""}> В графике</label>
      <button type="submit" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Сохранить</button>
    </form></article>`).join("")}</div></section>`;
  document.querySelectorAll("[data-staff-form]").forEach((form) => form.addEventListener("submit", saveStaff));
}

async function savePayrollSettings(event) {
  event.preventDefault();
  await state.ctx.api("/api/modules/administrators/payroll/settings", { method: "PUT", body: JSON.stringify(readPayrollSettingsForm(event.currentTarget)) });
  state.ctx.notify("Настройки расчета сохранены");
  await refresh();
}

function readPayrollSettingsForm(form) {
  const data = Object.fromEntries(new FormData(form));
  return {
    month: state.month,
    clinicVisitPlan: data.clinicVisitPlan,
    clinicLabRevenuePlan: data.clinicLabRevenuePlan,
    fullShiftRate: data.fullShiftRate,
    halfShiftRate: data.halfShiftRate,
    bonusAward: data.bonusAward,
    dialogAwards: readAwardScale(form, "dialogAwards"),
    visitAwards: readAwardScale(form, "visitAwards"),
    financeAwards: readAwardScale(form, "financeAwards"),
    financeScope: data.financeScope,
    financeDoctorIds: [...form.querySelectorAll('[name="financeDoctorIds"]:checked')].map((input) => input.value)
  };
}

function readAwardScale(form, name) {
  return [...form.querySelectorAll(`[data-award-scale="${name}"]`)].map((row) => ({
    threshold: row.querySelector('[data-award-threshold]').value,
    award: row.querySelector('[data-award-value]').value
  }));
}

async function saveStaff(event) {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  data.isActive = event.currentTarget.elements.isActive.checked;
  await state.ctx.api(`/api/modules/administrators/staff/${event.currentTarget.dataset.staffForm}`, { method: "PUT", body: JSON.stringify(data) });
  state.ctx.notify("Администратор обновлен");
  await refresh();
}

async function syncPayrollMis(event) {
  event.currentTarget.disabled = true;
  try {
    const result = await state.ctx.api("/api/modules/administrators/payroll/sync-mis", { method: "POST", body: JSON.stringify({ month: state.month }) });
    const visits = result.visitsSync?.count || 0;
    const invoices = result.financesSync?.invoices || 0;
    state.ctx.notify(`МИС обновлена: визитов ${visits}, счетов ${invoices}, администраторов ${result.updated.length}`);
    await refresh();
    renderTab("payroll");
  } finally {
    event.currentTarget.disabled = false;
  }
}

function openDayEditor(date) {
  const existing = state.data.schedule.filter((shift) => shift.workDate === date);
  const holiday = state.data.holidays.find((item) => item.workDate === date);
  const html = `<div class="modal-backdrop"><form id="dayForm" class="modal-panel"><header><h2>${formatDate(date)}</h2><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header>
    <label class="holiday-toggle"><input name="isHoliday" type="checkbox" ${holiday ? "checked" : ""}> Отметить день выходным или праздничным</label><label id="holidayNote" ${holiday ? "" : "hidden"}>Комментарий<input name="holidayNote" maxlength="300" value="${escapeValue(holiday?.note || "")}" placeholder="Например, государственный праздник"></label>
    <div id="shiftEditor" ${holiday ? "hidden" : ""}><div id="shiftRows">${shiftRows(existing)}</div><button type="button" id="addShift">Добавить смену</button></div><div class="form-actions"><button type="submit" ${state.ctx.can("administrators.manage") ? "" : "disabled"}>Сохранить день</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.querySelector("#addShift").addEventListener("click", () => modal.querySelector("#shiftRows").insertAdjacentHTML("beforeend", shiftRow()));
  modal.querySelector("[name=isHoliday]").addEventListener("change", (event) => {
    modal.querySelector("#shiftEditor").hidden = event.target.checked;
    modal.querySelector("#holidayNote").hidden = !event.target.checked;
  });
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector("#dayForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const isHoliday = event.currentTarget.elements.isHoliday.checked;
    if (isHoliday) {
      const refill = holiday ? holiday.behavior === "pause" : window.confirm("Перезаполнить график по правилу 2/2 со сдвигом последующих смен?\n\nОК — сдвинуть график.\nОтмена — просто убрать смены этого дня без сдвига.");
      await state.ctx.api("/api/modules/administrators/schedule/holiday", { method: "PUT", body: JSON.stringify({ date, isHoliday: true, behavior: refill ? "pause" : "consume", note: event.currentTarget.elements.holidayNote.value }) });
      modal.remove();
      await refresh();
      if (!holiday && refill) openAutofillDialog();
      else state.ctx.notify("Выходной день сохранен, смены удалены");
      return;
    }
    if (holiday) {
      await state.ctx.api("/api/modules/administrators/schedule/holiday", { method: "PUT", body: JSON.stringify({ date, isHoliday: false, behavior: holiday.behavior }) });
      modal.remove();
      state.ctx.notify("Праздник удалён, график восстановлен по правилу 2/2");
      await refresh();
      return;
    }
    const rows = [...modal.querySelectorAll(".shift-row")];
    const shifts = rows.map((row) => ({ staffId: row.querySelector("[name=staffId]").value, shiftType: row.querySelector("[name=shiftType]").value, note: row.querySelector("[name=note]").value }));
    await state.ctx.api("/api/modules/administrators/schedule/day", { method: "PUT", body: JSON.stringify({ date, shifts }) });
    modal.remove();
    state.ctx.notify("График дня сохранен");
    await refresh();
  });
}

function openAutofillDialog() {
  const holidays = state.data.holidays;
  if (!holidays.length) {
    if (window.confirm(`Полностью перезаполнить график за ${state.month} по правилу 2/2?`)) runAutofill([]);
    return;
  }
  const html = `<div class="modal-backdrop"><form id="autofillForm" class="modal-panel"><header><div><h2>Автозаполнение ${escapeValue(state.month)}</h2><p>Выберите поведение для каждого выходного дня.</p></div><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header><div class="holiday-decisions">${holidays.map((holiday) => `<label><span><strong>${formatDate(holiday.workDate)}</strong><small>${escapeValue(holiday.note || "Выходной день")}</small></span><select name="${holiday.workDate}"><option value="pause" ${holiday.behavior === "pause" ? "selected" : ""}>Сдвинуть последующие смены</option><option value="consume" ${holiday.behavior === "consume" ? "selected" : ""}>Оставить последовательность</option></select></label>`).join("")}</div><div class="form-actions"><button type="submit">Заполнить график</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop:last-of-type");
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  modal.querySelector("#autofillForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    modal.remove();
    await runAutofill(holidays.map((holiday) => ({ date: holiday.workDate, behavior: values[holiday.workDate] })));
  });
}

async function runAutofill(holidays) {
  const result = await state.ctx.api("/api/modules/administrators/schedule/autofill", { method: "POST", body: JSON.stringify({ month: state.month, holidays }) });
  state.ctx.notify(`График заполнен: ${result.shifts} смен`);
  await refresh();
}

function openAutofillSettings() {
  const settings = state.data.autofillSettings;
  const orderedStaff = staffInConfiguredOrder(state.data.staff.filter((item) => item.isActive), settings.staffOrder);
  const weekdays = [
    { value: 1, label: "Понедельник" }, { value: 2, label: "Вторник" }, { value: 3, label: "Среда" },
    { value: 4, label: "Четверг" }, { value: 5, label: "Пятница" }, { value: 6, label: "Суббота" },
    { value: 0, label: "Воскресенье" }
  ];
  const html = `<div class="modal-backdrop"><form id="autofillSettingsForm" class="modal-panel"><header><div><h2>Настройки автозаполнения</h2><p>Изменения применяются при следующем заполнении или восстановлении графика.</p></div><button class="icon-button" type="button" data-close aria-label="Закрыть" title="Закрыть">×</button></header><label>Полных смен подряд у одного администратора<input name="fullShiftRunDays" type="number" min="1" max="7" value="${settings.fullShiftRunDays}" required></label><fieldset class="weekday-settings"><legend>Дни коротких смен</legend><small>Снимите все галочки, чтобы автозаполнение не создавало короткие смены.</small>${weekdays.map((day) => `<label><input name="halfShiftWeekdays" type="checkbox" value="${day.value}" ${settings.halfShiftWeekdays.includes(day.value) ? "checked" : ""}> ${day.label}</label>`).join("")}</fieldset><fieldset class="staff-order-settings"><legend>Последовательность администраторов</legend>${orderedStaff.map((staff, index) => `<label><input name="staffPosition" data-staff-id="${staff.id}" type="number" min="1" max="${orderedStaff.length}" value="${index + 1}" required><span>${escapeValue(staff.displayName)}</span></label>`).join("")}</fieldset><div class="autofill-preview"><strong>Что получится</strong><p id="autofillPreview"></p></div><div class="form-actions"><button type="submit">Сохранить настройки</button></div></form></div>`;
  document.body.insertAdjacentHTML("beforeend", html);
  const modal = document.querySelector(".modal-backdrop:last-of-type");
  const form = modal.querySelector("#autofillSettingsForm");
  const updatePreview = () => {
    const selected = [...form.querySelectorAll('[name="halfShiftWeekdays"]:checked')].map((input) => Number(input.value));
    const staffOrder = readStaffOrder(form);
    modal.querySelector("#autofillPreview").textContent = autofillDescription({ fullShiftRunDays: Number(form.elements.fullShiftRunDays.value || 0), halfShiftWeekdays: selected, staffOrder }, state.data.staff);
  };
  form.addEventListener("input", updatePreview);
  updatePreview();
  modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());
  modal.addEventListener("click", (event) => { if (event.target === modal) modal.remove(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const halfShiftWeekdays = [...form.querySelectorAll('[name="halfShiftWeekdays"]:checked')].map((input) => Number(input.value));
    const staffOrder = readStaffOrder(form);
    await state.ctx.api("/api/modules/administrators/schedule/autofill-settings", { method: "PUT", body: JSON.stringify({ fullShiftRunDays: Number(form.elements.fullShiftRunDays.value), halfShiftWeekdays, staffOrder }) });
    modal.remove();
    state.ctx.notify("Настройки автозаполнения сохранены");
    await refresh();
  });
}

function autofillDescription(settings, staff = []) {
  const names = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  const days = (settings.halfShiftWeekdays || []).map((day) => names[day]).join(", ") || "дни не выбраны";
  const run = Number(settings.fullShiftRunDays || 0);
  const order = staffInConfiguredOrder(staff.filter((item) => item.isActive), settings.staffOrder).map((item) => item.displayName).join(" → ") || "нет активных администраторов";
  return `Очередь: ${order}. Каждый администратор получает ${run} ${plural(run, "полную смену", "полные смены", "полных смен")} подряд. Короткие смены: ${days}. Они распределяются равномерно и не ставятся сотруднику в день его полной смены. Праздники исключаются.`;
}

function readStaffOrder(form) {
  return [...form.querySelectorAll('[name="staffPosition"]')]
    .sort((a, b) => Number(a.value) - Number(b.value) || Number(a.dataset.staffId) - Number(b.dataset.staffId))
    .map((input) => Number(input.dataset.staffId));
}

function staffInConfiguredOrder(staff, configuredOrder = []) {
  const positions = new Map(configuredOrder.map((id, index) => [Number(id), index]));
  return [...staff].sort((a, b) => (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.id - b.id);
}

function plural(value, one, few, many) {
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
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

function staffColor(id) {
  return state.data.staff.find((staff) => staff.id === Number(id))?.scheduleColor || "#6b7280";
}

function calendarDayStyle(shifts) {
  if (!shifts.length) return "";
  const ordered = [...shifts].sort((a, b) => (a.shiftType === "full" ? 0 : 1) - (b.shiftType === "full" ? 0 : 1));
  const totalWeight = ordered.reduce((sum, shift) => sum + (shift.shiftType === "full" ? 3 : 1), 0);
  const onlyHalf = ordered.every((shift) => shift.shiftType === "half");
  const paintedPercent = onlyHalf ? 25 : 100;
  let position = 0;
  const stops = [];
  for (const shift of ordered) {
    const weight = shift.shiftType === "full" ? 3 : 1;
    const end = position + (weight / totalWeight) * paintedPercent;
    const color = staffColor(shift.staffId);
    stops.push(`${color}22 ${position}%`, `${color}22 ${end}%`);
    position = end;
  }
  if (paintedPercent < 100) stops.push(`var(--surface) ${paintedPercent}%`, "var(--surface) 100%");
  return `background:linear-gradient(135deg,${stops.join(",")});border-top:4px solid ${staffColor(ordered[0].staffId)}`;
}

function staffBadgeStyle(id) {
  const color = staffColor(id);
  return `border-color:${color};background:${color}22;color:${color}`;
}

function formatDate(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}

function money(value) {
  return `${Math.round(Number(value || 0)).toLocaleString("ru-RU")} ₽`;
}

function moneyMinor(value) {
  return money(Number(value || 0) / 100);
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
}

function formatPercent(value) {
  return `${formatNumber(value)}%`;
}

function percentOf(actual, total) {
  const denominator = Number(total || 0);
  if (!denominator) return 0;
  return (Number(actual || 0) / denominator) * 100;
}

function escapeValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
