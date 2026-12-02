# Sangria Street Garage

Site no ar: **https://sangria-street-garage-7bxrat.freebuff.site** (Worker + D1 + R2
no Freebuff Sites, banco e bucket próprios da produção).

Código: **https://github.com/CAUEREZENDE04/sangria-street-garage**

Site da mecânica com banco de dados próprio: pedidos de design enviados pelos
clientes, carrossel de designs publicados pela equipe, cadastro de mecânicos pelo
admin e painel com login individual.

## Rodar localmente

O site precisa do Worker (API + banco D1 + fotos R2). O Wrangler roda o
front-end já compilado e a API no mesmo endereço:

```sh
bun install
bun run dev:api
```

Abra `http://127.0.0.1:8787`. O banco e as fotos ficam em `.wrangler/` (fora do
git). Se mudar HTML/CSS/JS, rode de novo `bun run build` e reinicie o comando.

Para mexer só na interface, `bun run dev` sobe o Vite puro — mas sem API, então
galeria, equipe e pedidos não carregam.

> Neste computador o Wrangler 4.30 roda com Node 20. Use
> `node node_modules/wrangler/bin/wrangler.js dev ...` se o binário reclamar da
> versão do Node.

## Acesso da equipe

- Painel: `http://127.0.0.1:8787/painel`
- Admin de desenvolvimento: login `admin`, senha `sangria2004`
  (`ADMIN_LOGIN` / `ADMIN_SENHA` em `wrangler.jsonc`)

O primeiro acesso cria o admin automaticamente, se ainda não existir nenhum
mecânico no banco. **Não existe cadastro pelo site:** só o admin cria mecânicos,
na seção "Mecânicos cadastrados" do painel, definindo nome, login, senha inicial,
telefone e função. O mecânico entra com esse login e senha.

Na mesma seção o admin edita telefone e função de qualquer mecânico e redefine a
senha dele ("Redefinir senha") quando o mecânico esquece — a senha antiga para de
funcionar na hora. Assim não é preciso apagar e cadastrar a pessoa de novo.

## Fluxo dos pedidos

1. O cliente envia o pedido de design pelo pop-up do site (veículo, horário e
   foto opcional) — ou clica em **Quero esse design** num card da galeria, e o
   pedido já vai com a referência daquele design anexada.
2. O pedido entra na fila como `novo` e aparece para os mecânicos no painel, que
   se atualiza sozinho a cada 30 s enquanto a aba está visível. O título da aba
   mostra entre parênteses quantos pedidos esperam aceite, e cada pedido exibe há
   quanto tempo está esperando.
3. Um mecânico clica em **Aceitar pedido**: o pedido fica anexado ao nome dele e
   passa para `em_andamento`.
4. Só o mecânico responsável (ou o admin) muda o status para `concluido` ou
   `cancelado`. Pedidos de outros mecânicos não aparecem para ele.
5. O perfil mostra quantos atendimentos cada um aceitou, quantos estão em
   andamento e quantos finalizou.

Mecânicos marcados como disponíveis aparecem no site, na seção "Plantão da
equipe", com o próprio telefone. Quem está fora do site não aparece.

Cada design tem uma página pública em `/designs/<id>`, servida pelo Worker, com
metatags de Open Graph (título, descrição e foto) para o link render bem quando
é compartilhado no Instagram ou no WhatsApp. O botão da página cai no site com
o pedido já preenchido (`/?design=<id>`).

## Estrutura

- `index.html` — site público (herói, história, avaliações, oficina, design com
  carrossel, plantão da equipe, localização) e os dois pop-ups.
- `painel.html` — login, perfil, pedidos, cadastro de mecânicos e designs.
- `src/main.js` — pop-ups, envio do pedido, carrossel, lista de pedidos e equipe.
- `src/painel.js` — login, perfil, aceite de pedidos, admin e designs.
- `src/style.css` / `src/painel.css` — tema street.
- `worker/index.js` — API, autenticação por cookie assinado, D1, R2 e a página
  pública do design.
- `wrangler.jsonc` — bindings locais (DB, FILES) e variáveis.

## Banco

Tabelas criadas automaticamente na primeira requisição:

- `mecanicos` — nome, login único, senha (PBKDF2 + salt), telefone, função,
  perfil (`admin` ou `mecanico`), ativo e disponível.
- `pedidos` — cliente, contato, veículo, horário, mensagem, foto, status,
  `mecanico_id` (quem aceitou) e `aceito_em`.
- `designs` — título, veículo, descrição, autor, `mecanico_id` e foto.

A lista pública (`/api/pedidos`) devolve nome e contato mascarados; o contato
completo só sai no painel autenticado.

## Publicar

O site de produção está no Freebuff Sites, com banco D1 (binding `DB`) e bucket
R2 (binding `FILES`) próprios. `bun run build` gera `dist/` e o deploy usa o
`deploy.json` deste repositório.

Para atualizar o ar: rode `bun run build` e publique o ambiente `production` de
novo pelo Freebuff Sites. `ADMIN_LOGIN`, `ADMIN_SENHA` e `SESSION_SECRET` ficam
como secrets do site (não neste repositório); a senha de demonstração do
`wrangler.jsonc` serve só para o ambiente local. O `site.json` guarda o id do
site publicado.

> Senhas usam PBKDF2-SHA256 com 100.000 iterações: é o máximo aceito pelo
> WebCrypto do Cloudflare Workers. Os hashes guardam o número de iterações usado,
> então contas antigas continuam entrando.
