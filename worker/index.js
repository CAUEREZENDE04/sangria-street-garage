/**
 * Sangria Street Garage — API própria + site.
 *
 * Serviços usados (ligados automaticamente pelo Freebuff Sites no deploy):
 *   env.DB    -> D1 (SQLite) com os pedidos, os mecânicos e os designs publicados
 *   env.FILES -> R2 com as fotos enviadas pelo site e pelos mecânicos
 * Variáveis de ambiente:
 *   ADMIN_LOGIN / ADMIN_SENHA / ADMIN_NOME -> admin criado no primeiro acesso (se definidos)
 *   SESSION_SECRET -> segredo que assina o cookie de sessão
 */

const COOKIE = 'sangria_sessao'
const SESSION_SECONDS = 60 * 60 * 24 * 7
const MAX_UPLOAD = 6 * 1024 * 1024
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
// Status que o painel pode aplicar; 'novo' só nasce com o pedido.
const STATUS_ATUALIZAVEIS = new Set(['em_andamento', 'concluido', 'cancelado'])
// O WebCrypto do Workers recusa PBKDF2 acima de 100.000 iterações.
const PASSWORD_ITERATIONS = 100000

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    contato TEXT NOT NULL,
    veiculo TEXT NOT NULL,
    horario TEXT NOT NULL,
    mensagem TEXT,
    imagem_key TEXT,
    status TEXT NOT NULL DEFAULT 'novo',
    mecanico_id INTEGER,
    aceito_em TEXT,
    design_id INTEGER,
    cliente_discord_id TEXT,
    criado_em TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pedidos_criado ON pedidos (id DESC)`,
  `CREATE TABLE IF NOT EXISTS designs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT NOT NULL,
    veiculo TEXT NOT NULL,
    descricao TEXT,
    autor TEXT,
    mecanico_id INTEGER,
    imagem_key TEXT NOT NULL,
    criado_em TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_designs_criado ON designs (id DESC)`,
  `CREATE TABLE IF NOT EXISTS mecanicos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    login TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    telefone TEXT NOT NULL,
    funcao TEXT,
    perfil TEXT NOT NULL DEFAULT 'mecanico',
    ativo INTEGER NOT NULL DEFAULT 1,
    disponivel INTEGER NOT NULL DEFAULT 1,
    discord_id TEXT,
    online INTEGER NOT NULL DEFAULT 0,
    online_desde TEXT,
    criado_em TEXT NOT NULL
  )`,
]

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/* ---------------- utilidades ---------------- */

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })

const text = (body, status = 200) => new Response(body, { status })

// Telefone no padrão curto da oficina: 6 dígitos, exibidos como 000-111.
function normalizarTelefone(valor) {
  const digitos = String(valor ?? '').replace(/\D+/g, '')
  return digitos.length === 6 ? `${digitos.slice(0, 3)}-${digitos.slice(3)}` : ''
}

const TELEFONE_PADRAO = '000-111'

function normalizarDiscord(valor) {
  const id = String(valor ?? '').trim()
  if (!id) return null
  return /^\d{17,20}$/.test(id) ? id : null
}

async function enviarDiscordDM(env, recipientId, content) {
  if (!env.DISCORD_BOT_TOKEN || !recipientId) return
  try {
    const canal = await fetch('https://discord.com/api/v10/users/@me/channels', {
      method: 'POST',
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ recipient_id: recipientId }),
    })
    if (!canal.ok) return
    const dados = await canal.json()
    if (!dados?.id) return
    await fetch(`https://discord.com/api/v10/channels/${dados.id}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ content }),
    })
  } catch {
    /* ignora falhas de notificação */
  }
}

function campo(form, nome, rotulo, { min = 2, max = 160, obrigatorio = true } = {}) {
  const raw = form.get(nome)
  const value = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
  if (!value && !obrigatorio) return ''
  if (value.length < min) throw new HttpError(400, `Preencha o campo "${rotulo}".`)
  if (value.length > max) {
    throw new HttpError(400, `O campo "${rotulo}" passou de ${max} caracteres.`)
  }
  return value
}

const maskName = (nome) => {
  const parts = String(nome).trim().split(/\s+/)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[parts.length - 1][0]}.`
}

const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || ''

/* ---------------- banco ---------------- */

let schemaPromise = null

async function colunas(env, tabela) {
  const info = await env.DB.prepare(`PRAGMA table_info(${tabela})`).all()
  return new Set((info.results || []).map((coluna) => coluna.name))
}

async function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const sql of SCHEMA) await env.DB.prepare(sql).run()

      const pedidos = await colunas(env, 'pedidos')
      if (!pedidos.has('mecanico_id')) {
        await env.DB.prepare('ALTER TABLE pedidos ADD COLUMN mecanico_id INTEGER').run()
      }
      if (!pedidos.has('aceito_em')) {
        await env.DB.prepare('ALTER TABLE pedidos ADD COLUMN aceito_em TEXT').run()
      }
      if (!pedidos.has('design_id')) {
        await env.DB.prepare('ALTER TABLE pedidos ADD COLUMN design_id INTEGER').run()
      }
      if (!pedidos.has('cliente_discord_id')) {
        await env.DB.prepare('ALTER TABLE pedidos ADD COLUMN cliente_discord_id TEXT').run()
      }

      const mecanicos = await colunas(env, 'mecanicos')
      if (!mecanicos.has('discord_id')) {
        await env.DB.prepare('ALTER TABLE mecanicos ADD COLUMN discord_id TEXT').run()
      }
      if (!mecanicos.has('online')) {
        await env.DB.prepare('ALTER TABLE mecanicos ADD COLUMN online INTEGER NOT NULL DEFAULT 0').run()
      }
      if (!mecanicos.has('online_desde')) {
        await env.DB.prepare('ALTER TABLE mecanicos ADD COLUMN online_desde TEXT').run()
      }

      const designs = await colunas(env, 'designs')
      if (!designs.has('mecanico_id')) {
        await env.DB.prepare('ALTER TABLE designs ADD COLUMN mecanico_id INTEGER').run()
      }

      // Sem ADMIN_LOGIN/ADMIN_SENHA (vindos de secret) nenhum admin é semeado.
      const existentes = await env.DB.prepare('SELECT COUNT(*) AS total FROM mecanicos').first()
      const loginAdmin = String(env.ADMIN_LOGIN || '').trim().toLowerCase()
      const senhaAdmin = String(env.ADMIN_SENHA || '')
      if (!existentes?.total && loginAdmin && senhaAdmin) {
        await env.DB.prepare(
          `INSERT INTO mecanicos (nome, login, senha_hash, telefone, funcao, perfil, ativo, disponivel, criado_em)
           VALUES (?, ?, ?, ?, ?, 'admin', 1, 1, ?)`,
        )
          .bind(
            String(env.ADMIN_NOME || 'Admin da oficina'),
            loginAdmin,
            await hashPassword(senhaAdmin),
            normalizarTelefone(env.OFICINA_TELEFONE) || TELEFONE_PADRAO,
            'Dono da oficina',
            new Date().toISOString(),
          )
          .run()
      }
    })().catch((error) => {
      schemaPromise = null
      throw error
    })
  }
  return schemaPromise
}

/* ---------------- senhas e sessão ---------------- */

const encoder = new TextEncoder()

const toHex = (buffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

const fromHex = (hex) => new Uint8Array(String(hex).match(/../g)?.map((h) => parseInt(h, 16)) || [])

async function hashPassword(senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', encoder.encode(senha), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PASSWORD_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  )
  return `pbkdf2$${PASSWORD_ITERATIONS}$${toHex(salt)}$${toHex(bits)}`
}

async function verifyPassword(senha, armazenada) {
  const [algoritmo, iteracoes, saltHex, hashHex] = String(armazenada || '').split('$')
  if (algoritmo !== 'pbkdf2' || !saltHex || !hashHex) return false
  const key = await crypto.subtle.importKey('raw', encoder.encode(senha), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(saltHex),
      iterations: Number(iteracoes) || PASSWORD_ITERATIONS,
      hash: 'SHA-256',
    },
    key,
    256,
  )
  return tempoIgual(toHex(bits), hashHex)
}

function secretOf(env) {
  return env.SESSION_SECRET || 'dev-secret-sangria-nao-use-em-producao'
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return toHex(mac)
}

function tempoIgual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function readCookie(request, nome) {
  const header = request.headers.get('cookie') || ''
  for (const part of header.split(';')) {
    const [chave, ...resto] = part.trim().split('=')
    if (chave === nome) return resto.join('=')
  }
  return ''
}

async function sessionCookie(env, url, seconds, id) {
  const expira = String(Date.now() + seconds * 1000)
  const assinatura = await sign(`${id}.${expira}`, secretOf(env))
  const secure = url.protocol === 'https:' ? '; Secure' : ''
  return `${COOKIE}=${id}.${expira}.${assinatura}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${seconds}${secure}`
}

const USUARIO_SQL =
  'SELECT id, nome, login, telefone, funcao, perfil, ativo, disponivel, discord_id, online, online_desde FROM mecanicos WHERE id = ?'

async function getUser(request, env) {
  const token = readCookie(request, COOKIE)
  if (!token) return null
  const [id, expira, assinatura] = token.split('.')
  if (!id || !expira || !assinatura) return null
  if (Number(expira) < Date.now()) return null
  const esperada = await sign(`${id}.${expira}`, secretOf(env))
  if (!tempoIgual(assinatura, esperada)) return null
  const row = await env.DB.prepare(USUARIO_SQL).bind(Number(id)).first()
  if (!row || !row.ativo) return null
  return row
}

async function requireUser(request, env) {
  const user = await getUser(request, env)
  if (!user) throw new HttpError(401, 'Faça login para continuar.')
  return user
}

function usuario(row) {
  return {
    id: row.id,
    nome: row.nome,
    login: row.login,
    telefone: row.telefone,
    funcao: row.funcao || '',
    perfil: row.perfil,
    ativo: Boolean(row.ativo),
    disponivel: Boolean(row.disponivel),
    discord_id: row.discord_id || null,
    online: Boolean(row.online),
    online_desde: row.online_desde || null,
    aceitos: Number(row.aceitos || 0),
    concluidos: Number(row.concluidos || 0),
    em_andamento: Number(row.em_andamento || 0),
  }
}

/* ---------------- uploads ---------------- */

async function saveImage(file, env, prefixo) {
  if (!file || typeof file === 'string') return null
  if (file.size === 0) return null
  if (file.size > MAX_UPLOAD) throw new HttpError(400, 'A foto passou de 6 MB. Mande uma versão menor.')
  const ext = IMAGE_TYPES[file.type]
  if (!ext) throw new HttpError(400, 'Envie a foto em JPG, PNG ou WebP.')
  const key = `${prefixo}/${crypto.randomUUID()}.${ext}`
  await env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type },
  })
  return key
}

async function dropImage(env, key) {
  if (!key) return
  try {
    await env.FILES.delete(key)
  } catch {
    /* arquivo já removido */
  }
}

/* ---------------- página pública do design ---------------- */

const escHtml = (valor) =>
  String(valor ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  )

// Página servida pelo Worker para que o link compartilhado já traga título, foto e descrição.
const PAGINA_CSS = `
  :root { --red: #e1141c; --muted: #9c968f; --line: rgba(255,255,255,.14); }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100dvh; display: flex; flex-direction: column;
    background: radial-gradient(70% 45% at 100% 0%, rgba(225,20,28,.16), transparent 60%), #08080a;
    color: #f2ede5; font-family: Inter, system-ui, sans-serif; line-height: 1.6;
  }
  a { color: inherit; }
  .bar {
    display: flex; align-items: center; justify-content: space-between; gap: 1rem;
    padding: 1rem clamp(1.25rem, 4vw, 2.5rem); border-bottom: 1px solid var(--line);
  }
  .marca {
    font-family: Anton, Impact, sans-serif; font-size: 1.05rem; letter-spacing: .05em;
    text-transform: uppercase; text-decoration: none;
  }
  .marca span { color: var(--red); }
  .bar .voltar {
    font-size: .68rem; letter-spacing: .12em; text-transform: uppercase;
    color: var(--muted); text-decoration: none;
  }
  main {
    flex: 1; width: min(980px, 100% - clamp(2rem, 6vw, 4rem)); margin-inline: auto;
    padding: clamp(1.6rem, 4vw, 3rem) 0 3rem;
  }
  figure { margin: 0 0 1.6rem; background: #0b0b0d; border: 1px solid var(--line); }
  figure img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; }
  .tag {
    margin: 0; font-size: .66rem; font-weight: 700; letter-spacing: .16em;
    text-transform: uppercase; color: var(--red);
  }
  h1 {
    margin: .5rem 0 .8rem; font-family: Anton, Impact, sans-serif; font-weight: 400;
    text-transform: uppercase; line-height: .98; font-size: clamp(2rem, 5vw, 3.1rem);
  }
  .desc { max-width: 60ch; margin: 0; color: #c9c3bb; }
  .autor {
    margin: .9rem 0 0; font-size: .7rem; letter-spacing: .1em;
    text-transform: uppercase; color: var(--muted);
  }
  .acoes { display: flex; flex-wrap: wrap; align-items: center; gap: .8rem; margin-top: 1.8rem; }
  .btn {
    display: inline-block; padding: .85rem 1.3rem; background: var(--red); color: #fff;
    font-family: Anton, Impact, sans-serif; font-size: .88rem; letter-spacing: .08em;
    text-transform: uppercase; text-decoration: none;
  }
  .btn:hover { background: #ff2c35; }
  .link { font-size: .72rem; color: var(--muted); text-decoration: underline; text-underline-offset: 3px; }
  footer {
    padding: 1.2rem clamp(1.25rem, 4vw, 2.5rem); border-top: 1px solid var(--line);
    font-size: .68rem; color: #6f6963;
  }
`

function paginaHtml({ titulo, descricao, imagem, url, corpo }) {
  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escHtml(titulo)}</title>
    <meta name="description" content="${escHtml(descricao)}" />
    <meta name="theme-color" content="#08080A" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <meta property="og:type" content="article" />
    <meta property="og:locale" content="pt_BR" />
    <meta property="og:site_name" content="Sangria Street Garage" />
    <meta property="og:title" content="${escHtml(titulo)}" />
    <meta property="og:description" content="${escHtml(descricao)}" />
    <meta property="og:url" content="${escHtml(url)}" />
    ${imagem ? `<meta property="og:image" content="${escHtml(imagem)}" />` : ''}
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@400;600;700&display=swap"
      rel="stylesheet"
    />
    <style>${PAGINA_CSS}</style>
  </head>
  <body>
    <div class="bar">
      <a class="marca" href="/">Sangria <span>Street Garage</span></a>
      <a class="voltar" href="/#design">Ver todos os designs</a>
    </div>
    ${corpo}
    <footer>Sangria Street Garage · Rua Clélia, 1428 · Lapa, São Paulo</footer>
  </body>
</html>`
}

async function designPage(env, url, id) {
  await ensureSchema(env)
  const row = await env.DB.prepare(
    'SELECT id, titulo, veiculo, descricao, autor, imagem_key FROM designs WHERE id = ?',
  )
    .bind(id)
    .first()

  if (!row) {
    return new Response(
      paginaHtml({
        titulo: 'Design não encontrado | Sangria Street Garage',
        descricao: 'Esse design saiu da galeria. Veja os outros na Sangria Street Garage.',
        url: `${url.origin}/designs/${id}`,
        corpo: `<main>
          <p class="tag">Galeria</p>
          <h1>Design não encontrado.</h1>
          <p class="desc">Esse design saiu da galeria. Os outros continuam no site.</p>
          <div class="acoes"><a class="btn" href="/#design">Ver a galeria</a></div>
        </main>`,
      }),
      { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } },
    )
  }

  const imagem = `${url.origin}/api/midia/${row.imagem_key}`
  const titulo = `${row.titulo} — ${row.veiculo}`
  const descricao =
    String(row.descricao || '').trim() ||
    `Design autoral da Sangria Street Garage para ${row.veiculo}. Pede o seu pelo site.`

  return new Response(
    paginaHtml({
      titulo: `${titulo} | Sangria Street Garage`,
      descricao,
      imagem,
      url: `${url.origin}/designs/${row.id}`,
      corpo: `<main>
        <figure><img src="${escHtml(imagem)}" alt="${escHtml(`Design ${row.titulo} no ${row.veiculo}`)}" /></figure>
        <p class="tag">${escHtml(row.veiculo)}</p>
        <h1>${escHtml(row.titulo)}</h1>
        ${row.descricao ? `<p class="desc">${escHtml(row.descricao)}</p>` : ''}
        <p class="autor">por ${escHtml(row.autor || 'Equipe Sangria')}</p>
        <div class="acoes">
          <a class="btn" href="/?design=${row.id}#design">Quero esse design</a>
          <a class="link" href="/#design">Ver outros designs</a>
        </div>
      </main>`,
    }),
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'public, max-age=300',
      },
    },
  )
}

/* ---------------- respostas ---------------- */

function publicPedido(row) {
  return {
    id: row.id,
    nome: maskName(row.nome),
    veiculo: row.veiculo,
    horario: row.horario,
    status: row.status,
    criado_em: row.criado_em,
    tem_foto: Boolean(row.imagem_key),
    mecanico: row.mecanico_nome ? primeiroNome(row.mecanico_nome) : null,
  }
}

function privatePedido(row) {
  return {
    id: row.id,
    nome: row.nome,
    contato: row.contato,
    veiculo: row.veiculo,
    horario: row.horario,
    mensagem: row.mensagem || '',
    status: row.status,
    criado_em: row.criado_em,
    imagem: row.imagem_key ? `/api/midia/${row.imagem_key}` : null,
    mecanico_id: row.mecanico_id || null,
    mecanico: row.mecanico_nome || null,
    cliente_discord_id: row.cliente_discord_id || null,
    aceito_em: row.aceito_em || null,
    design_id: row.design_id || null,
    design_titulo: row.design_titulo || null,
  }
}

function design(row) {
  return {
    id: row.id,
    titulo: row.titulo,
    veiculo: row.veiculo,
    descricao: row.descricao || '',
    autor: row.autor || 'Equipe Sangria',
    mecanico_id: row.mecanico_id || null,
    criado_em: row.criado_em,
    imagem: `/api/midia/${row.imagem_key}`,
  }
}

function mecanicoPublico(row) {
  return {
    id: row.id,
    nome: row.nome,
    funcao: row.funcao || 'Mecânico',
    telefone: row.telefone,
    atendimentos: Number(row.atendimentos || 0),
  }
}

const PEDIDO_PAINEL_SQL = `
  SELECT p.id, p.nome, p.contato, p.veiculo, p.horario, p.mensagem, p.imagem_key, p.status,
         p.criado_em, p.mecanico_id, p.aceito_em, p.design_id, p.cliente_discord_id,
         m.nome AS mecanico_nome, d.titulo AS design_titulo
  FROM pedidos p
  LEFT JOIN mecanicos m ON m.id = p.mecanico_id
  LEFT JOIN designs d ON d.id = p.design_id`

const MECANICO_PAINEL_SQL = `
  SELECT m.id, m.nome, m.login, m.telefone, m.funcao, m.perfil, m.ativo, m.disponivel,
    m.discord_id, m.online, m.online_desde,
    (SELECT COUNT(*) FROM pedidos p WHERE p.mecanico_id = m.id) AS aceitos,
    (SELECT COUNT(*) FROM pedidos p WHERE p.mecanico_id = m.id AND p.status = 'concluido') AS concluidos,
    (SELECT COUNT(*) FROM pedidos p WHERE p.mecanico_id = m.id AND p.status = 'em_andamento') AS em_andamento
  FROM mecanicos m`

async function resumoMecanico(env, id) {
  const resumo = await env.DB.prepare(
    `SELECT COUNT(*) AS aceitos,
            COALESCE(SUM(CASE WHEN status = 'concluido' THEN 1 ELSE 0 END), 0) AS concluidos,
            COALESCE(SUM(CASE WHEN status = 'em_andamento' THEN 1 ELSE 0 END), 0) AS em_andamento
     FROM pedidos WHERE mecanico_id = ?`,
  )
    .bind(id)
    .first()

  const recentes = await env.DB.prepare(
    `${PEDIDO_PAINEL_SQL} WHERE p.mecanico_id = ? ORDER BY p.id DESC LIMIT 8`,
  )
    .bind(id)
    .all()

  return {
    aceitos: Number(resumo?.aceitos || 0),
    concluidos: Number(resumo?.concluidos || 0),
    em_andamento: Number(resumo?.em_andamento || 0),
    recentes: (recentes.results || []).map(privatePedido),
  }
}

/* ---------------- rotas ---------------- */

async function handleApi(request, env, url) {
  const metodo = request.method
  const partes = url.pathname.split('/').filter(Boolean) // ['api', ...]

  /* foto pública (galeria e referência do pedido) */
  if (partes[1] === 'midia' && metodo === 'GET') {
    const key = decodeURIComponent(partes.slice(2).join('/'))
    if (!/^(designs|pedidos)\/[a-z0-9-]+\.(jpg|png|webp)$/i.test(key)) return text('Não encontrado', 404)
    const objeto = await env.FILES.get(key)
    if (!objeto) return text('Não encontrado', 404)
    return new Response(objeto.body, {
      headers: {
        'content-type': objeto.httpMetadata?.contentType || 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    })
  }

  await ensureSchema(env)

  /* --- sessão --- */
  if (partes[1] === 'sessao' && metodo === 'GET') {
    const user = await getUser(request, env)
    return json(user ? { autenticado: true, usuario: usuario(user) } : { autenticado: false })
  }

  if (partes[1] === 'login' && metodo === 'POST') {
    const corpo = await request.json().catch(() => ({}))
    const login = String(corpo.login || '').trim().toLowerCase()
    const senha = typeof corpo.senha === 'string' ? corpo.senha : ''

    const row = login
      ? await env.DB.prepare('SELECT * FROM mecanicos WHERE login = ?').bind(login).first()
      : null

    const confere = row ? await verifyPassword(senha, row.senha_hash) : false
    if (!row || !confere) {
      await new Promise((resolve) => setTimeout(resolve, 350))
      return json({ erro: 'Login ou senha incorretos.' }, 401)
    }
    if (!row.ativo) {
      return json({ erro: 'Esse acesso está desativado. Fala com o admin da oficina.' }, 403)
    }

    return json(
      { ok: true, usuario: usuario(row) },
      200,
      { 'set-cookie': await sessionCookie(env, url, SESSION_SECONDS, row.id) },
    )
  }

  if (partes[1] === 'logout' && metodo === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': await sessionCookie(env, url, 0, 0) })
  }

  /* --- público: mecânicos disponíveis --- */
  if (partes[1] === 'mecanicos' && partes.length === 2 && metodo === 'GET') {
    const lista = await env.DB.prepare(
      `SELECT m.id, m.nome, m.funcao, m.telefone,
        (SELECT COUNT(*) FROM pedidos p WHERE p.mecanico_id = m.id AND p.status = 'concluido') AS atendimentos
       FROM mecanicos m
       WHERE m.ativo = 1 AND m.disponivel = 1 AND TRIM(m.telefone) <> ''
       ORDER BY m.nome COLLATE NOCASE`,
    ).all()
    return json({ mecanicos: (lista.results || []).map(mecanicoPublico) })
  }

  /* --- público: pedidos de design --- */
  if (partes[1] === 'pedidos' && partes.length === 2) {
    if (metodo === 'GET') {
      const lista = await env.DB.prepare(
        `${PEDIDO_PAINEL_SQL} ORDER BY p.id DESC LIMIT 15`,
      ).all()
      const fila = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM pedidos WHERE status IN ('novo','em_andamento')",
      ).first()
      return json({
        pedidos: (lista.results || []).map(publicPedido),
        fila: fila?.total || 0,
      })
    }

    if (metodo === 'POST') {
      const form = await request.formData().catch(() => null)
      if (!form) throw new HttpError(400, 'Não foi possível ler o formulário.')

      const nome = campo(form, 'nome', 'Nome', { min: 2, max: 80 })
      const contato = campo(form, 'contato', 'Telefone ou e-mail', { min: 8, max: 80 })
      const veiculo = campo(form, 'veiculo', 'Modelo do veículo', { min: 3, max: 80 })
      const horario = campo(form, 'horario', 'Horário disponível', { min: 4, max: 40 })
      const mensagemRaw = form.get('mensagem')
      const mensagem =
        typeof mensagemRaw === 'string' ? mensagemRaw.trim().slice(0, 600) : ''

      const key = await saveImage(form.get('foto'), env, 'pedidos')
      const clienteDiscord = normalizarDiscord(form.get('cliente_discord'))

      // Referência opcional a um design da galeria (botão "quero esse design").
      const designRaw = Number(form.get('design_id'))
      let designId = null
      if (Number.isInteger(designRaw) && designRaw > 0) {
        const existe = await env.DB.prepare('SELECT id FROM designs WHERE id = ?')
          .bind(designRaw)
          .first()
        if (existe) designId = designRaw
      }

      const criado = new Date().toISOString()
      const inserido = await env.DB.prepare(
        `INSERT INTO pedidos (nome, contato, veiculo, horario, mensagem, imagem_key, status, design_id, cliente_discord_id, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, 'novo', ?, ?, ?)
         RETURNING id`,
      )
        .bind(nome, contato, veiculo, horario, mensagem, key, designId, clienteDiscord, criado)
        .first()
      const pedidoId = inserido?.id

      if (env.DISCORD_WEBHOOK_PEDIDOS && pedidoId) {
        const online = await env.DB.prepare(
          "SELECT discord_id FROM mecanicos WHERE online = 1 AND ativo = 1",
        ).all()
        const mentions = (online.results || [])
          .map((m) => (m.discord_id ? `<@${m.discord_id}>` : ''))
          .filter(Boolean)
          .join(' ')
        const content =
          `🆕 Novo pedido #${pedidoId}\n` +
          `Cliente: ${nome}\nVeículo: ${veiculo}\nHorário: ${horario}\nContato: ${contato}` +
          (mentions ? `\nOnline: ${mentions}` : '')
        fetch(env.DISCORD_WEBHOOK_PEDIDOS, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content }),
        }).catch(() => {})
      }

      return json({ ok: true, id: pedidoId }, 201)
    }

    return json({ erro: 'Método não permitido.' }, 405)
  }

  /* --- público: galeria de designs --- */
  if (partes[1] === 'designs' && partes.length === 2 && metodo === 'GET') {
    const lista = await env.DB.prepare(
      'SELECT id, titulo, veiculo, descricao, autor, mecanico_id, imagem_key, criado_em FROM designs ORDER BY id DESC LIMIT 60',
    ).all()
    return json({ designs: (lista.results || []).map(design) })
  }

  /* --- integração com bot do Discord --- */
  if (partes[1] === 'bot') {
    const token = request.headers.get('x-bot-token') || ''
    if (!env.BOT_API_TOKEN || !tempoIgual(token, env.BOT_API_TOKEN)) {
      return json({ erro: 'Não autorizado.' }, 401)
    }

    if (partes[2] === 'mecanicos-online' && metodo === 'GET') {
      const lista = await env.DB.prepare(
        "SELECT id, nome, funcao, discord_id, online_desde FROM mecanicos WHERE online = 1 AND ativo = 1 ORDER BY nome COLLATE NOCASE",
      ).all()
      return json({ mecanicos: lista.results || [] })
    }

    if (partes[2] === 'pedidos' && partes.length === 3 && metodo === 'GET') {
      const status = url.searchParams.get('status')
      const since = url.searchParams.get('since')
      const binds = []
      let sql = PEDIDO_PAINEL_SQL + ' WHERE 1 = 1'
      if (status) {
        sql += ' AND p.status = ?'
        binds.push(status)
      }
      if (since) {
        sql += ' AND p.criado_em > ?'
        binds.push(since)
      }
      sql += ' ORDER BY p.id DESC LIMIT 100'
      const stmt = env.DB.prepare(sql)
      const lista = binds.length ? await stmt.bind(...binds).all() : await stmt.all()
      return json({ pedidos: (lista.results || []).map(privatePedido) })
    }

    if (partes[2] === 'pedidos' && partes.length === 4 && metodo === 'GET') {
      const id = Number(partes[3])
      if (!Number.isInteger(id)) throw new HttpError(400, 'Pedido inválido.')
      const row = await env.DB.prepare(PEDIDO_PAINEL_SQL + ' WHERE p.id = ?')
        .bind(id)
        .first()
      if (!row) throw new HttpError(404, 'Pedido não encontrado.')
      return json({ pedido: privatePedido(row) })
    }

    return json({ erro: 'Rota não encontrada.' }, 404)
  }

  /* --- área da equipe --- */
  if (partes[1] === 'painel') {
    const user = await requireUser(request, env)
    const admin = user.perfil === 'admin'
    const secao = partes[2]

    if (secao === 'perfil') {
      if (metodo === 'GET') {
        const resumo = await resumoMecanico(env, user.id)
        const dados = await env.DB.prepare(MECANICO_PAINEL_SQL + ' WHERE m.id = ?')
          .bind(user.id)
          .first()
        return json({ usuario: { ...usuario(dados || user), ...resumo } })
      }

      if (metodo === 'PATCH') {
        const corpo = await request.json().catch(() => ({}))
        const sets = []
        const valores = []

        if (typeof corpo.disponivel === 'boolean') {
          sets.push('disponivel = ?')
          valores.push(corpo.disponivel ? 1 : 0)
        }
        if (typeof corpo.telefone === 'string' && corpo.telefone.trim()) {
          const telefone = normalizarTelefone(corpo.telefone)
          if (!telefone) throw new HttpError(400, 'Use o telefone no formato 000-111 (6 dígitos).')
          sets.push('telefone = ?')
          valores.push(telefone)
        }
        if (typeof corpo.funcao === 'string') {
          sets.push('funcao = ?')
          valores.push(corpo.funcao.trim().slice(0, 60) || null)
        }
        if (typeof corpo.discord_id === 'string') {
          const discordId = normalizarDiscord(corpo.discord_id)
          if (corpo.discord_id.trim() && !discordId) {
            throw new HttpError(400, 'Discord ID inválido (use o ID numérico do usuário).')
          }
          sets.push('discord_id = ?')
          valores.push(discordId)
        }
        if (!sets.length) throw new HttpError(400, 'Nada para atualizar.')

        await env.DB.prepare(`UPDATE mecanicos SET ${sets.join(', ')} WHERE id = ?`)
          .bind(...valores, user.id)
          .run()
        return json({ ok: true })
      }
    }

          if (secao === 'ponto') {
        if (metodo !== 'POST') throw new HttpError(405, 'Método não permitido.')
        const corpo = await request.json().catch(() => ({}))
        const aberto = Boolean(corpo.aberto)
        const agora = aberto ? new Date().toISOString() : null
        await env.DB.prepare(
          'UPDATE mecanicos SET online = ?, online_desde = ? WHERE id = ?',
        )
          .bind(aberto ? 1 : 0, agora, user.id)
          .run()
        if (env.DISCORD_WEBHOOK_PONTO) {
          const content = aberto
            ? `🟢 ${user.nome} abriu o ponto`
            : `🔴 ${user.nome} fechou o ponto`
          fetch(env.DISCORD_WEBHOOK_PONTO, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ content }),
          }).catch(() => {})
        }
        return json({ ok: true, online: aberto })
      }

      if (secao === 'mecanicos') {
      if (!admin) throw new HttpError(403, 'Só o admin da oficina cadastra mecânicos.')

      if (partes.length === 3 && metodo === 'GET') {
        const lista = await env.DB.prepare(
          `${MECANICO_PAINEL_SQL} ORDER BY (m.perfil = 'admin') DESC, m.nome COLLATE NOCASE`,
        ).all()
        return json({ mecanicos: (lista.results || []).map(usuario) })
      }

      if (partes.length === 3 && metodo === 'POST') {
        const form = await request.formData().catch(() => null)
        if (!form) throw new HttpError(400, 'Não foi possível ler o formulário.')

        const nome = campo(form, 'nome', 'Nome', { min: 3, max: 80 })
        const telefone = normalizarTelefone(form.get('telefone'))
        if (!telefone) {
          throw new HttpError(400, 'Use o telefone no formato 000-111 (6 dígitos).')
        }
        const funcaoRaw = form.get('funcao')
        const funcao = typeof funcaoRaw === 'string' ? funcaoRaw.trim().slice(0, 60) : ''
        const login = String(form.get('login') || '').trim().toLowerCase()
        const senha = typeof form.get('senha') === 'string' ? form.get('senha') : ''

        if (!/^[a-z0-9._-]{3,24}$/.test(login)) {
          throw new HttpError(
            400,
            'O login precisa ter de 3 a 24 caracteres: letras, números, ponto, hífen ou underline.',
          )
        }
        if (senha.length < 6) {
          throw new HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.')
        }

        const existe = await env.DB.prepare('SELECT id FROM mecanicos WHERE login = ?')
          .bind(login)
          .first()
        if (existe) throw new HttpError(409, 'Já existe um mecânico com esse login.')

        await env.DB.prepare(
          `INSERT INTO mecanicos (nome, login, senha_hash, telefone, funcao, perfil, ativo, disponivel, criado_em)
           VALUES (?, ?, ?, ?, ?, 'mecanico', 1, 1, ?)`,
        )
          .bind(nome, login, await hashPassword(senha), telefone, funcao || null, new Date().toISOString())
          .run()

        return json({ ok: true }, 201)
      }

      if (partes.length === 4) {
        const id = Number(partes[3])
        if (!Number.isInteger(id)) throw new HttpError(400, 'Mecânico inválido.')

        if (metodo === 'PATCH') {
          const corpo = await request.json().catch(() => ({}))
          const sets = []
          const valores = []

          if (typeof corpo.nome === 'string') {
            const nome = corpo.nome.trim().replace(/\s+/g, ' ')
            if (nome.length < 3) throw new HttpError(400, 'O nome precisa ter pelo menos 3 caracteres.')
            if (nome.length > 80) throw new HttpError(400, 'O nome passou de 80 caracteres.')
            sets.push('nome = ?')
            valores.push(nome)
          }
          if (typeof corpo.login === 'string') {
            const login = corpo.login.trim().toLowerCase()
            if (!/^[a-z0-9._-]{3,24}$/.test(login)) {
              throw new HttpError(
                400,
                'O login precisa ter de 3 a 24 caracteres: letras, números, ponto, hífen ou underline.',
              )
            }
            const ocupado = await env.DB.prepare(
              'SELECT id FROM mecanicos WHERE login = ? AND id <> ?',
            )
              .bind(login, id)
              .first()
            if (ocupado) throw new HttpError(409, 'Já existe um mecânico com esse login.')
            sets.push('login = ?')
            valores.push(login)
          }
          if (typeof corpo.telefone === 'string' && corpo.telefone.trim()) {
            const telefone = normalizarTelefone(corpo.telefone)
            if (!telefone) throw new HttpError(400, 'Use o telefone no formato 000-111 (6 dígitos).')
            sets.push('telefone = ?')
            valores.push(telefone)
          }
          if (typeof corpo.funcao === 'string') {
            sets.push('funcao = ?')
            valores.push(corpo.funcao.trim().slice(0, 60) || null)
          }
          if (typeof corpo.discord_id === 'string') {
            const discordId = normalizarDiscord(corpo.discord_id)
            if (corpo.discord_id.trim() && !discordId) {
              throw new HttpError(400, 'Discord ID inválido (use o ID numérico do usuário).')
            }
            sets.push('discord_id = ?')
            valores.push(discordId)
          }
          if (typeof corpo.disponivel === 'boolean') {
            sets.push('disponivel = ?')
            valores.push(corpo.disponivel ? 1 : 0)
          }
          if (typeof corpo.ativo === 'boolean') {
            if (id === user.id && !corpo.ativo) {
              throw new HttpError(400, 'Você não pode desativar o seu próprio acesso.')
            }
            sets.push('ativo = ?')
            valores.push(corpo.ativo ? 1 : 0)
          }
          if (typeof corpo.senha === 'string' && corpo.senha) {
            if (corpo.senha.length < 6) {
              throw new HttpError(400, 'A senha precisa ter pelo menos 6 caracteres.')
            }
            sets.push('senha_hash = ?')
            valores.push(await hashPassword(corpo.senha))
          }
          if (corpo.perfil === 'admin' || corpo.perfil === 'mecanico') {
            const alvo = await env.DB.prepare(
              'SELECT perfil, ativo FROM mecanicos WHERE id = ?',
            )
              .bind(id)
              .first()
            if (!alvo) throw new HttpError(404, 'Mecânico não encontrado.')

            if (alvo.perfil !== corpo.perfil) {
              if (corpo.perfil === 'admin' && !alvo.ativo) {
                throw new HttpError(
                  409,
                  'Ative o acesso desse mecânico antes de promovê-lo a admin.',
                )
              }
              if (corpo.perfil === 'mecanico') {
                if (id === user.id) {
                  throw new HttpError(
                    409,
                    'Você não pode rebaixar o seu próprio acesso. Peça para outro admin fazer isso.',
                  )
                }
                const outrosAdmins = await env.DB.prepare(
                  "SELECT COUNT(*) AS total FROM mecanicos WHERE perfil = 'admin' AND ativo = 1 AND id <> ?",
                )
                  .bind(id)
                  .first()
                if (!outrosAdmins?.total) {
                  throw new HttpError(
                    409,
                    'A oficina precisa de pelo menos um admin ativo. Promova outra pessoa antes de rebaixar esta conta.',
                  )
                }
              }
              sets.push('perfil = ?')
              valores.push(corpo.perfil)
            }
          }

          if (!sets.length) throw new HttpError(400, 'Nada para atualizar.')

          await env.DB.prepare(`UPDATE mecanicos SET ${sets.join(', ')} WHERE id = ?`)
            .bind(...valores, id)
            .run()
          return json({ ok: true })
        }

        if (metodo === 'DELETE') {
          if (id === user.id) throw new HttpError(400, 'Você não pode apagar o seu próprio acesso.')
          const atendimentos = await env.DB.prepare(
            'SELECT COUNT(*) AS total FROM pedidos WHERE mecanico_id = ?',
          )
            .bind(id)
            .first()
          if (atendimentos?.total) {
            throw new HttpError(
              409,
              'Esse mecânico tem atendimentos registrados. Desative o acesso em vez de apagar.',
            )
          }
          await env.DB.prepare('DELETE FROM mecanicos WHERE id = ?').bind(id).run()
          return json({ ok: true })
        }
      }

      return json({ erro: 'Rota não encontrada.' }, 404)
    }

    if (secao === 'pedidos') {
      if (partes.length === 3 && metodo === 'GET') {
        const lista = admin
          ? await env.DB.prepare(`${PEDIDO_PAINEL_SQL} ORDER BY p.id DESC LIMIT 100`).all()
          : await env.DB.prepare(
              `${PEDIDO_PAINEL_SQL} WHERE p.mecanico_id IS NULL OR p.mecanico_id = ? ORDER BY p.id DESC LIMIT 100`,
            )
              .bind(user.id)
              .all()
        return json({ pedidos: (lista.results || []).map(privatePedido) })
      }

      if (partes.length === 5 && partes[4] === 'aceitar' && metodo === 'POST') {
        const id = Number(partes[3])
        if (!Number.isInteger(id)) throw new HttpError(400, 'Pedido inválido.')

        const pedido = await env.DB.prepare('SELECT status FROM pedidos WHERE id = ?')
          .bind(id)
          .first()
        if (!pedido) throw new HttpError(404, 'Pedido não encontrado.')
        if (pedido.status === 'cancelado') {
          throw new HttpError(409, 'Esse pedido foi cancelado.')
        }

        // Só aceita pedido que continua na fila e ainda sem dono (ou já do próprio).
        const resultado = await env.DB.prepare(
          `UPDATE pedidos
              SET mecanico_id = ?, aceito_em = ?, status = 'em_andamento'
            WHERE id = ? AND status IN ('novo', 'em_andamento')
              AND (mecanico_id IS NULL OR mecanico_id = ?)`,
        )
          .bind(user.id, new Date().toISOString(), id, user.id)
          .run()

        if (!resultado.meta?.changes) {
          throw new HttpError(409, 'Esse pedido saiu da fila enquanto você aceitava.')
        }

        const pedidoAceito = await env.DB.prepare(
          'SELECT id, nome, contato, cliente_discord_id FROM pedidos WHERE id = ?',
        )
          .bind(id)
          .first()
        if (env.DISCORD_BOT_TOKEN && pedidoAceito?.cliente_discord_id) {
          const conteudo =
            `✅ Seu pedido #${id} foi aceito!\n` +
            `Mecânico responsável: ${user.nome}\n` +
            `Contato da oficina: ${user.telefone || 'ver site'}`
          await enviarDiscordDM(env, pedidoAceito.cliente_discord_id, conteudo)
        }
        if (env.DISCORD_WEBHOOK_PEDIDOS) {
          fetch(env.DISCORD_WEBHOOK_PEDIDOS, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              content: `✅ Pedido #${id} aceito por ${user.nome}`,
            }),
          }).catch(() => {})
        }
        return json({ ok: true, mecanico: user.nome })
      }

      if (partes.length === 4 && metodo === 'PATCH') {
        const id = Number(partes[3])
        if (!Number.isInteger(id)) throw new HttpError(400, 'Pedido inválido.')
        const corpo = await request.json().catch(() => ({}))
        if (!STATUS_ATUALIZAVEIS.has(corpo.status)) throw new HttpError(400, 'Status inválido.')

        const pedido = await env.DB.prepare(
          'SELECT mecanico_id, imagem_key FROM pedidos WHERE id = ?',
        )
          .bind(id)
          .first()
        if (!pedido) throw new HttpError(404, 'Pedido não encontrado.')

        const dono = pedido.mecanico_id === user.id
        if (!dono && !admin) {
          throw new HttpError(
            403,
            pedido.mecanico_id
              ? 'Esse pedido está com outro mecânico.'
              : 'Aceite o pedido antes de mudar o status.',
          )
        }

        await env.DB.prepare('UPDATE pedidos SET status = ? WHERE id = ?')
          .bind(corpo.status, id)
          .run()
        return json({ ok: true })
      }

      if (partes.length === 4 && metodo === 'DELETE') {
        if (!admin) throw new HttpError(403, 'Só o admin apaga pedidos.')
        const id = Number(partes[3])
        if (!Number.isInteger(id)) throw new HttpError(400, 'Pedido inválido.')
        const row = await env.DB.prepare('SELECT imagem_key FROM pedidos WHERE id = ?')
          .bind(id)
          .first()
        await env.DB.prepare('DELETE FROM pedidos WHERE id = ?').bind(id).run()
        await dropImage(env, row?.imagem_key)
        return json({ ok: true })
      }

      return json({ erro: 'Rota não encontrada.' }, 404)
    }

    if (secao === 'designs') {
      if (partes.length === 3 && metodo === 'GET') {
        const lista = await env.DB.prepare(
          'SELECT id, titulo, veiculo, descricao, autor, mecanico_id, imagem_key, criado_em FROM designs ORDER BY id DESC LIMIT 100',
        ).all()
        return json({ designs: (lista.results || []).map(design) })
      }

      if (partes.length === 3 && metodo === 'POST') {
        const form = await request.formData().catch(() => null)
        if (!form) throw new HttpError(400, 'Não foi possível ler o formulário.')

        const titulo = campo(form, 'titulo', 'Título do design', { min: 3, max: 90 })
        const veiculo = campo(form, 'veiculo', 'Modelo do veículo', { min: 3, max: 80 })
        const descricaoRaw = form.get('descricao')
        const descricao =
          typeof descricaoRaw === 'string' ? descricaoRaw.trim().slice(0, 400) : ''

        const key = await saveImage(form.get('foto'), env, 'designs')
        if (!key) throw new HttpError(400, 'Anexe a foto do design para publicar.')

        const criado = new Date().toISOString()
        await env.DB.prepare(
          `INSERT INTO designs (titulo, veiculo, descricao, autor, mecanico_id, imagem_key, criado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(titulo, veiculo, descricao, user.nome, user.id, key, criado)
          .run()

        return json({ ok: true }, 201)
      }

      if (partes.length === 4 && metodo === 'DELETE') {
        const id = Number(partes[3])
        if (!Number.isInteger(id)) throw new HttpError(400, 'Design inválido.')
        const row = await env.DB.prepare(
          'SELECT imagem_key, mecanico_id FROM designs WHERE id = ?',
        )
          .bind(id)
          .first()
        if (!row) throw new HttpError(404, 'Design não encontrado.')
        if (!admin && row.mecanico_id !== user.id) {
          throw new HttpError(403, 'Você só remove os designs que publicou.')
        }
        await env.DB.prepare('DELETE FROM designs WHERE id = ?').bind(id).run()
        await dropImage(env, row.imagem_key)
        return json({ ok: true })
      }

      return json({ erro: 'Rota não encontrada.' }, 404)
    }

    return json({ erro: 'Rota não encontrada.' }, 404)
  }

  return json({ erro: 'Rota não encontrada.' }, 404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const paginaDesign = url.pathname.match(/^\/designs\/(\d+)\/?$/)

    if (paginaDesign && request.method === 'GET') {
      try {
        return await designPage(env, url, Number(paginaDesign[1]))
      } catch (error) {
        console.error('Erro na página do design:', error)
        return new Response('Deu ruim aqui na oficina. Tenta de novo em instantes.', { status: 500 })
      }
    }

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    try {
      return await handleApi(request, env, url)
    } catch (error) {
      if (error instanceof HttpError) return json({ erro: error.message }, error.status)
      console.error('Erro na API:', error)
      return json({ erro: 'Deu ruim aqui na oficina. Tenta de novo em instantes.' }, 500)
    }
  },
}
