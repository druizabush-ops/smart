(function () {
  const settingsApi = globalThis.RNOVAExtensionSettings;
  const fields = [
    "misPanelQuiet",
    "misPanelShowErrors",
    "readyNotifierEnabled",
    "readyNotifierDismissOnOpen",
  ];
  const statusText = document.getElementById("statusText");

  function getStorage(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  function setStorage(values) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(values, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  function render(settings) {
    for (const field of fields) {
      const input = document.getElementById(field);
      if (input) input.checked = Boolean(settings[field]);
    }
  }

  function readForm() {
    const value = {};
    for (const field of fields) {
      value[field] = Boolean(document.getElementById(field)?.checked);
    }
    return settingsApi.normalize(value);
  }

  function setStatus(message) {
    if (!statusText) return;
    statusText.textContent = message;
  }

  async function load() {
    const data = await getStorage(settingsApi.key);
    render(settingsApi.normalize(data[settingsApi.key]));
  }

  async function save() {
    try {
      await setStorage({ [settingsApi.key]: readForm() });
      setStatus("Сохранено");
      setTimeout(() => setStatus("Настройки сохраняются автоматически"), 1200);
    } catch (error) {
      setStatus(error.message || "Не удалось сохранить настройки");
    }
  }

  document.addEventListener("change", (event) => {
    if (event.target?.matches?.('input[role="switch"]')) save();
  });

  load().catch((error) => setStatus(error.message || "Не удалось загрузить настройки"));
})();
