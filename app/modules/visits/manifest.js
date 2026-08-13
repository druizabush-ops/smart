export const manifest = Object.freeze({
  id: "visits",
  version: "1.1.0",
  schemaVersion: 2,
  label: "Визиты",
  description: "Локальный кэш визитов из МИС Renovatio, просмотр, фильтрация и подготовка аналитики.",
  owner: "operations",
  nav: { path: "/visits", icon: "clipboard-list", group: "Работа", order: 180, hidden: false },
  client: { entry: "/modules/visits/index.js" },
  server: { apiPrefix: "/api/modules/visits" },
  permissions: [
    { id: "visits.view", label: "Просмотр визитов" },
    { id: "visits.sync", label: "Синхронизация визитов и финансовых данных" }
  ],
  requiredPermission: "visits.view",
  dependencies: [{ id: "renovatio" }, { id: "finances" }],
  publishes: ["visits.appointments.synced.v1"],
  subscribes: []
});
