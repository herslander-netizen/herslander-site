// Upload de imagens: o tipo é decidido pelos bytes do arquivo (magic bytes), nunca só pelo
// Content-Type informado pelo navegador. SVG e qualquer outro formato são recusados.

export const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
export const MEDIA_KEY_RE = /^[a-f0-9]{32}\.(jpg|png|webp|avif)$/;

export const MEDIA_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};
const EXT_TO_TYPE = Object.fromEntries(Object.entries(MEDIA_TYPES).map(([type, ext]) => [ext, type]));

const ascii = (bytes, start, end) => String.fromCharCode(...bytes.slice(start, end));

/** Detecta o formato pelos primeiros bytes. Retorna o MIME ou null. */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => bytes[i] === value)) return "image/png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 8) === "ftyp") {
    // ISO-BMFF: major brand (8..12) e brands compatíveis até o fim da caixa ftyp.
    const boxSize = Math.min(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0, bytes.length, 64);
    for (let offset = 8; offset + 4 <= boxSize; offset += 4) {
      if (offset === 12) continue; // minor_version
      const brand = ascii(bytes, offset, offset + 4);
      if (brand === "avif" || brand === "avis") return "image/avif";
    }
  }
  return null;
}

export function extensionFor(type) {
  return MEDIA_TYPES[type] || null;
}

export function typeForKey(key) {
  const match = MEDIA_KEY_RE.exec(String(key || ""));
  return match ? EXT_TO_TYPE[match[1]] : null;
}

/** Chave aleatória (128 bits) — não usa o nome original do arquivo. */
export function randomMediaKey(type) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}.${extensionFor(type)}`;
}
