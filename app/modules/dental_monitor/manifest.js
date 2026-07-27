export const manifest = Object.freeze({
  id: "dental_monitor",
  version: "0.3.0",
  schemaVersion: 3,
  label: "Стоматологический монитор",
  description: "Контроль пациентов между консультацией, снятием слепка и установкой протеза или коронки.",
  owner: "dental_operations",
  nav: { path: "/dental-monitor", icon: "activity", group: "Работа", order: 150, hidden: false },
  settings: {
    label: "Настройки стоматологического монитора",
    path: "/dental-monitor?view=settings",
    permission: "dental_monitor.manage",
    order: 150
  },
  client: { entry: "/modules/dental_monitor/index.js" },
  server: { apiPrefix: "/api/modules/dental-monitor" },
  permissions: [
    { id: "dental_monitor.view", label: "Просмотр стоматологического монитора" },
    { id: "dental_monitor.sync", label: "Синхронизация стоматологических визитов" },
    { id: "dental_monitor.manage", label: "Настройка мониторинга и заметки по пациентам" }
  ],
  requiredPermission: "dental_monitor.view",
  dependencies: [{ id: "visits" }],
  publishes: ["dental_monitor.patient.followup_updated.v1"],
  subscribes: ["visits.appointments.synced.v1"]
});
