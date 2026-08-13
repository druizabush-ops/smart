const root = document.querySelector("#root");
const toast = document.querySelector("#toast");
let session = null;
let modules = [];
let cleanup = null;
let sessionWarningTimer = null;
let navigationRefreshTimer = null;

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const can = (permission) => session?.user?.permissions?.includes(permission);

async function api(path, options = {}) {
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers = { accept: "application/json", ...(options.body && !isFormData ? { "content-type": "application/json" } : {}), ...options.headers };
  if (session?.csrfToken && !["GET", "HEAD"].includes(options.method || "GET")) headers["x-csrf-token"] = session.csrfToken;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && session) { session = null; if (cleanup) { await cleanup(); cleanup = null; } loginView(true); }
    const error = new Error(payload.error?.message || "Ошибка запроса");
    error.status = response.status;
    error.code = payload.error?.code || "REQUEST_FAILED";
    error.details = payload.error?.details || null;
    throw error;
  }
  return payload;
}

function notify(message, type = "success") {
  toast.textContent = message;
  toast.className = `toast ${type}`;
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 3200);
}

function loginView(initialized = true) {
  root.innerHTML = `<main class="login-layout">
    <section class="login-brand" aria-label="Медицинский центр Смарт">
      <div class="brand-symbol">С</div>
      <div><p>Медицинский центр</p><h1>Смарт</h1><span>Внутренняя информационная система</span></div>
    </section>
    <section class="login-panel">
      <form id="loginForm" class="login-form">
        <header><h2>Вход в систему</h2><p>${initialized ? "Используйте свою учетную запись" : "Сначала создайте администратора через командную строку"}</p></header>
        <label>Логин<input name="username" autocomplete="username" required ${initialized ? "autofocus" : "disabled"}></label>
        <label>Пароль<input name="password" type="password" autocomplete="current-password" required ${initialized ? "" : "disabled"}></label>
        <button type="submit" ${initialized ? "" : "disabled"}>Войти</button>
        ${initialized ? "" : "<code>Остановите сервер и выполните npm run bootstrap-admin с тем же SMART_DATA_DIR</code>"}
        <p class="form-error" role="alert"></p>
      </form>
    </section>
  </main>`;
  document.querySelector("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button");
    const error = event.currentTarget.querySelector(".form-error");
    button.disabled = true;
    error.textContent = "";
    try {
      const data = Object.fromEntries(new FormData(event.currentTarget));
      session = await api("/api/auth/login", { method: "POST", body: JSON.stringify(data) });
      await loadApplication();
    } catch (requestError) {
      error.textContent = requestError.message;
      button.disabled = false;
    }
  });
}

function shellView() {
  root.innerHTML = `<div class="shell">
    <header class="topbar">
      <button class="menu-button" type="button" aria-label="Открыть меню" title="Открыть меню">☰</button>
      <a class="brand" href="/" data-link><span class="brand-symbol small">С</span><span><strong>Смарт</strong><small>${escapeHtml(session.organization.name)}</small></span></a>
      <div class="session"><span><strong>${escapeHtml(session.user.fullName)}</strong><small>${escapeHtml(session.user.roleId)}</small></span><button class="icon-button" id="logout" type="button" aria-label="Выйти" title="Выйти">↪</button></div>
    </header>
    <div class="workspace"><aside class="sidebar"><nav id="navigation"></nav></aside><main id="content" class="content"></main></div>
  </div>`;
  document.querySelector(".menu-button").addEventListener("click", () => document.querySelector(".shell").classList.toggle("menu-open"));
  document.querySelector("#logout").addEventListener("click", async () => { await api("/api/auth/logout", { method: "POST" }); session = null; clearTimeout(sessionWarningTimer); clearInterval(navigationRefreshTimer); loginView(true); });
  renderNavigation();
}

function renderNavigation() {
  const items = [
    { path: "/", label: "Обзор", group: "Работа" },
    ...modules.filter((item) => !item.nav.hidden).map((item) => ({ path: item.nav.path, label: item.label, group: item.nav.group, badgeCount: item.badgeCount })),
    ...(can("platform.settings.view") ? [{ path: "/settings", label: "Настройки", group: "Управление" }] : [])
  ];
  const groups = new Map();
  for (const item of items) groups.set(item.group, [...(groups.get(item.group) || []), item]);
  document.querySelector("#navigation").innerHTML = [...groups].map(([group, links]) => `<section class="nav-group"><h2>${escapeHtml(group)}</h2>${links.map((item) => `<a href="${item.path}" data-link data-path="${item.path}"><span class="nav-dot"></span><span>${escapeHtml(item.label)}</span>${Number(item.badgeCount||0)>0?`<b class="nav-badge">${Number(item.badgeCount)}</b>`:""}</a>`).join("")}</section>`).join("");
  bindLinks();
}

function bindLinks() {
  document.querySelectorAll("[data-link]").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    const target = new URL(link.href, location.href);
    navigate(`${target.pathname}${target.search}`);
  }));
}

async function navigate(path, replace = false) {
  if (cleanup) { await cleanup(); cleanup = null; }
  const target = new URL(path, location.origin);
  const routePath = target.pathname;
  const historyPath = `${target.pathname}${target.search}`;
  if (replace) history.replaceState({}, "", historyPath); else history.pushState({}, "", historyPath);
  document.querySelector(".shell")?.classList.remove("menu-open");
  document.querySelectorAll("[data-path]").forEach((link) => link.classList.toggle("active", link.dataset.path === routePath));
  const content = document.querySelector("#content");
  try {
    if (routePath === "/") return renderHome(content);
    if (routePath === "/settings" && can("platform.settings.view")) return renderSettings(content);
    const module = modules.find((item) => item.nav.path === routePath || (item.id === "spravki" && routePath === "/spravki/mobile"));
    if (!module) return renderStatus(content, "404", "Раздел не найден", "Проверьте адрес или выберите раздел в меню.");
    const client = await import(module.client.entry);
    cleanup = await client.mount({ app: content, api, navigate, notify, session, can }) || null;
  } catch (error) {
    console.error(error);
    renderStatus(content, "Ошибка", "Раздел временно недоступен", error.message);
  }
}

function renderHome(content) {
  content.innerHTML = `<header class="page-header"><div><p class="eyebrow">Рабочее пространство</p><h1>Добрый день, ${escapeHtml(session.user.fullName.split(" ")[0])}</h1><p>Модули центра собраны в единой защищенной оболочке.</p></div><span class="status-badge">Система работает</span></header>
    <section class="summary-strip"><div><strong>${modules.length}</strong><span>активных модулей</span></div><div><strong>${session.user.permissions.length}</strong><span>доступных операций</span></div><div><strong>SQLite</strong><span>транзакционное хранилище</span></div></section>
    <section class="section"><header><h2>Доступные разделы</h2></header><div class="module-list">${modules.map((item) => `<a href="${item.nav.path}" data-link><span><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.description || "Модуль платформы")}</small></span><span aria-hidden="true">→</span></a>`).join("") || "<p>Нет доступных модулей.</p>"}</div></section>`;
  bindLinks();
}

async function renderSettings(content) {
  const data = await api("/api/admin");
  const renovatio = can("renovatio.view") ? await api("/api/modules/renovatio/overview").catch(() => null) : null;
  const moduleSettings = modules.filter((item) => item.settings && can(item.settings.permission)).sort((a, b) => (a.settings.order || 1000) - (b.settings.order || 1000));
  const latestDailyBackup = data.audit.find((item) => item.action === "backup.daily_created" || item.action === "backup.daily_failed");
  content.innerHTML = `<header class="page-header"><div><p class="eyebrow">Платформа</p><h1>Настройки</h1><p>Организация, пользователи и техническое состояние.</p></div>${can("platform.backup.manage") ? "<button id=\"backupButton\" type=\"button\">Создать backup</button>" : ""}</header>
    <div class="settings-tabs" role="tablist"><button class="active" data-tab="organization">Организация</button><button data-tab="users">Пользователи</button><button data-tab="employees">Сотрудники</button><button data-tab="roles">Роли</button>${moduleSettings.length ? '<button data-tab="modules">Модули</button>' : ""}<button data-tab="system">Система</button></div>
    <section id="settingsBody" class="section"></section>`;
  const body = document.querySelector("#settingsBody");
  const views = {
    organization: () => { body.innerHTML = `<form id="organizationForm" class="form-grid"><label>Название<input name="name" value="${escapeHtml(data.organization.name)}" required></label><label>Юридическое название<input name="legalName" value="${escapeHtml(data.organization.legalName)}"></label><label>Телефон<input name="phone" value="${escapeHtml(data.organization.phone)}"></label><label>Email<input name="email" type="email" value="${escapeHtml(data.organization.email)}"></label><div class="form-actions"><button type="submit" ${can("platform.settings.manage") ? "" : "disabled"}>Сохранить</button></div></form>`; bindOrganization(); },
    users: () => {
      const employeeByUser = new Map(data.employees.map((employee) => [Number(employee.userId), employee]));
      body.innerHTML = `<div class="settings-note"><strong>Пароли защищены</strong><span>Система хранит только криптографические хеши. Текущие пароли нельзя посмотреть или восстановить.</span></div><div class="table-wrap"><table><thead><tr><th>Имя пользователя</th><th>Логин</th><th>Пароль</th><th>Роль</th><th>Сотрудник</th><th>Статус</th></tr></thead><tbody>${data.users.map((user) => { const employee = employeeByUser.get(Number(user.id)); return `<tr class="${employee ? "" : "user-unlinked"}"><td>${escapeHtml(user.fullName)}</td><td>${escapeHtml(user.username)}</td><td><span class="password-protected" title="Исходный пароль не хранится">••••••••</span></td><td>${escapeHtml(user.roleId)}</td><td>${employee ? escapeHtml(employee.fullName) : '<span class="unlinked-badge">Не привязан</span>'}</td><td>${user.isBlocked ? "Заблокирован" : "Активен"}</td></tr>`; }).join("")}</tbody></table></div>${can("platform.users.manage") ? userForm(data) : ""}`;
      bindUserForm();
    },
    employees: () => {
      const linkByEmployee = new Map((renovatio?.links || []).map((link) => [Number(link.employeeProfileId), link.externalUserId]));
      const linkedElsewhere = new Map((renovatio?.links || []).map((link) => [String(link.externalUserId), Number(link.employeeProfileId)]));
      body.innerHTML = `${renovatio && !renovatio.users.length ? '<div class="settings-note"><strong>Renovatio не синхронизирована</strong><span>Откройте модуль «Интеграция с МИС», сохраните API-ключ и получите пользователей.</span></div>' : ""}<div class="table-wrap"><table><thead><tr><th>ФИО</th><th>Пользователь</th><th>Пользователь Renovatio</th><th>Дата рождения</th><th>Работает с</th><th>Телефон</th><th>Email</th><th></th></tr></thead><tbody>${data.employees.map((employee) => { const selected = linkByEmployee.get(Number(employee.id)) || ""; const options = (renovatio?.users || []).filter((user) => !user.isDeleted && (!linkedElsewhere.has(String(user.externalUserId)) || linkedElsewhere.get(String(user.externalUserId)) === Number(employee.id))); return `<tr><td>${escapeHtml(employee.fullName)}</td><td>${escapeHtml(employee.username)}</td><td><select class="renovatio-link-select" data-employee-renovatio="${employee.id}" ${can("renovatio.link") ? "" : "disabled"}><option value="">Не связан</option>${options.map((user) => `<option value="${escapeHtml(user.externalUserId)}" ${String(selected) === String(user.externalUserId) ? "selected" : ""}>${escapeHtml(user.name)} · ID ${escapeHtml(user.externalUserId)}</option>`).join("")}</select></td><td>${formatDate(employee.birthDate)}</td><td>${formatDate(employee.employmentStartDate)}</td><td>${escapeHtml(employee.phone || "—")}</td><td>${escapeHtml(employee.email || "—")}</td><td>${can("platform.users.manage") ? `<button class="icon-button" type="button" data-edit-employee="${employee.id}" title="Редактировать" aria-label="Редактировать">✎</button>` : ""}</td></tr>`; }).join("") || '<tr><td colspan="8" class="muted">Сотрудников пока нет.</td></tr>'}</tbody></table></div>${can("platform.users.manage") ? employeeForm(data) : ""}`;
      bindEmployeeForm(data);
      bindRenovatioLinks();
    },
    roles: () => { body.innerHTML = `<div class="role-list">${data.roles.map((role) => `<article><header><strong>${escapeHtml(role.name)}</strong><code>${escapeHtml(role.id)}</code></header><div>${role.permissions.map((id) => `<span>${escapeHtml(data.permissions.find((item) => item.id === id)?.label || id)}</span>`).join("") || '<span class="muted">Нет разрешений</span>'}</div></article>`).join("")}</div>`; },
    modules: () => { body.innerHTML = `<div class="module-settings-list">${moduleSettings.map((item) => `<a href="${item.settings.path}" data-link><span><strong>${escapeHtml(item.settings.label)}</strong><small>${escapeHtml(item.label)} · ${escapeHtml(item.version)}</small></span><span aria-hidden="true">→</span></a>`).join("")}</div>`; bindLinks(); },
    system: () => { body.innerHTML = `${latestDailyBackup?.action==="backup.daily_failed"?`<div class="settings-note error"><strong>Ежедневная резервная копия не создана</strong><span>${escapeHtml(latestDailyBackup.details?.error||"Неизвестная ошибка")} · ${formatDate(latestDailyBackup.occurredAt)}</span></div>`:""}<dl class="system-list"><div><dt>Версия платформы</dt><dd>0.1.0</dd></div><div><dt>Модули</dt><dd>${modules.map((item) => `${escapeHtml(item.label)} ${item.version}`).join(", ")}</dd></div><div><dt>Миграции</dt><dd>${data.migrations.length} применено</dd></div><div><dt>Ежедневный backup</dt><dd>${latestDailyBackup?`${latestDailyBackup.action==="backup.daily_created"?"Создан":"Ошибка"} · ${formatDate(latestDailyBackup.occurredAt)}`:"Ещё не запускался"}</dd></div><div><dt>Последние события аудита</dt><dd>${data.audit.length}</dd></div></dl><form id="moduleOrderForm" class="order-form"><h3>Порядок модулей</h3>${modules.map((item, index) => `<label>${escapeHtml(item.label)}<input type="number" min="1" name="${item.id}" value="${Math.max(1, data.sidebarOrder.indexOf(item.id) + 1 || index + 1)}"></label>`).join("")}<button type="submit" ${can("platform.settings.manage") ? "" : "disabled"}>Сохранить порядок</button></form>`; bindSidebarOrder(); }
  };
  document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => { document.querySelectorAll("[data-tab]").forEach((item) => item.classList.toggle("active", item === button)); views[button.dataset.tab](); }));
  document.querySelector("#backupButton")?.addEventListener("click", async () => { const result = await api("/api/admin/backup", { method: "POST", body: "{}" }); notify(`Резервная копия создана: ${result.file}`); });
  views.organization();
}

function userForm(data) {
  return `<form id="userForm" class="inline-form"><h3>Новый пользователь</h3><input name="fullName" placeholder="Полное имя" required><input name="username" placeholder="Логин" required><input name="password" type="password" placeholder="Пароль от 12 символов" required><select name="roleId">${data.roles.map((role) => `<option value="${role.id}">${escapeHtml(role.name)}</option>`).join("")}</select><select name="unitId">${data.units.map((unit) => `<option value="${unit.id}">${escapeHtml(unit.name)}</option>`).join("")}</select><button type="submit">Добавить</button></form>`;
}

function employeeForm(data, employee = null) {
  const linkedIds = new Set(data.employees.filter((item) => item.id !== employee?.id).map((item) => Number(item.userId)));
  const users = data.users.filter((user) => !user.isArchived && !linkedIds.has(Number(user.id)));
  return `<form id="employeeForm" class="employee-form"><h3>${employee ? "Редактировать сотрудника" : "Привязать сотрудника к пользователю"}</h3><input type="hidden" name="employeeId" value="${employee?.id || ""}"><label>Пользователь<select name="userId" required><option value="">Выберите пользователя</option>${users.map((user) => `<option value="${user.id}" ${Number(employee?.userId) === Number(user.id) ? "selected" : ""}>${escapeHtml(user.fullName)} · ${escapeHtml(user.username)}</option>`).join("")}</select></label><label>ФИО<input name="fullName" maxlength="200" value="${escapeHtml(employee?.fullName || "")}" required></label><label>Дата рождения<input name="birthDate" type="date" value="${escapeHtml(employee?.birthDate || "")}"></label><label>Дата начала работы<input name="employmentStartDate" type="date" value="${escapeHtml(employee?.employmentStartDate || "")}" required></label><label>Телефон<input name="phone" type="tel" maxlength="40" value="${escapeHtml(employee?.phone || "")}"></label><label>Email<input name="email" type="email" maxlength="254" value="${escapeHtml(employee?.email || "")}"></label><div class="form-actions"><button type="submit">${employee ? "Сохранить" : "Добавить сотрудника"}</button>${employee ? '<button class="secondary" id="cancelEmployeeEdit" type="button">Отмена</button>' : ""}</div></form>`;
}

function bindOrganization() {
  document.querySelector("#organizationForm")?.addEventListener("submit", async (event) => { event.preventDefault(); await api("/api/admin/organization", { method: "PUT", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); notify("Настройки сохранены"); session.organization.name = event.currentTarget.elements.name.value; shellView(); navigate("/settings", true); });
}

function bindUserForm() {
  document.querySelector("#userForm")?.addEventListener("submit", async (event) => { event.preventDefault(); await api("/api/admin/users", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); notify("Пользователь создан"); renderSettings(document.querySelector("#content")); });
}

function bindEmployeeForm(data) {
  const showForm = (employee = null) => {
    document.querySelector("#employeeForm")?.replaceWith(fragment(employeeForm(data, employee)));
    bindEmployeeForm(data);
  };
  document.querySelectorAll("[data-edit-employee]").forEach((button) => button.addEventListener("click", () => {
    showForm(data.employees.find((item) => Number(item.id) === Number(button.dataset.editEmployee)));
  }));
  document.querySelector("#cancelEmployeeEdit")?.addEventListener("click", () => showForm());
  document.querySelector("#employeeForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    const employeeId = payload.employeeId;
    delete payload.employeeId;
    await api(employeeId ? `/api/admin/employees/${employeeId}` : "/api/admin/employees", { method: employeeId ? "PUT" : "POST", body: JSON.stringify(payload) });
    notify(employeeId ? "Данные сотрудника сохранены" : "Сотрудник привязан к пользователю");
    await renderSettings(document.querySelector("#content"));
    document.querySelector('[data-tab="employees"]')?.click();
  });
}

function bindRenovatioLinks() {
  document.querySelectorAll("[data-employee-renovatio]").forEach((select) => select.addEventListener("change", async () => {
    await api("/api/modules/renovatio/employee-link", { method: "PUT", body: JSON.stringify({ employeeProfileId: Number(select.dataset.employeeRenovatio), externalUserId: select.value }) });
    notify(select.value ? "Пользователь Renovatio связан с сотрудником" : "Связь с Renovatio удалена");
    await renderSettings(document.querySelector("#content"));
    document.querySelector('[data-tab="employees"]')?.click();
  }));
}

function fragment(html) {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.valueOf())) return "—";
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC" }).format(date);
}

function bindSidebarOrder() {
  document.querySelector("#moduleOrderForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const order = Object.entries(Object.fromEntries(new FormData(event.currentTarget))).sort((a, b) => Number(a[1]) - Number(b[1])).map(([id]) => id);
    await api("/api/admin/sidebar-order", { method: "PUT", body: JSON.stringify({ order }) });
    notify("Порядок модулей сохранен");
    modules = (await api("/api/modules")).modules;
    renderNavigation();
  });
}

function renderStatus(content, code, title, text) { content.innerHTML = `<section class="empty-state"><strong>${escapeHtml(code)}</strong><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></section>`; }

async function loadApplication() {
  const modulePayload = await api("/api/modules");
  modules = modulePayload.modules;
  shellView();
  scheduleSessionWarning();
  scheduleNavigationRefresh();
  await navigate(`${location.pathname}${location.search}`, true);
}

function scheduleNavigationRefresh() {
  clearInterval(navigationRefreshTimer);
  navigationRefreshTimer = setInterval(async () => {
    try { modules = (await api("/api/modules")).modules; renderNavigation(); }
    catch (error) { console.warn("Не удалось обновить счётчики навигации", error); }
  }, 30000);
}

function scheduleSessionWarning() {
  clearTimeout(sessionWarningTimer);
  const delay = new Date(session?.expiresAt || 0).getTime() - Date.now() - 10 * 60 * 1000;
  const warn = () => notify("Через 10 минут сессия завершится в 00:00. Убедитесь, что черновики сохранены.", "warning");
  if (delay <= 0) warn(); else sessionWarningTimer = setTimeout(warn, delay);
}

window.addEventListener("popstate", () => navigate(`${location.pathname}${location.search}`, true));

try {
  session = await api("/api/session");
  await loadApplication();
} catch {
  const status = await api("/api/platform/status").catch(() => ({ initialized: true }));
  loginView(status.initialized);
}
