// Regressão: após solicitar publicação, a interface deve refletir o status
// devolvido pela API (review_requested) sem recarregar a página.
// Executa a função requestPublication real de admin/ui.js com dependências simuladas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../../admin/ui.js", import.meta.url), "utf8");
const start = source.indexOf("async function requestPublication()");
const end = source.indexOf("async function loadProjects()");
assert.ok(start > 0 && end > start, "requestPublication não encontrada em admin/ui.js");
const fnSource = source.slice(start, end);

function harness(apiResult) {
  const calls = [];
  const state = {
    busy: false, dirty: false,
    project: { id: "p1", title: "Projeto", status: "draft" },
    projects: [{ id: "p1", title: "Projeto", status: "draft" }, { id: "p2", title: "Outro", status: "draft" }],
  };
  const deps = {
    state,
    clone: (value) => structuredClone(value),
    $: () => ({ disabled: false }),
    api: { requestPublication: async (id) => { calls.push(["api", id]); return apiResult; } },
    saveProject: async () => true,
    setSaveState: (kind, text) => calls.push(["setSaveState", kind, text]),
    showAlert: (message, kind) => calls.push(["showAlert", message, kind, state.project?.status, state.projects[0].status]),
    showFieldErrors: () => calls.push(["showFieldErrors"]),
    errorMessage: () => "erro",
    renderList: () => calls.push(["renderList", state.projects[0].status]),
    populateEditor: () => calls.push(["populateEditor", state.project.status]),
  };
  const names = Object.keys(deps);
  const requestPublication = new Function(...names, `${fnSource}\nreturn requestPublication;`)(...names.map((n) => deps[n]));
  return { requestPublication, state, calls };
}

test("requestPublication atualiza projeto, lista e editor com o status devolvido", async () => {
  const returned = { id: "p1", title: "Projeto", status: "review_requested" };
  const { requestPublication, state, calls } = harness({ ok: true, project: returned, message: "Enviado." });
  await requestPublication();

  assert.equal(state.project.status, "review_requested");
  assert.notEqual(state.project, returned, "deve guardar uma cópia, não a referência");
  assert.equal(state.projects[0].status, "review_requested");
  assert.equal(state.projects[1].status, "draft");
  assert.equal(state.projects.length, 2);
  assert.equal(state.busy, false);

  const order = calls.map((c) => c[0]);
  assert.ok(order.indexOf("renderList") < order.indexOf("showAlert"));
  assert.ok(order.indexOf("populateEditor") < order.indexOf("showAlert"), "populateEditor esconde alertas; o alerta vem depois");
  assert.deepEqual(calls.find((c) => c[0] === "renderList"), ["renderList", "review_requested"]);
  assert.deepEqual(calls.find((c) => c[0] === "showAlert"), ["showAlert", "Enviado.", "success", "review_requested", "review_requested"]);
});

test("requestPublication sem project na resposta mantém o estado e ainda avisa", async () => {
  const { requestPublication, state, calls } = harness({ ok: true });
  await requestPublication();
  assert.equal(state.project.status, "draft");
  assert.ok(!calls.some((c) => c[0] === "renderList" || c[0] === "populateEditor"));
  assert.ok(calls.some((c) => c[0] === "showAlert" && c[2] === "success"));
});

test("requestPublication com erro não altera o estado", async () => {
  const { requestPublication, state, calls } = harness({ ok: false, project: { id: "p1", status: "review_requested" } });
  await requestPublication();
  assert.equal(state.project.status, "draft");
  assert.equal(state.projects[0].status, "draft");
  assert.ok(calls.some((c) => c[0] === "setSaveState" && c[1] === "error"));
});
