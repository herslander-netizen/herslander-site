// Adaptador real de window.HerslanderAdmin: liga o painel (ui.js) à API em /api/admin.
// Carregado antes de ui.js. Com ?demo=1 na URL (ou fora de http/https) o painel usa o adaptador
// demonstrativo em memória de ui.js e nada é gravado.
(() => {
  'use strict';
  const params = new URLSearchParams(window.location.search);
  if (params.has('demo') || !/^https?:$/.test(window.location.protocol)) return;

  const BASE = '/api/admin';
  const SESSION_EXPIRED = { ok: false, code: 'UNAUTHORIZED', message: 'Sua sessão expirou ou não tem acesso. Recarregue a página para entrar novamente.' };
  const NETWORK_ERROR = { ok: false, code: 'INTERNAL_ERROR', message: 'Não foi possível falar com o servidor. Verifique a conexão e tente novamente.' };

  async function call(path, { method = 'GET', body, form } = {}) {
    const init = { method, credentials: 'same-origin', redirect: 'manual', headers: { accept: 'application/json' } };
    if (form) init.body = form;
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
    let response;
    try { response = await fetch(`${BASE}${path}`, init); } catch (_error) { return NETWORK_ERROR; }
    // O Cloudflare Access redireciona para o login quando a sessão acaba.
    if (response.type === 'opaqueredirect' || response.status === 401) return SESSION_EXPIRED;
    let data = null;
    try { data = await response.json(); } catch (_error) { data = null; }
    if (!data || typeof data !== 'object') return response.status === 403 ? { ...SESSION_EXPIRED, code: 'UNAUTHORIZED' } : NETWORK_ERROR;
    if (!response.ok) return { ok: false, code: data.code || 'INTERNAL_ERROR', message: data.message, fields: data.fields };
    return data;
  }

  window.HerslanderAdmin = {
    isDemo: false,
    listProjects() { return call('/projects'); },
    getProject(id) { return call(`/projects/${encodeURIComponent(id)}`); },
    // A validação definitiva é do servidor; aqui só evitamos uma ida desnecessária.
    async validateProject(project) {
      const fields = {};
      if (!String(project.title || '').trim()) fields.title = 'Informe o título do projeto.';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(project.slug || ''))) fields.slug = 'Use apenas letras minúsculas, números e hífens.';
      if (/^blob:/i.test(String(project.cover?.src || ''))) fields['cover.src'] = 'Aguarde o envio da imagem terminar.';
      return Object.keys(fields).length ? { ok: false, code: 'VALIDATION_ERROR', message: 'Revise os campos indicados.', fields } : { ok: true, project };
    },
    async saveDraft(project) {
      const check = await this.validateProject(project);
      if (!check.ok) return check;
      const { version, status, createdAt, updatedAt, ...content } = project;
      return call(`/projects/${encodeURIComponent(project.id)}`, { method: 'PUT', body: { project: content, version } });
    },
    requestPublication(id) { return call(`/projects/${encodeURIComponent(id)}/request-publication`, { method: 'POST' }); },
    async uploadMedia(file, altText = '') {
      const form = new FormData();
      form.append('file', file);
      form.append('altText', altText);
      const result = await call('/media', { method: 'POST', form });
      return result.ok ? { ok: true, url: result.asset.url, asset: result.asset } : result;
    },
    session() { return call('/session'); }
  };

  // Troca o selo "Ambiente demonstrativo" pela conta conectada (script com defer: o DOM já existe).
  const badge = document.querySelector('.admin-mode');
  if (badge) {
    window.HerslanderAdmin.session().then((result) => {
      const label = result.ok ? `Conectado: ${result.email}` : 'Sessão não verificada';
      badge.replaceChildren(Object.assign(document.createElement('span'), { ariaHidden: 'true' }), document.createTextNode(` ${label}`));
    });
  }
})();
