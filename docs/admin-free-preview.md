# Painel privado de prévia (sem cartão)

O site público e o projeto Pages principal ficam intactos. Não mesclar esta branch: ela é para homologação isolada. Não use R2, Cloudflare Access, workers pagos ou o banco D1 de outro ambiente. Não rode seed.

1. Em um projeto Pages separado no plano Free, escolha a branch desta PR como única origem de deploy. Comando de build: `node dev/build-admin-preview.mjs`. Saída: `dist/admin-preview`. Defina `SKIP_DEPENDENCY_INSTALL=1`, `NODE_VERSION=22` e falha fechada em Functions. O artefato inclui só o painel e suas fontes.
2. Crie um D1 Free exclusivo da prévia. Em ordem, aplique `migrations/0001_admin_schema.sql` e `migrations/0002_admin_free.sql`. Faça o binding `DB` só no projeto isolado.
3. No host estável da prévia, defina `ADMIN_AUTH_MODE=github`, `ADMIN_ORIGIN` (HTTPS, sem barra final) e `GITHUB_ADMIN_ID` (ID numérico do titular, conferido no GitHub). Registre um OAuth App novo no GitHub com callback `https://HOST/api/admin/auth/callback`. Não adicione permissões de repositório. Defina `GITHUB_CLIENT_ID` e `GITHUB_CLIENT_SECRET` na Cloudflare, o segundo como Secret. Nunca cole credenciais no chat ou Git.
4. Depois de um novo deploy, confirme 401 na API para anônimo, que a página encaminha ao GitHub, que outra identidade não entra, que o titular entra e que rascunhos e fotos permanecem após logout/login. O upload aceita JPEG/WebP e limita 300.000 bytes por foto e 30.000.000 bytes no total. Só use dados fictícios. Pedir revisão não publica.
5. O limite Free bloqueia novas operações quando atingido, sem ativar plano pago. Para evitar gastos, não conclua nenhum checkout nem altere plano. Quando houver necessidade, migre a mídia pelo adaptador, sem migrar o portfólio.

Teste local: Node 22+ com `node --test tests/*.test.js` (SQLite descartável; identidade GitHub simulada). Isso não comprova login real ou Cloudflare publicada.
