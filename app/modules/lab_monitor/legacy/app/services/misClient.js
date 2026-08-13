function pad(value) {
  return String(value).padStart(2, "0");
}

function formatDate(date) {
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

function formatDateTime(date) {
  return `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseMisDate(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;

  const text = String(value).trim();
  const match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (match) {
    const [, day, month, year, hour = "00", minute = "00"] = match;
    return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function currentMonthRange(config = {}, now = new Date()) {
  const from = parseMisDate(config.visitsDateFrom) || new Date(now.getFullYear(), now.getMonth(), 1, 0, 0);
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59);
  return {
    from,
    to,
    dateFrom: formatDateTime(from),
    dateTo: formatDateTime(to),
  };
}

function splitAppointmentRange(range, maxDays = 31) {
  const from = range?.from instanceof Date ? new Date(range.from) : parseMisDate(range?.dateFrom);
  const to = range?.to instanceof Date ? new Date(range.to) : parseMisDate(range?.dateTo);
  if (!from || !to || from > to) return [range];

  const chunks = [];
  let chunkFrom = from;
  while (chunkFrom <= to) {
    const chunkTo = new Date(chunkFrom);
    chunkTo.setDate(chunkTo.getDate() + Math.max(1, Number(maxDays || 31)) - 1);
    chunkTo.setHours(23, 59, 0, 0);
    if (chunkTo > to) chunkTo.setTime(to.getTime());

    chunks.push({
      from: new Date(chunkFrom),
      to: new Date(chunkTo),
      dateFrom: formatDateTime(chunkFrom),
      dateTo: formatDateTime(chunkTo),
    });

    const nextFrom = new Date(chunkTo);
    nextFrom.setDate(nextFrom.getDate() + 1);
    nextFrom.setHours(0, 0, 0, 0);
    chunkFrom = nextFrom;
  }
  return chunks;
}

function cleanId(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

class MisClient {
  constructor(config) {
    this.config = config;
  }

  buildUrl(method, version = "") {
    const base = String(this.config.apiBaseUrl || "https://app.rnova.org/api/public").replace(/\/+$/, "");
    const cleanVersion = String(version || "").replace(/^\/+|\/+$/g, "");
    return cleanVersion ? `${base}/${cleanVersion}/${method}` : `${base}/${method}`;
  }

  async call(method, params = {}, options = {}) {
    if (!this.config.apiKey) {
      throw new Error("MIS api_key is not configured");
    }

    const body = new URLSearchParams();
    body.set("api_key", this.config.apiKey);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        body.set(key, Array.isArray(value) ? value.join(",") : String(value));
      }
    }

    const url = this.buildUrl(method, options.version);
    const response = await fetchWithRetry(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      },
      { attempts: 3, timeoutMs: Number(this.config.misRequestTimeoutMs || 15000), baseDelayMs: 1200 },
    );
    if (!response.ok) throw new Error(`MIS ${method}: HTTP ${response.status}`);
    const payload = await response.json();
    if (Number(payload.error) === 0) return payload.data;
    const desc = payload.data?.desc || payload.data?.code || "unknown error";
    throw new Error(`MIS ${method}: ${desc}`);
  }

  async resolveDoctorId() {
    if (cleanId(this.config.doctorId)) return cleanId(this.config.doctorId);

    const users = await this.call("getUsers", { show_all: 1 });
    const needle = String(this.config.doctorName || "Лаборатория").trim().toLowerCase();
    const exact = users.find((user) => String(user.name || "").trim().toLowerCase() === needle);
    const partial = users.find((user) => String(user.name || "").trim().toLowerCase().includes(needle));
    const found = exact || partial;

    if (!found) {
      throw new Error(`Doctor not found in getUsers: ${this.config.doctorName}`);
    }
    return cleanId(found.id);
  }

  async getAppointments(range = currentMonthRange(this.config)) {
    const doctorId = await this.resolveDoctorId();
    const appointments = [];
    const seenIds = new Set();

    for (const chunk of splitAppointmentRange(range)) {
      const result = await this.call(
        "getAppointments",
        {
          doctor_id: doctorId,
          clinic_id: this.config.clinicId,
          date_from: chunk.dateFrom,
          date_to: chunk.dateTo,
          show_patient_data: 1,
        },
        { version: this.config.appointmentsApiVersion },
      );

      for (const appointment of Array.isArray(result) ? result : []) {
        const id = cleanId(appointment?.id);
        if (id && seenIds.has(id)) continue;
        if (id) seenIds.add(id);
        appointments.push(appointment);
      }
    }

    return appointments;
  }

  async getAppointmentServices(appointmentIds) {
    return this.call(
      "getAppointmentServices",
      {
        appointment_id: appointmentIds,
      },
      { version: "v2" },
    );
  }

  async getInternalAppointmentDetail(appointmentId) {
    if (!this.config.internalDetailUrlTemplate) {
      throw new Error("Internal appointment detail URL is not configured");
    }
    if (!this.config.internalCookie) {
      throw new Error("Internal MIS session cookie is not configured");
    }

    const url = this.config.internalDetailUrlTemplate.replace("{appointmentId}", encodeURIComponent(appointmentId));
    let response;
    try {
      response = await fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: this.config.internalCookie,
        },
        signal: AbortSignal.timeout(Number(this.config.internalDetailTimeoutMs || 8000)),
      });
    } catch (error) {
      const cause = error.cause?.message || error.cause?.code || "";
      const detail = cause ? `: ${cause}` : "";
      throw new Error(`MIS internal detail ${appointmentId}: request failed${detail}`);
    }

    const location = response.headers.get("location") || "";
    if (response.status >= 300 && response.status < 400) {
      if (/\/site\/(?:login|logout)/i.test(location)) {
        throw new Error(`MIS internal session expired for detail ${appointmentId}: redirected to login/logout`);
      }
      throw new Error(`MIS internal detail ${appointmentId}: redirect HTTP ${response.status}`);
    }

    if (!response.ok) {
      throw new Error(`MIS internal detail ${appointmentId}: HTTP ${response.status}`);
    }

    const text = await response.text();
    try {
      const payload = JSON.parse(text);
      if (Number(payload.error) !== 0) {
        const desc = payload.data?.desc || payload.data?.message || "unknown error";
        throw new Error(`MIS internal detail ${appointmentId}: ${desc}`);
      }
      return payload.data?.appointment || payload.data || payload;
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error(`MIS internal detail ${appointmentId}: response is not JSON`);
      }
      throw error;
    }
  }

  async getLabWidgetList(patientId) {
    if (!this.config.labWidgetClientId || !this.config.labWidgetClinicId || !this.config.labWidgetAlias) {
      throw new Error("Lab widget settings are not configured");
    }

    const base = String(this.config.labWidgetBaseUrl || "https://labs.rnova.org/v0").replace(/\/+$/, "");
    const url = new URL(`${base}/list.json`);
    url.searchParams.set("client_id", this.config.labWidgetClientId);
    url.searchParams.set("clinic_id", this.config.labWidgetClinicId);
    url.searchParams.set("patient_id", patientId);
    url.searchParams.set("lab", this.config.labWidgetAlias);
    url.searchParams.set("form_init", String(this.config.labWidgetFormInit ?? 1));

    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json, text/javascript, */*; q=0.01" },
      signal: AbortSignal.timeout(Number(this.config.labWidgetTimeoutMs || 20000)),
    });

    if (!response.ok) {
      throw new Error(`Lab widget list ${patientId}: HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (payload.error) {
      throw new Error(`Lab widget list ${patientId}: ${payload.message || "unknown error"}`);
    }
    return payload.response || {};
  }

  async downloadPdf(url) {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/pdf,*/*" },
      signal: AbortSignal.timeout(Number(this.config.labPdfTimeoutMs || 30000)),
    });

    if (!response.ok) {
      throw new Error(`PDF download: HTTP ${response.status}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!buffer.subarray(0, 5).toString("utf8").startsWith("%PDF")) {
      throw new Error("PDF download: response is not a PDF");
    }
    return buffer;
  }

  async getPatientLabResults(patientKey, dateFrom, dateTo) {
    return this.call("getPatientLabResults", {
      patient_key: patientKey,
      date_from: dateFrom,
      date_to: dateTo,
      lab_id: this.config.labId,
      clinic_id: this.config.clinicId,
    });
  }

  async getPatientLabResultDetails(patientKey, result) {
    return this.call("getPatientLabResultDetails", {
      patient_key: patientKey,
      patient_id: result.patient_id,
      result_id: result.result_id,
      lab_id: result.lab_id || this.config.labId,
      clinic_id: result.clinic_id || this.config.clinicId,
    });
  }
}

module.exports = { MisClient, formatDate, formatDateTime, parseMisDate, currentMonthRange, splitAppointmentRange };
const { fetchWithRetry } = require("./http");
