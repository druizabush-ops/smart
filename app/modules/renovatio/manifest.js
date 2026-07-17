export const manifest = Object.freeze({
  id: "renovatio",
  version: "1.0.0",
  schemaVersion: 1,
  label: "Интеграция с МИС",
  description: "Подключение к Renovatio, синхронизация пользователей и связь с сотрудниками.",
  owner: "platform_integrations",
  nav: { path: "/renovatio", icon: "link", group: "Управление", order: 800, hidden: false },
  settings: { label: "Интеграция Renovatio", path: "/renovatio", permission: "renovatio.manage", order: 800 },
  client: { entry: "/modules/renovatio/index.js" },
  server: { apiPrefix: "/api/modules/renovatio" },
  permissions: [
    { id: "renovatio.view", label: "Просмотр данных Renovatio" },
    { id: "renovatio.manage", label: "Настройка и синхронизация Renovatio" },
    { id: "renovatio.link", label: "Связь пользователей Renovatio с сотрудниками" }
  ],
  requiredPermission: "renovatio.view",
  dependencies: [],
  publishes: ["renovatio.users.synced.v1", "renovatio.employee.linked.v1"],
  subscribes: []
});
