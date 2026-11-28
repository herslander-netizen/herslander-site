# Painel de projetos — backend e configuração

O painel (`/admin/`) agora grava de verdade: projetos no **Cloudflare D1**, imagens no **Cloudflare R2** (privado), login pelo **Cloudflare Access** com o token verificado no servidor. "Solicitar publicação" só coloca o projeto na fila de revisão — **nada é publicado no site automaticamente**.

Tudo fica dentro do plano gratuito da Cloudflare; não há serviço pago nem chave nova a guardar no código.

## Como funciona

| Parte | Arquivo | O que faz |
| --- | --- | --- |
| Login | `functions/admin/_middleware.js`, `functions/api/admin/_middleware.js`, `functions/_lib/auth.js`, `functions/_lib/access-jwt.js` | Toda requisição a `/admin/*` e `/api/admin/*` precisa do token `Cf-Access-Jwt-Assertion`. O servidor confere assinatura (RS256, chaves públicas do Access), emissor, público (AUD), validade e se o e-mail está em `ADMIN_EMAILS`. Sem configuração, ninguém entra (503). Mutações exigem mesma origem (CSRF). |
| Projetos | `functions/api/admin/projects/*`, `functions/_lib/repository.js`, `functions/_lib/projects.js` | Lista, abre e salva rascunhos com controle de versão (duas abas não se sobrescrevem: a segunda recebe "Recarregue"). Cada gravação guarda uma revisão. |
| Imagens | `functions/api/admin/media/*`, `functions/_lib/media.js` | Aceita JPEG, PNG, WebP e AVIF até 12 MB, conferindo os bytes do arquivo (SVG recusado). Guarda no R2 com nome aleatório e entrega só para administradores em `/api/admin/media/<id>`. |
| Publicação | `functions/api/admin/projects/[id]/request-publication.js` | Valida o projeto completo (resumo, capa com descrição, ao menos um bloco), muda o status para "Em revisão" e registra em `publication_requests`. Editar depois disso volta para rascunho. |
| Painel | `admin/api-adapter.js` | Implementa `window.HerslanderAdmin` falando com a API. Com `?demo=1` na URL o painel volta ao modo demonstrativo em memória. |
| Banco | `migrations/0001_portfolio_admin.sql` | Tabelas `projects`, `project_revisions`, `assets`, `publication_requests`. |

### API

| Método | Rota | Corpo / resposta |
| --- | --- | --- |
| GET | `/api/admin/session` | `{ ok, email }` |
| GET | `/api/admin/projects` | `{ ok, projects }` |
| GET | `/api/admin/projects/:id` | `{ ok, project }` |
| PUT | `/api/admin/projects/:id` | corpo `{ project, version }` (sem `version` cria) → `{ ok, project, message }` |
| POST | `/api/admin/projects/:id/request-publication` | `202 { ok, project, message }` |
| POST | `/api/admin/media` | multipart `file` (+ `altText`) → `201 { ok, asset: { id, url } }` |
| GET | `/api/admin/media/:id` | a imagem |

Erros: `{ ok: false, code, message, fields? }` com códigos `UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `CONFLICT`, `NOT_FOUND`, `AUTH_NOT_CONFIGURED`, `STORAGE_NOT_CONFIGURED`, `INTERNAL_ERROR`.

## Rodar no computador (sem conta Cloudflare)

Requer Node 22.5+.

```bash
npm run test:backend      # testes (D1 em SQLite real, R2 e Access simulados)
npm run db:migrate:local  # cria as tabelas no banco local
npm run dev               # http://127.0.0.1:8788/admin/
```

Localmente o login é simulado pela variável `DEV_ADMIN_EMAIL`, **que só funciona em `localhost`/`127.0.0.1`** — em qualquer outro endereço ela é ignorada e o token do Access é exigido.

## O que o dono do site precisa fazer para ir ao ar

Nada disso foi feito pela equipe; são passos na conta Cloudflare do site. Nenhum valor abaixo é segredo, mas **não coloque e-mails reais no repositório** — eles ficam só no painel da Cloudflare.

1. **Criar o banco D1** (Workers & Pages → D1 → Create): nome `portfolio-admin`. Depois, no terminal: `npx wrangler login` e `npx wrangler d1 execute portfolio-admin --remote --file migrations/0001_portfolio_admin.sql`.
2. **Criar o bucket R2** (R2 → Create bucket): nome `portfolio-media`. **Não** ativar acesso público.
3. **Ligar ao projeto Pages do site** (Pages → projeto → Settings → Bindings), em *Production* e *Preview*:
   - D1: variável `PORTFOLIO_DB` → `portfolio-admin`
   - R2: variável `PORTFOLIO_MEDIA` → `portfolio-media`
4. **Criar a aplicação no Cloudflare Access** (Zero Trust → Access → Applications → Self-hosted):
   - Domínio: `herslander.com`, caminhos `/admin` e `/api/admin` (e os mesmos no domínio de prévia `*.pages.dev`, se quiser testar na prévia).
   - Política: *Allow* → *Emails* → o e-mail do administrador. Método: código por e-mail (One-time PIN) já basta.
   - Copiar o **Application Audience (AUD) Tag**.
5. **Variáveis do projeto Pages** (Settings → Variables), em *Production* e *Preview*:
   - `ADMIN_EMAILS` = e-mail(s) autorizados, separados por vírgula
   - `ACCESS_TEAM_DOMAIN` = `https://<seu-time>.cloudflareaccess.com` (Zero Trust → Settings → Custom pages / Team domain)
   - `ACCESS_AUD` = o AUD do passo 4
   - **Não** criar `DEV_ADMIN_EMAIL` em produção.
6. Fazer um deploy de **prévia** desta branch, abrir `https://<prévia>.pages.dev/admin/`, entrar pelo Access e testar criar → enviar imagem → salvar → solicitar publicação.
7. Só então revisar e mesclar o PR.

Enquanto os passos 1–5 não forem feitos, `/admin/` e `/api/admin/*` respondem "não configurado" (503) — falha fechada, o resto do site segue igual.

## Pendências conhecidas (não bloqueiam o teste)

- **Publicar de fato**: aprovar um pedido e gerar a página pública em `/work/<slug>/` ainda é manual. Os pedidos ficam em `publication_requests` (estado `pending`). Próximo passo sugerido: um script que exporta os projetos aprovados para HTML estático no build.
- **Imagens**: não remove metadados EXIF nem gera miniaturas; enviar imagens já tratadas. Imagens enviadas e não usadas ficam no R2 (sem limpeza automática ainda).
- **Galeria e imagens de blocos**: o envio de arquivo existe só na capa; blocos de imagem/galeria aceitam o endereço de uma imagem já enviada ou HTTPS.
- **Testes D1/R2 reais**: a suíte usa SQLite local e um R2 em memória; o fluxo foi também verificado com `wrangler pages dev` (D1/R2 simulados pelo Miniflare), mas não contra recursos reais da Cloudflare.
