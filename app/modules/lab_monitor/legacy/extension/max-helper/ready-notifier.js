(function () {
  const ROOT_ID = "rnova-ready-notifier-root";
  const SETTINGS_API = globalThis.RNOVAExtensionSettings;
  let extensionSettings = SETTINGS_API.normalize();
  let lastNotification = normalizeNotification(null);

  function isSmartMonitorOrigin(origin) {
    try {
      const url = new URL(origin);
      return url.protocol === "http:" && url.port === "4280" && Boolean(url.hostname);
    } catch {
      return false;
    }
  }

  if (isSmartMonitorOrigin(window.location.origin) && document.querySelector('meta[name="smart-lab-monitor"][content="1"]')) return;

  function getStorage(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
  }

  function readRuntimeError() {
    try {
      return chrome.runtime.lastError || null;
    } catch {
      return null;
    }
  }

  function sendRuntimeMessage(message, callback) {
    chrome.runtime.sendMessage(message, (response) => {
      if (readRuntimeError()) return;
      if (callback) callback(response);
    });
  }

  async function loadExtensionSettings() {
    const data = await getStorage(SETTINGS_API.key);
    return SETTINGS_API.normalize(data[SETTINGS_API.key]);
  }

  function normalizeNotification(value) {
    const keys = Array.isArray(value?.keys) ? value.keys.map(String).filter(Boolean) : [];
    const dismissedKeys = Array.isArray(value?.dismissedKeys) ? value.dismissedKeys.map(String).filter(Boolean) : [];
    return {
      count: Math.max(0, Number(value?.count || keys.length || 0)),
      keys,
      dismissedKeys,
      monitorUrl: String(value?.monitorUrl || "http://127.0.0.1:4280/lab-monitor-app/"),
    };
  }

  function sameKeys(left, right) {
    if (left.length !== right.length) return false;
    const set = new Set(left);
    return right.every((key) => set.has(key));
  }

  function activeKeys(notification) {
    const dismissed = new Set(notification.dismissedKeys);
    return notification.keys.filter((key) => !dismissed.has(key));
  }

  function shouldShow(notification) {
    return (
      extensionSettings.readyNotifierEnabled &&
      activeKeys(notification).length > 0 &&
      !sameKeys(notification.keys, notification.dismissedKeys)
    );
  }

  function removeNotifier() {
    document.getElementById(ROOT_ID)?.remove();
  }

  function render(notification) {
    lastNotification = normalizeNotification(notification);
    notification = lastNotification;
    if (!shouldShow(notification)) {
      removeNotifier();
      return;
    }

    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("section");
      root.id = ROOT_ID;
      root.setAttribute("role", "button");
      root.setAttribute("aria-label", "Открыть SMART: появились новые результаты Гемотест");
      root.innerHTML = `
        <button type="button" class="rnova-ready-close" aria-label="Скрыть уведомление">×</button>
        <div class="rnova-ready-icon" aria-hidden="true">Г</div>
        <div class="rnova-ready-text">
          <strong>Гемотест</strong>
          <span>появились результаты</span>
        </div>
        <div class="rnova-ready-count" aria-label="Новых результатов"></div>
      `;
      document.documentElement.appendChild(root);

      root.addEventListener("click", (event) => {
        if (event.target.closest(".rnova-ready-close")) return;
        sendRuntimeMessage(
          {
            type: "RNOVA_OPEN_MONITOR",
            monitorUrl: lastNotification.monitorUrl,
          },
          (response) => {
            if (!response?.ok || !extensionSettings.readyNotifierDismissOnOpen) return;
            sendRuntimeMessage({ type: "RNOVA_DISMISS_READY_NOTIFICATION" }, () => removeNotifier());
          },
        );
      });
      root.querySelector(".rnova-ready-close").addEventListener("click", (event) => {
        event.stopPropagation();
        sendRuntimeMessage({ type: "RNOVA_DISMISS_READY_NOTIFICATION" }, () => removeNotifier());
      });
    }

    root.querySelector(".rnova-ready-count").textContent = String(activeKeys(notification).length);
  }

  function refresh() {
    loadExtensionSettings()
      .then((settings) => {
        extensionSettings = settings;
      })
      .catch(() => {})
      .finally(() => {
        sendRuntimeMessage({ type: "RNOVA_GET_READY_NOTIFICATION" }, (response) => {
          if (!response?.ok) return;
          render(normalizeNotification(response.notification));
        });
      });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[SETTINGS_API.key]) {
      extensionSettings = SETTINGS_API.normalize(changes[SETTINGS_API.key].newValue);
      render(lastNotification);
      return;
    }
    if (changes.rnovaReadyNotification) {
      render(normalizeNotification(changes.rnovaReadyNotification.newValue));
    }
  });

  refresh();
})();
