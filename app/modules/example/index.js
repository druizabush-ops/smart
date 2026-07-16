let stylesLoaded = false;

function loadStyles() {
  if (stylesLoaded) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/modules/example/styles.css";
  document.head.append(link);
  stylesLoaded = true;
}

export async function mount(ctx) {
  loadStyles();
  const data = await ctx.api("/api/modules/example/items");
  ctx.app.innerHTML = `<header class="page-header"><div><p class="eyebrow">Module SDK</p><h1>Пример модуля</h1><p>Изолированный CRUD для проверки подключения новых модулей.</p></div></header>
    <div class="example-layout"><section class="section"><header><h2>Записи</h2><span>${data.items.length}</span></header><div class="example-items">${data.items.map((item) => `<article><div><strong>${escapeValue(item.title)}</strong><p>${escapeValue(item.note || "Без примечания")}</p><small>${new Date(item.updatedAt).toLocaleString("ru-RU")}</small></div>${ctx.can("example.edit") ? `<button class="icon-button danger" data-archive="${item.id}" title="Архивировать" aria-label="Архивировать">×</button>` : ""}</article>`).join("") || "<p class=\"muted\">Записей пока нет.</p>"}</div></section>
    ${ctx.can("example.edit") ? `<section class="section compact"><header><h2>Новая запись</h2></header><form id="exampleForm" class="stack-form"><label>Название<input name="title" maxlength="120" required></label><label>Примечание<textarea name="note" maxlength="2000" rows="5"></textarea></label><button type="submit">Создать</button></form></section>` : ""}</div>`;
  let disposed = false;
  const refresh = () => { if (!disposed) mount(ctx); };
  document.querySelector("#exampleForm")?.addEventListener("submit", async (event) => { event.preventDefault(); await ctx.api("/api/modules/example/items", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); ctx.notify("Запись создана"); refresh(); });
  document.querySelectorAll("[data-archive]").forEach((button) => button.addEventListener("click", async () => { await ctx.api(`/api/modules/example/items/${button.dataset.archive}`, { method: "DELETE", body: "{}" }); ctx.notify("Запись перенесена в архив"); refresh(); }));
  return () => { disposed = true; };
}

function escapeValue(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
