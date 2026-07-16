export const manifest = Object.freeze({
  id: "administrators",
  version: "1.3.0",
  schemaVersion: 4,
  label: "Администраторы",
  description: "График работы, настройки KPI, расчет зарплаты администраторов и подключение к МИС Renovatio.",
  owner: "operations",
  nav: { path: "/administrators", icon: "calendar-days", group: "Работа", order: 100, hidden: false },
  settings: { label: "Администраторы и МИС", path: "/administrators", permission: "administrators.manage", order: 100 },
  client: { entry: "/modules/administrators/index.js" },
  server: { apiPrefix: "/api/modules/administrators" },
  permissions: [
    { id: "administrators.view", label: "Просмотр администраторов" },
    { id: "administrators.manage", label: "Управление администраторами и графиком" },
    { id: "administrators.payroll", label: "Расчет зарплаты администраторов" },
    { id: "administrators.integration", label: "Настройка интеграции с МИС" }
  ],
  requiredPermission: "administrators.view",
  dependencies: [],
  publishes: ["administrators.schedule.updated.v1", "administrators.schedule.autofilled.v1", "administrators.payroll.updated.v1"],
  subscribes: []
});
