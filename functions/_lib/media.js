import { HttpError } from "./http.js";

export const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
export const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const ascii = (bytes, start, end) => String.fromCharCode(...bytes.slice(start, end));

/** Descobre o formato pelos bytes iniciais; extensão e Content-Type declarados não bastam. */
export function sniffImageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return "image/png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(bytes, 8, 12))) return "image/avif";
  return null;
}

export async function validateImage(file) {
  if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
    throw new HttpError(422, "VALIDATION_ERROR", "Selecione uma imagem.", { coverFile: "Selecione uma imagem." });
  }
  if (file.size <= 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "O arquivo está vazio.", { coverFile: "O arquivo está vazio." });
  }
  if (file.size > MAX_MEDIA_BYTES) {
    throw new HttpError(413, "VALIDATION_ERROR", "A imagem deve ter no máximo 12 MB.", { coverFile: "A imagem deve ter no máximo 12 MB." });
  }
  const sniffed = sniffImageType(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (!sniffed || !TYPES.has(sniffed) || (file.type && file.type !== sniffed)) {
    const message = "Use JPEG, PNG, WebP ou AVIF. SVG e outros formatos não são aceitos.";
    throw new HttpError(415, "VALIDATION_ERROR", message, { coverFile: message });
  }
  return { type: sniffed, size: file.size };
}

export function safeFilename(name) {
  const basename = String(name || "imagem").split(/[\\/]/).pop();
  return basename
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 120) || "imagem";
}
