import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
const read = (file) => readFileSync(file, "utf8");
for (const [file, path] of [["index.html", "/"], ["work/index.html", "/work/"]]) {
  test(`portfólio público: ${path}`, () => {
    const html = read(file);
    assert.match(html, /<html lang="pt-BR">/);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.ok(html.includes(`rel="canonical" href="https://herslander.com${path}"`));
    assert.match(html, /<strong>Herslander<\/strong> Jorge<span aria-hidden="true">✱<\/span>/);
    assert.match(html, /https:\/\/wa\.me\/5579998181983\?text=/);
    assert.match(html, /<h3>Flow<\/h3>/);
    assert.match(html, /<h3>FlowBot<\/h3>/);
    assert.doesNotMatch(html, /quartier|meridio|\bkage\b|\balba\b|\/admin\b/i);
    for (const [, attr] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
      const url = new URL(attr, "https://herslander.com");
      const target = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      assert.ok(existsSync("." + target), target);
      if (url.hash) assert.ok(read("." + target).includes(`id="${url.hash.slice(1)}"`));
    }
  });
}
test("URLs antigas não servem os estudos antigos", () => {
  for (const name of ["alba", "kage", "meridio", "quartier"]) {
    assert.ok(!existsSync(`work/${name}/index.html`));
    assert.ok(read("_redirects").includes(`/work/${name}/ /work/ 302`));
  }
  assert.ok(!existsSync("assets/work/img"));
  assert.ok(!existsSync("admin/index.html"));
  assert.equal((read("sitemap.xml").match(/<loc>/g) ?? []).length, 2);
});
test("o portfólio não precisa de JavaScript e respeita movimento reduzido", () => {
  assert.doesNotMatch(read("index.html") + read("work/index.html"), /<script\b/i);
  assert.match(read("assets/css/portfolio-public.css"), /prefers-reduced-motion:reduce/);
});
