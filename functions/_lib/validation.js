// Validação do projeto no servidor. Espelha as regras do cliente (admin/ui.js, validateProject)
// e acrescenta checagens de tipo, limites de tamanho e URLs seguras. Mesmas chaves em `fields`.

import { MEDIA_KEY_RE } from "./media.js";

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const BLOCK_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const BLOCK_TYPES = new Set(["heading", "paragraph", "image", "gallery", "embed"]);
const LIMITS = { title: 160, slug: 120, summary: 300, tag: 60, tags: 20, blocks: 100, heading: 300, paragraph: 10000, alt: 500, caption: 300, gallery: 50, url: 2048, embedTitle: 200 };

const str = (value) => (typeof value === "string" ? value : "");

const MEDIA_PREFIX = "/api/admin/media/";
const ASSET_PREFIXES = ["/assets/", "../assets/"];
const ASSET_SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const ASSET_QUERY_RE = /^[A-Za-z0-9_.=&-]{1,100}$/; // cache-busting simples, ex.: ?v=20261116

/**
 * Mesmos prefixos aceitos por safeMediaUrl no ui.js, mas só https para endereços externos.
 * Caminhos locais são estritos: mídia do painel precisa ser exatamente uma chave gerada pelo
 * upload (MEDIA_KEY_RE) e /assets/ não aceita "..", ".", "%" codificado nem fragmento; query só no formato simples ?v=...
 */
export function isSafeMediaUrl(value) {
  const url = str(value).trim();
  if (!url || url.length > LIMITS.url || /[\s"'<>\\`]/.test(url)) return false;
  if (/^https:\/\/[^/]/i.test(url)) {
    try {
      return new URL(url).protocol === "https:";
    } catch {
      return false;
    }
  }
  if (url.startsWith(MEDIA_PREFIX)) return MEDIA_KEY_RE.test(url.slice(MEDIA_PREFIX.length));
  const prefix = ASSET_PREFIXES.find((candidate) => url.startsWith(candidate));
  if (!prefix) return false;
  const [path, query, ...rest] = url.slice(prefix.length).split("?");
  if (rest.length || (query !== undefined && !ASSET_QUERY_RE.test(query))) return false;
  const segments = path.split("/");
  return segments.every((segment) => ASSET_SEGMENT_RE.test(segment) && !/^\.+$/.test(segment));
}

function checkImage(image, prefix, fields, { requireSrc }) {
  const src = str(image?.src).trim();
  const alt = str(image?.alt).trim();
  const caption = str(image?.caption).trim();
  const decorative = image?.decorative === true;
  if (src ? !isSafeMediaUrl(src) : requireSrc) fields[`${prefix}src`] = src ? "Use um endereço de imagem válido (https, /assets/ ou mídia enviada pelo painel)." : prefix === "cover." ? "Adicione a imagem de capa." : "Adicione a imagem.";
  if (!decorative && !alt) fields[`${prefix}alt`] = prefix.startsWith("cover") ? "Descreva a imagem ou marque-a como decorativa." : prefix.includes(".images.") ? "Descreva esta imagem." : "Descreva a imagem ou marque-a como decorativa.";
  if (alt.length > LIMITS.alt) fields[`${prefix}alt`] = `Use no máximo ${LIMITS.alt} caracteres.`;
  if (caption.length > LIMITS.caption) fields[`${prefix}caption`] = `Use no máximo ${LIMITS.caption} caracteres.`;
  const clean = { src, alt: decorative ? "" : alt };
  if (decorative) clean.decorative = true;
  if (caption) clean.caption = caption;
  return clean;
}

function checkBlock(block, index, fields) {
  const prefix = `blocks.${index}.`;
  if (!block || typeof block !== "object" || Array.isArray(block) || !BLOCK_TYPES.has(block.type)) {
    fields[`blocks.${index}`] = "Tipo de bloco não suportado.";
    return null;
  }
  const id = str(block.id);
  if (!BLOCK_ID_RE.test(id)) fields[`${prefix}id`] = "Identificador de bloco inválido.";
  const base = { id, type: block.type };
  if (block.type === "heading") {
    const text = str(block.text).trim();
    if (text.length > LIMITS.heading) fields[`${prefix}text`] = `Use no máximo ${LIMITS.heading} caracteres.`;
    return { ...base, level: Number(block.level) === 3 ? 3 : 2, text };
  }
  if (block.type === "paragraph") {
    const text = str(block.text).trim();
    if (text.length > LIMITS.paragraph) fields[`${prefix}text`] = `Use no máximo ${LIMITS.paragraph} caracteres.`;
    return { ...base, text };
  }
  if (block.type === "image") return { ...base, ...checkImage(block, prefix, fields, { requireSrc: false }) };
  if (block.type === "gallery") {
    const images = Array.isArray(block.images) ? block.images : [];
    if (images.length > LIMITS.gallery) fields[`${prefix}images`] = `Use no máximo ${LIMITS.gallery} imagens.`;
    return { ...base, images: images.slice(0, LIMITS.gallery).map((image, i) => checkImage(image, `${prefix}images.${i}.`, fields, { requireSrc: false })) };
  }
  const url = str(block.url).trim();
  const title = str(block.title).trim();
  if (url && (!/^https:\/\/[^\s"'<>]+$/i.test(url) || url.length > LIMITS.url)) fields[`${prefix}url`] = "Use um endereço https válido.";
  if (title.length > LIMITS.embedTitle) fields[`${prefix}title`] = `Use no máximo ${LIMITS.embedTitle} caracteres.`;
  return { ...base, url, title };
}

/**
 * Valida e normaliza o projeto enviado pelo painel.
 * @returns {{ ok: true, project: object } | { ok: false, fields: Record<string,string> }}
 */
export function validateProject(input, { id } = {}) {
  const fields = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, fields: { project: "Envie o projeto como objeto JSON." } };
  if (id !== undefined && input.id !== undefined && input.id !== id) fields.id = "O identificador não corresponde ao endereço.";

  const title = str(input.title).trim();
  if (!title) fields.title = "Informe o título do projeto.";
  else if (title.length > LIMITS.title) fields.title = `Use no máximo ${LIMITS.title} caracteres.`;

  const slug = str(input.slug).trim();
  if (!SLUG_RE.test(slug)) fields.slug = "Use apenas letras minúsculas, números e hífens.";
  else if (slug.length > LIMITS.slug) fields.slug = `Use no máximo ${LIMITS.slug} caracteres.`;

  const summary = str(input.summary).trim();
  if (!summary) fields.summary = "Escreva um resumo do projeto.";
  else if (summary.length > LIMITS.summary) fields.summary = `Use no máximo ${LIMITS.summary} caracteres.`;

  const year = input.year;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) fields.year = "Informe um ano válido.";

  let tags = [];
  if (input.tags !== undefined && !Array.isArray(input.tags)) fields.tags = "Envie as etiquetas como lista.";
  else {
    tags = [...new Set((input.tags || []).map((tag) => str(tag).trim()).filter(Boolean))];
    if (tags.length > LIMITS.tags) fields.tags = `Use no máximo ${LIMITS.tags} etiquetas.`;
    else if (tags.some((tag) => tag.length > LIMITS.tag)) fields.tags = `Cada etiqueta pode ter no máximo ${LIMITS.tag} caracteres.`;
  }

  const coverFields = {};
  const cover = checkImage(input.cover && typeof input.cover === "object" ? input.cover : {}, "cover.", coverFields, { requireSrc: true });
  if (!cover.decorative) cover.decorative = false;
  Object.assign(fields, coverFields);

  let blocks = [];
  if (input.blocks !== undefined && !Array.isArray(input.blocks)) fields.blocks = "Envie os blocos como lista.";
  else if ((input.blocks || []).length > LIMITS.blocks) fields.blocks = `Use no máximo ${LIMITS.blocks} blocos.`;
  else blocks = (input.blocks || []).map((block, index) => checkBlock(block, index, fields));
  const ids = blocks.filter(Boolean).map((block) => block.id);
  if (new Set(ids).size !== ids.length) fields.blocks = "Há blocos com identificador repetido.";

  if (Object.keys(fields).length) return { ok: false, fields };
  return { ok: true, project: { schemaVersion: 1, slug, title, summary, year, tags, cover, blocks } };
}
