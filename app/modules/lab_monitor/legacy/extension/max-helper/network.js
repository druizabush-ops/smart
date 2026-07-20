(function exposeNetworkHelpers(root) {
  const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function fetchWithResilience(url, options = {}, policy = {}) {
    const attempts = Math.max(1, Number(policy.attempts || 1));
    const timeoutMs = Math.max(100, Number(policy.timeoutMs || 15000));
    const baseDelayMs = Math.max(0, Number(policy.baseDelayMs ?? 500));
    const fetchImpl = policy.fetchImpl || fetch;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs} ms`)), timeoutMs);
      try {
        const response = await fetchImpl(url, { ...options, signal: controller.signal });
        if (!RETRYABLE_HTTP_STATUSES.has(response.status) || attempt === attempts) return response;
        lastError = new Error(`HTTP ${response.status}`);
        response.body?.cancel?.().catch?.(() => {});
      } catch (error) {
        lastError = error;
        if (attempt === attempts) throw error;
      } finally {
        clearTimeout(timer);
      }
      const waitMs = baseDelayMs * 2 ** (attempt - 1);
      if (waitMs) await delay(waitMs + Math.floor(Math.random() * Math.min(150, waitMs / 4)));
    }
    throw lastError || new Error("Network request failed");
  }

  const api = { fetchWithResilience, RETRYABLE_HTTP_STATUSES };
  root.RNOVANetwork = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
