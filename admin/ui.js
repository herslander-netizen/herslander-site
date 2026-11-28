(() => {
  'use strict';

  const demoProjects = [
    {
      schemaVersion: 1, id: 'quartier', slug: 'quartier', status: 'published', title: 'Quartier',
      summary: 'Uma identidade construída entre a arquitetura contemporânea e a experiência de morar bem.', year: 2026,
      tags: ['Identidade de marca', 'Direção de arte'],
      cover: { src: '../assets/work/img/quartier-copertina-720.webp', alt: 'Composição visual do projeto Quartier' },
      blocks: [
        { id: 'q-heading', type: 'heading', level: 2, text: 'Uma marca que habita o presente' },
        { id: 'q-text', type: 'paragraph', text: 'O projeto articula precisão, calma e presença em um sistema visual feito para acompanhar cada ponto de contato.' },
        { id: 'q-image', type: 'image', src: '../assets/work/img/quartier-copertina-720.webp', alt: 'Aplicação principal da identidade Quartier', caption: 'Direção visual e identidade' }
      ], updatedAt: '2026-11-27T18:00:00.000Z'
    },
    {
      schemaVersion: 1, id: 'meridio', slug: 'meridio', status: 'draft', title: 'Meridio',
      summary: 'Sistema de marca em desenvolvimento para uma experiência guiada por movimento e direção.', year: 2026,
      tags: ['Estratégia', 'Branding'], cover: { src: '../assets/work/img/meridio-hero-720.webp', alt: 'Composição gráfica do projeto Meridio' },
      blocks: [{ id: 'm-text', type: 'paragraph', text: 'Um projeto em construção. O conteúdo desta tela é apenas demonstrativo.' }],
      updatedAt: '2026-11-28T00:10:00.000Z'
    }
  ];

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const delay = (value, ms = 260) => new Promise((resolve) => window.setTimeout(() => resolve(value), ms));

  if (!window.HerslanderAdmin) {
    let projects = clone(demoProjects);
    window.HerslanderAdmin = {
      isDemo: true,
      async listProjects() { return delay({ ok: true, projects: clone(projects) }); },
      async getProject(id) {
        const project = projects.find((item) => item.id === id);
        return delay(project ? { ok: true, project: clone(project) } : { ok: false, code: 'NOT_FOUND', message: 'Projeto não encontrado.' });
      },
      async validateProject(project) {
        const fields = {};
        if (!project.title.trim()) fields.title = 'Informe o título do projeto.';
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.slug)) fields.slug = 'Use apenas letras minúsculas, números e hífens.';
        if (!project.summary.trim()) fields.summary = 'Escreva um resumo do projeto.';
        if (!Number.isInteger(project.year) || project.year < 2000 || project.year > 2100) fields.year = 'Informe um ano válido.';
        if (!project.cover.src.trim()) fields['cover.src'] = 'Adicione a imagem de capa.';
        if (!project.cover.decorative && !project.cover.alt.trim()) fields['cover.alt'] = 'Descreva a imagem ou marque-a como decorativa.';
        project.blocks.forEach((block, index) => {
          if (block.type === 'image' && !block.decorative && !String(block.alt || '').trim()) fields[`blocks.${index}.alt`] = 'Descreva a imagem ou marque-a como decorativa.';
          if (block.type === 'gallery') block.images.forEach((image, imageIndex) => {
            if (!image.decorative && !String(image.alt || '').trim()) fields[`blocks.${index}.images.${imageIndex}.alt`] = 'Descreva esta imagem.';
          });
        });
        return delay(Object.keys(fields).length ? { ok: false, code: 'VALIDATION_ERROR', message: 'Revise os campos indicados.', fields } : { ok: true, project: clone(project) }, 120);
      },
      async saveDraft(project) {
        const validation = await this.validateProject(project);
        if (!validation.ok) return validation;
        const saved = { ...clone(project), status: project.status === 'published' ? 'published' : 'draft', updatedAt: new Date().toISOString() };
        const index = projects.findIndex((item) => item.id === saved.id);
        if (index >= 0) projects[index] = saved; else projects.unshift(saved);
        return delay({ ok: true, project: clone(saved), message: 'Rascunho salvo nesta sessão.' });
      },
      async requestPublication(id) {
        const project = projects.find((item) => item.id === id);
        if (!project) return delay({ ok: false, code: 'NOT_FOUND', message: 'Salve o rascunho antes de solicitar a publicação.' });
        const validation = await this.validateProject(project);
        if (!validation.ok) return validation;
        return delay({ ok: true, project: clone(project), message: 'Solicitação registrada para revisão. Nada foi publicado.' }, 420);
      }
    };
  }

  const api = window.HerslanderAdmin;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const state = { projects: [], project: null, filter: 'all', query: '', dirty: false, busy: false, objectUrl: null };
  const els = {
    list: $('[data-project-list]'), listState: $('[data-list-state]'), editor: $('[data-editor]'), empty: $('[data-editor-empty]'),
    editorTitle: $('[data-editor-title]'), editorKicker: $('[data-editor-kicker]'), saveState: $('[data-save-state]'), alert: $('[data-alert]'),
    blockList: $('[data-block-list]'), emptyBlocks: $('[data-empty-blocks]'), blockCount: $('[data-block-count]'), coverPreview: $('[data-cover-preview]'),
    preview: $('[data-project-preview]'), dialog: $('[data-publish-dialog]'), summaryCount: $('[data-summary-count]')
  };

  const uid = (prefix = 'item') => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const statusLabel = (status) => status === 'published' ? 'Publicado' : status === 'review_requested' ? 'Em revisão' : 'Rascunho';
  if (!api.isDemo) $('[data-admin-mode]').lastChild.textContent = ' Acesso restrito';
  const blockLabel = (type) => ({ heading: 'Título', paragraph: 'Texto', image: 'Imagem', gallery: 'Galeria', embed: 'Vídeo incorporado' }[type] || 'Bloco');
  const slugify = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const formatDate = (value) => value ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(new Date(value)) : 'agora';
  const safeMediaUrl = (value) => {
    const url = String(value || '').trim();
    if (!url) return '';
    if (/^(blob:|https?:\/\/|\.\.\/assets\/|\/assets\/|\/api\/admin\/media\/)/i.test(url)) return url;
    return '';
  };

  function setSaveState(kind, text) {
    els.saveState.dataset.state = kind;
    els.saveState.textContent = text;
  }

  function setDirty(dirty = true) {
    state.dirty = dirty;
    setSaveState(dirty ? 'dirty' : 'saved', dirty ? 'Alterações não salvas' : 'Tudo salvo');
  }

  function showAlert(message, kind = 'error') {
    els.alert.hidden = false;
    els.alert.dataset.kind = kind;
    els.alert.textContent = message;
    els.alert.focus({ preventScroll: true });
  }

  function hideAlert() { els.alert.hidden = true; els.alert.textContent = ''; }

  function errorMessage(result) {
    const fallback = {
      VALIDATION_ERROR: 'Revise os campos indicados.', UNAUTHORIZED: 'Sua sessão não permite esta ação.',
      NOT_FOUND: 'O projeto não foi encontrado.', CONFLICT: 'O projeto foi alterado em outro lugar. Recarregue antes de continuar.',
      INTERNAL_ERROR: 'Não foi possível concluir a ação. Tente novamente.'
    };
    return result.message || fallback[result.code] || 'Não foi possível concluir a ação.';
  }

  function clearErrors() {
    $$('[data-error]').forEach((node) => { node.textContent = ''; });
    $$('[aria-invalid=true]').forEach((node) => node.removeAttribute('aria-invalid'));
  }

  function showFieldErrors(fields = {}) {
    clearErrors();
    let first = null;
    Object.entries(fields).forEach(([name, message]) => {
      const error = $(`[data-error="${CSS.escape(name)}"]`);
      const fieldName = ({ 'cover.src': 'coverSrc', 'cover.alt': 'coverAlt' })[name] || name;
      const field = els.editor.elements.namedItem(fieldName);
      if (error) error.textContent = message;
      if (field && field.setAttribute) { field.setAttribute('aria-invalid', 'true'); first ||= field; }
    });
    if (!first) {
      const galleryError = Object.entries(fields).find(([name]) => /^blocks.d+.images.d+.(src|alt|caption)$/.test(name));
      if (galleryError) {
        const [,blockIndex,,imageIndex,fieldName] = galleryError[0].split('.');
        const row = els.blockList.children[Number(blockIndex)]?.querySelectorAll('[data-gallery-row]')[Number(imageIndex)];
        const input = row?.querySelector('[data-block-field=' + fieldName + ']');
        if (input) { switchTab('blocks'); input.setAttribute('aria-invalid', 'true'); first = input; }
      }
    }
    first?.focus();
  }

  function blankProject() {
    return {
      schemaVersion: 1, id: uid('project'), slug: '', status: 'draft', title: '', summary: '', year: new Date().getFullYear(),
      tags: [], cover: { src: '', alt: '', decorative: false }, blocks: [], updatedAt: new Date().toISOString()
    };
  }

  function renderList() {
    const query = state.query.toLocaleLowerCase('pt-BR');
    const projects = state.projects.filter((project) => {
      const matchesFilter = state.filter === 'all' || project.status === state.filter;
      const haystack = `${project.title} ${project.tags.join(' ')}`.toLocaleLowerCase('pt-BR');
      return matchesFilter && haystack.includes(query);
    });
    const counts = { draft: 0, review_requested: 0, published: 0 };
    for (const p of state.projects) if (Object.hasOwn(counts, p.status)) counts[p.status]++;
    $('[data-project-overview]').textContent = counts.draft + ' em rascunho · ' + counts.review_requested + ' em revisão · ' + counts.published + ' publicados';
    els.list.replaceChildren();
    els.listState.textContent = projects.length ? '' : state.projects.length ? 'Nenhum projeto corresponde aos filtros.' : 'Nenhum projeto ainda. Crie o primeiro rascunho.';
    projects.forEach((project) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'admin-project-card'; button.dataset.projectId = project.id;
      button.setAttribute('aria-current', String(state.project?.id === project.id));
      const src = safeMediaUrl(project.cover?.src);
      const cover = src ? document.createElement('img') : document.createElement('span');
      cover.className = src ? 'admin-project-card__cover' : 'admin-project-card__cover admin-project-card__cover--empty';
      if (src) {
        cover.src = src; cover.alt = '';
        cover.addEventListener('error', () => {
          const fallback = document.createElement('span');
          fallback.className = 'admin-project-card__cover admin-project-card__cover--empty';
          fallback.textContent = '✱'; fallback.setAttribute('aria-hidden', 'true');
          cover.replaceWith(fallback);
        });
      } else { cover.textContent = '✱'; cover.setAttribute('aria-hidden', 'true'); }
      const copy = document.createElement('span'); copy.className = 'admin-project-card__copy';
      const title = document.createElement('span'); title.className = 'admin-project-card__title'; title.textContent = project.title || 'Sem título';
      const meta = document.createElement('span'); meta.className = 'admin-project-card__meta';
      const status = document.createElement('span'); status.className = 'admin-project-card__status'; status.dataset.status = project.status; status.textContent = statusLabel(project.status);
      const date = document.createElement('span'); date.textContent = formatDate(project.updatedAt);
      meta.append(status, date); copy.append(title, meta); button.append(cover, copy); li.append(button); els.list.append(li);
    });
  }

  async function selectProject(id) {
    if (state.busy) return;
    if (state.dirty && !window.confirm('Há alterações não salvas. Deseja descartá-las e abrir outro projeto?')) return;
    els.listState.textContent = 'Carregando projeto…';
    const result = await api.getProject(id);
    els.listState.textContent = '';
    if (!result.ok) { showAlert(errorMessage(result)); return; }
    state.project = clone(result.project); state.dirty = false; populateEditor(); renderList();
  }

  function createProject() {
    if (state.busy) return;
    if (state.dirty && !window.confirm('Há alterações não salvas. Deseja descartá-las e criar outro projeto?')) return;
    state.project = blankProject(); populateEditor(); renderList();
    $('[name=title]', els.editor).focus();
  }

  function populateEditor() {
    const project = state.project;
    els.editor.hidden = !project; els.empty.hidden = Boolean(project);
    if (!project) return;
    hideAlert(); clearErrors();
    els.editor.elements.title.value = project.title;
    els.editor.elements.slug.value = project.slug;
    els.editor.elements.year.value = project.year;
    els.editor.elements.summary.value = project.summary;
    els.editor.elements.tags.value = project.tags.join(', ');
    els.editor.elements.coverSrc.value = project.cover?.src || '';
    els.editor.elements.coverAlt.value = project.cover?.alt || '';
    els.editor.elements.coverDecorative.checked = Boolean(project.cover?.decorative);
    els.editorTitle.textContent = project.title || 'Novo projeto';
    els.editorKicker.textContent = `${statusLabel(project.status)} — ${project.year}`;
    updateSummaryCount(); renderCover(); renderBlocks(); renderPreview(); setDirty(false);
  }

  function syncProjectFromForm() {
    if (!state.project) return;
    const form = els.editor.elements;
    state.project.title = form.title.value;
    state.project.slug = form.slug.value.trim();
    state.project.year = Number(form.year.value);
    state.project.summary = form.summary.value;
    state.project.tags = form.tags.value.split(',').map((tag) => tag.trim()).filter(Boolean);
    state.project.cover = { src: form.coverSrc.value.trim(), alt: form.coverAlt.value.trim(), decorative: form.coverDecorative.checked };
    els.editorTitle.textContent = state.project.title || 'Novo projeto';
    els.editorKicker.textContent = `${statusLabel(state.project.status)} — ${state.project.year || 'sem ano'}`;
  }

  function updateSummaryCount() { els.summaryCount.textContent = `${els.editor.elements.summary.value.length} de 300 caracteres`; }

  function renderCover() {
    const src = safeMediaUrl(els.editor.elements.coverSrc.value);
    els.coverPreview.replaceChildren();
    if (!src) { const label = document.createElement('span'); label.textContent = 'Nenhuma imagem selecionada'; els.coverPreview.append(label); return; }
    const img = document.createElement('img'); img.src = src; img.alt = els.editor.elements.coverAlt.value || '';
    img.addEventListener('error', () => { els.coverPreview.replaceChildren(Object.assign(document.createElement('span'), { textContent: 'Não foi possível carregar esta imagem.' })); });
    els.coverPreview.append(img);
  }

  function makeField(labelText, name, value = '', options = {}) {
    const wrap = document.createElement('div'); wrap.className = `admin-field${options.wide ? ' admin-field--wide' : ''}`;
    const id = uid('field'); const label = document.createElement('label'); label.htmlFor = id; label.textContent = labelText;
    const input = options.textarea ? document.createElement('textarea') : document.createElement(options.select ? 'select' : 'input');
    input.id = id; input.name = name; input.value = value ?? ''; input.dataset.blockField = name;
    if (options.textarea) input.rows = options.rows || 4;
    if (options.type) input.type = options.type;
    if (options.placeholder) input.placeholder = options.placeholder;
    if (options.select) options.select.forEach(([optionValue, text]) => input.add(new Option(text, optionValue)));
    input.value = value ?? '';
    wrap.append(label, input);
    if (options.help) { const help = document.createElement('p'); help.className = 'admin-field__help'; help.textContent = options.help; wrap.append(help); }
    return wrap;
  }

  const galleryLimit = 50;
  const emptyImage = () => ({ src: '', alt: '', caption: '' });

  function galleryButton(label, action, index) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = label;
    button.dataset.galleryAction = action; button.dataset.galleryIndex = String(index);
    return button;
  }

  function renderGallery(block) {
    const editor = document.createElement('div'); editor.className = 'admin-gallery';
    block.images.forEach((image, index) => {
      const row = document.createElement('fieldset');
      row.className = 'admin-gallery__item'; row.dataset.galleryRow = String(index);
      const legend = document.createElement('legend'); legend.textContent = 'Imagem ' + (index + 1);
      const fields = document.createElement('div'); fields.className = 'admin-gallery__fields';
      fields.append(makeField('Endereço da imagem', 'src', image.src), makeField('Descrição da imagem', 'alt', image.alt), makeField('Legenda (opcional)', 'caption', image.caption));
      const decorative = makeField('Imagem apenas decorativa', 'decorative', '', { type: 'checkbox' });
      decorative.querySelector('input').checked = Boolean(image.decorative);
      fields.append(decorative);
      if (typeof api.uploadMedia === 'function') {
        const upload = makeField('Enviar foto', 'galleryFile', '', {type:'file'});
        const input = upload.querySelector('input');
        input.removeAttribute('data-block-field'); input.dataset.galleryUpload = '';
        input.accept = 'image/jpeg,image/png,image/webp,image/avif';
        fields.append(upload);
      }
      const actions = document.createElement('div'); actions.className = 'admin-gallery__actions';
      const up = galleryButton('Subir', 'up', index); up.disabled = index === 0;
      const down = galleryButton('Descer', 'down', index); down.disabled = index === block.images.length - 1;
      const remove = galleryButton('Remover imagem', 'remove', index); remove.disabled = false;
      actions.append(up, down, remove); row.append(legend, fields, actions); editor.append(row);
    });
    const add = galleryButton('+ Adicionar imagem', 'add', block.images.length);
    add.disabled = block.images.length >= galleryLimit; editor.append(add);
    return editor;
  }

  function renderBlocks() {
    const blocks = state.project?.blocks || [];
    els.blockList.replaceChildren(); els.emptyBlocks.hidden = Boolean(blocks.length); els.blockCount.textContent = blocks.length;
    blocks.forEach((block, index) => {
      const item = $('#block-template').content.firstElementChild.cloneNode(true);
      item.dataset.blockId = block.id; $('.admin-block__number', item).textContent = String(index + 1).padStart(2, '0'); $('.admin-block__label', item).textContent = blockLabel(block.type);
      $('[data-move=up]', item).disabled = index === 0; $('[data-move=down]', item).disabled = index === blocks.length - 1;
      const body = $('.admin-block__body', item);
      if (block.type === 'heading') {
        body.append(makeField('Nível', 'level', String(block.level || 2), { select: [['2', 'Título de seção'], ['3', 'Subtítulo']] }), makeField('Texto', 'text', block.text, { wide: true }));
      } else if (block.type === 'paragraph') {
        body.append(makeField('Texto', 'text', block.text, { textarea: true, wide: true, rows: 6 }));
      } else if (block.type === 'image') {
        body.append(makeField('Endereço da imagem', 'src', block.src), makeField('Descrição', 'alt', block.alt), makeField('Legenda (opcional)', 'caption', block.caption || '', { wide: true }));
      } else if (block.type === 'gallery') {
        body.append(renderGallery(block));
      } else if (block.type === 'embed') {
        body.append(makeField('Endereço do vídeo', 'url', block.url, { type: 'url' }), makeField('Título acessível', 'title', block.title || ''));
      }
      els.blockList.append(item);
    });
  }

  function syncBlock(item) {
    const block = state.project.blocks.find((candidate) => candidate.id === item.dataset.blockId);
    if (!block) return;
    if (block.type === 'gallery') {
      $$('[data-gallery-row]', item).forEach((row, index) => {
        const image = block.images[index];
        if (!image) return;
        for (const name of ['src', 'alt', 'caption']) {
          image[name] = $('[data-block-field=' + name + ']', row).value;
        }
        image.decorative = $('[data-block-field=decorative]', row).checked;
      });
      return;
    }
    $('[data-block-field]', item).forEach((field) => {
      if (field.dataset.blockField === 'level') block.level = Number(field.value);
      else if (field.dataset.blockField === 'images') block.images = textToGallery(field.value);
      else block[field.dataset.blockField] = field.value;
    });
  }

  function addBlock(type) {
    if (state.busy || !state.project) return;
    const base = { id: uid(type), type };
    const block = type === 'heading' ? { ...base, level: 2, text: '' }
      : type === 'paragraph' ? { ...base, text: '' }
      : type === 'image' ? { ...base, src: '', alt: '', caption: '' }
      : type === 'gallery' ? { ...base, images: [{ src: '', alt: '', caption: '' }] }
      : { ...base, url: '', title: '' };
    state.project.blocks.push(block); renderBlocks(); renderPreview(); setDirty();
    els.blockList.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderPreview() {
    syncProjectFromForm();
    const project = state.project; if (!project) return;
    els.preview.replaceChildren();
    const hero = document.createElement('header'); hero.className = 'admin-preview__hero';
    const coverSrc = safeMediaUrl(project.cover.src);
    if (coverSrc) {
      const img = document.createElement('img'); img.src = coverSrc; img.alt = project.cover.decorative ? '' : project.cover.alt;
      img.addEventListener('error', () => img.remove()); hero.append(img);
    }
    const copy = document.createElement('div'); copy.className = 'admin-preview__hero-copy';
    const tags = document.createElement('p'); tags.className = 'admin-preview__tags'; tags.textContent = [...project.tags, project.year].filter(Boolean).join(' · ');
    const title = document.createElement('h2'); title.textContent = project.title || 'Projeto sem título';
    const summary = document.createElement('p'); summary.textContent = project.summary || 'O resumo do projeto aparecerá aqui.';
    copy.append(tags, title, summary); hero.append(copy);
    const body = document.createElement('div'); body.className = 'admin-preview__body';
    if (!project.blocks.length) { const placeholder = document.createElement('p'); placeholder.className = 'admin-preview__placeholder'; placeholder.textContent = 'Adicione blocos para construir a narrativa do projeto.'; body.append(placeholder); }
    project.blocks.forEach((block) => {
      if (block.type === 'heading') { const heading = document.createElement(block.level === 3 ? 'h3' : 'h2'); heading.textContent = block.text || 'Título da seção'; body.append(heading); }
      if (block.type === 'paragraph') { const paragraph = document.createElement('p'); paragraph.textContent = block.text || 'O texto deste bloco aparecerá aqui.'; body.append(paragraph); }
      if (block.type === 'image') body.append(previewFigure(block));
      if (block.type === 'gallery') {
        const gallery = document.createElement('div'); gallery.className = 'admin-preview__gallery';
        block.images.forEach((image) => gallery.append(previewFigure(image))); body.append(gallery);
      }
      if (block.type === 'embed') {
        const embed = document.createElement('div'); embed.className = 'admin-preview__embed';
        const text = document.createElement('p'); text.textContent = block.title || (block.url ? `Vídeo: ${block.url}` : 'Adicione o endereço e o título do vídeo.'); embed.append(text); body.append(embed);
      }
    });
    els.preview.append(hero, body);
  }

  function previewFigure(image) {
    const figure = document.createElement('figure'); const src = safeMediaUrl(image.src);
    if (src) {
      const img = document.createElement('img'); img.src = src; img.alt = image.decorative ? '' : (image.alt || '');
      img.addEventListener('error', () => {
        const placeholder = document.createElement('div'); placeholder.className = 'admin-preview__placeholder'; placeholder.textContent = 'Não foi possível carregar esta imagem.';
        img.replaceWith(placeholder);
      });
      figure.append(img);
    }
    else { const placeholder = document.createElement('div'); placeholder.className = 'admin-preview__placeholder'; placeholder.textContent = 'Imagem ainda não definida'; figure.append(placeholder); }
    if (image.caption) { const caption = document.createElement('figcaption'); caption.textContent = image.caption; figure.append(caption); }
    return figure;
  }

  function switchTab(name) {
    $$('[data-tab]').forEach((button) => button.setAttribute('aria-selected', String(button.dataset.tab === name)));
    $$('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== name; });
    if (name === 'preview') renderPreview();
  }

  async function saveProject(event) {
    event?.preventDefault(); if (state.busy) return;
    syncProjectFromForm(); clearErrors(); hideAlert(); state.busy = true; setSaveState('saving', 'Salvando…');
    $('[data-save]').disabled = true;
    try {
      const result = await api.saveDraft(clone(state.project));
      if (!result.ok) { showFieldErrors(result.fields); showAlert(errorMessage(result)); setSaveState('error', 'Erro ao salvar'); return false; }
      state.project = clone(result.project); const index = state.projects.findIndex((item) => item.id === state.project.id);
      if (index >= 0) state.projects[index] = clone(state.project); else state.projects.unshift(clone(state.project));
      renderList(); populateEditor(); showAlert(result.message || 'Rascunho salvo.', 'success'); return true;
    } catch (_error) { showAlert('Não foi possível salvar o rascunho. Verifique a conexão e tente novamente.'); setSaveState('error', 'Erro ao salvar'); return false; }
    finally { state.busy = false; $('[data-save]').disabled = false; }
  }

  async function requestPublication() {
    if (state.busy) return;
    const saved = state.dirty ? await saveProject() : true; if (!saved) return;
    state.busy = true; $('[data-publish]').disabled = true; setSaveState('saving', 'Enviando para revisão…');
    try {
      const result = await api.requestPublication(state.project.id);
      if (!result.ok) { showFieldErrors(result.fields); showAlert(errorMessage(result)); setSaveState('error', 'Solicitação não enviada'); return; }
      if (result.project?.id === state.project?.id) {
        state.project = clone(result.project);
        const i = state.projects.findIndex((item) => item.id === state.project.id);
        if (i >= 0) state.projects[i] = clone(state.project);
        renderList(); populateEditor();
      } else { await loadProjects(); }
      showAlert(result.message || 'Projeto enviado para revisão.', 'success'); setSaveState('saved', 'Solicitação enviada');
    } catch (_error) { showAlert('Não foi possível enviar a solicitação. Tente novamente.'); setSaveState('error', 'Solicitação não enviada'); }
    finally { state.busy = false; $('[data-publish]').disabled = false; }
  }

  async function loadProjects() {
    try {
      const result = await api.listProjects();
      if (!result.ok) { els.listState.textContent = errorMessage(result); els.editor.hidden = true; els.empty.hidden = false; return; }
      state.projects = clone(result.projects || []); renderList();
      if (state.projects.length) await selectProject(state.projects[0].id); else { els.editor.hidden = true; els.empty.hidden = false; }
    } catch (_error) { els.listState.textContent = 'Não foi possível carregar os projetos. Atualize a página para tentar novamente.'; els.editor.hidden = true; els.empty.hidden = false; }
  }

  $$('[data-new-project]').forEach((button) => button.addEventListener('click', createProject));
  $('[data-project-search]').addEventListener('input', (event) => { state.query = event.target.value; renderList(); });
  $$('.admin-filter [data-filter]').forEach((button) => button.addEventListener('click', () => {
    state.filter = button.dataset.filter; $$('.admin-filter [data-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === button))); renderList();
  }));
  els.list.addEventListener('click', (event) => { const button = event.target.closest('[data-project-id]'); if (button) selectProject(button.dataset.projectId); });
  els.editor.addEventListener('submit', saveProject);
  els.editor.addEventListener('input', (event) => {
    if (!state.project || event.target.type === 'file') return;
    if (event.target.name === 'title' && !els.editor.elements.slug.value && !state.project.slug) els.editor.elements.slug.value = slugify(event.target.value);
    const blockItem = event.target.closest('[data-block-id]'); if (blockItem) syncBlock(blockItem); else syncProjectFromForm();
    if (event.target.name === 'summary') updateSummaryCount();
    if (['coverSrc', 'coverAlt'].includes(event.target.name)) renderCover();
    renderPreview(); setDirty();
  });
  els.editor.addEventListener('change', (event) => {
    if (event.target.matches('[data-gallery-upload]')) {
      const input = event.target, file = input.files?.[0];
      if (!file) return;
      if (state.busy || !['image/jpeg','image/png','image/webp','image/avif'].includes(file.type) || file.size > 12 * 1024 * 1024 || !file.size) {
        input.value = ''; showAlert(state.busy ? 'Aguarde a ação em andamento.' : 'Escolha uma foto JPG, PNG, WebP ou AVIF de até 12 MB.'); return;
      }
      const item = input.closest('[data-block-id]'), row = input.closest('[data-gallery-row]');
      const project = state.project;
      const image = project?.blocks.find(b => b.id === item.dataset.blockId)?.images?.[Number(row.dataset.galleryRow)];
      if (!image) return;
      state.busy = true; input.disabled = true; setSaveState('saving', 'Enviando foto…');
      api.uploadMedia(file).then(result => {
        if (!result?.ok) { showAlert(errorMessage(result || {})); setSaveState('error', 'Envio não concluído'); return; }
        if (state.project !== project || !project.blocks.some(block => block.images?.includes(image))) return;
        image.src = result.media.url;
        renderBlocks(); renderPreview(); setDirty();
        showAlert('Foto enviada. Salve o rascunho para manter a alteração.', 'success');
      }).catch(() => { showAlert('Não foi possível enviar a foto.'); setSaveState('error', 'Envio não concluído'); })
        .finally(() => { state.busy = false; input.disabled = false; input.value = ''; });
      return;
    }
    if (event.target.name === 'coverDecorative') {
      els.editor.elements.coverAlt.disabled = event.target.checked; if (event.target.checked) els.editor.elements.coverAlt.value = '';
      syncProjectFromForm(); renderCover(); renderPreview(); setDirty();
    }
  });
  $('[name=coverFile]').addEventListener('change', (event) => {
    const file = event.target.files?.[0]; const error = $('[data-error=coverFile]'); error.textContent = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) { error.textContent = 'Escolha uma imagem JPG, PNG, WebP ou AVIF.'; event.target.value = ''; return; }
    if (file.size > 12 * 1024 * 1024) { error.textContent = 'A imagem deve ter no máximo 12 MB.'; event.target.value = ''; return; }
    if (typeof api.uploadMedia === 'function') {
      error.textContent = 'Enviando imagem…'; event.target.disabled = true;
      api.uploadMedia(file).then((result) => {
        if (!result || !result.ok) { error.textContent = errorMessage(result || {}); return; }
        error.textContent = ''; els.editor.elements.coverSrc.value = result.media.url;
        syncProjectFromForm(); renderCover(); renderPreview(); setDirty();
      }).catch(() => { error.textContent = 'Não foi possível enviar a imagem. Tente novamente.'; })
        .finally(() => { event.target.disabled = false; event.target.value = ''; });
      return;
    }
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl); state.objectUrl = URL.createObjectURL(file);
    els.editor.elements.coverSrc.value = state.objectUrl; syncProjectFromForm(); renderCover(); renderPreview(); setDirty();
  });
  $$('[data-tab]').forEach((button) => button.addEventListener('click', () => switchTab(button.dataset.tab)));
  $('[data-preview]').addEventListener('click', () => switchTab('preview'));
  $$('[data-add-block]').forEach((button) => button.addEventListener('click', () => addBlock(button.dataset.addBlock)));
  els.blockList.addEventListener('click', (event) => {
    if (state.busy || !state.project) return;
    const item = event.target.closest('[data-block-id]'); if (!item) return;
    const index = state.project.blocks.findIndex((block) => block.id === item.dataset.blockId); if (index < 0) return;
    const galleryAction = event.target.closest('[data-gallery-action]');
    if (galleryAction) {
      const gallery = state.project.blocks[index];
      if (gallery.type !== 'gallery') return;
      const images = gallery.images;
      const position = Number(galleryAction.dataset.galleryIndex);
      let focusIndex = position;
      switch (galleryAction.dataset.galleryAction) {
        case 'add':
          if (images.length >= galleryLimit) return;
          focusIndex = images.length; images.push(emptyImage()); break;
        case 'remove':
          if (!images[position]) return;
          images.splice(position, 1); focusIndex = Math.min(position, images.length - 1); break;
        case 'up':
          if (position <= 0 || !images[position]) return;
          focusIndex = position - 1;
          [images[position], images[focusIndex]] = [images[focusIndex], images[position]]; break;
        case 'down':
          if (position < 0 || !images[position + 1]) return;
          focusIndex = position + 1;
          [images[position], images[focusIndex]] = [images[focusIndex], images[position]]; break;
        default: return;
      }
      renderBlocks(); renderPreview(); setDirty();
      const edited = els.blockList.children[index];
      (edited?.querySelector('[data-gallery-row="' + focusIndex + '"] input') || edited?.querySelector('[data-gallery-action=add]'))?.focus();
      return;
    }
    if (event.target.closest('[data-remove]')) state.project.blocks.splice(index, 1);
    else if (event.target.closest('[data-move=up]') && index > 0) [state.project.blocks[index - 1], state.project.blocks[index]] = [state.project.blocks[index], state.project.blocks[index - 1]];
    else if (event.target.closest('[data-move=down]') && index < state.project.blocks.length - 1) [state.project.blocks[index + 1], state.project.blocks[index]] = [state.project.blocks[index], state.project.blocks[index + 1]];
    else return;
    renderBlocks(); renderPreview(); setDirty();
    els.blockList.children[Math.min(index, els.blockList.children.length - 1)]?.querySelector('button')?.focus();
  });
  $$('[data-preview-size]').forEach((button) => button.addEventListener('click', () => {
    els.preview.dataset.size = button.dataset.previewSize === 'narrow' ? 'narrow' : 'wide';
    $$('[data-preview-size]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  }));
  $('[data-publish]').addEventListener('click', () => els.dialog.showModal());
  els.dialog.addEventListener('close', () => { if (els.dialog.returnValue === 'confirm') requestPublication(); });
  window.addEventListener('beforeunload', (event) => { if (state.dirty) event.preventDefault(); });

  loadProjects();
})();
