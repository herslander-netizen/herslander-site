// Respostas JSON no formato que o painel espera: { ok, ... } ou { ok: false, code, message, fields }.
const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function problem(status, code, message, fields) {
  const body = { ok: false, code, message };
  if (fields && Object.keys(fields).length) body.fields = fields;
  return json(body, status);
}

export function toErrorResponse(error) {
  if (error instanceof HttpError) return problem(error.status, error.code, error.message, error.fields);
  // Nunca devolve detalhes internos ao navegador.
  console.error("admin_api_error", error instanceof Error ? error.message : "unknown");
  return problem(500, "INTERNAL_ERROR", "Não foi possível concluir a operação.");
}

export async function readJson(request, maxBytes = 256 * 1024) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Envie JSON com Content-Type application/json.");
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "O corpo da requisição excede o limite permitido.");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "O corpo da requisição excede o limite permitido.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "O JSON enviado é inválido.");
  }
}

export function csv(value) {
  return String(value || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}
