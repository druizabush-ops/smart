const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(response) {
  const value = response?.headers?.get?.("retry-after");
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : Math.max(0, date.getTime() - Date.now());
}

async function fetchWithRetry(url, options = {}, policy = {}) {
  const attempts = Math.max(1, Number(policy.attempts || 3));
  const timeoutMs = Math.max(100, Number(policy.timeoutMs || 15000));
  const baseDelayMs = Math.max(0, Number(policy.baseDelayMs ?? 500));
  const fetchImpl = policy.fetchImpl || fetch;
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(timeoutMs),
      });
      if (!RETRYABLE_STATUS.has(response.status) || attempt === attempts) return response;
      lastError = new Error(`HTTP ${response.status}`);
      lastError.status = response.status;
      const delay = retryAfterMs(response) || baseDelayMs * 2 ** (attempt - 1);
      if (delay) await sleep(delay + Math.floor(Math.random() * Math.min(250, delay / 4)));
    } catch (error) {
      lastError = error;
      if (attempt === attempts || options.signal?.aborted) throw error;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      if (delay) await sleep(delay + Math.floor(Math.random() * Math.min(250, delay / 4)));
    }
  }
  throw lastError || new Error("Request failed");
}

async function mapWithConcurrency(values, concurrency, worker) {
  const items = Array.from(values || []);
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, run));
  return results;
}

module.exports = { fetchWithRetry, mapWithConcurrency, retryAfterMs, RETRYABLE_STATUS };
