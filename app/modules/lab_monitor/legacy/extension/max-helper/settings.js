(function (global) {
  const SETTINGS_KEY = "rnovaExtensionSettings";
  const DEFAULTS = {
    misPanelQuiet: true,
    misPanelShowErrors: true,
    readyNotifierEnabled: true,
    readyNotifierDismissOnOpen: true,
  };

  function normalize(value = {}) {
    return {
      misPanelQuiet: value.misPanelQuiet !== false,
      misPanelShowErrors: value.misPanelShowErrors !== false,
      readyNotifierEnabled: value.readyNotifierEnabled !== false,
      readyNotifierDismissOnOpen: value.readyNotifierDismissOnOpen !== false,
    };
  }

  global.RNOVAExtensionSettings = {
    key: SETTINGS_KEY,
    defaults: DEFAULTS,
    normalize,
  };
})(globalThis);
