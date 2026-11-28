// Utilitários HTTP da API do painel. Respostas sempre no formato que admin/ui.js entende:
// sucesso { ok: true, ... } e falha { ok: false, code, message, fields? }.

export const SECURITY_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

const JSON_HEADERS = { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8" };

export class HttpError extends Error {
  constructor(status, code, message, fields, headers) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.headers = headers;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function problem(status, code, message, fields, headers) {
  const body = { ok: false, code, message };
  if (fields && Object.keys(fields).length) body.fields = fields;
  return json(body, status, headers);
}

export function toErrorResponse(error) {
  if (error instanceof HttpError) return problem(error.status, error.code, error.message, error.fields, error.headers);
  // Nunca devolve detalhes internos ao navegador.
  console.error("admin_api_error", error instanceof Error ? error.message : "unknown");
  return problem(500, "INTERNAL_ERROR", "Não foi possível concluir a operação.");
}

/** Lê JSON com limite de tamanho e Content-Type obrigatório. */
export async function readJson(request, maxBytes = 512 * 1024) {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Envie JSON com Content-Type application/json.");
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "O corpo da requisição excede o limite permitido.");
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "O corpo da requisição excede o limite permitido.");
  if (buffer.byteLength === 0) return {};
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
  } catch {
    throw new HttpError(400, "INVALID_JSON", "O JSON enviado é inválido (ou não está em UTF-8).");
  }
}

export function csv(value) {
  return String(value || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}
