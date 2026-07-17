export const manifest = Object.freeze({
  id: "finances",
  version: "1.0.0",
  schemaVersion: 1,
  label: "Финансы",
  description: "Локальный кэш платежей, счетов и услуг счетов из МИС Renovatio.",
  owner: "finance_operations",
  nav: { path: "/finances", icon: "wallet-cards", group: "Работа", order: 220, hidden: false },
  client: { entry: "/modules/finances/index.js" },
  server: { apiPrefix: "/api/modules/finances" },
  permissions: [
    { id: "finances.view", label: "Просмотр финансовых данных" },
    { id: "finances.sync", label: "Синхронизация финансовых данных" }
  ],
  requiredPermission: "finances.view",
  dependencies: [{ id: "renovatio" }],
  publishes: ["finances.synced.v1"],
  subscribes: []
});
