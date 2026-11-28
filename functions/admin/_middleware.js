// Protege também os arquivos estáticos do painel (/admin/*), não só a API.
// O Cloudflare Access faz o login; aqui o servidor confere o token antes de entregar a página.
import { requireAdmin } from "../_lib/auth.js";
import { HttpError } from "../_lib/http.js";

const SECURITY_HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; img-src 'self' blob: https:; media-src 'self' blob:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
};

function page(status, message) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Painel</title><p>${message}</p></html>`,
    { status, headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8" } });
}

export async function onRequest(context) {
  try {
    context.data.admin = await requireAdmin(context.request, context.env);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = status === 403 ? "Esta conta não tem acesso ao painel."
      : status === 503 ? "O painel ainda não está configurado."
        : status === 401 ? "Entre pelo login do painel para continuar." : "Não foi possível abrir o painel.";
    return page(status, message);
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
