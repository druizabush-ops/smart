export function json(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...headers
  });
  res.end(body);
}

export function noContent(res) {
  res.writeHead(204, { "cache-control": "no-store" });
  res.end();
}

export function sendError(res, error, requestId) {
  const status = Number(error?.status) || 500;
  const safe = status < 500;
  json(res, status, {
    error: {
      code: safe ? error.code || "REQUEST_FAILED" : "INTERNAL_ERROR",
      message: safe ? error.message : "Внутренняя ошибка сервера.",
      ...(safe && error.details ? { details: error.details } : {}),
      requestId
    }
  });
}
