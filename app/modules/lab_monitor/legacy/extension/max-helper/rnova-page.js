function isAllowedSmartOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && url.port === "4280" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isSmartMonitorPage() {
  return Boolean(document.querySelector('meta[name="smart-lab-monitor"][content="1"]'));
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (!isAllowedSmartOrigin(window.location.origin) || !isSmartMonitorPage()) return;
  const payload = event.data;
  if (
    !payload ||
    ![
      "RNOVA_MAX_QUEUE",
      "RNOVA_REFRESH_MIS_SESSION",
      "RNOVA_READY_RESULTS_UPDATE",
      "RNOVA_RUN_FULL_REFRESH",
      "RNOVA_OPEN_EXTENSION_OPTIONS",
    ].includes(payload.type)
  ) {
    return;
  }

  try {
    function readRuntimeError() {
      try {
        return chrome.runtime && chrome.runtime.lastError;
      } catch (error) {
        return error;
      }
    }

    if (typeof chrome === "undefined" || !chrome.runtime || typeof chrome.runtime.sendMessage !== "function") {
      console.warn("SMART PO Лаборатория: расширение недоступно, обновите вкладку приложения.");
      if (payload.type === "RNOVA_REFRESH_MIS_SESSION" || payload.type === "RNOVA_RUN_FULL_REFRESH") {
        window.postMessage(
          {
            type: payload.type === "RNOVA_REFRESH_MIS_SESSION" ? "RNOVA_MIS_SESSION_REFRESH_RESULT" : "RNOVA_FULL_REFRESH_RESULT",
            requestId: payload.requestId || "",
            ok: false,
            error: "Расширение недоступно, обновите вкладку приложения.",
          },
          window.location.origin,
        );
      }
      return;
    }

    if (payload.type === "RNOVA_READY_RESULTS_UPDATE") {
      chrome.runtime.sendMessage(
        {
          type: "RNOVA_READY_RESULTS_UPDATE",
          data: payload.data || {},
        },
        () => {
          readRuntimeError();
        },
      );
      return;
    }

    if (payload.type === "RNOVA_RUN_FULL_REFRESH") {
      chrome.runtime.sendMessage({ type: "RNOVA_RUN_FULL_REFRESH" }, (response) => {
        const runtimeError = readRuntimeError();
        const responseError = response && !response.ok ? response.error : null;
        const error = runtimeError || responseError;
        window.postMessage(
          {
            type: "RNOVA_FULL_REFRESH_RESULT",
            requestId: payload.requestId || "",
            ok: !error,
            ...(response || {}),
            error: error ? error.message || String(error) : "",
          },
          window.location.origin,
        );
      });
      return;
    }

    if (payload.type === "RNOVA_OPEN_EXTENSION_OPTIONS") {
      chrome.runtime.sendMessage({ type: "RNOVA_OPEN_EXTENSION_OPTIONS" }, (response) => {
        const runtimeError = readRuntimeError();
        const responseError = response && !response.ok ? response.error : null;
        const error = runtimeError || responseError;
        window.postMessage(
          {
            type: "RNOVA_EXTENSION_OPTIONS_RESULT",
            requestId: payload.requestId || "",
            ok: !error,
            ...(response || {}),
            error: error ? error.message || String(error) : "",
          },
          window.location.origin,
        );
      });
      return;
    }

    if (payload.type === "RNOVA_REFRESH_MIS_SESSION") {
      chrome.runtime.sendMessage(
        {
          type: "RNOVA_REFRESH_MIS_SESSION",
          localOrigin: window.location.origin,
        },
        (response) => {
          const runtimeError = readRuntimeError();
          const responseError = response && !response.ok ? response.error : null;
          const error = runtimeError || responseError;
          window.postMessage(
            {
              type: "RNOVA_MIS_SESSION_REFRESH_RESULT",
              requestId: payload.requestId || "",
              ok: !error,
              ...(response || {}),
              error: error ? error.message || String(error) : "",
            },
            window.location.origin,
          );
        },
      );
      return;
    }

    chrome.runtime.sendMessage(
      {
        type: "RNOVA_SET_QUEUE",
        data: payload.data || {},
      },
      (response) => {
        const runtimeError = readRuntimeError();
        const responseError = response && !response.ok ? response.error : null;
        const error = runtimeError || responseError;
        if (error) {
          console.warn("SMART PO Лаборатория: не удалось передать задачу в расширение.", error.message || error);
        }
      },
    );
  } catch (error) {
    console.warn("SMART PO Лаборатория: расширение нужно перезагрузить и обновить вкладку приложения.", error.message || error);
  }
});
