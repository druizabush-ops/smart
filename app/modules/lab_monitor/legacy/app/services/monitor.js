const { currentMonthRange, formatDate } = require("./misClient");
const { mapWithConcurrency } = require("./http");

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return Object.values(value).map(textOf).join(" ");
  return String(value);
}

function detectLabRequest(appointment, config) {
  const services = asArray(appointment.services);
  if (services.length === 0) return false;

  const keywords = asArray(config.labServiceKeywords).map((item) => String(item).toLowerCase());
  return services.some((service) => {
    const professionTitle = String(service.profession_title || "").toLowerCase();
    const code = String(service.code || "").toLowerCase();
    if (professionTitle.includes("лаборатор")) return true;
    if (code.startsWith("лаб_")) return true;

    const haystack = textOf(service).toLowerCase();
    return keywords.some((keyword) => keyword && haystack.includes(keyword));
  });
}

function isCanceledStatus(status, statusId) {
  const value = String(status || "").toLowerCase();
  return (
    String(statusId || "") === "5" ||
    value === "refused" ||
    value === "canceled" ||
    value === "cancelled" ||
    value.includes("отмен")
  );
}

function isWeaponServices(services) {
  return asArray(services).some((service) => {
    const text = [service.code, service.title, service.name].filter(Boolean).join(" ");
    return text.includes("ОР_ЛБ1") || text.includes("ОР_ЛБ2") || text.includes("Оружие -");
  });
}

function isCanceledVisit(visit) {
  return visit.isCanceled === true || isCanceledStatus(visit.status, visit.statusId);
}

function isWeaponVisit(visit) {
  return visit.isWeapon === true || isWeaponServices(visit.services || []);
}

function unique(values) {
  return [...new Set(values.filter((value) => value !== undefined && value !== null && value !== ""))];
}

function safeFilename(value) {
  return String(value || "result")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function formatFilenameDate(value) {
  const fallback = new Date();
  const text = String(value || "").trim();
  const ru = text.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  const date = ru ? new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1])) : new Date(text || fallback);
  const valid = Number.isNaN(date.getTime()) ? fallback : date;
  const pad = (item) => String(item).padStart(2, "0");
  return `${pad(valid.getDate())}.${pad(valid.getMonth() + 1)}.${valid.getFullYear()}`;
}

function resultFilename(visit) {
  const patientName = visit.patientName || "Пациент";
  const date = formatFilenameDate(visit.timeStart || visit.dateCreated || visit.resultReadyAt || visit.resultDate);
  return `${safeFilename(`СМАРТ - Результаты ЛИ - ${patientName} - ${date}`)}.pdf`;
}

function chunks(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appointmentLoadRange(config, state, now = new Date()) {
  const hasLocalVisits = Object.keys(state?.visits || {}).length > 0;
  if (!hasLocalVisits) {
    return { ...currentMonthRange(config, now), loadMode: "initial" };
  }

  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59);
  const lastLoadAt = new Date(state?.visitLoad?.at || "");
  const hasValidLastLoad = !Number.isNaN(lastLoadAt.getTime()) && lastLoadAt <= now;
  const from = hasValidLastLoad
    ? new Date(lastLoadAt.getFullYear(), lastLoadAt.getMonth(), lastLoadAt.getDate(), 0, 0)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0);
  const overlapDays = hasValidLastLoad ? 2 : Math.min(30, Math.max(1, Number(config.lookbackDays || 14)));
  from.setDate(from.getDate() - overlapDays);
  return {
    from,
    to,
    dateFrom: `${formatDate(from)} 00:00`,
    dateTo: `${formatDate(to)} 23:59`,
    loadMode: "incremental",
  };
}

function extractPatientKey(appointment) {
  const patientData = appointment.patient_data || {};
  return (
    appointment.patient_key ||
    appointment.patientKey ||
    patientData.patient_key ||
    patientData.patientKey ||
    patientData.key ||
    ""
  );
}

function normalizeAppointment(appointment, config) {
  const patientData = appointment.patient_data || {};
  const services = asArray(appointment.services);
  const patientName =
    appointment.patient_name ||
    [patientData.last_name, patientData.first_name, patientData.third_name].filter(Boolean).join(" ");

  return {
    id: String(appointment.id),
    dateCreated: appointment.date_created,
    timeStart: appointment.time_start,
    timeEnd: appointment.time_end,
    clinicId: appointment.clinic_id,
    clinic: appointment.clinic,
    doctorId: appointment.doctor_id,
    doctor: appointment.doctor,
    patientId: appointment.patient_id,
    patientKey: extractPatientKey(appointment),
    patientNumber: appointment.patient_number,
    patientName,
    patientBirthDate: appointment.patient_birth_date,
    patientPhone: appointment.patient_phone || patientData.mobile || patientData.phone,
    patientEmail: appointment.patient_email || patientData.email,
    status: appointment.status,
    statusId: appointment.status_id,
    services,
    invoiceIds: unique(services.map((service) => service.invoice_id)),
    invoiceNumbers: unique(services.map((service) => service.invoice_number)),
    hasLabRequest: detectLabRequest(appointment, config),
    isCanceled: isCanceledStatus(appointment.status, appointment.status_id),
    isWeapon: isWeaponServices(services),
    rawAppointment: appointment,
  };
}

function normalizePdfFiles(details, visit) {
  const filename = resultFilename(visit);
  return asArray(details.pdf_files)
    .map((item) => {
      if (typeof item === "string") {
        return { name: filename, base64: item };
      }
      return {
        name: filename,
        base64: item.content || item.file_content || item.pdf_content || item.base64 || "",
      };
    })
    .filter((item) => item.base64);
}

function stripHtml(value) {
  return String(value || "")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function asObjectList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : Object.values(value);
}

function buildLabFileUrl(fileName, config) {
  if (!fileName) return "";
  if (/^https?:\/\//i.test(fileName)) return fileName;
  const base = String(config.labFilesBaseUrl || "https://files.rnova.org").replace(/\/+$/, "");
  return `${base}/${String(fileName).replace(/^\/+/, "")}`;
}

function fillTemplate(template, values) {
  if (!template) return "";
  return String(template).replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(values[key] || ""));
}

function findWidgetRequest(response, visit) {
  const requests = asObjectList(response.requestList);
  const labRequestNumber = String(visit.labRequestNumber || visit.orderId || "");
  if (labRequestNumber) {
    const exact = requests.find((request) => String(request.orderNumber || "") === labRequestNumber);
    if (exact) return exact;
  }
  return requests.find((request) => String(request.messageId || "") === String(visit.labMessageId || ""));
}

async function pdfFilesFromUrls(client, urls, visit) {
  const files = [];
  for (const [index, url] of unique(urls).entries()) {
    const buffer = await client.downloadPdf(url);
    files.push({
      name: index === 0 ? resultFilename(visit) : resultFilename({ ...visit, patientName: `${visit.patientName || "Пациент"} ${index + 1}` }),
      base64: buffer.toString("base64"),
      sourceUrl: url,
    });
  }
  return files;
}

function resultMatchesAppointment(details, appointmentId) {
  return details.appointment_id && String(details.appointment_id) === String(appointmentId);
}

function extractLabDetailPatch(detail) {
  const services = asArray(detail.services);
  const labRequests = unique([
    detail.lab_request_data?.number,
    ...services.map((service) => service.lab_request),
  ]);
  const labs = [
    ...new Map(
      services
        .filter((service) => service.lab_data)
        .map((service) => [service.lab_data.id, service.lab_data]),
    ).values(),
  ];
  const sampleList = asArray(detail.lab_request_data?.sampleList);

  return {
    labRequestNumber: labRequests[0] || "",
    labRequestNumbers: labRequests,
    labRequestData: detail.lab_request_data || null,
    labSamples: sampleList,
    labId: labs[0]?.id || services.find((service) => service.lab_id)?.lab_id || "",
    labTitle: labs[0]?.title || "",
    labDate: detail.lab_date || "",
    labDays: detail.lab_days || "",
    invoiceIds: unique([detail.invoice_id, detail.invoice?.id]),
    invoiceNumbers: unique([detail.invoice?.number]),
    rawInternalDetailLoadedAt: new Date().toISOString(),
  };
}

function mergeUniquePatch(existing, patch) {
  return {
    ...patch,
    invoiceIds: unique([...(existing.invoiceIds || []), ...(patch.invoiceIds || [])]),
    invoiceNumbers: unique([...(existing.invoiceNumbers || []), ...(patch.invoiceNumbers || [])]),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFirstSentAt(visit) {
  return (
    visit.firstSentAt ||
    visit.emailSentAt ||
    visit.messengerPdfCopiedAt ||
    visit.messengerOpenedAt ||
    visit.manualSentAt ||
    visit.printedAt ||
    ""
  );
}

function isOlderThan(dateValue, ageMs) {
  const date = new Date(dateValue);
  return !Number.isNaN(date.getTime()) && Date.now() - date.getTime() >= ageMs;
}

function isInternalSessionError(error) {
  const message = String(error?.message || "").toLowerCase();
  return (
    message.includes("session cookie is not configured") ||
    message.includes("session expired") ||
    message.includes("login/logout") ||
    message.includes("site/login") ||
    message.includes("site/logout")
  );
}

function cleanupStoredPdfs(store, reason = "cleanup") {
  const config = store.getConfig();
  const retentionMs = Number(config.resultPdfRetentionDays ?? 1) * 24 * 60 * 60 * 1000;
  const summary = { reason, checked: 0, removed: 0 };
  if (retentionMs < 0) return summary;

  for (const visit of Object.values(store.getState().visits || {})) {
    if (!visit.pdfFiles?.length) continue;
    const firstSentAt = getFirstSentAt(visit);
    if (!firstSentAt) continue;
    summary.checked += 1;
    if (isOlderThan(firstSentAt, retentionMs)) {
      store.deleteVisitPdfs(visit.id);
      store.updateVisit(visit.id, { resultPdfPurgedAt: new Date().toISOString() });
      summary.removed += 1;
    }
  }

  if (summary.removed > 0) {
    store.addLog("cleanup", "Old local result PDFs removed after send retention", summary);
  }
  return summary;
}

async function checkWidgetStatus({ visit, config, client }) {
  if (!visit.patientId || !(visit.labRequestNumber || visit.orderId)) {
    return { skipped: true };
  }

  const response = await client.getLabWidgetList(visit.patientId);
  const request = findWidgetRequest(response, visit);
  if (!request) {
    return {
      ready: false,
      patch: {
        resultStatus: "lab_request_not_found",
        lastError: `Lab request ${visit.labRequestNumber || visit.orderId} was not found in widget response`,
      },
    };
  }

  const orderNumber = String(request.orderNumber || visit.labRequestNumber || visit.orderId || "");
  const dateList = request.dateList || {};
  const resultDate = stripHtml(dateList.result || dateList.lastAction);
  const pdfUrls = asObjectList(request.filenamePDFList).map((fileName) => buildLabFileUrl(fileName, config));

  if (config.labResultPdfUrlTemplate) {
    pdfUrls.push(
      fillTemplate(config.labResultPdfUrlTemplate, {
        appointmentId: visit.id,
        patientId: visit.patientId,
        orderNumber,
        labRequestNumber: orderNumber,
        messageId: request.messageId,
      }),
    );
  }

  const basePatch = {
    labRequestNumber: orderNumber,
    labMessageId: request.messageId,
    labWidgetState: response.state,
    labWidgetStatus: request.status || null,
    labWidgetDateList: dateList,
    labResultDate: resultDate,
    resultDate: resultDate || visit.resultDate || "",
    lastCheckedAt: new Date().toISOString(),
    lastError: null,
  };

  if (pdfUrls.filter(Boolean).length) {
    const pdfFiles = await pdfFilesFromUrls(client, pdfUrls.filter(Boolean), visit);
    return {
      ready: pdfFiles.length > 0,
      patch: {
        ...basePatch,
        ready: pdfFiles.length > 0,
        resultStatus: pdfFiles.length > 0 ? "ready" : "result_without_pdf",
        resultReadyAt: pdfFiles.length > 0 ? visit.resultReadyAt || new Date().toISOString() : visit.resultReadyAt || "",
        resultUrl: pdfUrls[0],
        pdfFiles,
      },
    };
  }

  const hasResultDate = Boolean(resultDate);
  return {
    ready: false,
    patch: {
      ...basePatch,
      ready: false,
      resultStatus: hasResultDate ? "result_seen_no_pdf" : "pending",
      lastError: hasResultDate
        ? "Lab widget has a result date, but no PDF URL. Need the PDF/download endpoint from Renovatio."
        : null,
    },
  };
}

function createMonitor({ store, getClient }) {
  let timer = null;
  let running = false;
  let cycleRunning = false;
  let lastStartedAt = null;
  let lastFinishedAt = null;
  let lastError = null;
  const tasks = {};

  function beginTask(name, total = 0) {
    tasks[name] = {
      status: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      completed: 0,
      total: Number(total || 0),
      error: null,
    };
  }

  function progressTask(name, completed, total) {
    if (!tasks[name]) beginTask(name, total);
    tasks[name].completed = Number(completed || 0);
    if (total !== undefined) tasks[name].total = Number(total || 0);
  }

  function finishTask(name, status, error = null) {
    if (!tasks[name]) beginTask(name);
    tasks[name].status = status;
    tasks[name].finishedAt = new Date().toISOString();
    tasks[name].error = error ? String(error.message || error) : null;
  }

  async function loadVisitsNow(reason = "manual-load") {
    if (running) return { skipped: true, reason: "sync already running" };
    running = true;
    lastStartedAt = new Date().toISOString();
    lastError = null;

    const config = store.getConfig();
    const client = getClient();
    const range = appointmentLoadRange(config, store.getState());
    const operationStartedAt = Date.now();
    beginTask("loadVisits");
    const summary = {
      runId: `load-${operationStartedAt}-${Math.random().toString(16).slice(2, 8)}`,
      reason,
      mode: "load-visits",
      loadMode: range.loadMode,
      rangeFrom: range.dateFrom,
      rangeTo: range.dateTo,
      appointments: 0,
      tracked: 0,
      skipped: 0,
    };

    try {
      const appointments = await client.getAppointments(range);
      summary.appointments = asArray(appointments).length;
      progressTask("loadVisits", 0, summary.appointments);

      const loadedTrackedIds = [];
      for (const appointment of asArray(appointments)) {
        const visit = normalizeAppointment(appointment, config);
        if (!visit.hasLabRequest) {
          summary.skipped += 1;
          progressTask("loadVisits", summary.tracked + summary.skipped, summary.appointments);
          continue;
        }

        const existing = store.getVisit(visit.id);
        store.upsertVisit({
          ...visit,
          dateCreated: existing?.dateCreated || visit.dateCreated || "",
          isCanceled: visit.isCanceled,
          isWeapon: visit.isWeapon,
          weaponSentToLabAt: existing?.weaponSentToLabAt || "",
          weaponGivenToPatientAt: existing?.weaponGivenToPatientAt || "",
          labRequestNumber: existing?.labRequestNumber || visit.labRequestNumber || "",
          labRequestNumbers: existing?.labRequestNumbers || visit.labRequestNumbers || [],
          labRequestData: existing?.labRequestData || visit.labRequestData || null,
          labSamples: existing?.labSamples || visit.labSamples || [],
          labId: existing?.labId || visit.labId || "",
          labTitle: existing?.labTitle || visit.labTitle || "",
          labDate: existing?.labDate || visit.labDate || "",
          labDays: existing?.labDays || visit.labDays || "",
          labMessageId: existing?.labMessageId || visit.labMessageId || "",
          labWidgetState: existing?.labWidgetState || visit.labWidgetState || "",
          labWidgetStatus: existing?.labWidgetStatus || visit.labWidgetStatus || null,
          labWidgetDateList: existing?.labWidgetDateList || visit.labWidgetDateList || null,
          resultUrl: existing?.resultUrl || visit.resultUrl || "",
          resultDate: existing?.resultDate || visit.resultDate || "",
          resultReadyAt: existing?.resultReadyAt || visit.resultReadyAt || "",
          pdfFiles: existing?.pdfFiles || visit.pdfFiles || [],
          ready: Boolean(existing?.ready),
          resultStatus: existing?.resultStatus || "pending",
          loadedAt: existing?.loadedAt || new Date().toISOString(),
          lastError: existing?.lastError || null,
        });
        loadedTrackedIds.push(visit.id);
        summary.tracked += 1;
        progressTask("loadVisits", summary.tracked + summary.skipped, summary.appointments);
      }

      const trackedIds = unique(loadedTrackedIds).filter((id) => {
        const visit = store.getVisit(id);
        return visit?.hasLabRequest && !visit.clinicPickupAt && !isCanceledVisit(visit) && !isWeaponVisit(visit);
      });
      const serviceChunks = chunks(trackedIds, 80);
      for (let index = 0; index < serviceChunks.length; index += 1) {
        if (index > 0) await sleep(1200);
        const idChunk = serviceChunks[index];
        try {
          const servicesByAppointment = await client.getAppointmentServices(idChunk);
          for (const [appointmentId, services] of Object.entries(servicesByAppointment || {})) {
            const invoiceIds = unique(asArray(services).map((service) => service.invoice_id));
            const existing = store.getVisit(appointmentId);
            if (existing) {
              store.updateVisit(appointmentId, {
                invoiceIds: unique([...(existing.invoiceIds || []), ...invoiceIds]),
                servicesV2: asArray(services),
              });
            }
          }
        } catch (error) {
          summary.servicesError = error.message;
          store.addLog("warn", "Could not load appointment services", {
            reason,
            chunk: index + 1,
            totalChunks: serviceChunks.length,
            error: error.message,
          });
          break;
        }
      }

      summary.durationMs = Date.now() - operationStartedAt;
      store.setVisitLoad(summary);
      store.addLog("visit-load", "Visits loaded to local project DB", summary);
      finishTask("loadVisits", summary.servicesError ? "degraded" : "completed");
      if (summary.servicesError) {
        lastError = `Ошибка загрузки услуг визитов: ${summary.servicesError}`;
      }

      return summary;
    } catch (error) {
      finishTask("loadVisits", "failed", error);
      summary.durationMs = Date.now() - operationStartedAt;
      lastError = error.message;
      store.addLog("error", error.message, { reason });
      throw error;
    } finally {
      running = false;
      lastFinishedAt = new Date().toISOString();
    }
  }

  async function syncNow(reason = "timer") {
    if (running) return { skipped: true, reason: "sync already running" };
    running = true;
    lastStartedAt = new Date().toISOString();
    lastError = null;

    const config = store.getConfig();
    const client = getClient();
    const range = currentMonthRange(config);
    const dateFrom = formatDate(range.from);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateTo = formatDate(tomorrow);
      const visits = Object.values(store.getState().visits || {}).filter(
        (visit) => visit.hasLabRequest && !visit.clinicPickupAt && !visit.ready && !isCanceledVisit(visit) && !isWeaponVisit(visit),
      );
    const operationStartedAt = Date.now();
    beginTask("syncResults", visits.length);
    const summary = {
      runId: `sync-${operationStartedAt}-${Math.random().toString(16).slice(2, 8)}`,
      reason,
      mode: "status-only",
      checked: 0,
      ready: 0,
      widgetChecked: 0,
      widgetSeenNoPdf: 0,
      noPatientKey: 0,
      errors: 0,
    };

    try {
      await mapWithConcurrency(visits, config.syncConcurrency, async (visit) => {
        summary.checked += 1;
        progressTask("syncResults", summary.checked, visits.length);

        try {
          const widgetResult = await checkWidgetStatus({ visit, config, client });
          if (!widgetResult.skipped) {
            summary.widgetChecked += 1;
            const updated = store.updateVisit(visit.id, widgetResult.patch);
            if (widgetResult.ready) {
              summary.ready += 1;
              store.addLog("ready", `Lab result is ready: ${visit.patientName || visit.id}`, {
                appointmentId: visit.id,
                orderNumber: updated?.labRequestNumber,
                source: "lab-widget",
              });
              return;
            }
            if (widgetResult.patch?.resultStatus === "result_seen_no_pdf") {
              summary.widgetSeenNoPdf += 1;
              return;
            }
          }

          if (!visit.patientKey) {
            summary.noPatientKey += 1;
            store.updateVisit(visit.id, {
              resultStatus: visit.labRequestNumber ? "pending" : "needs_patient_key",
              lastCheckedAt: new Date().toISOString(),
              lastError: visit.labRequestNumber
                ? null
                : "API returns lab results only by patient_key. appointment data has patient_id, but no patient_key.",
            });
            return;
          }

          const results = await client.getPatientLabResults(visit.patientKey, dateFrom, dateTo);
          for (const result of asArray(results)) {
            const detailsRaw = await client.getPatientLabResultDetails(visit.patientKey, result);
            for (const details of asArray(detailsRaw)) {
              if (!resultMatchesAppointment(details, visit.id)) continue;

              const pdfFiles = normalizePdfFiles(details, visit);
              const ready = pdfFiles.length > 0;
              store.updateVisit(visit.id, {
                ready,
                resultStatus: ready ? "ready" : "result_without_pdf",
                resultReadyAt: ready ? visit.resultReadyAt || new Date().toISOString() : visit.resultReadyAt || "",
                resultId: result.result_id,
                filesCount: result.files_count,
                resultDate: result.date_created || details.date_created,
                labId: result.lab_id || details.lab_id,
                lab: result.lab || details.lab,
                orderId: details.order_id,
                results: asArray(details.results),
                pdfFiles,
                lastCheckedAt: new Date().toISOString(),
                lastError: null,
              });

              if (ready) {
                summary.ready += 1;
                store.addLog("ready", `Lab result is ready: ${visit.patientName || visit.id}`, {
                  appointmentId: visit.id,
                  resultId: result.result_id,
                  orderId: details.order_id,
                });
              }
            }
          }
        } catch (error) {
          summary.errors += 1;
          store.updateVisit(visit.id, {
            resultStatus: "error",
            lastCheckedAt: new Date().toISOString(),
            lastError: error.message,
          });
        }
      });

      summary.durationMs = Date.now() - operationStartedAt;
      store.markSync();
      cleanupStoredPdfs(store, "after-sync");
      store.addLog("sync", "Status sync finished", summary);
      finishTask("syncResults", summary.errors > 0 ? "degraded" : "completed");
      if (summary.errors > 0) {
        lastError = `Проверка статусов завершилась с ошибками: ${summary.errors}`;
      }
      return summary;
    } catch (error) {
      finishTask("syncResults", "failed", error);
      summary.durationMs = Date.now() - operationStartedAt;
      lastError = error.message;
      store.addLog("error", error.message, { reason });
      throw error;
    } finally {
      running = false;
      lastFinishedAt = new Date().toISOString();
    }
  }

  async function enrichLabRequestsNow(reason = "manual-enrich", allowWhileRunning = false) {
    if (running && !allowWhileRunning) return { skipped: true, reason: "sync already running" };
    const ownsRunningLock = !running;
    if (ownsRunningLock) {
      running = true;
      lastStartedAt = new Date().toISOString();
    }
    lastError = null;

    const config = store.getConfig();
    const client = getClient();
    const visits = Object.values(store.getState().visits || {}).filter(
      (visit) => visit.hasLabRequest && !visit.clinicPickupAt && !visit.labRequestNumber && !isCanceledVisit(visit) && !isWeaponVisit(visit),
    );
    const operationStartedAt = Date.now();
    beginTask("enrichRequests", visits.length);
    const summary = {
      runId: `enrich-${operationStartedAt}-${Math.random().toString(16).slice(2, 8)}`,
      reason,
      mode: "enrich-lab-requests",
      checked: 0,
      found: 0,
      empty: 0,
      errors: 0,
      sessionErrors: 0,
      aborted: false,
    };
    let consecutiveSessionErrors = 0;

    try {
      for (const visit of visits) {
        summary.checked += 1;
        progressTask("enrichRequests", summary.checked, visits.length);
        try {
          const detail = await client.getInternalAppointmentDetail(visit.id);
          const patch = extractLabDetailPatch(detail);
          if (patch.labRequestNumber) summary.found += 1;
          else summary.empty += 1;

          store.updateVisit(visit.id, {
            ...mergeUniquePatch(visit, patch),
            lastLabRequestCheckedAt: new Date().toISOString(),
            labRequestError: null,
          });
          consecutiveSessionErrors = 0;
        } catch (error) {
          summary.errors += 1;
          if (isInternalSessionError(error)) {
            summary.sessionErrors += 1;
            consecutiveSessionErrors += 1;
          } else {
            consecutiveSessionErrors = 0;
          }
          store.updateVisit(visit.id, {
            lastLabRequestCheckedAt: new Date().toISOString(),
            labRequestError: error.message,
          });
          if (consecutiveSessionErrors >= 3) {
            summary.aborted = true;
            summary.abortReason = "Too many consecutive internal session errors";
            break;
          }
        }

        if (config.internalRequestDelayMs) {
          await sleep(config.internalRequestDelayMs);
        }
      }

      summary.durationMs = Date.now() - operationStartedAt;
      store.addLog("lab-request-enrich", "Lab requests enriched from internal detail API", summary);
      finishTask("enrichRequests", summary.errors > 0 ? "degraded" : "completed");
      if (summary.errors > 0) {
        lastError = summary.aborted
          ? `Обновление заявок остановлено после ${summary.sessionErrors} ошибок сессии подряд. Проверьте Cookie сессии МИС.`
          : `Обновление заявок завершилось с ошибками: ${summary.errors}`;
      }
      return summary;
    } catch (error) {
      finishTask("enrichRequests", "failed", error);
      summary.durationMs = Date.now() - operationStartedAt;
      lastError = error.message;
      store.addLog("error", error.message, { reason });
      throw error;
    } finally {
      if (ownsRunningLock) {
        running = false;
        lastFinishedAt = new Date().toISOString();
      }
    }
  }

  async function refreshInformationNow(reason = "refresh-information") {
    if (cycleRunning) return { reason, mode: "refresh-information", skipped: true, skipReason: "refresh already running" };
    cycleRunning = true;
    beginTask("refreshCycle", 3);
    try {
      const load = await loadVisitsNow(`${reason}-load`);
      progressTask("refreshCycle", 1, 3);
      if (load?.skipped === true) {
        finishTask("refreshCycle", "skipped");
        return { reason, mode: "refresh-information", skipped: true, load, enrich: null, sync: null };
      }

      const enrich = store.getConfig().internalCookie
        ? await enrichLabRequestsNow(`${reason}-enrich`)
        : { skipped: true, reason: "internal MIS session cookie is not configured" };
      progressTask("refreshCycle", 2, 3);
      const sync = await syncNow(`${reason}-status`);
      progressTask("refreshCycle", 3, 3);
      finishTask("refreshCycle", "completed");
      return { reason, mode: "refresh-information", load, enrich, sync };
    } catch (error) {
      finishTask("refreshCycle", "failed", error);
      throw error;
    } finally {
      cycleRunning = false;
    }
  }

  async function startup() {
    cleanupStoredPdfs(store, "startup");
    await cycleNow("startup");
  }

  async function cycleNow(reason = "cycle") {
    return refreshInformationNow(reason);
  }

  function start() {
    stop();
    const config = store.getConfig();
    const intervalMs = Math.max(1, Number(config.pollIntervalMinutes || 10)) * 60 * 1000;
    timer = setInterval(() => {
      cycleNow("timer").catch((error) => {
        lastError = error.message;
      });
    }, intervalMs);
    if (config.apiKey) {
      startup().catch((error) => {
        lastError = error.message;
      });
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    start,
    stop,
    restart: start,
    loadVisitsNow,
    enrichLabRequestsNow,
    syncNow,
    refreshInformationNow,
    cycleNow,
    status: () => ({
      running,
      active: Boolean(timer),
      lastStartedAt,
      lastFinishedAt,
      lastError,
      pollIntervalMinutes: store.getConfig().pollIntervalMinutes,
      tasks: structuredClone(tasks),
      cycleRunning,
    }),
  };
}

module.exports = { createMonitor, appointmentLoadRange };
