const state = {
  filter: "all",
  clinics: [],
  services: [],
  requests: [],
  intermediateDocuments: [],
  cash: { balance: 0, incomeTotal: 0, expenseTotal: 0, entries: [] },
  currentUser: null,
  accessToken: "",
  editingRequestId: null,
  formDocuments: {},
  removedDocumentIds: new Set(),
  documentViewerAction: null,
  openRequestIds: new Set(),
  formSnapshot: "",
  formDirty: false,
  syncFailureCount: Number(localStorage.getItem("spravki.syncFailureCount") ?? 0),
  adminPassword: "",
  settings: {
    tab: "clinics",
    clinics: [],
    services: [],
    users: [],
    inviteCodes: [],
    finance: { summaries: [], payments: [] },
    selectedClinicId: null,
    selectedServiceId: null,
    selectedUserId: null,
    selectedInviteId: null,
  },
};

const APP_BASE_PATH = detectAppBasePath("reception");

const statusLabels = {
  draft: "Черновик",
  created: "Создана",
  sent_to_clinic: "В клинике",
  in_progress: "В работе",
  ready: "Готово",
  delivered: "Выдано",
  cancelled: "Отменена",
};

const receptionActions = {
  created: [
    { status: "sent_to_clinic", label: "Передать в клинику" },
    { status: "cancelled", label: "Отменить" },
  ],
  ready: [
    { status: "delivered", label: "Выдано" },
  ],
};

const AUTO_SYNC_INTERVAL_MS = 60 * 60 * 1000;
const CRITICAL_SYNC_FAILURES = 5;
const SESSION_KEY = "spravki.receptionSession";
const QUICK_LOGINS_KEY = "spravki.receptionQuickLogins";

const loginScreen = document.querySelector("#loginScreen");
const appShell = document.querySelector("#appShell");
const loginForm = document.querySelector("#loginForm");
const quickLoginList = document.querySelector("#quickLoginList");
const currentUserPill = document.querySelector("#currentUserPill");
const logoutButton = document.querySelector("#logoutButton");
const intermediateStatus = document.querySelector("#intermediateStatus");
const syncStatus = document.querySelector("#syncStatus");
const topbar = document.querySelector(".topbar");
const requestForm = document.querySelector("#requestForm");
const requestSubmitButton = document.querySelector("#requestSubmitButton");
const cancelEditButton = document.querySelector("#cancelEditButton");
const editModeBanner = document.querySelector("#editModeBanner");
const editModeTitle = document.querySelector("#editModeTitle");
const requestList = document.querySelector("#requestList");
const cashSummary = document.querySelector("#cashSummary");
const cashTable = document.querySelector("#cashTable");
const cashCollectionForm = document.querySelector("#cashCollectionForm");
const clinicSelect = requestForm.elements.clinicId;
const serviceSelect = requestForm.elements.serviceId;
const serviceFields = document.querySelector("#serviceFields");
const documentFields = document.querySelector("#documentFields");
const refreshIntermediateButton = document.querySelector("#refreshIntermediateButton");
const settingsButton = document.querySelector("#settingsButton");
const settingsOverlay = document.querySelector("#settingsOverlay");
const settingsCloseButton = document.querySelector("#settingsCloseButton");
const settingsLoginForm = document.querySelector("#settingsLoginForm");
const settingsContent = document.querySelector("#settingsContent");
const documentViewer = document.querySelector("#documentViewer");
const documentViewerImage = document.querySelector("#documentViewerImage");
const documentViewerCaption = document.querySelector("#documentViewerCaption");
const documentViewerClose = document.querySelector("#documentViewerClose");
const documentViewerRotate = document.querySelector("#documentViewerRotate");
const intermediateHelpOverlay = document.querySelector("#intermediateHelpOverlay");
const intermediateHelpClose = document.querySelector("#intermediateHelpClose");

updateSyncWarning();
renderQuickLogins();
const savedSession = loadReceptionSession();
if (savedSession) {
  state.currentUser = savedSession.user;
  state.accessToken = savedSession.accessToken ?? "";
  showApp();
  await bootstrap();
} else {
  showLogin();
}
localStorage.removeItem("spravki.localAdminPassword");
window.setInterval(async () => {
  if (!state.currentUser) {
    return;
  }
  await pushLocalDrafts({ showAlerts: true, automatic: true });
  await bootstrap();
}, AUTO_SYNC_INTERVAL_MS);

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(loginForm);
  await loginReception({
    accessCode: String(formData.get("accessCode") ?? "").trim(),
    remember: Boolean(formData.get("remember")),
  });
});

quickLoginList.addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-delete-quick-login]");
  if (deleteButton) {
    event.stopPropagation();
    removeQuickLogin(deleteButton.dataset.deleteQuickLogin);
    return;
  }

  const card = event.target.closest("[data-quick-login]");
  if (!card) {
    return;
  }
  const saved = loadQuickLogins().find((item) => item.id === card.dataset.quickLogin);
  if (!saved) {
    renderQuickLogins();
    return;
  }
  await loginReception({ accessCode: saved.accessCode ?? saved.password, remember: false });
});

logoutButton.addEventListener("click", () => {
  if (!confirmUnsavedChanges()) {
    return;
  }
  state.currentUser = null;
  state.accessToken = "";
  sessionStorage.removeItem(SESSION_KEY);
  showLogin();
});

window.addEventListener("beforeunload", (event) => {
  if (!state.formDirty) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
});

async function loginReception(input) {
  if (!input.accessCode) {
    alert("Введите код доступа.");
    return;
  }

  try {
    const result = await apiPost("/api/reception/login", {
      accessCode: input.accessCode,
    });
    state.currentUser = result.user;
    state.accessToken = result.accessToken ?? "";
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ user: result.user, accessToken: state.accessToken }));
    if (input.remember) {
      saveQuickLogin({
        accessCode: input.accessCode,
        user: result.user,
      });
    }
    loginForm.reset();
    showApp();
    await bootstrap();
  } catch (error) {
    alert(error.message ?? "Неверный код доступа.");
  }
}

function showApp() {
  loginScreen.hidden = true;
  appShell.hidden = false;
  currentUserPill.textContent = state.currentUser
    ? `${state.currentUser.name} · ${roleLabel(state.currentUser.role)}`
    : "";
}

function showLogin() {
  appShell.hidden = true;
  loginScreen.hidden = false;
  renderQuickLogins();
  loginForm.elements.accessCode.focus();
}

function loadReceptionSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    return null;
  }
}

function loadQuickLogins() {
  try {
    const parsed = JSON.parse(localStorage.getItem(QUICK_LOGINS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQuickLogin(input) {
  const quickLogins = loadQuickLogins().filter((item) => (item.accessCode ?? item.password) !== input.accessCode);
  quickLogins.unshift({
    id: crypto.randomUUID(),
    accessCode: input.accessCode,
    userName: input.user.name,
    role: input.user.role,
    savedAt: new Date().toISOString(),
  });
  localStorage.setItem(QUICK_LOGINS_KEY, JSON.stringify(quickLogins.slice(0, 6)));
  renderQuickLogins();
}

function removeQuickLogin(id) {
  localStorage.setItem(QUICK_LOGINS_KEY, JSON.stringify(loadQuickLogins().filter((item) => item.id !== id)));
  renderQuickLogins();
}

function renderQuickLogins() {
  const quickLogins = loadQuickLogins();
  if (quickLogins.length === 0) {
    quickLoginList.innerHTML = `<div class="empty">Сохраненных быстрых входов пока нет</div>`;
    return;
  }

  quickLoginList.innerHTML = quickLogins.map((item) => `
    <div class="quick-login-card">
      <button type="button" class="quick-login-open" data-quick-login="${escapeHtml(item.id)}">
        <strong>${escapeHtml(item.userName ?? "Пользователь")}</strong>
        <span>${escapeHtml(roleLabel(item.role))}</span>
      </button>
      <button type="button" class="quick-login-delete" data-delete-quick-login="${escapeHtml(item.id)}" title="Удалить быстрый вход">×</button>
    </div>
  `).join("");
}

settingsButton.addEventListener("click", () => {
  state.adminPassword = "";
  settingsOverlay.hidden = false;
  settingsLoginForm.hidden = false;
  settingsContent.hidden = true;
  settingsLoginForm.reset();
  settingsLoginForm.elements.password.focus();
});

function closeSettingsOverlay() {
  settingsOverlay.hidden = true;
  state.adminPassword = "";
  settingsLoginForm.hidden = false;
  settingsContent.hidden = true;
}

settingsCloseButton.addEventListener("click", closeSettingsOverlay);

settingsOverlay.addEventListener("click", (event) => {
  if (event.target === settingsOverlay) {
    closeSettingsOverlay();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !intermediateHelpOverlay.hidden) {
    intermediateHelpOverlay.hidden = true;
    return;
  }
  if (event.key === "Escape" && !documentViewer.hidden) {
    closeDocumentViewer();
    return;
  }
  if (event.key === "Escape" && !settingsOverlay.hidden) {
    closeSettingsOverlay();
  }
});

documentViewerClose.addEventListener("click", closeDocumentViewer);
documentViewerRotate.addEventListener("click", async () => {
  if (!state.documentViewerAction) return;
  try {
    await state.documentViewerAction();
  } catch (error) {
    alert(error.message ?? "Не удалось повернуть изображение.");
  }
});

documentViewer.addEventListener("click", (event) => {
  if (event.target === documentViewer) {
    closeDocumentViewer();
  }
});

document.querySelectorAll("[data-intermediate-help]").forEach((button) => {
  button.addEventListener("click", () => {
    intermediateHelpOverlay.hidden = false;
  });
});

intermediateHelpClose.addEventListener("click", () => {
  intermediateHelpOverlay.hidden = true;
});

intermediateHelpOverlay.addEventListener("click", (event) => {
  if (event.target === intermediateHelpOverlay) {
    intermediateHelpOverlay.hidden = true;
  }
});

settingsLoginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = String(new FormData(settingsLoginForm).get("password") ?? "");
  try {
    await apiPost("/api/admin/login", { password });
    state.adminPassword = password;
    await loadSettings();
  } catch {
    alert("Неверный пароль системного администратора.");
  }
});

document.querySelectorAll("[data-workspace-tab]").forEach((button) => {
  button.addEventListener("click", async () => {
    if (!confirmUnsavedChanges()) {
      return;
    }
    document.querySelectorAll("[data-workspace-tab]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    document.querySelectorAll("[data-workspace-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.workspacePanel !== button.dataset.workspaceTab;
    });
    if (button.dataset.workspaceTab === "cash") {
      await loadCash();
    }
  });
});

cashCollectionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(cashCollectionForm);
  try {
    state.cash = await apiPost("/api/reception/cash/collection", {
      occurredAt: String(formData.get("occurredAt") ?? ""),
      amount: Number(formData.get("amount") ?? 0),
      comment: String(formData.get("comment") ?? "").trim(),
      createdBy: state.currentUser?.id ?? "local-reception",
    });
    cashCollectionForm.reset();
    setDefaultCashDate();
    renderCash();
  } catch (error) {
    alert(error.message ?? "Не удалось добавить расход.");
  }
});

document.querySelectorAll("[data-settings-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    state.settings.tab = button.dataset.settingsTab;
    document.querySelectorAll("[data-settings-tab]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    document.querySelectorAll("[data-settings-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== state.settings.tab;
    });
    renderSettings();
  });
});

settingsContent.addEventListener("click", async (event) => {
  const clinicButton = event.target.closest("[data-edit-clinic]");
  if (clinicButton) {
    state.settings.selectedClinicId = clinicButton.dataset.editClinic;
    renderSettings();
    return;
  }

  const serviceButton = event.target.closest("[data-edit-service]");
  if (serviceButton) {
    state.settings.selectedServiceId = serviceButton.dataset.editService;
    renderSettings();
    return;
  }

  const deleteInviteButton = event.target.closest("[data-delete-invite]");
  if (deleteInviteButton) {
    await adminFetch(`/api/admin/invite-codes/${encodeURIComponent(deleteInviteButton.dataset.deleteInvite)}`, {
      method: "DELETE",
    });
    await loadSettings();
  }

  const userButton = event.target.closest("[data-edit-user]");
  if (userButton) {
    state.settings.selectedUserId = userButton.dataset.editUser;
    state.settings.selectedInviteId = null;
    renderSettings();
    return;
  }

  const inviteButton = event.target.closest("[data-edit-invite]");
  if (inviteButton) {
    state.settings.selectedInviteId = inviteButton.dataset.editInvite;
    state.settings.selectedUserId = null;
    renderSettings();
    return;
  }
});

settingsContent.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    if (form.matches("[data-clinic-form]")) {
      await saveClinic(form);
    }
    if (form.matches("[data-service-form]")) {
      await saveService(form);
    }
    if (form.matches("[data-invite-form]")) {
      await saveInviteCode(form);
    }
    if (form.matches("[data-user-form]")) {
      await saveUser(form);
    }
    if (form.matches("[data-payment-form]")) {
      await createPayment(form);
    }
  } catch (error) {
    alert(error.message ?? "Не удалось сохранить изменения.");
  }
});

serviceSelect.addEventListener("change", () => {
  renderClinicsForSelectedService();
  renderDynamicFields();
});

serviceFields.addEventListener("change", () => {
  renderDynamicFields();
});

documentFields.addEventListener("change", async (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement)) {
    return;
  }
  await updateDocumentInputPreview(target);
  updateFormDirtyState();
});

documentFields.addEventListener("click", async (event) => {
  const viewButton = event.target.closest("[data-form-view-document]");
  if (viewButton) {
    const selected = findFormDocument(viewButton.dataset.formViewDocument);
    if (selected) {
      openDocumentViewer(selected.dataBase64, selected.label, selected.fileName, async () => {
        await rotateFormDocument(selected.id);
      });
    }
    return;
  }

  const rotateButton = event.target.closest("[data-form-rotate-document]");
  if (rotateButton) {
    await rotateFormDocument(rotateButton.dataset.formRotateDocument);
    return;
  }

  const removeButton = event.target.closest("[data-form-remove-document]");
  if (removeButton) {
    removeFormDocument(removeButton.dataset.formRemoveDocument);
    return;
  }

  const existingViewButton = event.target.closest("[data-form-view-existing]");
  if (existingViewButton) {
    const existing = findExistingDocument(existingViewButton.dataset.formViewExisting);
    if (existing) {
      openDocumentViewer(documentContentSource(existing), existing.label, existing.fileName, async () => {
        await rotateExistingDocument(existing.id);
      });
    }
    return;
  }

  const existingRotateButton = event.target.closest("[data-form-rotate-existing]");
  if (existingRotateButton) {
    await rotateExistingDocument(existingRotateButton.dataset.formRotateExisting);
    return;
  }

  const existingRemoveButton = event.target.closest("[data-form-remove-existing]");
  if (existingRemoveButton) {
    state.removedDocumentIds.add(existingRemoveButton.dataset.formRemoveExisting);
    renderAllDocumentPreviews();
    updateFormDirtyState();
    return;
  }

  const deleteIntermediateButton = event.target.closest("[data-delete-intermediate]");
  if (deleteIntermediateButton) {
    if (!confirm("Удалить файл из промежуточной папки?")) return;
    await apiDelete(`/api/intermediate-documents/${encodeURIComponent(deleteIntermediateButton.dataset.deleteIntermediate)}`);
    await loadIntermediateDocuments();
    renderDynamicFields();
  }
});

requestForm.addEventListener("input", updateFormDirtyState);
requestForm.addEventListener("change", updateFormDirtyState);

cancelEditButton.addEventListener("click", () => {
  if (!confirmUnsavedChanges()) {
    return;
  }
  resetRequestFormMode();
});

requestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(requestForm);
  const selectedService = findSelectedService();
  const collectedDocuments = await collectDocuments(selectedService);
  const draft = {
    patientName: String(formData.get("patientName") ?? "").trim(),
    patientPhone: String(formData.get("patientPhone") ?? "").trim(),
    clinicId: String(formData.get("clinicId") ?? "").trim(),
    serviceId: String(formData.get("serviceId") ?? "").trim(),
    clientPaid: Boolean(formData.get("clientPaid")),
    fields: collectServiceFields(selectedService),
    documents: collectedDocuments.documents,
    intermediateIds: collectedDocuments.intermediateIds,
    removeDocumentIds: Array.from(state.removedDocumentIds),
    comment: String(formData.get("comment") ?? "").trim(),
  };

  if (!draft.serviceId || !draft.clinicId || !draft.patientName || !draft.patientPhone) {
    alert("Заполните услугу, клинику, ФИО и телефон.");
    return;
  }

  const editedRequest = state.editingRequestId
    ? state.requests.find((request) => request.id === state.editingRequestId)
    : null;
  const existingDocumentKeys = new Set((editedRequest?.documents ?? [])
    .filter((document) => !state.removedDocumentIds.has(document.id))
    .map((document) => document.key));

  if (!validateRequiredDocuments(selectedService, draft.fields, draft.documents, existingDocumentKeys)) {
    return;
  }

  if (state.editingRequestId) {
    if (!state.formDirty) {
      alert("Изменений в заявке нет.");
      return;
    }
    const editPassword = prompt("Введите пароль для сохранения изменений");
    if (editPassword === null) {
      return;
    }
    try {
      const updated = await apiPatch(`/api/requests/${encodeURIComponent(state.editingRequestId)}`, {
        ...draft,
        editPassword,
      });
      await deleteIntermediateDocuments(draft.intermediateIds);
      state.requests = state.requests.map((request) => request.id === updated.id ? updated : request);
      resetRequestFormMode();
      await loadIntermediateDocuments();
      await loadCash();
      renderRequests();
      switchWorkspaceTab("requests");
    } catch (error) {
      alert(error.message ?? "Не удалось сохранить изменения заявки.");
    }
    return;
  }

  try {
    const created = await apiPost("/api/requests", draft);
    await deleteIntermediateDocuments(draft.intermediateIds);
    state.requests.unshift(created);
    clearFormDocumentState();
    requestForm.reset();
    await loadIntermediateDocuments();
    await loadCash();
    renderClinicsForSelectedService();
    renderDynamicFields();
    renderRequests();
  } catch (error) {
    const localDraft = {
      id: crypto.randomUUID(),
      localId: crypto.randomUUID(),
      number: `LOCAL-${Date.now()}`,
      status: "draft",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      synced: false,
      ...draft,
    };
    state.requests.unshift(localDraft);
    persistLocalDrafts();
    requestForm.reset();
    renderClinicsForSelectedService();
    renderDynamicFields();
    renderRequests();
    setSyncStatus(false, `Сервер недоступен, заявка сохранена локально: ${error.message}`);
  }
});

document.querySelector("#syncButton").addEventListener("click", async () => {
  await pushLocalDrafts({ showAlerts: true });
  await bootstrap();
});

refreshIntermediateButton.addEventListener("click", async () => {
  await loadIntermediateDocuments();
  renderDynamicFields();
});

document.querySelectorAll(".filters button").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.status;
    document.querySelectorAll(".filters button").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    renderRequests();
  });
});

requestList.addEventListener("click", async (event) => {
  const rotateButton = event.target.closest("[data-rotate-document]");
  if (rotateButton) {
    try {
      await rotateExistingDocument(rotateButton.dataset.rotateDocument);
    } catch (error) {
      alert(error.message ?? "Не удалось повернуть изображение.");
    }
    return;
  }

  const previewButton = event.target.closest("[data-view-document]");
  if (previewButton) {
    openDocumentViewer(
      previewButton.dataset.viewDocument,
      previewButton.dataset.documentTitle ?? "Документ",
      previewButton.dataset.documentFile ?? "",
      previewButton.dataset.documentId
        ? async () => {
          await rotateExistingDocument(previewButton.dataset.documentId);
        }
        : null,
    );
    return;
  }

  const editButton = event.target.closest("[data-edit-request]");
  if (editButton) {
    if (!confirmUnsavedChanges()) {
      return;
    }
    openRequestInForm(editButton.dataset.editRequest);
    return;
  }

  const row = event.target.closest("[data-open-request]");
  if (row) {
    const card = row.closest(".request-row-wrap");
    if (state.openRequestIds.has(row.dataset.openRequest)) {
      state.openRequestIds.delete(row.dataset.openRequest);
      card?.classList.remove("open");
    } else {
      state.openRequestIds.add(row.dataset.openRequest);
      card?.classList.add("open");
    }
    return;
  }

  const forwardButton = event.target.closest("[data-forward-request]");
  if (forwardButton) {
    try {
      const result = await apiPost(`/api/requests/${encodeURIComponent(forwardButton.dataset.forwardRequest)}/forward-clinic`, {});
      alert(`Заявка отправлена в MAX. Получателей: ${result.recipients}, файлов: ${result.files}.`);
    } catch (error) {
      alert(`Не удалось отправить в MAX: ${error.message}`);
    }
    return;
  }

  const button = event.target.closest("[data-next-status]");
  if (!button) return;

  const id = button.dataset.requestId;
  const status = button.dataset.nextStatus;
  try {
    const updated = await apiPatch(`/api/requests/${encodeURIComponent(id)}/status`, {
      status,
      actorRole: "reception",
    });
    state.requests = state.requests.map((request) => request.id === updated.id ? updated : request);
    renderRequests();
  } catch {
    alert("Не удалось изменить статус. Проверьте подключение и права.");
  }
});

async function bootstrap() {
  try {
    const health = await apiGet("/health");
    setSyncStatus(Boolean(health?.storage?.ok), "Сервер доступен");
  } catch {
    setSyncStatus(false, "Сервер недоступен");
  }

  try {
    const bootstrapData = await apiGet("/api/reception/bootstrap");
    state.clinics = bootstrapData.clinics;
    state.services = bootstrapData.services;
    state.requests = mergeLocalDrafts(bootstrapData.requests);
    await loadIntermediateDocuments();
    await loadCash();
  } catch {
    state.clinics = loadFallbackClinics();
    state.services = loadFallbackServices();
    state.requests = loadLocalDrafts();
    state.intermediateDocuments = [];
    state.cash = { balance: 0, incomeTotal: 0, expenseTotal: 0, entries: [] };
  }

  if (!state.editingRequestId) {
    renderDictionaries();
  }
  renderRequests();
  renderCash();
  setDefaultCashDate();
}

function openRequestInForm(requestId) {
  const request = state.requests.find((item) => item.id === requestId);
  if (!request) {
    alert("Заявка не найдена.");
    return;
  }

  state.editingRequestId = request.id;
  clearFormDocumentState();
  serviceSelect.value = request.serviceId ?? "";
  renderClinicsForSelectedService();
  clinicSelect.value = request.clinicId;
  renderDynamicFields();
  applyRequestFieldsToForm(request);
  renderDynamicFields();
  applyRequestFieldsToForm(request);
  renderExistingDocumentPreviews(request);

  requestForm.elements.patientName.value = request.patientName ?? "";
  requestForm.elements.patientPhone.value = request.patientPhone ?? "";
  requestForm.elements.comment.value = request.comment ?? "";
  requestForm.elements.clientPaid.checked = Boolean(request.clientPaidAt || request.clientPaid);

  editModeTitle.textContent = `Редактирование заявки ${request.number}`;
  editModeBanner.hidden = false;
  cancelEditButton.hidden = false;
  requestSubmitButton.textContent = "Сохранить изменения";
  state.formSnapshot = serializeRequestForm();
  state.formDirty = false;
  switchWorkspaceTab("new-request");
  requestForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

function applyRequestFieldsToForm(request) {
  const service = state.services.find((item) => item.id === request.serviceId);
  for (const field of service?.fields ?? []) {
    const input = requestForm.elements[`field:${field.key}`];
    if (!input) continue;
    if (field.type === "checkbox") {
      input.checked = request.fields?.[field.key] === true;
    } else if (field.type === "checkboxGroup") {
      const selected = new Set(Array.isArray(request.fields?.[field.key]) ? request.fields[field.key] : String(request.fields?.[field.key] ?? "").split(",").map((item) => item.trim()));
      for (const checkbox of requestForm.querySelectorAll(`input[name="field:${CSS.escape(field.key)}"]`)) {
        checkbox.checked = selected.has(checkbox.value);
      }
    } else {
      input.value = String(request.fields?.[field.key] ?? "");
    }
  }
}

function renderExistingDocumentPreviews(request) {
  renderAllDocumentPreviews(request);
}

function resetRequestFormMode() {
  state.editingRequestId = null;
  state.formDirty = false;
  state.formSnapshot = "";
  clearFormDocumentState();
  requestForm.reset();
  editModeBanner.hidden = true;
  cancelEditButton.hidden = true;
  requestSubmitButton.textContent = "Сохранить заявку";
  renderClinicsForSelectedService();
  renderDynamicFields();
}

function serializeRequestForm() {
  const result = {
    serviceId: serviceSelect.value,
    clinicId: clinicSelect.value,
    patientName: requestForm.elements.patientName.value,
    patientPhone: requestForm.elements.patientPhone.value,
    clientPaid: Boolean(requestForm.elements.clientPaid.checked),
    comment: requestForm.elements.comment.value,
    fields: {},
    documents: {},
    intermediate: {},
    formDocuments: Object.fromEntries(Object.entries(state.formDocuments).map(([key, documents]) => [
      key,
      documents.map((document) => `${document.fileName}:${document.dataBase64.length}`).join("|"),
    ])),
    removedDocumentIds: Array.from(state.removedDocumentIds).sort(),
  };
  const service = findSelectedService();
  for (const field of service?.fields ?? []) {
    const input = requestForm.elements[`field:${field.key}`];
    if (!input) continue;
    if (field.type === "checkbox") {
      result.fields[field.key] = Boolean(input.checked);
    } else if (field.type === "checkboxGroup") {
      result.fields[field.key] = Array.from(requestForm.querySelectorAll(`input[name="field:${CSS.escape(field.key)}"]:checked`)).map((checkbox) => checkbox.value);
    } else {
      result.fields[field.key] = String(input.value ?? "");
    }
  }
  for (const document of service?.documents ?? []) {
    const input = requestForm.elements[`document:${document.key}`];
    result.documents[document.key] = Array.from(input?.files ?? []).map((file) => `${file.name}:${file.size}`).join("|");
    const select = requestForm.elements[`intermediate:${document.key}`];
    result.intermediate[document.key] = select?.value ?? "";
  }
  return JSON.stringify(result);
}

function updateFormDirtyState() {
  if (!state.editingRequestId) {
    return;
  }
  state.formDirty = serializeRequestForm() !== state.formSnapshot;
}

function confirmUnsavedChanges() {
  if (!state.formDirty) {
    return true;
  }
  return confirm("Есть несохраненные изменения в заявке. Уйти без сохранения?");
}

function switchWorkspaceTab(tab) {
  document.querySelectorAll("[data-workspace-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.workspaceTab === tab);
  });
  document.querySelectorAll("[data-workspace-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.workspacePanel !== tab;
  });
  if (tab === "cash") {
    void loadCash();
  }
}

function renderDictionaries() {
  serviceSelect.innerHTML = `<option value="">Выберите услугу</option>`;
  for (const service of state.services) {
    const option = document.createElement("option");
    option.value = service.id;
    option.textContent = service.name;
    serviceSelect.append(option);
  }

  renderClinicsForSelectedService();
  renderDynamicFields();
}

function renderClinicsForSelectedService() {
  const service = findSelectedService();
  clinicSelect.innerHTML = service
    ? `<option value="">Выберите клинику</option>`
    : `<option value="">Сначала выберите услугу</option>`;

  if (!service) {
    return;
  }

  const allowed = new Set(service.clinicIds ?? [service.clinicId]);
  for (const clinic of state.clinics.filter((item) => allowed.has(item.id))) {
    const option = document.createElement("option");
    option.value = clinic.id;
    option.textContent = clinic.name;
    clinicSelect.append(option);
  }
}

function renderDynamicFields() {
  const service = findSelectedService();
  if (!service) {
    serviceFields.innerHTML = "";
    documentFields.innerHTML = "";
    return;
  }

  const currentFields = collectServiceFields(service);
  serviceFields.innerHTML = renderServiceFields(service, currentFields);
  documentFields.innerHTML = renderDocumentFields(service, currentFields);
  renderAllDocumentPreviews();
}

function renderServiceFields(service, currentFields) {
  const fields = service.fields ?? [];
  const visibleFields = fields.filter((field) => isVisible(field, currentFields));
  if (visibleFields.length === 0) return "";

  return `
    <div class="section-title">Поля услуги</div>
    ${visibleFields.map((field) => {
      const required = isRequired(field, currentFields) ? "required" : "";
      if (field.type === "checkbox") {
        return `
          <label class="check-row ${field.important ? "important" : ""}">
            <input type="checkbox" name="field:${escapeHtml(field.key)}" ${currentFields[field.key] === true ? "checked" : ""} />
            <span>${escapeHtml(field.label)}</span>
          </label>
        `;
      }
      if (field.type === "checkboxGroup") {
        const selected = new Set(Array.isArray(currentFields[field.key]) ? currentFields[field.key] : []);
        return `
          <fieldset class="checkbox-group ${required ? "required-file" : ""}">
            <legend>${escapeHtml(field.label)}${required ? " *" : ""}</legend>
            <div class="category-grid">
              ${(field.options ?? []).map((option) => `
                <label class="category-option">
                  <input type="checkbox" name="field:${escapeHtml(field.key)}" value="${escapeHtml(option)}" ${selected.has(option) ? "checked" : ""} />
                  <span>${escapeHtml(option)}</span>
                </label>
              `).join("")}
            </div>
          </fieldset>
        `;
      }
      return `
        <label>
          <span>${escapeHtml(field.label)}${required ? " *" : ""}</span>
          <input name="field:${escapeHtml(field.key)}" value="${escapeHtml(currentFields[field.key] ?? "")}" ${required} />
        </label>
      `;
    }).join("")}
  `;
}

function renderDocumentFields(service, currentFields) {
  const documents = service.documents ?? [];
  if (documents.length === 0) return "";

  return `
    <div class="section-title">Документы</div>
    <div class="documents-grid">
      ${documents.map((document) => {
        const required = isRequired(document, currentFields);
        return `
          <div class="file-row ${required ? "required-file" : ""}">
            <span>${escapeHtml(document.label)}${required ? " *" : ""}</span>
            <input type="file" name="document:${escapeHtml(document.key)}" accept="image/*,.pdf,.doc,.docx" multiple />
            ${renderIntermediatePicker(service, document)}
            <div class="selected-document-preview" data-document-preview="${escapeHtml(document.key)}"></div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

async function updateDocumentInputPreview(input) {
  const key = input.name?.split(":")[1];
  if (!key) return;
  const preview = documentFields.querySelector(`[data-document-preview="${CSS.escape(key)}"]`);
  if (!preview) return;

  if (input instanceof HTMLInputElement && input.type === "file") {
    const files = Array.from(input.files ?? []);
    await addFilesToFormDocument(key, files);
    input.value = "";
    return;
  }

  if (input instanceof HTMLSelectElement) {
    for (const option of Array.from(input.selectedOptions)) {
      const selected = state.intermediateDocuments.find((document) => document.id === option.value);
      if (!selected) continue;
      const content = await apiGet(`/api/intermediate-documents/${encodeURIComponent(selected.id)}/content`);
      addFormDocument(key, {
        id: crypto.randomUUID(),
        key,
        label: selected.documentLabel,
        fileName: selected.fileName,
        mimeType: selected.mimeType || "application/octet-stream",
        dataBase64: content.dataBase64,
        intermediateId: selected.id,
      });
    }
    input.value = "";
    renderDocumentPreviewForKey(key);
  }
}

function renderSelectedFilePreview(file) {
  const mimeType = file.mimeType || "";
  const source = file.dataBase64;
  const name = file.fileName || "Документ";
  if (mimeType.startsWith("image/")) {
    return `
      <div class="preview-chip">
        <button type="button" class="preview-image-button" data-form-view-document="${escapeHtml(file.id)}">
          <img src="${escapeHtml(source)}" alt="${escapeHtml(name)}" />
        </button>
        <span>${escapeHtml(name)}</span>
        <button type="button" class="chip-action" data-form-rotate-document="${escapeHtml(file.id)}">Повернуть</button>
        <button type="button" class="chip-remove" data-form-remove-document="${escapeHtml(file.id)}" aria-label="Убрать файл">×</button>
      </div>
    `;
  }
  return `
    <div class="preview-chip file-only">
      <span>${escapeHtml(name)}</span>
      <button type="button" class="chip-remove" data-form-remove-document="${escapeHtml(file.id)}" aria-label="Убрать файл">×</button>
    </div>
  `;
}

function renderAllDocumentPreviews(request = findEditingRequest()) {
  const service = findSelectedService();
  for (const document of service?.documents ?? []) {
    renderDocumentPreviewForKey(document.key, request);
  }
}

function renderDocumentPreviewForKey(key, request = findEditingRequest()) {
  const preview = documentFields.querySelector(`[data-document-preview="${CSS.escape(key)}"]`);
  if (!preview) return;

  const selected = state.formDocuments[key] ?? [];
  const existing = (request?.documents ?? [])
    .filter((document) => document.key === key && !state.removedDocumentIds.has(document.id));

  preview.innerHTML = [
    ...existing.map(renderExistingFilePreview),
    ...selected.map(renderSelectedFilePreview),
  ].join("");
}

function renderExistingFilePreview(document) {
  const source = documentContentSource(document);
  const canPreview = source && String(document.mimeType ?? "").startsWith("image/");
  return `
    <div class="preview-chip existing-file">
      ${canPreview ? `
        <button type="button" class="preview-image-button" data-form-view-existing="${escapeHtml(document.id)}">
          <img src="${escapeHtml(source)}" alt="${escapeHtml(document.label)}" />
        </button>
      ` : ""}
      <span>Сейчас: ${escapeHtml(document.fileName)}</span>
      ${canPreview ? `<button type="button" class="chip-action" data-form-rotate-existing="${escapeHtml(document.id)}">Повернуть</button>` : ""}
      <button type="button" class="chip-remove" data-form-remove-existing="${escapeHtml(document.id)}" aria-label="Открепить файл">×</button>
    </div>
  `;
}

async function addFilesToFormDocument(key, files) {
  for (const file of files) {
    addFormDocument(key, {
      id: crypto.randomUUID(),
      key,
      label: findDocumentDefinition(key)?.label ?? key,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      dataBase64: await fileToBase64(file),
    });
  }
  renderDocumentPreviewForKey(key);
}

function addFormDocument(key, document) {
  const current = state.formDocuments[key] ?? [];
  if (document.intermediateId && current.some((item) => item.intermediateId === document.intermediateId)) {
    return;
  }
  state.formDocuments[key] = [...current, document];
}

function removeFormDocument(id) {
  for (const [key, documents] of Object.entries(state.formDocuments)) {
    const next = documents.filter((document) => document.id !== id);
    if (next.length !== documents.length) {
      state.formDocuments[key] = next;
      renderDocumentPreviewForKey(key);
      updateFormDirtyState();
      return;
    }
  }
}

async function rotateFormDocument(id) {
  const document = findFormDocument(id);
  if (!document || !String(document.mimeType).startsWith("image/")) return;
  document.dataBase64 = await rotateImageDataUrl(document.dataBase64);
  renderDocumentPreviewForKey(document.key);
  updateFormDirtyState();
  if (!documentViewer.hidden) {
    openDocumentViewer(document.dataBase64, document.label, document.fileName, async () => {
      await rotateFormDocument(document.id);
    });
  }
}

async function rotateExistingDocument(id) {
  const updated = await apiPatch(`/api/request-documents/${encodeURIComponent(id)}/rotate`, {});
  updateDocumentInState(updated);
  renderRequests();
  renderAllDocumentPreviews();
  const existing = findExistingDocument(id);
  if (existing && !documentViewer.hidden) {
    openDocumentViewer(documentContentSource(existing), existing.label, existing.fileName, async () => {
      await rotateExistingDocument(existing.id);
    });
  }
}

function findFormDocument(id) {
  return Object.values(state.formDocuments).flat().find((document) => document.id === id);
}

function findExistingDocument(id) {
  return state.requests
    .flatMap((request) => request.documents ?? [])
    .find((document) => document.id === id);
}

function findEditingRequest() {
  return state.editingRequestId
    ? state.requests.find((request) => request.id === state.editingRequestId)
    : null;
}

function findDocumentDefinition(key) {
  return (findSelectedService()?.documents ?? []).find((document) => document.key === key);
}

function clearFormDocumentState() {
  state.formDocuments = {};
  state.removedDocumentIds = new Set();
}

async function rotateImageDataUrl(source) {
  const image = await loadImage(source);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;
  const context = canvas.getContext("2d");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(Math.PI / 2);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  return canvas.toDataURL("image/jpeg", 0.92);
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image));
    image.addEventListener("error", () => reject(new Error("Не удалось открыть изображение.")));
    image.src = source;
  });
}

function renderIntermediatePicker(service, document) {
  const files = state.intermediateDocuments.filter((file) => file.serviceId === service.id && file.documentKey === document.key);
  if (files.length === 0) {
    return `<small class="intermediate-empty">В промежуточной папке нет файла для этого документа.</small>`;
  }

  return `
    <div class="intermediate-picker">
      <span>Или выбрать из промежуточной папки</span>
      <select name="intermediate:${escapeHtml(document.key)}" multiple size="${Math.min(files.length, 4)}">
        ${files.map((file) => `
          <option value="${escapeHtml(file.id)}">${escapeHtml(file.fileName)} · ${formatDate(file.createdAt)}</option>
        `).join("")}
      </select>
      <div class="intermediate-file-list">
        ${files.map((file) => `
          <button type="button" class="intermediate-delete" data-delete-intermediate="${escapeHtml(file.id)}" title="Удалить из промежуточной папки">× ${escapeHtml(file.fileName)}</button>
        `).join("")}
      </div>
    </div>
  `;
}

function renderRequests() {
  const visible = filterRequests(state.requests);

  if (visible.length === 0) {
    requestList.innerHTML = `<div class="empty">Заявок пока нет</div>`;
    return;
  }

  requestList.innerHTML = "";
  for (const group of groupRequestsByService(visible)) {
    const section = document.createElement("section");
    section.className = "request-service-group";
    section.innerHTML = `
      <h3>${escapeHtml(group.serviceName)}</h3>
      ${renderRequestBlock("В работе", group.work)}
      ${renderRequestBlock("Готово", group.ready)}
    `;
    requestList.append(section);
  }
}

function filterRequests(requests) {
  if (state.filter === "ready") {
    return requests.filter((request) => request.status === "ready");
  }
  return requests.filter((request) => request.status !== "delivered" && request.status !== "cancelled");
}

function groupRequestsByService(requests) {
  const groups = new Map();
  for (const request of requests) {
    const service = state.services.find((item) => item.id === request.serviceId);
    const key = service?.id ?? "unknown";
    if (!groups.has(key)) {
      groups.set(key, {
        serviceName: service?.name ?? "Услуга не выбрана",
        work: [],
        ready: [],
      });
    }
    const group = groups.get(key);
    if (request.status === "ready") {
      group.ready.push(request);
    } else if (isWorkRequest(request)) {
      group.work.push(request);
    }
  }
  return Array.from(groups.values()).filter((group) => group.work.length > 0 || group.ready.length > 0);
}

function isWorkRequest(request) {
  return !["ready", "delivered", "cancelled"].includes(request.status);
}

function renderRequestBlock(title, requests) {
  if (requests.length === 0) {
    return "";
  }
  return `
    <div class="request-block">
      <div class="request-block-title">${escapeHtml(title)} · ${requests.length}</div>
      <div class="request-rows">
        ${requests.map((request) => renderRequestRow(request)).join("")}
      </div>
    </div>
  `;
}

function renderRequestRow(request) {
  const clinic = state.clinics.find((item) => item.id === request.clinicId);
  const service = state.services.find((item) => item.id === request.serviceId);
  return `
    <article class="request-row-wrap ${state.openRequestIds.has(request.id) ? "open" : ""}">
      <button type="button" class="request-row" data-open-request="${escapeHtml(request.id)}">
        <strong>${request.editedAt ? `<span class="edited-mark" title="Заявка редактировалась">✎</span> ` : ""}${escapeHtml(request.number)}</strong>
        <span>${escapeHtml(request.patientName)}</span>
        <span>${escapeHtml(clinic?.name ?? "Клиника не выбрана")}</span>
        <span class="status ${request.synced === false ? "unsynced" : ""}">
          ${request.synced === false ? "Не синхронизирована" : statusLabels[request.status] ?? request.status}
        </span>
        <span class="payment-status ${request.clientPaidAt || request.clientPaid ? "paid" : "unpaid"}">
          ${request.clientPaidAt || request.clientPaid ? "Оплачено" : "Не оплачено"}
        </span>
      </button>
      <div class="request-details">
        <div class="request-details-grid">
          <div>
            <h4>Заявка</h4>
            <p><strong>Пациент:</strong> ${escapeHtml(request.patientName)}</p>
            ${request.patientPhone ? `<p><strong>Телефон:</strong> ${escapeHtml(request.patientPhone)}</p>` : ""}
            <p><strong>Клиника:</strong> ${escapeHtml(clinic?.name ?? "Клиника не выбрана")}</p>
            <p><strong>Услуга:</strong> ${escapeHtml(service?.name ?? "Услуга не выбрана")}</p>
            <p><strong>Статус:</strong> ${request.synced === false ? "Не синхронизирована" : statusLabels[request.status] ?? request.status}</p>
            <p><strong>Оплата клиента:</strong> ${request.clientPaidAt || request.clientPaid ? "оплачено" : "не оплачено"}</p>
            ${request.editedAt ? `<p><strong>Редактировалась:</strong> ${formatDate(request.editedAt)}</p>` : ""}
            ${renderRequestFields(request, service)}
            ${request.comment ? `<p><strong>Комментарий:</strong> ${escapeHtml(request.comment)}</p>` : ""}
            <div class="card-actions">
              <button type="button" data-edit-request="${escapeHtml(request.id)}">Открыть заявку в форме</button>
            </div>
            ${renderActions(request)}
          </div>
          <div>
            <h4>Документы</h4>
            ${renderRequestDocuments(request)}
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderRequestFields(request, service) {
  const fields = service?.fields ?? [];
  const lines = fields
    .filter((field) => request.fields && request.fields[field.key] !== undefined && request.fields[field.key] !== "")
    .map((field) => {
      const value = request.fields[field.key] === true ? "да" : request.fields[field.key];
      const textValue = Array.isArray(value) ? value.join(", ") : value;
      const text = `${field.label}: ${textValue}`;
      return field.important && request.fields[field.key] === true
        ? `<strong class="important-text">${escapeHtml(text)}</strong>`
        : `<span>${escapeHtml(text)}</span>`;
    });
  if (lines.length === 0) return "";
  return `<div class="meta-list">${lines.join("")}</div>`;
}

function renderRequestDocuments(request) {
  const documents = request.documents ?? [];
  if (documents.length === 0) return `<p>Документы: нет</p>`;
  return `
    <div class="document-preview-list">
      ${documents.map((document) => `
        <figure class="document-preview">
          ${renderDocumentPreview(document)}
          <figcaption>${escapeHtml(document.label)}<br><small>${escapeHtml(document.fileName)}</small></figcaption>
        </figure>
      `).join("")}
    </div>
  `;
}

function renderDocumentPreview(document) {
  const source = documentContentSource(document);
  if (source && String(document.mimeType ?? "").startsWith("image/")) {
    return `
      <button type="button" class="document-preview-button" data-view-document="${escapeHtml(source)}" data-document-title="${escapeHtml(document.label)}" data-document-file="${escapeHtml(document.fileName)}" data-document-id="${escapeHtml(document.id ?? "")}">
        <img src="${escapeHtml(source)}" alt="${escapeHtml(document.label)}" loading="lazy" />
      </button>
      ${document.id ? `<button type="button" class="rotate-document-button" data-rotate-document="${escapeHtml(document.id)}">Повернуть 90°</button>` : ""}
    `;
  }
  return `<div class="file-placeholder">Файл</div>`;
}

function documentContentSource(document) {
  if (document.dataBase64) {
    return document.dataBase64;
  }
  if (!document.id) {
    return "";
  }
  const version = document.cacheBuster ? `?v=${encodeURIComponent(document.cacheBuster)}` : "";
  return appPath(`/api/request-documents/${encodeURIComponent(document.id)}/content${version}`);
}

function updateDocumentInState(updatedDocument) {
  const cacheBuster = String(Date.now());
  state.requests = state.requests.map((request) => ({
    ...request,
    documents: (request.documents ?? []).map((document) => (
      document.id === updatedDocument.id
        ? { ...document, ...updatedDocument, cacheBuster }
        : document
    )),
  }));
}

function openDocumentViewer(source, title, fileName, rotateAction = null) {
  if (!source) return;
  documentViewerImage.src = source;
  documentViewerImage.alt = title;
  documentViewerCaption.textContent = fileName ? `${title} · ${fileName}` : title;
  state.documentViewerAction = rotateAction;
  documentViewerRotate.hidden = !rotateAction;
  documentViewer.hidden = false;
}

function closeDocumentViewer() {
  documentViewer.hidden = true;
  state.documentViewerAction = null;
  documentViewerRotate.hidden = true;
  documentViewerImage.removeAttribute("src");
  documentViewerImage.alt = "";
  documentViewerCaption.textContent = "";
}

async function loadCash() {
  try {
    state.cash = await apiGet("/api/reception/cash");
  } catch {
    state.cash = { balance: 0, incomeTotal: 0, expenseTotal: 0, entries: [] };
  }
  renderCash();
}

function renderCash() {
  if (!cashSummary || !cashTable) return;
  const cash = state.cash ?? { balance: 0, incomeTotal: 0, expenseTotal: 0, entries: [] };
  cashSummary.innerHTML = `
    <div class="cash-total">
      <span>Сальдо за все время</span>
      <strong>${rub(cash.balance)}</strong>
    </div>
    <div class="cash-stat income">
      <span>Приход</span>
      <strong>${rub(cash.incomeTotal)}</strong>
    </div>
    <div class="cash-stat expense">
      <span>Расход</span>
      <strong>${rub(cash.expenseTotal)}</strong>
    </div>
  `;

  if (!cash.entries || cash.entries.length === 0) {
    cashTable.innerHTML = `<div class="empty">Операций пока нет</div>`;
    return;
  }

  cashTable.innerHTML = `
    <div class="cash-row cash-header">
      <span>Дата</span>
      <span>Операция</span>
      <span>Детали</span>
      <span>Сумма</span>
    </div>
    ${cash.entries.map((entry) => `
      <div class="cash-row ${entry.type}">
        <span>${formatDate(entry.date)}</span>
        <strong>${escapeHtml(entry.title)}</strong>
        <span>${escapeHtml(entry.details ?? "")}</span>
        <strong>${entry.type === "income" ? "+" : "-"} ${rub(entry.amount)}</strong>
      </div>
    `).join("")}
  `;
}

function setDefaultCashDate() {
  const input = cashCollectionForm?.elements.occurredAt;
  if (!input || input.value) return;
  input.value = formatDateTimeInput(new Date().toISOString());
}

async function loadSettings() {
  try {
    const data = await adminGet("/api/admin/bootstrap");
    state.settings.clinics = data.clinics;
    state.settings.services = data.services;
    state.settings.users = data.users;
    state.settings.inviteCodes = data.inviteCodes;
    state.settings.finance = await adminGet("/api/admin/finance");
    state.settings.selectedClinicId ??= data.clinics[0]?.id ?? null;
    state.settings.selectedServiceId ??= data.services[0]?.id ?? null;
    state.settings.selectedUserId ??= data.users[0]?.id ?? null;
    state.settings.selectedInviteId ??= data.inviteCodes[0]?.id ?? null;
    settingsLoginForm.hidden = true;
    settingsContent.hidden = false;
    renderSettings();
  } catch {
    state.adminPassword = "";
    settingsLoginForm.hidden = false;
    settingsContent.hidden = true;
  }
}

function renderSettings() {
  renderClinicSettings();
  renderServiceSettings();
  renderUserSettings();
  renderFinanceSettings();
}

function renderClinicSettings() {
  const panel = document.querySelector('[data-settings-panel="clinics"]');
  const selected = state.settings.clinics.find((clinic) => clinic.id === state.settings.selectedClinicId);
  panel.innerHTML = `
    <div class="settings-list">
      <button type="button" class="settings-item ${!selected ? "active" : ""}" data-edit-clinic="">+ Новая клиника</button>
      ${state.settings.clinics.map((clinic) => `
        <button type="button" class="settings-item ${clinic.id === selected?.id ? "active" : ""}" data-edit-clinic="${escapeHtml(clinic.id)}">
          <strong>${escapeHtml(clinic.name)}</strong>
          <div class="muted-line">${clinic.active ? "активна" : "выключена"}</div>
        </button>
      `).join("")}
    </div>
    <form class="settings-editor" data-clinic-form>
      <h3>${selected ? "Редактировать клинику" : "Новая клиника"}</h3>
      <label>
        <span>Название</span>
        <input name="name" value="${escapeHtml(selected?.name ?? "")}" required />
      </label>
      <label class="check-row">
        <input type="checkbox" name="active" ${selected?.active !== false ? "checked" : ""} />
        <span>Активна</span>
      </label>
      <button type="submit">${selected ? "Сохранить" : "Добавить"}</button>
    </form>
  `;
}

function renderServiceSettings() {
  const panel = document.querySelector('[data-settings-panel="services"]');
  const selected = state.settings.services.find((service) => service.id === state.settings.selectedServiceId);
  panel.innerHTML = `
    <div class="settings-list">
      <button type="button" class="settings-item ${!selected ? "active" : ""}" data-edit-service="">+ Новая услуга</button>
      ${state.settings.services.map((service) => `
        <button type="button" class="settings-item ${service.id === selected?.id ? "active" : ""}" data-edit-service="${escapeHtml(service.id)}">
          <strong>${escapeHtml(service.name)}</strong>
          <div class="muted-line">${service.active ? "активна" : "выключена"} · клиник: ${(service.clinicIds ?? []).length}</div>
        </button>
      `).join("")}
    </div>
    <form class="settings-editor" data-service-form>
      <h3>${selected ? "Редактировать услугу" : "Новая услуга"}</h3>
      <label>
        <span>Название</span>
        <input name="name" value="${escapeHtml(selected?.name ?? "")}" required />
      </label>
      <div class="row">
        <label>
          <span>Закупка</span>
          <input name="purchasePrice" type="number" min="0" step="1" value="${Number(selected?.purchasePrice ?? 0)}" />
        </label>
        <label>
          <span>Продажа</span>
          <input name="salePrice" type="number" min="0" step="1" value="${Number(selected?.salePrice ?? 0)}" />
        </label>
      </div>
      <label class="check-row">
        <input type="checkbox" name="active" ${selected?.active !== false ? "checked" : ""} />
        <span>Активна</span>
      </label>
      <div class="section-title">Доступные клиники</div>
      <div class="checkbox-list">
        ${state.settings.clinics.map((clinic) => `
          <label>
            <input type="checkbox" name="clinicIds" value="${escapeHtml(clinic.id)}" ${(selected?.clinicIds ?? []).includes(clinic.id) ? "checked" : ""} />
            <span>${escapeHtml(clinic.name)}</span>
          </label>
        `).join("")}
      </div>
      <label>
        <span>Поля услуги JSON</span>
        <textarea name="fieldsJson">${escapeHtml(JSON.stringify(selected?.fields ?? [], null, 2))}</textarea>
      </label>
      <label>
        <span>Документы услуги JSON</span>
        <textarea name="documentsJson">${escapeHtml(JSON.stringify(selected?.documents ?? [], null, 2))}</textarea>
      </label>
      <button type="submit">${selected ? "Сохранить" : "Добавить"}</button>
    </form>
  `;
}

function renderUserSettings() {
  const panel = document.querySelector('[data-settings-panel="users"]');
  const selected = state.settings.users.find((user) => user.id === state.settings.selectedUserId);
  const selectedInvite = state.settings.inviteCodes.find((invite) => invite.id === state.settings.selectedInviteId);
  const unusedInvites = state.settings.inviteCodes.filter((invite) => !invite.usedAt);
  const inviteByUserId = new Map(state.settings.inviteCodes.filter((invite) => invite.usedBy).map((invite) => [invite.usedBy, invite]));
  panel.innerHTML = `
    <div class="settings-list">
      <div class="settings-group-title">Подключенные пользователи</div>
      ${state.settings.users.map((user) => `
        <button type="button" class="settings-item ${user.id === selected?.id ? "active" : ""}" data-edit-user="${escapeHtml(user.id)}">
          <strong>${escapeHtml(user.name)}</strong>
          <div class="muted-line">${roleLabel(user.role)} · ${user.active ? "активен" : "выключен"}${user.maxUserId ? " · MAX подключен" : ""}</div>
          <div class="muted-line">Код: ${escapeHtml(inviteByUserId.get(user.id)?.code ?? "не задан / системный вход")}</div>
        </button>
      `).join("") || `<div class="empty">Пользователей пока нет. Они появятся после входа по коду доступа.</div>`}
      <div class="settings-group-title">Профили доступа</div>
      <button type="button" class="settings-item ${!selected && !selectedInvite ? "active" : ""}" data-edit-invite="">+ Новый пользователь с кодом</button>
      ${unusedInvites.map((invite) => `
        <button type="button" class="settings-item ${invite.id === selectedInvite?.id ? "active" : ""}" data-edit-invite="${escapeHtml(invite.id)}">
          <strong>${escapeHtml(invite.displayName)}</strong>
          <div class="muted-line">${roleLabel(invite.role)} · код: ${escapeHtml(invite.code)}</div>
          <div class="muted-line">Еще не входил в систему</div>
        </button>
      `).join("") || `<div class="empty">Свободных кодов нет</div>`}
    </div>
    ${selected ? `
      <form class="settings-editor" data-user-form>
        <h3>Редактировать пользователя</h3>
        <label>
          <span>Имя</span>
          <input name="name" value="${escapeHtml(selected.name)}" required />
        </label>
        <label>
          <span>Роль</span>
          <select name="role" required>
            <option value="admin" ${selected.role === "admin" ? "selected" : ""}>Админ</option>
            <option value="reception" ${selected.role === "reception" ? "selected" : ""}>Ресепшен КРЦ</option>
            <option value="clinic" ${selected.role === "clinic" ? "selected" : ""}>Клиника оператор</option>
          </select>
        </label>
        <label>
          <span>Клиника для оператора</span>
          <select name="clinicId">
            <option value="">Не выбрана</option>
            ${state.settings.clinics.map((clinic) => `
              <option value="${escapeHtml(clinic.id)}" ${clinic.id === selected.clinicId ? "selected" : ""}>${escapeHtml(clinic.name)}</option>
            `).join("")}
          </select>
        </label>
        <label class="check-row">
          <input type="checkbox" name="active" ${selected.active !== false ? "checked" : ""} />
          <span>Активен</span>
        </label>
        <p class="muted-line">Индивидуальный код этого пользователя: ${escapeHtml(inviteByUserId.get(selected.id)?.code ?? "не найден")}</p>
        <button type="submit">Сохранить пользователя</button>
      </form>
    ` : renderAccessProfileForm(selectedInvite)}
  `;
}

function renderAccessProfileForm(selected) {
  return `
    <form class="settings-editor" data-invite-form>
      <h3>${selected ? "Редактировать профиль доступа" : "Новый пользователь с кодом"}</h3>
      <p class="muted-line">Код доступа работает как индивидуальный пароль пользователя для MAX-бота и веб-кабинета клиники.</p>
      <label>
        <span>Имя пользователя</span>
        <input name="displayName" value="${escapeHtml(selected?.displayName ?? "")}" placeholder="Например: Оператор Иванова" required />
      </label>
      <label>
        <span>Индивидуальный код / пароль</span>
        <input name="code" value="${escapeHtml(selected?.code ?? "")}" placeholder="operator-ivanova-01" required />
      </label>
      <label>
        <span>Роль</span>
        <select name="role" required>
          <option value="admin" ${selected?.role === "admin" ? "selected" : ""}>Админ</option>
          <option value="reception" ${selected?.role === "reception" ? "selected" : ""}>Ресепшен КРЦ</option>
          <option value="clinic" ${selected?.role === "clinic" || !selected ? "selected" : ""}>Клиника оператор</option>
        </select>
      </label>
      <label>
        <span>Клиника для оператора</span>
        <select name="clinicId">
          <option value="">Не выбрана</option>
          ${state.settings.clinics.map((clinic) => `<option value="${escapeHtml(clinic.id)}" ${clinic.id === selected?.clinicId ? "selected" : ""}>${escapeHtml(clinic.name)}</option>`).join("")}
        </select>
      </label>
      <label>
        <span>Срок действия кода</span>
        <input name="expiresAt" type="datetime-local" value="${formatDateTimeInput(selected?.expiresAt)}" />
      </label>
      <button type="submit">${selected ? "Сохранить профиль" : "Создать пользователя"}</button>
    </form>
  `;
}

function renderInviteSettings() {
  const panel = document.querySelector('[data-settings-panel="invites"]');
  const selected = state.settings.inviteCodes.find((invite) => invite.id === state.settings.selectedInviteId);
  panel.innerHTML = `
    <div class="settings-list">
      <button type="button" class="settings-item ${!selected ? "active" : ""}" data-edit-invite="">+ Новый код доступа</button>
      ${state.settings.inviteCodes.map((invite) => `
        <div class="settings-item ${invite.id === selected?.id ? "active" : ""}">
          <strong>${escapeHtml(invite.code)}</strong>
          <div class="muted-line">${roleLabel(invite.role)} · ${escapeHtml(invite.displayName)} · ${invite.usedAt ? "использован" : "свободен"}</div>
          <button type="button" class="secondary" data-edit-invite="${escapeHtml(invite.id)}">Редактировать</button>
          ${invite.usedAt ? "" : `<button type="button" class="secondary" data-delete-invite="${escapeHtml(invite.id)}">Удалить</button>`}
        </div>
      `).join("") || `<div class="empty">Кодов пока нет</div>`}
    </div>
    <form class="settings-editor" data-invite-form>
      <h3>${selected ? "Редактировать код доступа" : "Новый код доступа"}</h3>
      <label>
        <span>Код</span>
        <input name="code" value="${escapeHtml(selected?.code ?? "")}" placeholder="clinic-ivanovo-01" required />
      </label>
      <label>
        <span>Роль</span>
        <select name="role" required>
          <option value="admin" ${selected?.role === "admin" ? "selected" : ""}>Админ</option>
          <option value="reception" ${selected?.role === "reception" ? "selected" : ""}>Ресепшен КРЦ</option>
          <option value="clinic" ${selected?.role === "clinic" || !selected ? "selected" : ""}>Клиника оператор</option>
        </select>
      </label>
      <label>
        <span>Имя в системе</span>
        <input name="displayName" value="${escapeHtml(selected?.displayName ?? "")}" placeholder="Клиника / сотрудник" required />
      </label>
      <label>
        <span>Клиника для роли clinic</span>
        <select name="clinicId">
          <option value="">Не выбрана</option>
          ${state.settings.clinics.map((clinic) => `<option value="${escapeHtml(clinic.id)}" ${clinic.id === selected?.clinicId ? "selected" : ""}>${escapeHtml(clinic.name)}</option>`).join("")}
        </select>
      </label>
      <label>
        <span>Срок действия</span>
        <input name="expiresAt" type="datetime-local" value="${formatDateTimeInput(selected?.expiresAt)}" />
      </label>
      <button type="submit">${selected ? "Сохранить код" : "Создать код"}</button>
    </form>
  `;
}

function renderFinanceSettings() {
  const panel = document.querySelector('[data-settings-panel="finance"]');
  const finance = state.settings.finance ?? { summaries: [], payments: [] };
  const totals = finance.summaries.reduce((acc, item) => ({
    purchaseTotal: acc.purchaseTotal + item.purchaseTotal,
    saleTotal: acc.saleTotal + item.saleTotal,
    marginTotal: acc.marginTotal + item.marginTotal,
    paidTotal: acc.paidTotal + item.paidTotal,
    debtTotal: acc.debtTotal + item.debtTotal,
  }), { purchaseTotal: 0, saleTotal: 0, marginTotal: 0, paidTotal: 0, debtTotal: 0 });

  panel.innerHTML = `
    <div class="settings-list finance-summary">
      <div class="finance-total">
        <strong>Итого</strong>
        <span>Долг клиникам: ${rub(totals.debtTotal)}</span>
        <span>Закупка: ${rub(totals.purchaseTotal)}</span>
        <span>Продажа: ${rub(totals.saleTotal)}</span>
        <span>Маржа: ${rub(totals.marginTotal)}</span>
        <span>Оплачено: ${rub(totals.paidTotal)}</span>
      </div>
      ${finance.summaries.map((item) => `
        <div class="settings-item finance-card">
          <strong>${escapeHtml(item.clinicName)}</strong>
          <div class="finance-lines">
            <span>Долг: ${rub(item.debtTotal)}</span>
            <span>Закупка: ${rub(item.purchaseTotal)}</span>
            <span>Продажа: ${rub(item.saleTotal)}</span>
            <span>Маржа: ${rub(item.marginTotal)}</span>
            <span>Оплачено: ${rub(item.paidTotal)}</span>
          </div>
        </div>
      `).join("") || `<div class="empty">Финансовых данных пока нет</div>`}
    </div>
    <div class="settings-editor">
      <form data-payment-form>
        <h3>Оплата клинике</h3>
        <label>
          <span>Клиника</span>
          <select name="clinicId" required>
            <option value="">Выберите клинику</option>
            ${state.settings.clinics.filter((clinic) => clinic.active).map((clinic) => `
              <option value="${escapeHtml(clinic.id)}">${escapeHtml(clinic.name)}</option>
            `).join("")}
          </select>
        </label>
        <label>
          <span>Сумма</span>
          <input name="amount" type="number" min="1" step="1" required />
        </label>
        <label>
          <span>Комментарий</span>
          <textarea name="comment" rows="3" placeholder="Например: оплата за неделю"></textarea>
        </label>
        <button type="submit">Внести оплату</button>
      </form>

      <div class="payment-history">
        <h3>История оплат</h3>
        ${finance.payments.map((payment) => `
          <div class="payment-row">
            <strong>${rub(payment.amount)}</strong>
            <span>${escapeHtml(payment.clinicName)}</span>
            <span>${formatDate(payment.paidAt)}</span>
            ${payment.comment ? `<span>${escapeHtml(payment.comment)}</span>` : ""}
          </div>
        `).join("") || `<div class="empty">Оплат пока нет</div>`}
      </div>
    </div>
  `;
}

async function saveClinic(form) {
  const payload = {
    name: String(new FormData(form).get("name") ?? "").trim(),
    active: Boolean(form.elements.active.checked),
  };
  const id = state.settings.selectedClinicId;
  await adminFetch(id ? `/api/admin/clinics/${encodeURIComponent(id)}` : "/api/admin/clinics", {
    method: id ? "PATCH" : "POST",
    body: JSON.stringify(payload),
  });
  await reloadAfterSettingsChange();
}

async function saveService(form) {
  let fields;
  let documents;
  try {
    fields = JSON.parse(form.elements.fieldsJson.value || "[]");
    documents = JSON.parse(form.elements.documentsJson.value || "[]");
  } catch {
    alert("JSON полей или документов заполнен с ошибкой.");
    return;
  }

  const payload = {
    name: String(new FormData(form).get("name") ?? "").trim(),
    purchasePrice: Number(form.elements.purchasePrice.value || 0),
    salePrice: Number(form.elements.salePrice.value || 0),
    active: Boolean(form.elements.active.checked),
    clinicIds: Array.from(form.querySelectorAll('input[name="clinicIds"]:checked')).map((input) => input.value),
    fields,
    documents,
  };
  const id = state.settings.selectedServiceId;
  await adminFetch(id ? `/api/admin/services/${encodeURIComponent(id)}` : "/api/admin/services", {
    method: id ? "PATCH" : "POST",
    body: JSON.stringify(payload),
  });
  await reloadAfterSettingsChange();
}

async function saveUser(form) {
  const selected = state.settings.users.find((user) => user.id === state.settings.selectedUserId);
  if (!selected) return;

  const formData = new FormData(form);
  await adminFetch(`/api/admin/users/${encodeURIComponent(selected.id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: String(formData.get("name") ?? "").trim(),
      role: String(formData.get("role") ?? "reception"),
      clinicId: String(formData.get("clinicId") ?? "").trim() || undefined,
      active: Boolean(form.elements.active.checked),
    }),
  });
  await loadSettings();
}

async function saveInviteCode(form) {
  const selectedId = state.settings.selectedInviteId;
  const formData = new FormData(form);
  const payload = {
    code: String(formData.get("code") ?? "").trim(),
    role: String(formData.get("role") ?? "clinic"),
    displayName: String(formData.get("displayName") ?? "").trim(),
    clinicId: String(formData.get("clinicId") ?? "").trim() || undefined,
    expiresAt: normalizeDateTimeInput(String(formData.get("expiresAt") ?? "")),
  };
  await adminFetch(selectedId ? `/api/admin/invite-codes/${encodeURIComponent(selectedId)}` : "/api/admin/invite-codes", {
    method: selectedId ? "PATCH" : "POST",
    body: JSON.stringify({
      ...payload,
    }),
  });
  form.reset();
  state.settings.selectedInviteId = selectedId;
  await loadSettings();
}

async function createPayment(form) {
  const formData = new FormData(form);
  const payload = {
    clinicId: String(formData.get("clinicId") ?? "").trim(),
    amount: Number(formData.get("amount") ?? 0),
    comment: String(formData.get("comment") ?? "").trim(),
    createdBy: "local-admin",
  };
  if (!payload.clinicId || !Number.isFinite(payload.amount) || payload.amount <= 0) {
    alert("Выберите клинику и укажите сумму оплаты.");
    return;
  }
  state.settings.finance = await adminFetch("/api/admin/finance/payments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  form.reset();
  renderFinanceSettings();
}

async function reloadAfterSettingsChange() {
  await loadSettings();
  await bootstrap();
}

async function adminGet(path) {
  return adminFetch(path);
}

async function adminFetch(path, options = {}) {
  const response = await fetch(appPath(path), {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Password": state.adminPassword,
      ...(options.headers ?? {}),
    },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: path }));
    throw new Error(error.message ?? path);
  }
  return response.json();
}

function roleLabel(role) {
  if (role === "admin") return "Админ";
  if (role === "reception") return "Ресепшен КРЦ";
  if (role === "clinic") return "Клиника оператор";
  return role;
}

function rub(value) {
  return `${Number(value ?? 0).toLocaleString("ru-RU")} ₽`;
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("ru-RU");
}

function formatDateTimeInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function normalizeDateTimeInput(value) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

async function apiGet(path) {
  const response = await fetch(appPath(path), { headers: authHeaders() });
  if (!response.ok) throw new Error(path);
  return response.json();
}

async function apiPost(path, payload) {
  const response = await fetch(appPath(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: path }));
    throw new Error(error.message ?? path);
  }
  return response.json();
}

async function apiPatch(path, payload) {
  const response = await fetch(appPath(path), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: path }));
    throw new Error(error.message ?? path);
  }
  return response.json();
}

async function apiDelete(path) {
  const response = await fetch(appPath(path), { method: "DELETE", headers: authHeaders() });
  if (!response.ok) throw new Error(path);
  return response.json();
}

function authHeaders() {
  return state.accessToken ? { Authorization: `Bearer ${state.accessToken}` } : {};
}

function detectAppBasePath(pageName) {
  const pathname = window.location.pathname.replace(/\/+$/, "");
  const suffix = `/${pageName}`;
  return pathname.endsWith(suffix) ? pathname.slice(0, -suffix.length) : "";
}

function appPath(path) {
  return `${APP_BASE_PATH}${path}`;
}

function findSelectedService() {
  return state.services.find((service) => service.id === serviceSelect.value);
}

function collectServiceFields(service) {
  const result = {};
  for (const field of service?.fields ?? []) {
    const input = requestForm.elements[`field:${field.key}`];
    if (!input) continue;
    if (field.type === "checkbox") {
      result[field.key] = Boolean(input.checked);
    } else if (field.type === "checkboxGroup") {
      result[field.key] = Array.from(requestForm.querySelectorAll(`input[name="field:${CSS.escape(field.key)}"]:checked`)).map((checkbox) => checkbox.value);
    } else {
      result[field.key] = String(input.value ?? "").trim();
    }
  }
  return result;
}

async function collectDocuments(service) {
  const documents = [];
  const intermediateIds = [];
  for (const document of service?.documents ?? []) {
    for (const selected of state.formDocuments[document.key] ?? []) {
      documents.push({
        key: document.key,
        label: selected.label || document.label,
        fileName: selected.fileName,
        mimeType: selected.mimeType || "application/octet-stream",
        dataBase64: selected.dataBase64,
      });
      if (selected.intermediateId) {
        intermediateIds.push(selected.intermediateId);
      }
    }
  }
  return { documents, intermediateIds };
}

async function deleteIntermediateDocuments(ids = []) {
  for (const id of ids) {
    try {
      await apiDelete(`/api/intermediate-documents/${encodeURIComponent(id)}`);
    } catch {
      // Заявка уже сохранена, поэтому сбой очистки буфера не должен ломать рабочий процесс.
    }
  }
}

async function loadIntermediateDocuments() {
  try {
    const data = await apiGet("/api/intermediate-documents");
    state.intermediateDocuments = data.documents ?? [];
    updateIntermediateStatus();
  } catch {
    state.intermediateDocuments = [];
    updateIntermediateStatus();
  }
}

function updateIntermediateStatus() {
  intermediateStatus.textContent = `Промежуточные: ${state.intermediateDocuments.length}`;
  intermediateStatus.classList.toggle("has-files", state.intermediateDocuments.length > 0);
}

function validateRequiredDocuments(service, fields, uploadedDocuments, existingDocumentKeys = new Set()) {
  const uploadedKeys = new Set([
    ...existingDocumentKeys,
    ...uploadedDocuments.map((document) => document.key),
  ]);
  const missing = (service?.documents ?? [])
    .filter((document) => isRequired(document, fields) && !uploadedKeys.has(document.key))
    .map((document) => document.label);
  if (missing.length > 0) {
    alert(`Добавьте обязательные документы: ${missing.join(", ")}`);
    return false;
  }
  return true;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result ?? "")));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("file read failed")));
    reader.readAsDataURL(file);
  });
}

function isVisible(item, fields) {
  if (!item.visibleWhen) return true;
  return fields[item.visibleWhen.field] === item.visibleWhen.equals;
}

function isRequired(item, fields) {
  if (item.required) return true;
  if (!item.requiredWhen) return false;
  return fields[item.requiredWhen.field] === item.requiredWhen.equals;
}

function setSyncStatus(ok, label) {
  syncStatus.textContent = label;
  syncStatus.classList.toggle("online", ok);
  syncStatus.classList.toggle("offline", !ok);
  updateSyncWarning();
}

function updateSyncWarning() {
  const critical = state.syncFailureCount >= CRITICAL_SYNC_FAILURES;
  topbar.classList.toggle("sync-critical", critical);
  syncStatus.classList.toggle("critical", critical);
}

function resetSyncFailures() {
  state.syncFailureCount = 0;
  localStorage.setItem("spravki.syncFailureCount", "0");
  updateSyncWarning();
}

function registerSyncFailure(message, showAlerts) {
  state.syncFailureCount += 1;
  localStorage.setItem("spravki.syncFailureCount", String(state.syncFailureCount));
  updateSyncWarning();
  if (!showAlerts) {
    return;
  }
  const suffix = state.syncFailureCount >= CRITICAL_SYNC_FAILURES
    ? "\n\nПопыток уже 5 или больше. Обратитесь к системному администратору."
    : "\n\nПовторю синхронизацию автоматически через час.";
  alert(`${message}${suffix}`);
}

function loadLocalDrafts() {
  try {
    return JSON.parse(localStorage.getItem("spravki.localDrafts") ?? "[]");
  } catch {
    return [];
  }
}

function persistLocalDrafts() {
  const drafts = state.requests.filter((request) => request.synced === false);
  localStorage.setItem("spravki.localDrafts", JSON.stringify(drafts));
}

function mergeLocalDrafts(serverRequests) {
  const localDrafts = loadLocalDrafts();
  const serverLocalIds = new Set(serverRequests.map((request) => request.localId).filter(Boolean));
  return [...localDrafts.filter((draft) => !serverLocalIds.has(draft.localId)), ...serverRequests];
}

function loadFallbackClinics() {
  return [{ id: "local-clinic", name: "Клиника будет выбрана после синхронизации" }];
}

function loadFallbackServices() {
  return [{ id: "local-service", name: "Услуга будет выбрана после синхронизации", clinicIds: ["local-clinic"], fields: [], documents: [] }];
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function pushLocalDrafts(options = {}) {
  const showAlerts = options.showAlerts === true;
  const localDrafts = loadLocalDrafts();
  if (localDrafts.length === 0) {
    setSyncStatus(true, "Нет несинхронизированных заявок");
    resetSyncFailures();
    return;
  }

  try {
    const result = await apiPost("/api/sync/push", {
      requests: localDrafts.map((draft) => ({
        localId: draft.localId,
        patientName: draft.patientName,
        patientPhone: draft.patientPhone,
        clinicId: draft.clinicId,
        serviceId: draft.serviceId,
        clientPaid: draft.clientPaid === true,
        fields: draft.fields,
        documents: draft.documents,
        comment: draft.comment,
      })),
    });

    const accepted = new Set(result.accepted.map((item) => item.localId));
    const acceptedDrafts = localDrafts.filter((draft) => accepted.has(draft.localId));
    for (const draft of acceptedDrafts) {
      await deleteIntermediateDocuments(draft.intermediateIds ?? []);
    }
    const remaining = localDrafts.filter((draft) => !accepted.has(draft.localId));
    localStorage.setItem("spravki.localDrafts", JSON.stringify(remaining));
    if (result.rejected.length === 0) {
      resetSyncFailures();
      await loadCash();
      setSyncStatus(true, "Синхронизировано");
      return;
    }
    setSyncStatus(false, "Часть заявок не синхронизирована");
    registerSyncFailure("Не все локальные заявки удалось отправить на сервер.", showAlerts);
  } catch (error) {
    setSyncStatus(false, "Синхронизация недоступна");
    registerSyncFailure(`Синхронизация не прошла: ${error.message ?? "сервер недоступен"}`, showAlerts);
  }
}

function renderActions(request) {
  if (request.synced === false) return "";
  const actions = receptionActions[request.status] ?? [];
  const forwardButton = request.status !== "created" && request.status !== "draft"
    ? `<button type="button" data-forward-request="${escapeHtml(request.id)}">Отправить в MAX</button>`
    : "";
  if (actions.length === 0 && !forwardButton) return "";
  return `
    <div class="card-actions">
      ${actions.map((action) => `
        <button type="button" data-request-id="${escapeHtml(request.id)}" data-next-status="${action.status}">
          ${escapeHtml(action.label)}
        </button>
      `).join("")}
      ${forwardButton}
    </div>
  `;
}
