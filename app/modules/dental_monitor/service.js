import { parseFollowup, parseOverview, parsePatientId, parseSettings, parseSync } from "./schema.js";

const STAGES = {
  consultation: { order: 1, label: "Консультация" },
  impression: { order: 2, label: "Слепок снят" },
  prosthesis: { order: 3, label: "Протез установлен" },
  crown: { order: 3, label: "Коронка установлена" }
};

export class DentalMonitorService {
  constructor({ storage, repository, audit, events, registry, platform }) {
    Object.assign(this, { storage, repository, audit, events, registry, platform });
  }

  overview(searchParams) {
    const filters = parseOverview(searchParams);
    const settings = this.repository.settings();
    const dateFrom = filters.dateFrom || shiftDate(filters.dateTo, -settings.lookbackDays);
    const visits = this.registry.call("dental_monitor", "visits", "timelineByDoctor",
      { doctorId: settings.doctorExternalId, dateFrom, dateTo: filters.dateTo }, { storage: this.storage });
    const patients = buildPatients(visits, settings, this.repository.followups(), filters.dateTo)
      .filter((patient) => matchesFilters(patient, filters));
    return {
      filters: { ...filters, dateFrom },
      settings,
      summary: summarize(patients),
      patients,
      source: {
        doctorId: settings.doctorExternalId,
        doctorName: settings.doctorName,
        visits: visits.length,
        consultationServiceIds: settings.consultationServiceIds,
        impressionServiceIds: settings.impressionServiceIds,
        prosthesisServiceIds: settings.prosthesisServiceIds,
        crownServiceIds: settings.crownServiceIds
      }
    };
  }

  async sync(input, context) {
    const range = parseSync(input);
    const settings = this.repository.settings();
    const chunks = [];
    for (const chunk of splitRange(range.dateFrom, range.dateTo, 30)) {
      const result = await this.registry.call("dental_monitor", "visits", "syncAppointmentsForPeriod",
        { ...chunk, doctorId: settings.doctorExternalId }, {
        storage: this.storage, audit: this.audit, events: this.events, registry: this.registry,
        platform: this.platform, user: context.user, requestId: context.requestId
      });
      chunks.push({
        ...chunk,
        visits: Number(result?.count ?? 0)
      });
    }
    const result = {
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      count: chunks.reduce((sum, chunk) => sum + chunk.visits, 0),
      chunks
    };
    this.audit.record({ actorUserId: context.user.id, action: "timeline.synced", moduleId: "dental_monitor",
      entityType: "doctor_timeline", entityId: this.repository.settings().doctorExternalId,
      details: range, requestId: context.requestId });
    return result;
  }

  saveSettings(input, context) {
    const current = this.repository.settings();
    this.repository.saveSettings(parseSettings(input, current), context.user.id);
    this.audit.record({ actorUserId: context.user.id, action: "settings.updated", moduleId: "dental_monitor",
      entityType: "settings", entityId: "1", requestId: context.requestId });
    return this.repository.settings();
  }

  saveFollowup(patientIdInput, input, context) {
    const patientId = parsePatientId(patientIdInput);
    const payload = parseFollowup(input);
    this.storage.transaction((tx) => {
      const repository = new this.repository.constructor(tx);
      repository.saveFollowup(patientId, payload, context.user.id);
      this.events.enqueue({ eventType: "dental_monitor.patient.followup_updated.v1", producer: "dental_monitor",
        actorUserId: context.user.id, organizationId: context.user.organization_id,
        entityId: patientId, payload: { nextContactDate: payload.nextContactDate, archived: payload.archived } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "patient.followup_updated", moduleId: "dental_monitor",
      entityType: "patient", entityId: patientId, requestId: context.requestId });
    return { ok: true };
  }
}

function buildPatients(visits, settings, followups, today) {
  const followupByPatient = new Map(followups.map((item) => [String(item.patientId), item]));
  const groups = new Map();
  for (const visit of visits) {
    const patientId = String(visit.patientId || "").trim();
    if (!patientId) continue;
    const events = stageEvents(visit, settings);
    if (!events.length) continue;
    const patient = groups.get(patientId) || {
      patientId, patientNumber: visit.patientNumber || "", patientName: visit.patientName || "Без имени",
      patientPhone: visit.patientPhone || "", events: []
    };
    patient.patientName = visit.patientName || patient.patientName;
    patient.patientPhone = visit.patientPhone || patient.patientPhone;
    patient.patientNumber = visit.patientNumber || patient.patientNumber;
    patient.events.push(...events);
    groups.set(patientId, patient);
  }
  return [...groups.values()]
    .filter((patient) => patient.events.some((event) => event.stage === "consultation"))
    .map((patient) => finalizePatient(patient, settings, followupByPatient.get(patient.patientId), today))
    .sort(patientSort);
}

function stageEvents(visit, settings) {
  const events = [];
  for (const service of Array.isArray(visit.services) ? visit.services : []) {
    const serviceId = String(service?.id ?? service?.service_id ?? "");
    const title = String(service?.title || "").trim();
    const invoiceNumber = String(service?.invoice_number || "").trim();
    if (!invoiceNumber) continue;
    const stage = detectStage(serviceId, title, settings);
    if (!stage) continue;
    events.push({
      stage, stageLabel: STAGES[stage].label, date: visit.visitDate, appointmentId: visit.appointmentId,
      serviceId, serviceTitle: title, invoiceNumber, invoiced: Boolean(invoiceNumber)
    });
  }
  return events;
}

function detectStage(serviceId, title, settings) {
  if (settings.crownServiceIds.includes(serviceId) ||
      /восстановлен.*коронк.*(цельнолит|металлокерами|диоксид.*циркон)/i.test(title)) return "crown";
  if (settings.prosthesisServiceIds.includes(serviceId) || /протезирован.*(полн|частич|бюгел)/i.test(title)) return "prosthesis";
  if (settings.impressionServiceIds.includes(serviceId) ||
      /(снят.*отиск|слепок).*(а[- ]?силикон|с[- ]?силикон|альгинат)/i.test(title)) return "impression";
  if (settings.consultationServiceIds.includes(serviceId) || /консультац.*стоматолог.*ортопед/i.test(title)) return "consultation";
  return null;
}

function finalizePatient(patient, settings, followup = {}, today) {
  patient.events.sort((a, b) => a.date.localeCompare(b.date) || STAGES[a.stage].order - STAGES[b.stage].order);
  const firstConsultationDate = patient.events.find((event) => event.stage === "consultation")?.date || null;
  patient.events = patient.events.filter((event) => event.date >= firstConsultationDate);
  let current = null;
  for (const event of patient.events) {
    if (event.stage === "consultation") current = event;
    else if (event.stage === "impression" && (!current || !["prosthesis", "crown"].includes(current.stage))) current = event;
    else if (["prosthesis", "crown"].includes(event.stage)) current = event;
  }
  const waitDays = current?.stage === "consultation" ? settings.consultationWaitDays
    : current?.stage === "impression" ? settings.impressionWaitDays : null;
  const dueDate = waitDays ? shiftDate(current.date, waitDays) : null;
  const daysWaiting = current ? dateDiff(current.date, today) : 0;
  const completed = ["prosthesis", "crown"].includes(current?.stage);
  const state = completed ? "completed" : dueDate && dueDate < today ? "overdue" : "watch";
  const completionType = completed ? current.stage : null;
  return {
    ...patient, currentStage: current?.stage || "", currentStageLabel: current?.stageLabel || "",
    firstConsultationDate, lastStageDate: current?.date || null, dueDate, daysWaiting, state, completionType,
    nextExpected: completed ? "Лечение завершено"
      : state === "overdue" ? "Позвонить и пригласить на установку"
      : current?.stage === "impression" ? "Контролировать изготовление после слепка"
      : "Контролировать изготовление после консультации",
    nextContactDate: followup.nextContactDate || null, note: followup.note || "",
    archived: Boolean(followup.archived)
  };
}

function matchesFilters(patient, filters) {
  if (patient.archived && filters.status !== "all") return false;
  if (filters.status === "crown" && patient.completionType !== "crown") return false;
  else if (filters.status === "prosthesis" && patient.completionType !== "prosthesis") return false;
  else if (filters.status && !["all", "crown", "prosthesis"].includes(filters.status) && patient.state !== filters.status) return false;
  if (filters.consultationDateFrom && (!patient.firstConsultationDate || patient.firstConsultationDate < filters.consultationDateFrom)) return false;
  if (filters.consultationDateTo && (!patient.firstConsultationDate || patient.firstConsultationDate > filters.consultationDateTo)) return false;
  if (!filters.search) return true;
  const haystack = `${patient.patientName} ${patient.patientPhone} ${patient.patientNumber}`.toLowerCase();
  return haystack.includes(filters.search.toLowerCase());
}
function summarize(patients) {
  return {
    total: patients.length,
    overdue: patients.filter((item) => item.state === "overdue").length,
    watch: patients.filter((item) => item.state === "watch").length,
    completed: patients.filter((item) => item.state === "completed").length,
    crowns: patients.filter((item) => item.completionType === "crown").length,
    prostheses: patients.filter((item) => item.completionType === "prosthesis").length
  };
}
function patientSort(left, right) {
  const order = { overdue: 0, watch: 1, completed: 2 };
  return order[left.state] - order[right.state] || String(left.dueDate || "9999").localeCompare(String(right.dueDate || "9999"));
}
function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + Number(days));
  return date.toISOString().slice(0, 10);
}
function dateDiff(from, to) {
  return Math.max(0, Math.floor((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000));
}

function splitRange(dateFrom, dateTo, maxDifferenceDays) {
  const chunks = [];
  let start = dateFrom;
  while (start <= dateTo) {
    const end = minDate(shiftDate(start, maxDifferenceDays), dateTo);
    chunks.push({ dateFrom: start, dateTo: end });
    start = shiftDate(end, 1);
  }
  return chunks;
}

function minDate(left, right) {
  return left < right ? left : right;
}
