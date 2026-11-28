// Adaptador real do painel: liga o ui.js à API /api/admin/* (Cloudflare Pages Functions).
// Com ?demo=1 na URL não define nada, e o ui.js usa o adaptador de demonstração dele.
(() => {
  'use strict';
  if (new URLSearchParams(window.location.search).get('demo') === '1') return;

  const BASE = '/api/admin';
  const SESSION_EXPIRED = { ok: false, code: 'UNAUTHORIZED', message: 'Sua sessão expirou. Recarregue a página para entrar novamente.' };
  const NETWORK_ERROR = { ok: false, code: 'NETWORK_ERROR', message: 'Não foi possível falar com o servidor. Verifique a conexão e tente novamente.' };

  async function request(path, { method = 'GET', body, json } = {}) {
    const headers = { accept: 'application/json' };
    let payload = body;
    if (json !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(json); }
    let response;
    try {
      response = await fetch(BASE + path, {
        method, headers, body: payload,
        credentials: 'same-origin', cache: 'no-store',
        // Sessão do Cloudflare Access vencida vira redirecionamento para o login: não seguir.
        redirect: 'manual'
      });
    } catch (_error) {
      return { ...NETWORK_ERROR };
    }
    if (response.type === 'opaqueredirect' || response.status === 401) {
      const data = await response.json().catch(() => null);
      return data && data.ok === false ? data : { ...SESSION_EXPIRED };
    }
    const type = response.headers.get('content-type') || '';
    if (!type.includes('application/json')) {
      return { ok: false, code: response.ok ? 'INVALID_RESPONSE' : 'INTERNAL_ERROR', message: 'Resposta inesperada do servidor. Tente novamente.' };
    }
    try {
      const data = await response.json();
      return data && typeof data === 'object' ? data : { ok: false, code: 'INVALID_RESPONSE', message: 'Resposta inesperada do servidor.' };
    } catch (_error) {
      return { ok: false, code: 'INVALID_RESPONSE', message: 'Resposta inesperada do servidor.' };
    }
  }

  // Mesmas regras do validateProject de demonstração (ui.js); o servidor revalida tudo.
  function localValidate(project) {
    const p = project || {};
    const cover = p.cover || {};
    const fields = {};
    if (!String(p.title || '').trim()) fields.title = 'Informe o título do projeto.';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(p.slug || ''))) fields.slug = 'Use apenas letras minúsculas, números e hífens.';
    if (!String(p.summary || '').trim()) fields.summary = 'Escreva um resumo do projeto.';
    if (!Number.isInteger(p.year) || p.year < 2000 || p.year > 2100) fields.year = 'Informe um ano válido.';
    if (!String(cover.src || '').trim()) fields['cover.src'] = 'Adicione a imagem de capa.';
    if (!cover.decorative && !String(cover.alt || '').trim()) fields['cover.alt'] = 'Descreva a imagem ou marque-a como decorativa.';
    (p.blocks || []).forEach((block, index) => {
      if (block.type === 'image' && !block.decorative && !String(block.alt || '').trim()) fields[`blocks.${index}.alt`] = 'Descreva a imagem ou marque-a como decorativa.';
      if (block.type === 'gallery') (block.images || []).forEach((image, imageIndex) => {
        if (!image.decorative && !String(image.alt || '').trim()) fields[`blocks.${index}.images.${imageIndex}.alt`] = 'Descreva esta imagem.';
      });
    });
    return Object.keys(fields).length ? { ok: false, code: 'VALIDATION_ERROR', message: 'Revise os campos indicados.', fields } : { ok: true, project };
  }

  const projectPath = (id) => `/projects/${encodeURIComponent(String(id || ''))}`;

  window.HerslanderAdmin = {
    isDemo: false,
    listProjects() { return request('/projects'); },
    getProject(id) { return request(projectPath(id)); },
    async validateProject(project) { return localValidate(project); },
    async saveDraft(project) {
      const validation = localValidate(project);
      if (!validation.ok) return validation;
      return request(projectPath(project.id), { method: 'PUT', json: project });
    },
    requestPublication(id) { return request(`${projectPath(id)}/publication-requests`, { method: 'POST', json: {} }); },
    uploadMedia(file) {
      const form = new FormData();
      form.append('file', file, file && file.name ? file.name : 'imagem');
      return request('/media', { method: 'POST', body: form });
    }
  };
})();
