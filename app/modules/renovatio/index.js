let stylesLoaded = false;

function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/renovatio/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}

export async function mount(ctx) {
  loadStyles();
  const data = await ctx.api("/api/modules/renovatio/overview");
  ctx.app.innerHTML = `<header class="page-header"><div><p class="eyebrow">Интеграции</p><h1>Renovatio МИС</h1><p>Подключение к API, синхронизация сотрудников МИС и контроль локального справочника.</p></div>${ctx.can("renovatio.manage") ? '<button id="syncRenovatio" type="button">Получить пользователей</button>' : ""}</header>
    <section class="summary-strip"><div><strong>${data.summary.users}</strong><span>пользователей загружено</span></div><div><strong>${data.summary.activeUsers}</strong><span>активных пользователей</span></div><div><strong>${data.summary.lastSyncAt ? formatDateTime(data.summary.lastSyncAt) : "—"}</strong><span>последняя синхронизация</span></div></section>
    <div class="renovatio-layout"><section class="section compact"><header><h2>Настройки API</h2><span>${data.settings.hasApiKey ? "ключ сохранён" : "ключ не задан"}</span></header><form id="renovatioSettings" class="stack-form"><label>Base URL<input name="baseUrl" type="url" value="${escapeValue(data.settings.baseUrl)}" required></label><label>Версия API<input name="apiVersion" value="${escapeValue(data.settings.apiVersion || "")}" placeholder="Необязательно"></label><label>Метод пользователей<input name="usersMethod" value="${escapeValue(data.settings.usersMethod)}" required></label><label>API-ключ<input name="apiKey" type="password" value="" placeholder="${data.settings.hasApiKey ? "Оставьте пустым, чтобы сохранить текущий" : "Введите API-ключ"}"></label><button type="submit" ${ctx.can("renovatio.manage") ? "" : "disabled"}>Сохранить</button></form></section>
    <section class="section"><header><h2>Пользователи Renovatio</h2><span>${data.users.length}</span></header><div class="table-wrap"><table><thead><tr><th>ФИО</th><th>Роли</th><th>Телефон</th><th>Email</th><th>Статус</th></tr></thead><tbody>${data.users.map((user) => `<tr><td><strong>${escapeValue(user.name)}</strong><small>ID ${escapeValue(user.externalUserId)}</small></td><td>${escapeValue(user.roleTitles.join(", ") || user.professionTitles.join(", ") || "—")}</td><td>${escapeValue(user.phone || "—")}</td><td>${escapeValue(user.email || "—")}</td><td>${user.isDeleted ? "Удалён" : "Активен"}</td></tr>`).join("") || '<tr><td colspan="5" class="muted">Пользователи ещё не загружены.</td></tr>'}</tbody></table></div></section></div>`;
  document.querySelector("#renovatioSettings")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await ctx.api("/api/modules/renovatio/settings", { method: "PUT", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
    ctx.notify("Настройки Renovatio сохранены");
    await mount(ctx);
  });
  document.querySelector("#syncRenovatio")?.addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    try {
      const result = await ctx.api("/api/modules/renovatio/sync-users", { method: "POST", body: "{}" });
      ctx.notify(`Получено пользователей: ${result.count}`);
      await mount(ctx);
    } finally { event.currentTarget.disabled = false; }
  });
  return () => {};
}

function formatDateTime(value) { return new Date(value).toLocaleString("ru-RU"); }
function escapeValue(value) { return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }
