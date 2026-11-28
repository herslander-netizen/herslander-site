// Adaptador real do painel: liga o ui.js à API /api/admin/* (Cloudflare Pages Functions).
(() => {
  'use strict';

  const BASE = '/api/admin';
  const IMAGE_LIMIT = 300000;
  async function preparePhoto(file) {
    if (!file || file.size > 15_000_000 || !/^image\/(jpeg|png|webp|avif)$/.test(file.type)) throw new Error('Escolha uma foto JPEG, PNG, WebP ou AVIF de até 15 MB.');
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      for (const scale of [1, 0.8, 0.6, 0.45, 0.3]) {
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio * scale));
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.86, 0.7, 0.54]) {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
          if (blob && blob.type === 'image/jpeg' && blob.size <= IMAGE_LIMIT) return blob;
        }
      }
      throw new Error('Não foi possível compactar a foto para 300 KB.');
    } finally { bitmap.close(); }
  }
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
    async uploadMedia(file) {
      const form = new FormData();
      try { form.append('file', await preparePhoto(file), 'foto.jpg'); }
      catch (error) { return { ok: false, code: 'IMAGE_PREPARATION', message: error.message || 'Não foi possível processar a foto.' }; }
      return request('/media', { method: 'POST', body: form });
    }
  };
})();
