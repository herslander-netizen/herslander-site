import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {oauth, githubAdmin, protectAdminPage} from "../functions/_lib/github-auth.js";
import {createD1Media} from "../functions/_lib/media-d1.js";
import {onRequest} from "../functions/api/admin/[[path]].js";
const host = "https://preview.example.test";
const route = "/api/admin/auth/";
function setup() {
  const sql = new DatabaseSync(":memory:");
  for(const name of ["0001_admin_schema.sql","0002_admin_free.sql"]) sql.exec(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"));
  const bridge = {prepare(q){const s=sql.prepare(q); return {bind(...p){return {
    async run(){return {meta:s.run(...p)}},
    async first(){return s.get(...p) ?? null},
    async all(){return {results:s.all(...p)}},
  }}}},async batch(stmts){sql.exec("BEGIN");try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec("COMMIT");return r}catch(e){sql.exec("ROLLBACK");throw e}}};
  const env = {DB:bridge, ADMIN_AUTH_MODE:"github", ADMIN_ORIGIN:host,GITHUB_CLIENT_ID:"test",GITHUB_CLIENT_SECRET:"fixture-only",GITHUB_ADMIN_ID:"1234"};
  return {env,sql};
}
const req = (p,o) => new Request(host+p,o);
function provider(id=1234,scope="") {
  return async (url,options)=>{
    if(url.includes("access_token")) {
      assert.equal(options.body.get("redirect_uri"),host+route+"callback");
      assert.equal(options.body.get("code_verifier").length,64);
      return Response.json({access_token:"mock",scope});
    }
    assert.equal(options.headers.authorization,"Bearer mock");
    return Response.json({id});
  };
}
async function login(env,fetcher=provider()) {
  const start = await oauth(req(route+"login"),env);
  assert.equal(start.status,303);
  const redirect = new URL(start.headers.get("location"));
  assert.equal(redirect.searchParams.has("scope"),false);
  assert.equal(redirect.searchParams.get("code_challenge_method"),"S256");
  const state = redirect.searchParams.get("state");
  return oauth(req(route+"callback?code=test-code&state="+state,{headers:{cookie:start.headers.get("set-cookie").split(";")[0]}}),env,{fetcher});
}
test("painel bloqueia anônimo e falha fechado sem credencial", async()=>{
  const {env}=setup();
  const r=await protectAdminPage({request:req("/admin/"),env,next:()=>assert.fail("HTML privado exposto")});
  assert.equal(r.status,303);
  assert.equal(r.headers.get("location"),route+"login");
  assert.equal((await onRequest({request:req("/api/admin/projects"),env})).status,401);
  assert.equal((await oauth(req(route+"login"),{...env,GITHUB_CLIENT_SECRET:""})).status,503);
});
test("OAuth nega outra identidade e consentimento com escopo",async()=>{
  const {env}=setup();
  assert.equal((await login(env,provider(5678))).status,403);
  assert.equal((await login(env,provider(1234,"repo"))).status,403);
  assert.equal((await oauth(req(route+"callback?code=test-code"),env,{fetcher:()=>assert.fail("state obrigatório")})).status,401);
});
test("titular grava, lê foto privada, reabre rascunho em nova sessão e pede revisão",async()=>{
  const {env,sql}=setup();
  const sign=await login(env);assert.equal(sign.status,303);
  let cookie=sign.headers.getSetCookie()[1].split(";")[0];
  const call=(p,options={})=>onRequest({request:req("/api/admin"+p,{...options,headers:{cookie,origin:host,...options.headers}}),env});
  const form=new FormData(); const image=new Uint8Array([255,216,255,224,0,16,74,70,73,70,0,1]);
  form.append("file",new Blob([image],{type:"image/jpeg"}),"fixture.jpg");
  const uploaded=await call("/media",{method:"POST",body:form});
  assert.equal(uploaded.status,201);
  const {media}=await uploaded.json();
  assert.equal((await onRequest({request:new Request(host+media.url),env})).status,401);
  const photo=await call("/media/"+media.key);assert.equal(photo.status,200);assert.equal(photo.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(new Uint8Array(await photo.arrayBuffer()),image);
  const id=crypto.randomUUID();
  const project={id,title:"Teste de prévia",slug:"teste-previa",summary:"Só teste",year:2026,cover:{src:media.url,alt:"Imagem fictícia"},blocks:[]};
  const draft=await call("/projects/"+id,{method:"PUT",body:JSON.stringify(project),headers:{"content-type":"application/json"}});
  assert.equal(draft.status,201,await draft.clone().text());
  const oldCookie=cookie;
  const logout=await oauth(req(route+"logout",{method:"POST",headers:{cookie,origin:host}}),env);
  assert.equal(logout.status,303);
  await assert.rejects(githubAdmin(req("/admin/",{headers:{cookie:oldCookie}}),env),{status:401});
  cookie=(await login(env)).headers.getSetCookie()[1].split(";")[0];
  assert.equal((await (await call("/projects/"+id)).json()).project.title,project.title);
  const review=await call("/projects/"+id+"/publication-requests",{method:"POST",body:"{}",headers:{"content-type":"application/json"}});
  assert.equal(review.status,201);
  assert.equal((await review.json()).project.status,"review_requested");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM projects WHERE status='published'").get().n,0);
});
test("banco impõe tamanho e teto total sem exceder limite em gravações concorrentes",async()=>{
  const {env}=setup(); const media=createD1Media(env.DB,20);
  const meta={contentType:"image/jpeg",uploadedBy:"fixture"};
  await assert.rejects(media.put("x",new Uint8Array(300001),meta),{status:413});
  const results=await Promise.allSettled([media.put("a",new Uint8Array(12),meta),media.put("b",new Uint8Array(12),meta)]);
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(results.find(x=>x.status==="rejected").reason.code,"MEDIA_QUOTA");
});
