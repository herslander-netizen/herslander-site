// Validação do documento de projeto usado pelo painel (schemaVersion 1).
// Mantém o mesmo formato de window.HerslanderAdmin (admin/ui.js) e devolve erros por campo
// com as mesmas chaves que a interface usa (title, slug, cover.alt, blocks.0.alt...).
import { HttpError } from "./http.js";

export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MEDIA_ID = /^\/api\/admin\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_ASSET = /^(?:\.\.\/|\/)assets\/[A-Za-z0-9._\/-]+$/;
const EMBED_HOSTS = new Set(["www.youtube.com", "youtube.com", "youtu.be", "www.youtube-nocookie.com", "player.vimeo.com", "vimeo.com"]);
const BLOCK_TYPES = new Set(["heading", "paragraph", "image", "gallery", "embed"]);
export const STATUSES = ["draft", "review_requested", "published", "archived"];

const LIMITS = { title: 160, slug: 120, summary: 300, tag: 60, tags: 20, alt: 300, caption: 300, text: 10000, blocks: 100, gallery: 40, url: 2048 };

function text(value, max) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const clean = value.replace(/\u0000/g, "").trim();
  return clean.length > max ? null : clean;
}

/** Aceita só mídia enviada pelo painel, arquivos do próprio site ou HTTPS. Nunca blob:, data:, javascript:. */
export function isSafeMediaSrc(value) {
  if (!value) return false;
  if (MEDIA_ID.test(value)) return true;
  if (LOCAL_ASSET.test(value)) return !value.slice(value.indexOf("assets/")).includes("..");
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isSafeEmbed(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && EMBED_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function image(input, path, fields, { requireComplete }) {
  const src = text(input?.src, LIMITS.url);
  const alt = text(input?.alt, LIMITS.alt);
  const caption = text(input?.caption, LIMITS.caption);
  const decorative = Boolean(input?.decorative);
  if (src === null || (src && !isSafeMediaSrc(src))) fields[`${path}src`] = "Use uma imagem enviada pelo painel ou um endereço HTTPS.";
  else if (!src && requireComplete) fields[`${path}src`] = "Adicione a imagem.";
  if (alt === null) fields[`${path}alt`] = `A descrição deve ter até ${LIMITS.alt} caracteres.`;
  else if (requireComplete && !decorative && !alt) fields[`${path}alt`] = "Descreva a imagem ou marque-a como decorativa.";
  if (caption === null) fields[`${path}caption`] = `A legenda deve ter até ${LIMITS.caption} caracteres.`;
  return { src: src || "", alt: decorative ? "" : (alt || ""), caption: caption || "", decorative };
}

function block(input, index, fields, options) {
  const path = `blocks.${index}.`;
  if (!input || typeof input !== "object" || Array.isArray(input) || !BLOCK_TYPES.has(input.type)) {
    fields[`blocks.${index}`] = "Tipo de bloco não suportado.";
    return null;
  }
  const id = typeof input.id === "string" && PROJECT_ID.test(input.id) ? input.id : `${input.type}-${index + 1}`;
  if (input.type === "heading" || input.type === "paragraph") {
    const value = text(input.text, input.type === "heading" ? LIMITS.title : LIMITS.text);
    if (value === null) fields[`${path}text`] = "Texto longo demais.";
    else if (options.requireComplete && !value) fields[`${path}text`] = "Preencha o texto do bloco.";
    return input.type === "heading"
      ? { id, type: "heading", level: Number(input.level) === 3 ? 3 : 2, text: value || "" }
      : { id, type: "paragraph", text: value || "" };
  }
  if (input.type === "image") {
    const img = image(input, path, fields, options);
    return { id, type: "image", ...img };
  }
  if (input.type === "gallery") {
    const images = Array.isArray(input.images) ? input.images : [];
    if (images.length > LIMITS.gallery) fields[`${path}images`] = `Use no máximo ${LIMITS.gallery} imagens por galeria.`;
    if (options.requireComplete && images.length === 0) fields[`${path}images`] = "Adicione ao menos uma imagem.";
    return { id, type: "gallery", images: images.slice(0, LIMITS.gallery).map((item, i) => image(item, `${path}images.${i}.`, fields, options)) };
  }
  const url = text(input.url, LIMITS.url);
  const title = text(input.title, LIMITS.title);
  if (url === null || (url && !isSafeEmbed(url))) fields[`${path}url`] = "Use um endereço HTTPS do YouTube ou do Vimeo.";
  else if (options.requireComplete && !url) fields[`${path}url`] = "Informe o endereço do vídeo.";
  if (title === null) fields[`${path}title`] = "Título longo demais.";
  else if (options.requireComplete && !title) fields[`${path}title`] = "Informe um título acessível para o vídeo.";
  return { id, type: "embed", url: url || "", title: title || "" };
}

/**
 * Normaliza e valida o projeto. `requireComplete` liga as exigências editoriais da publicação
 * (resumo, capa, descrições, ao menos um bloco); um rascunho só precisa de título e slug válidos.
 * Status, datas e versão nunca vêm do cliente.
 */
export function validateProject(input, { requireComplete = false, nowYear = new Date().getUTCFullYear() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(422, "VALIDATION_ERROR", "O projeto deve ser um objeto JSON.");
  }
  const fields = {};
  const options = { requireComplete };

  const title = text(input.title, LIMITS.title);
  if (!title) fields.title = title === null ? `O título deve ter até ${LIMITS.title} caracteres.` : "Informe o título do projeto.";

  const slug = text(input.slug, LIMITS.slug);
  if (!slug || !SLUG.test(slug)) fields.slug = "Use apenas letras minúsculas, números e hífens.";

  const summary = text(input.summary, LIMITS.summary);
  if (summary === null) fields.summary = `O resumo deve ter até ${LIMITS.summary} caracteres.`;
  else if (requireComplete && !summary) fields.summary = "Escreva um resumo do projeto.";

  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 1900 || year > nowYear + 2) fields.year = "Informe um ano válido.";

  const rawTags = Array.isArray(input.tags) ? input.tags : [];
  if (!Array.isArray(input.tags ?? []) || rawTags.length > LIMITS.tags) fields.tags = `Use no máximo ${LIMITS.tags} etiquetas.`;
  const tags = [...new Set(rawTags.slice(0, LIMITS.tags).map((tag) => text(tag, LIMITS.tag)).filter((tag) => {
    if (tag === null) fields.tags = `Cada etiqueta deve ter até ${LIMITS.tag} caracteres.`;
    return Boolean(tag);
  }))];

  const cover = image(input.cover || {}, "cover.", fields, options);

  const rawBlocks = Array.isArray(input.blocks) ? input.blocks : [];
  if (input.blocks !== undefined && !Array.isArray(input.blocks)) fields.blocks = "Os blocos devem ser uma lista.";
  if (rawBlocks.length > LIMITS.blocks) fields.blocks = `Use no máximo ${LIMITS.blocks} blocos.`;
  if (requireComplete && rawBlocks.length === 0) fields.blocks = "Adicione ao menos um bloco de conteúdo.";
  const blocks = rawBlocks.slice(0, LIMITS.blocks).map((item, index) => block(item, index, fields, options)).filter(Boolean);

  if (Object.keys(fields).length) {
    throw new HttpError(422, "VALIDATION_ERROR", "Revise os campos indicados.", fields);
  }
  return { schemaVersion: 1, slug, title, summary: summary || "", year, tags, cover, blocks };
}
