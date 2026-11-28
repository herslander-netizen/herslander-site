# Painel admin — como colocar no ar e rodar localmente

O painel (`/admin/`) usa uma API em **Cloudflare Pages Functions** (`functions/api/admin/`), com
dados no **D1** e imagens no **Workers KV**. Tudo cabe no plano gratuito e não precisa de nenhum token
novo: o código só usa *bindings* (`DB` e `MEDIA`) e três variáveis de configuração.

O que a API faz e o que ela **não** faz:

- Lista, abre e salva rascunhos de projetos; recusa salvar por cima de uma versão mais nova (erro `CONFLICT`).
- Recebe imagens JPG, PNG, WebP e AVIF de até 12 MB (o formato é conferido pelos bytes do arquivo; SVG é recusado).
- Registra **pedidos de publicação** para revisão. **Nada é publicado no site** por esse botão: as páginas
  em `work/` continuam sendo editadas e publicadas como hoje.
- Toda chamada para `/api/admin/*` confere no servidor o token do Cloudflare Access e a lista de e-mails autorizados.

---

## 1. Rodar localmente (sem conta Cloudflare)

Requisitos: Node.js 20 ou mais novo.

```bash
npm install
npm test                 # testes da API (node --test), sem rede
npm run db:seed:local    # opcional: carrega os 4 projetos atuais do site no banco local
npm run dev              # aplica a migração local e sobe http://127.0.0.1:8788
```

Abra `http://127.0.0.1:8788/admin/`. Em desenvolvimento o login é simulado: o script `dev` liga
`ADMIN_DEV_AUTH=1` e entra como `dev@example.com`. Esse atalho **só funciona quando o endereço é
`localhost` ou `127.0.0.1`**; em qualquer outro endereço ele é ignorado e o login do Access é obrigatório.

- Banco e imagens locais ficam em `.wrangler/` (fora do Git). Apague a pasta para começar do zero.
- `http://127.0.0.1:8788/admin/?demo=1` abre o painel com dados de demonstração, sem usar a API.
- `npm run dev:noauth` sobe na porta 8789 sem o login simulado (útil para ver o `401`).

---

## 2. Colocar no ar (uma vez)

Faça na conta Cloudflare onde o site já está hospedado. Nenhum passo abaixo tem custo no plano gratuito.

### 2.1 Banco de dados (D1)

1. No painel da Cloudflare: **Storage & Databases → D1 → Create database**.
2. Nome: `herslander-admin` → **Create**.
3. Copie o **Database ID** e cole em `wrangler.toml`, no lugar de
   `database_id = "00000000-0000-0000-0000-000000000000"`.
4. Crie as tabelas (no computador, dentro da pasta do site):
   ```bash
   npx wrangler login
   npx wrangler d1 migrations apply DB --remote
   ```
5. Opcional — carregar os 4 projetos que já estão no site:
   ```bash
   npx wrangler d1 execute DB --remote --file=seeds/projects.sql
   ```

### 2.2 Imagens (Workers KV)

1. **Storage & Databases → KV → Create namespace**. Nome: `herslander-admin-media`.
2. Vincule o ID do namespace em `wrangler.toml` (`[[kv_namespaces]]`, binding `MEDIA`).
3. O namespace é privado; imagens só são servidas pela API autenticada. Cada chave contém uma imagem de até 12 MB; a leitura entre regiões pode levar até 60 segundos para refletir uma gravação recente.
4. Use o plano Workers Free e acompanhe as cotas de armazenamento e operações. Não ative R2 nem serviços pagos para este painel.

### 2.3 Nome do projeto Pages

Em `wrangler.toml`, `name` precisa ser **exatamente** o nome do projeto em **Workers & Pages**
(hoje está `herslander-site`; troque se for diferente).

> **Importante:** com `wrangler.toml` no repositório, ele passa a mandar nos *bindings* e variáveis
> do projeto Pages (o painel da Cloudflare só mostra, sem editar). Se o projeto já tiver variáveis
> comuns configuradas no painel, copie-as para `wrangler.toml` **antes** do próximo deploy. Variáveis
> do tipo **Secret** (criptografadas) continuam sendo do painel e não são apagadas.

### 2.4 Login com Cloudflare Access (Zero Trust)

1. **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Nome: `Painel Herslander`. Sessão: 24 horas (ou o que preferir).
3. **Domínios da aplicação** — adicione os dois caminhos no domínio do site:
   - `seu-dominio/admin*`
   - `seu-dominio/api/admin*`
   Se o painel também for usado no endereço `*.pages.dev`, adicione os mesmos dois caminhos nele.
4. **Política**: Action **Allow**, Include → **Emails** → o(s) e-mail(s) de quem pode editar.
   Método de login: "One-time PIN" (código por e-mail) já basta.
5. Salve. Na aba **Overview** da aplicação, copie o **Application Audience (AUD) Tag**.
6. Em **Zero Trust → Settings → Custom Pages** (ou na URL do login), veja o **team domain**:
   `https://<seu-time>.cloudflareaccess.com`.

### 2.5 Variáveis do projeto Pages

Em **Workers & Pages → (projeto) → Settings → Variables and Secrets**, ambiente **Production**,
crie as três como **Secret** (criptografado — assim o e-mail não fica no repositório público):

| Nome | Valor |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | `https://<seu-time>.cloudflareaccess.com` |
| `ACCESS_AUD` | o AUD copiado no passo 2.4 |
| `ADMIN_EMAILS` | e-mails autorizados, separados por vírgula (os mesmos da política do Access) |

Ou pelo terminal: `npx wrangler pages secret put ACCESS_AUD --project-name herslander-site` (repita para as outras).

**Não** crie `ADMIN_DEV_AUTH` em produção (ele seria ignorado de qualquer forma, mas não precisa existir).

### 2.5.1 Evitar que dependências de desenvolvimento subam junto

O `package.json` existe só para testes e para rodar localmente (`wrangler`). Como o site é publicado a partir da raiz (`pages_build_output_dir = "."`), o Pages tentaria rodar `npm install` e poderia enviar `node_modules` junto (o binário do `workerd` passa do limite de 25 MiB por arquivo). Antes do primeiro deploy:

1. Em **Workers & Pages → seu projeto → Settings → Variables and Secrets**, adicione a variável de ambiente de build `SKIP_DEPENDENCY_INSTALL` com valor `1` (Produção e Prévia).
2. Deixe o comando de build vazio.

As pastas `docs/`, `migrations/`, `seeds/` e `tests/` também são servidas como arquivos estáticos; não contêm nada sensível, mas, se preferir escondê-las, mova o site para uma pasta de saída própria numa etapa futura.

### 2.6 Publicar e conferir

1. Faça o deploy como o site já é publicado hoje (push na branch de produção). As *bindings* `DB` e
   `MEDIA` vêm do `wrangler.toml`.
2. Abra `https://seu-dominio/admin/`: deve aparecer o login do Access; depois dele, a lista de projetos.
3. Em uma janela anônima, `https://seu-dominio/api/admin/projects` deve pedir login (Access) — e,
   mesmo que alguém chegue à API sem passar pelo Access, ela responde `401 UNAUTHORIZED`.

Se a API responder `AUTH_NOT_CONFIGURED`, falta alguma das três variáveis do passo 2.5 (ou o deploy
foi feito antes de criá-las: faça um novo deploy). Se responder `FORBIDDEN`, o e-mail logado não está
em `ADMIN_EMAILS`.

---

## 3. Referência da API

Todas as respostas são JSON `{ ok, code, message, fields, project(s) }`, com `Cache-Control: no-store`.

| Método e rota | O que faz |
| --- | --- |
| `GET /api/admin/projects` | Lista os projetos. |
| `GET /api/admin/projects/:id` | Abre um projeto. |
| `PUT /api/admin/projects/:id` | Cria ou salva o rascunho. Envie `version` (ou `updatedAt`) recebido; se outra sessão salvou antes → `409 CONFLICT`. |
| `POST /api/admin/projects/:id/publication-requests` | Registra pedido de revisão (`review_requested`). Não publica. |
| `POST /api/admin/media` | Upload `multipart/form-data`, campo `file`. Responde `{ ok, media: { url } }`. |
| `GET /api/admin/media/:key` | Devolve a imagem (só para quem está logado). |

Proteções: JWT do Access validado no servidor (assinatura RS256, emissor, AUD, validade e e-mail
autorizado); escritas só com `Origin` do próprio site e `Content-Type` correto; limites de tamanho;
`nosniff` e CSP restritiva nas imagens; toda alteração vai para a tabela `audit_log`.
