export const manifest = Object.freeze({
  id: "lab_monitor",
  version: "1.0.0",
  schemaVersion: 0,
  label: "Лаборатория",
  description: "Мониторинг лабораторных визитов, результатов и доставки пациентам.",
  owner: "operations",
  nav: { path: "/lab-monitor", icon: "flask-conical", group: "Работа", order: 190, hidden: false },
  client: { entry: "/modules/lab_monitor/index.js" },
  server: { apiPrefix: "/api/modules/lab_monitor" },
  permissions: [
    { id: "lab_monitor.view", label: "Просмотр лабораторного монитора" },
    { id: "lab_monitor.manage", label: "Управление лабораторным монитором" }
  ],
  requiredPermission: "lab_monitor.view",
  dependencies: [{ id: "renovatio" }, { id: "visits" }],
  publishes: [],
  subscribes: []
});
