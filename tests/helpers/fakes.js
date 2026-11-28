// Fakes em memória com a mesma interface de functions/_lib/store-d1.js (sem rede, sem Cloudflare).
const clone = (value) => (value === undefined ? value : structuredClone(value));

export function createMemoryStore() {
  const projects = new Map();
  const requests = [];
  const audits = [];
  const slugTaken = (slug, exceptId) => [...projects.values()].some((p) => p.slug === slug && p.id !== exceptId);
  return {
    projects, requests, audits,
    async listProjects() {
      return [...projects.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(clone);
    },
    async getProject(id) { return clone(projects.get(id)) ?? null; },
    async insertProject(project, audit) {
      if (projects.has(project.id)) return { ok: false, reason: "exists" };
      if (slugTaken(project.slug)) return { ok: false, reason: "slug_taken" };
      projects.set(project.id, clone(project));
      audits.push(clone(audit));
      return { ok: true };
    },
    async updateProject(project, expectedVersion, audit) {
      const current = projects.get(project.id);
      if (!current || current.version !== expectedVersion) return { ok: false, reason: "conflict" };
      if (slugTaken(project.slug, project.id)) return { ok: false, reason: "slug_taken" };
      projects.set(project.id, clone(project));
      audits.push(clone(audit));
      return { ok: true };
    },
    async findOpenPublicationRequest(projectId, version) {
      return clone(requests.find((r) => r.projectId === projectId && r.projectVersion === version && r.status === "review_requested")) ?? null;
    },
    async createPublicationRequest(request, audit) {
      const current = projects.get(request.projectId);
      if (!current || current.version !== request.projectVersion) return { ok: false, reason: "conflict" };
      requests.push(clone(request));
      if (current.status !== "published") current.status = "review_requested";
      audits.push(clone(audit));
      return { ok: true };
    },
    async appendAudit(audit) { audits.push(clone(audit)); },
  };
}

export function createMemoryMedia() {
  const objects = new Map();
  return {
    objects,
    async put(key, bytes, meta) { objects.set(key, { bytes: new Uint8Array(bytes), ...meta }); },
    async get(key) {
      const object = objects.get(key);
      return object ? { body: object.bytes, contentType: object.contentType, size: object.bytes.byteLength } : null;
    },
  };
}

export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1]);

export function sampleProject(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "project-teste",
    slug: "projeto-teste",
    status: "draft",
    title: "Projeto teste",
    summary: "Resumo do projeto de teste.",
    year: 2026,
    tags: ["Branding"],
    cover: { src: "/assets/work/img/capa.webp", alt: "Capa do projeto", decorative: false },
    blocks: [
      { id: "heading-1", type: "heading", level: 2, text: "Título" },
      { id: "image-1", type: "image", src: "/api/admin/media/0123456789abcdef0123456789abcdef.png", alt: "Imagem", caption: "" },
    ],
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...overrides,
  };
}
