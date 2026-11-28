// Reproduz o roteamento por arquivos do Cloudflare Pages para os testes:
// middleware de /admin/* e /api/admin/* + handler da rota, com os mesmos módulos que vão para produção.
import * as apiGuard from "../../../functions/api/admin/_middleware.js";
import * as pageGuard from "../../../functions/admin/_middleware.js";
import * as projectsIndex from "../../../functions/api/admin/projects/index.js";
import * as projectById from "../../../functions/api/admin/projects/[id].js";
import * as requestPub from "../../../functions/api/admin/projects/[id]/request-publication.js";
import * as mediaIndex from "../../../functions/api/admin/media/index.js";
import * as mediaById from "../../../functions/api/admin/media/[id].js";
import * as session from "../../../functions/api/admin/session.js";

const routes = [
  [/^\/api\/admin\/session$/, session, {}],
  [/^\/api\/admin\/projects$/, projectsIndex, {}],
  [/^\/api\/admin\/projects\/([^/]+)\/request-publication$/, requestPub, { id: 1 }],
  [/^\/api\/admin\/projects\/([^/]+)$/, projectById, { id: 1 }],
  [/^\/api\/admin\/media$/, mediaIndex, {}],
  [/^\/api\/admin\/media\/([^/]+)$/, mediaById, { id: 1 }],
];

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value; // como o Pages, um %xx inválido não derruba a requisição
  }
}

export function createApp(env) {
  return async (request) => {
    const { pathname } = new URL(request.url);
    const data = {};
    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      return pageGuard.onRequest({ request, env, data, params: {}, next: async () => new Response("<h1>painel</h1>", { headers: { "content-type": "text/html" } }) });
    }
    if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) {
      for (const [pattern, mod, names] of routes) {
        const match = pathname.match(pattern);
        if (!match) continue;
        const params = Object.fromEntries(Object.entries(names).map(([name, index]) => [name, decode(match[index])]));
        const method = request.method[0] + request.method.slice(1).toLowerCase();
        const handler = mod[`onRequest${method}`];
        const next = async () => (handler ? handler({ request, env, data, params }) : new Response(null, { status: 405 }));
        return apiGuard.onRequest({ request, env, data, params, next });
      }
      // Rota inexistente dentro de /api/admin: o middleware ainda exige login antes do 404.
      return apiGuard.onRequest({ request, env, data, params: {}, next: async () => new Response("not found", { status: 404 }) });
    }
    return new Response("not found", { status: 404 });
  };
}
