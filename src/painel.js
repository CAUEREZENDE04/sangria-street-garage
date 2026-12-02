import './style.css'
import './painel.css'
import { esc, formatarData, formatarHorario } from './comum.js'

const STATUS = {
  novo: 'Aguardando aceite',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
}

const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || 'mecânico'

const telaLogin = document.querySelector('#painel-login')
const telaPainel = document.querySelector('#painel-app')
const botaoSair = document.querySelector('[data-sair]')
const formLogin = document.querySelector('#form-login')
const erroLogin = document.querySelector('#erro-login')
const listaPedidos = document.querySelector('#painel-pedidos')
const galeria = document.querySelector('#painel-galeria')
const painelAdmin = document.querySelector('#painel-admin')
const listaEquipeAdmin = document.querySelector('#equipe-admin')
const formMecanico = document.querySelector('#form-mecanico')
const erroMecanico = document.querySelector('#erro-mecanico')
const okMecanico = document.querySelector('#ok-mecanico')
const botaoDisponibilidade = document.querySelector('[data-disponibilidade]')
const textoDisponibilidade = document.querySelector('[data-disponibilidade-texto]')
const botaoPonto = document.querySelector('[data-ponto]')
const textoPonto = document.querySelector('[data-ponto-texto]')
const inputDiscordId = document.querySelector('[data-discord-id]')
const botaoSalvarDiscord = document.querySelector('[data-salvar-discord]')
const okDiscord = document.querySelector('[data-discord-ok]')
const recentes = document.querySelector('#perfil-recentes')
const okEquipe = document.querySelector('#ok-equipe-admin')

const TITULO_BASE = document.title
const INTERVALO_ATUALIZACAO = 30000

let eu = null
let timerAtualizacao = null
let sincronizando = false
let assinaturaPedidos = ''

/* ---------------- sessão ---------------- */

function pintarDisponibilidade(disponivel) {
  if (!botaoDisponibilidade) return
  botaoDisponibilidade.classList.toggle('is-on', Boolean(disponivel))
  botaoDisponibilidade.setAttribute('aria-pressed', String(Boolean(disponivel)))
  if (textoDisponibilidade) {
    textoDisponibilidade.textContent = disponivel ? 'Disponível no site' : 'Fora do site'
  }
}

function pintarPonto(online) {
  if (!botaoPonto) return
  botaoPonto.classList.toggle('is-on', Boolean(online))
  botaoPonto.setAttribute('aria-pressed', String(Boolean(online)))
  if (textoPonto) textoPonto.textContent = online ? 'Aberto' : 'Fechado'
}

function entrar(dados) {
  eu = dados
  telaLogin.hidden = true
  telaPainel.hidden = false
  botaoSair.hidden = false

  const topo = document.querySelector('[data-usuario-topo]')
  if (topo) {
    topo.textContent = `${dados.nome} · ${dados.perfil === 'admin' ? 'admin' : 'mecânico'}`
    topo.hidden = false
  }
  document.querySelectorAll('[data-usuario-nome]').forEach((el) => {
    el.textContent = primeiroNome(dados.nome)
  })
  const funcao = document.querySelector('[data-usuario-funcao]')
  if (funcao) {
    funcao.textContent = [
      dados.perfil === 'admin' ? 'Admin da oficina' : 'Mecânico',
      dados.funcao || null,
      dados.login ? `@${dados.login}` : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  painelAdmin.hidden = dados.perfil !== 'admin'
  pintarDisponibilidade(dados.disponivel)
  pintarPonto(dados.online)
  if (inputDiscordId) inputDiscordId.value = dados.discord_id || ''
  carregarPerfil()
  carregarPedidos()
  carregarDesigns()
  if (dados.perfil === 'admin') carregarEquipeAdmin()
  agendarAtualizacao()
}

function sairDaConta() {
  eu = null
  pararAtualizacao()
  assinaturaPedidos = ''
  atualizarTitulo(0)
  telaLogin.hidden = false
  telaPainel.hidden = true
  botaoSair.hidden = true
  const topo = document.querySelector('[data-usuario-topo]')
  if (topo) topo.hidden = true
  painelAdmin.hidden = true
}

async function checarSessao() {
  try {
    const resposta = await fetch('/api/sessao')
    const dados = await resposta.json()
    if (dados.autenticado && dados.usuario) entrar(dados.usuario)
    else sairDaConta()
  } catch {
    sairDaConta()
  }
}

formLogin.addEventListener('submit', async (event) => {
  event.preventDefault()
  erroLogin.hidden = true

  const dados = new FormData(formLogin)
  const botao = formLogin.querySelector('button[type="submit"]')
  botao.disabled = true
  botao.textContent = 'Entrando…'

  try {
    const resposta = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        login: dados.get('login') || '',
        senha: dados.get('senha') || '',
      }),
    })
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível entrar.')
    formLogin.reset()
    entrar(corpo.usuario)
  } catch (error) {
    erroLogin.textContent = error.message
    erroLogin.hidden = false
  } finally {
    botao.disabled = false
    botao.textContent = 'Entrar no painel'
  }
})

botaoSair.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' })
  sairDaConta()
})

/* ---------------- perfil ---------------- */

const linhaRecente = (pedido) => `
  <li class="recente" data-status="${esc(pedido.status)}">
    <div>
      <strong>${esc(pedido.veiculo)}</strong>
      <span>${esc(pedido.nome)} · ${esc(formatarHorario(pedido.horario))}</span>
    </div>
    <span class="pill pill--${esc(pedido.status)}">${esc(STATUS[pedido.status] || pedido.status)}</span>
  </li>
`

async function carregarPerfil() {
  try {
    const resposta = await fetch('/api/painel/perfil')
    if (resposta.status === 401) return sairDaConta()
    if (!resposta.ok) throw new Error('falhou')
    const { usuario } = await resposta.json()

    document.querySelector('[data-stat-aceitos]').textContent = usuario.aceitos
    document.querySelector('[data-stat-andamento]').textContent = usuario.em_andamento
    document.querySelector('[data-stat-concluidos]').textContent = usuario.concluidos
    pintarDisponibilidade(usuario.disponivel)
    pintarPonto(usuario.online)
    if (inputDiscordId) inputDiscordId.value = usuario.discord_id || ''
    if (eu) eu.online = usuario.online
    if (eu) eu.discord_id = usuario.discord_id

    recentes.innerHTML =
      usuario.recentes && usuario.recentes.length
        ? usuario.recentes.map(linhaRecente).join('')
        : '<li class="perfil__vazio">Nenhum atendimento aceito ainda.</li>'
  } catch {
    /* mantém o que já está na tela */
  }
}

botaoDisponibilidade?.addEventListener('click', async () => {
  if (!eu) return
  const alvo = !eu.disponivel
  botaoDisponibilidade.disabled = true
  try {
    const resposta = await fetch('/api/painel/perfil', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ disponivel: alvo }),
    })
    if (!resposta.ok) throw new Error()
    eu.disponivel = alvo
    pintarDisponibilidade(alvo)
    if (eu.perfil === 'admin') carregarEquipeAdmin()
  } catch {
    alert('Não foi possível mudar a sua disponibilidade agora.')
  } finally {
    botaoDisponibilidade.disabled = false
  }
})

botaoPonto?.addEventListener('click', async () => {
  if (!eu) return
  const alvo = !eu.online
  botaoPonto.disabled = true
  try {
    const resposta = await fetch('/api/painel/ponto', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ aberto: alvo }),
    })
    if (!resposta.ok) throw new Error()
    eu.online = alvo
    pintarPonto(alvo)
  } catch {
    alert('Não foi possível mudar o ponto agora.')
  } finally {
    botaoPonto.disabled = false
  }
})

botaoSalvarDiscord?.addEventListener('click', async () => {
  if (!eu || !inputDiscordId) return
  botaoSalvarDiscord.disabled = true
  try {
    const resposta = await fetch('/api/painel/perfil', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ discord_id: inputDiscordId.value }),
    })
    if (!resposta.ok) throw new Error()
    eu.discord_id = inputDiscordId.value.trim() || null
    if (okDiscord) {
      okDiscord.textContent = 'Discord ID salvo.'
      okDiscord.hidden = false
      setTimeout(() => (okDiscord.hidden = true), 3000)
    }
  } catch {
    alert('Não foi possível salvar o Discord ID.')
  } finally {
    botaoSalvarDiscord.disabled = false
  }
})

/* ---------------- pedidos ---------------- */

const opcoesStatus = (atual) =>
  Object.entries(STATUS)
    .filter(([valor]) => valor !== 'novo')
    .map(
      ([valor, rotulo]) =>
        `<option value="${valor}"${valor === atual ? ' selected' : ''}>${rotulo}</option>`,
    )
    .join('')

const cartaoPedido = (pedido) => {
  const admin = eu?.perfil === 'admin'
  const meu = Boolean(eu && pedido.mecanico_id === eu.id)
  const aceito = Boolean(pedido.mecanico_id)
  const podeStatus = (meu || admin) && aceito
  const podeAceitar = !aceito && pedido.status !== 'cancelado'

  return `
  <article class="pedido" data-id="${pedido.id}">
    <div class="pedido__top">
      <div>
        <strong>${esc(pedido.nome)}</strong>
        <span class="pedido__contato">${esc(pedido.contato)}</span>
      </div>
      <span class="pill pill--${esc(pedido.status)}">${esc(STATUS[pedido.status] || pedido.status)}</span>
    </div>

    <p class="pedido__veiculo">${esc(pedido.veiculo)}</p>
    <p class="pedido__linha">Pode vir: <strong>${esc(formatarHorario(pedido.horario))}</strong></p>
    ${
      pedido.status === 'novo'
        ? `<p class="pedido__espera" data-espera data-desde="${esc(pedido.criado_em)}" data-prefixo="Esperando há" data-status="novo"></p>`
        : pedido.status === 'em_andamento' && pedido.aceito_em
          ? `<p class="pedido__espera" data-espera data-desde="${esc(pedido.aceito_em)}" data-prefixo="Aceito há" data-status="em_andamento"></p>`
          : ''
    }
    ${
      pedido.design_titulo
        ? `<p class="pedido__ref">Quer o design <a href="/designs/${pedido.design_id}" target="_blank" rel="noopener">${esc(pedido.design_titulo)}</a></p>`
        : ''
    }
    ${pedido.mensagem ? `<p class="pedido__msg">“${esc(pedido.mensagem)}”</p>` : ''}
    ${pedido.imagem ? `<a class="pedido__foto" href="${esc(pedido.imagem)}" target="_blank" rel="noopener">Ver foto de referência</a>` : ''}

    <p class="pedido__dono">
      ${
        aceito
          ? `Aceito por <strong>${esc(pedido.mecanico)}</strong>${meu ? ' (você)' : ''}${
              pedido.aceito_em ? ` em ${esc(formatarData(pedido.aceito_em))}` : ''
            }`
          : 'Aguardando um mecânico aceitar'
      }
    </p>

    <div class="pedido__acoes">
      ${
        podeStatus
          ? `<label class="pedido__status">
               <span>Status</span>
               <select data-status>${opcoesStatus(pedido.status)}</select>
             </label>`
          : ''
      }
      ${podeAceitar ? '<button class="btn btn--red pedido__aceitar" type="button" data-aceitar>Aceitar pedido</button>' : ''}
      ${admin ? '<button class="pedido__apagar" type="button" data-apagar>Apagar</button>' : ''}
    </div>
    <p class="pedido__quando">Pedido em ${esc(formatarData(pedido.criado_em))}</p>
  </article>
`
}

const formatarDuracao = (minutos) => {
  if (!Number.isFinite(minutos) || minutos < 1) return 'agora'
  if (minutos < 60) return `${minutos} min`
  const horas = Math.floor(minutos / 60)
  if (horas < 24) {
    const resto = minutos % 60
    return resto ? `${horas} h ${resto} min` : `${horas} h`
  }
  const dias = Math.floor(horas / 24)
  return `${dias} dia${dias > 1 ? 's' : ''}`
}

function atualizarEsperas() {
  document.querySelectorAll('[data-espera]').forEach((el) => {
    const inicio = new Date(el.dataset.desde).getTime()
    if (Number.isNaN(inicio)) return
    const minutos = Math.max(0, Math.floor((Date.now() - inicio) / 60000))
    el.textContent = `${el.dataset.prefixo} ${formatarDuracao(minutos)}`
    el.classList.toggle('is-atrasado', el.dataset.status === 'novo' && minutos >= 1440)
  })
}

function atualizarTitulo(quantidade) {
  document.title = quantidade ? `(${quantidade}) ${TITULO_BASE}` : TITULO_BASE
}

async function sincronizarPainel() {
  if (!eu || sincronizando) return
  sincronizando = true
  try {
    const tarefas = [carregarPedidos(), carregarPerfil()]
    if (eu.perfil === 'admin') tarefas.push(carregarEquipeAdmin())
    await Promise.all(tarefas)
  } finally {
    sincronizando = false
  }
}

function agendarAtualizacao() {
  clearTimeout(timerAtualizacao)
  timerAtualizacao = null
  if (!eu || document.visibilityState !== 'visible') return
  timerAtualizacao = setTimeout(async () => {
    await sincronizarPainel()
    agendarAtualizacao()
  }, INTERVALO_ATUALIZACAO)
}

function pararAtualizacao() {
  clearTimeout(timerAtualizacao)
  timerAtualizacao = null
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') {
    pararAtualizacao()
    return
  }
  if (!eu) return
  sincronizarPainel().then(agendarAtualizacao)
})

async function carregarPedidos() {
  if (!listaPedidos) return
  try {
    const resposta = await fetch('/api/painel/pedidos')
    if (resposta.status === 401) return sairDaConta()
    if (!resposta.ok) throw new Error('falhou')
    const { pedidos } = await resposta.json()

    const lista = pedidos || []
    atualizarTitulo(lista.filter((pedido) => pedido.status === 'novo').length)

    // Redesenha só quando algo mudou, para não fechar um select aberto a cada 30 s.
    const assinatura = lista.map((p) => `${p.id}:${p.status}:${p.mecanico_id}`).join('|')
    if (assinatura !== assinaturaPedidos) {
      assinaturaPedidos = assinatura
      listaPedidos.innerHTML = lista.length
        ? lista.map(cartaoPedido).join('')
        : '<p class="orders__vazio">Nenhum pedido ainda. Divulga o site que a fila enche.</p>'
    }
    atualizarEsperas()
  } catch {
    if (!listaPedidos.querySelector('.pedido')) {
      listaPedidos.innerHTML = '<p class="orders__vazio">Não foi possível carregar os pedidos.</p>'
    }
  }
}

listaPedidos.addEventListener('click', async (event) => {
  const aceitar = event.target.closest('[data-aceitar]')
  const apagar = event.target.closest('[data-apagar]')

  if (aceitar) {
    const cartao = aceitar.closest('.pedido')
    aceitar.disabled = true
    aceitar.textContent = 'Aceitando…'
    try {
      const resposta = await fetch(`/api/painel/pedidos/${cartao.dataset.id}/aceitar`, {
        method: 'POST',
      })
      const corpo = await resposta.json().catch(() => ({}))
      if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível aceitar o pedido.')
      await Promise.all([carregarPedidos(), carregarPerfil()])
    } catch (error) {
      alert(error.message)
      aceitar.disabled = false
      aceitar.textContent = 'Aceitar pedido'
      carregarPedidos()
    }
    return
  }

  if (apagar) {
    const cartao = apagar.closest('.pedido')
    if (!window.confirm('Apagar este pedido? Não tem como voltar atrás.')) return

    apagar.disabled = true
    try {
      const resposta = await fetch(`/api/painel/pedidos/${cartao.dataset.id}`, { method: 'DELETE' })
      if (!resposta.ok) throw new Error()
      cartao.remove()
      if (!listaPedidos.querySelector('.pedido')) {
        listaPedidos.innerHTML = '<p class="orders__vazio">Nenhum pedido na fila agora.</p>'
      }
    } catch {
      apagar.disabled = false
      alert('Não foi possível apagar o pedido.')
    }
  }
})

listaPedidos.addEventListener('change', async (event) => {
  const select = event.target.closest('[data-status]')
  if (!select) return
  const cartao = select.closest('.pedido')

  select.disabled = true
  try {
    const resposta = await fetch(`/api/painel/pedidos/${cartao.dataset.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: select.value }),
    })
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível mudar o status.')
    await Promise.all([carregarPedidos(), carregarPerfil()])
    if (eu?.perfil === 'admin') carregarEquipeAdmin()
  } catch (error) {
    alert(error.message)
    await carregarPedidos()
  } finally {
    select.disabled = false
  }
})

document.querySelector('[data-atualizar]')?.addEventListener('click', async (event) => {
  const botao = event.currentTarget
  botao.disabled = true
  try {
    await Promise.all([sincronizarPainel(), carregarDesigns()])
  } finally {
    botao.disabled = false
    agendarAtualizacao()
  }
})

/* ---------------- publicar design ---------------- */

const formDesign = document.querySelector('#form-design-painel')
const erroDesign = document.querySelector('#erro-design-painel')
const okDesign = document.querySelector('#ok-design-painel')

document.querySelectorAll('[data-upload]').forEach((input) => {
  input.addEventListener('change', () => {
    const caixa = input.closest('.upload')
    const arquivo = input.files && input.files[0]
    caixa.querySelector('[data-upload-nome]').textContent = arquivo
      ? arquivo.name
      : 'Anexar foto do design'
    caixa.classList.toggle('tem-arquivo', Boolean(arquivo))
  })
})

formDesign.addEventListener('submit', async (event) => {
  event.preventDefault()
  erroDesign.hidden = true
  okDesign.hidden = true

  if (!formDesign.reportValidity()) return

  const foto = formDesign.querySelector('input[name="foto"]')
  if (!foto.files || !foto.files.length) {
    erroDesign.textContent = 'Anexe a foto do design para publicar.'
    erroDesign.hidden = false
    return
  }

  const botao = formDesign.querySelector('button[type="submit"]')
  botao.disabled = true
  botao.textContent = 'Publicando…'

  try {
    const resposta = await fetch('/api/painel/designs', {
      method: 'POST',
      body: new FormData(formDesign),
    })
    const corpo = await resposta.json().catch(() => ({}))
    if (resposta.status === 401) {
      sairDaConta()
      throw new Error('Sessão expirada. Entra de novo.')
    }
    if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível publicar.')

    formDesign.reset()
    document.querySelectorAll('[data-upload]').forEach((input) => {
      const caixa = input.closest('.upload')
      caixa.classList.remove('tem-arquivo')
      caixa.querySelector('[data-upload-nome]').textContent = 'Anexar foto do design'
    })
    okDesign.textContent = 'Design publicado no carrossel do site.'
    okDesign.hidden = false
    carregarDesigns()
  } catch (error) {
    erroDesign.textContent = error.message
    erroDesign.hidden = false
  } finally {
    botao.disabled = false
    botao.textContent = 'Publicar na galeria'
  }
})

/* ---------------- designs publicados ---------------- */

const cartaoMini = (item) => {
  const podeRemover = eu?.perfil === 'admin' || item.mecanico_id === eu?.id
  return `
  <article class="mini-design" data-id="${item.id}">
    <img src="${esc(item.imagem)}" alt="${esc(item.titulo)} — ${esc(item.veiculo)}" loading="lazy" />
    <div class="mini-design__body">
      <strong>${esc(item.titulo)}</strong>
      <span>${esc(item.veiculo)} · por ${esc(item.autor)}</span>
      ${podeRemover ? '<button type="button" data-remover>Remover</button>' : ''}
    </div>
  </article>
`
}

async function carregarDesigns() {
  if (!galeria) return
  try {
    const resposta = await fetch('/api/painel/designs')
    if (resposta.status === 401) return sairDaConta()
    if (!resposta.ok) throw new Error('falhou')
    const { designs } = await resposta.json()
    galeria.innerHTML =
      designs && designs.length
        ? designs.map(cartaoMini).join('')
        : '<p class="orders__vazio">Nada publicado ainda. O primeiro design abre a galeria.</p>'
  } catch {
    galeria.innerHTML = '<p class="orders__vazio">Não foi possível carregar a galeria.</p>'
  }
}

galeria.addEventListener('click', async (event) => {
  const botao = event.target.closest('[data-remover]')
  if (!botao) return
  const cartao = botao.closest('.mini-design')
  if (!window.confirm('Tirar este design da galeria pública?')) return

  botao.disabled = true
  try {
    const resposta = await fetch(`/api/painel/designs/${cartao.dataset.id}`, { method: 'DELETE' })
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok) throw new Error(corpo.erro || 'falhou')
    cartao.remove()
    if (!galeria.querySelector('.mini-design')) {
      galeria.innerHTML = '<p class="orders__vazio">Nada publicado ainda.</p>'
    }
  } catch (error) {
    botao.disabled = false
    alert(error.message === 'falhou' ? 'Não foi possível remover o design.' : error.message)
  }
})

/* ---------------- admin: mecânicos ---------------- */

const linhaMecanico = (mecanico) => {
  const euMesmo = mecanico.id === eu?.id
  const nome = esc(mecanico.nome)

  return `
  <article class="mecanico-admin" data-id="${mecanico.id}">
    <div class="mecanico-admin__top">
      <div class="mecanico-admin__id">
        <strong>${nome}${euMesmo ? ' <span class="mecanico-admin__eu">você</span>' : ''}</strong>
        <span>@${esc(mecanico.login)} · ${esc(mecanico.funcao || 'Mecânico')}</span>
        <span>${esc(mecanico.telefone)}</span>
      </div>
      <div class="mecanico-admin__tags">
        ${mecanico.perfil === 'admin' ? '<span class="mecanico-admin__tag">Admin</span>' : ''}
        ${mecanico.ativo ? '' : '<span class="mecanico-admin__tag mecanico-admin__tag--off">Desativado</span>'}
      </div>
    </div>

    <p class="mecanico-admin__stats">
      ${mecanico.aceitos} aceitos · ${mecanico.em_andamento} em andamento · ${mecanico.concluidos} finalizados
    </p>

    <div class="mecanico-admin__acoes">
      <button class="mecanico-admin__btn" type="button" data-editar>Editar cadastro</button>
      <button class="mecanico-admin__btn" type="button" data-senha>Redefinir senha</button>
      <button class="mecanico-admin__btn${mecanico.disponivel ? ' is-on' : ''}" type="button" data-disponivel>
        ${mecanico.disponivel ? 'Disponível no site' : 'Fora do site'}
      </button>
      ${
        mecanico.perfil === 'admin'
          ? euMesmo
            ? ''
            : '<button class="mecanico-admin__btn" type="button" data-rebaixar>Rebaixar para mecânico</button>'
          : '<button class="mecanico-admin__btn mecanico-admin__btn--admin" type="button" data-promover>Promover a admin</button>'
      }
      ${
        mecanico.perfil === 'admin'
          ? ''
          : `<button class="mecanico-admin__btn" type="button" data-ativo>${
              mecanico.ativo ? 'Desativar acesso' : 'Ativar acesso'
            }</button>`
      }
      ${
        mecanico.perfil === 'admin' || euMesmo
          ? ''
          : '<button class="mecanico-admin__btn mecanico-admin__btn--danger" type="button" data-remover>Remover</button>'
      }
    </div>

    <form class="mecanico-edit" data-form-editar hidden novalidate>
      <div class="mecanico-edit__grid">
        <label class="field">
          <span>Nome</span>
          <input type="text" name="nome" maxlength="80" required value="${esc(mecanico.nome)}" />
        </label>
        <label class="field">
          <span>Login de acesso</span>
          <input
            type="text"
            name="login"
            maxlength="24"
            required
            autocapitalize="none"
            value="${esc(mecanico.login)}"
          />
        </label>
        <label class="field">
          <span>Telefone</span>
          <input
            type="tel"
            name="telefone"
            maxlength="7"
            inputmode="numeric"
            required
            value="${esc(mecanico.telefone)}"
            placeholder="000-111"
          />
        </label>
        <label class="field">
          <span>Discord ID <em>(opcional)</em></span>
          <input
            type="text"
            name="discord_id"
            maxlength="20"
            placeholder="ID numérico do usuário"
            value="${esc(mecanico.discord_id || '')}"
          />
        </label>
        <label class="field">
          <span>Função</span>
          <input type="text" name="funcao" maxlength="60" value="${esc(mecanico.funcao || '')}" placeholder="Ex.: Motor e preparação" />
        </label>
      </div>
      <p class="form__erro" data-erro role="alert" hidden></p>
      <div class="mecanico-edit__foot">
        <button class="mecanico-admin__btn mecanico-admin__btn--red" type="submit">Salvar dados</button>
        <button class="mecanico-admin__btn" type="button" data-cancelar>Cancelar</button>
      </div>
    </form>

    <form class="mecanico-edit" data-form-senha hidden novalidate>
      <label class="field">
        <span>Nova senha de @${esc(mecanico.login)}</span>
        <input
          type="password"
          name="senha"
          minlength="6"
          autocomplete="new-password"
          required
          placeholder="mín. 6 caracteres"
        />
      </label>
      <p class="mecanico-edit__hint">
        Use isso quando ${esc(primeiroNome(mecanico.nome))} esquecer a senha. A senha antiga para de
        funcionar na hora — combine a nova com ele.
      </p>
      <p class="form__erro" data-erro role="alert" hidden></p>
      <div class="mecanico-edit__foot">
        <button class="mecanico-admin__btn mecanico-admin__btn--red" type="submit">Salvar nova senha</button>
        <button class="mecanico-admin__btn" type="button" data-cancelar>Cancelar</button>
      </div>
    </form>
  </article>
`
}

async function carregarEquipeAdmin() {
  if (!listaEquipeAdmin || eu?.perfil !== 'admin') return
  try {
    const resposta = await fetch('/api/painel/mecanicos')
    if (resposta.status === 401) return sairDaConta()
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok) throw new Error(corpo.erro || 'falhou')
    listaEquipeAdmin.innerHTML = corpo.mecanicos.length
      ? corpo.mecanicos.map(linhaMecanico).join('')
      : '<p class="orders__vazio">Nenhum mecânico cadastrado.</p>'
  } catch {
    listaEquipeAdmin.innerHTML = '<p class="orders__vazio">Não foi possível carregar a equipe.</p>'
  }
}

async function atualizarMecanico(id, dados) {
  const resposta = await fetch(`/api/painel/mecanicos/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(dados),
  })
  const corpo = await resposta.json().catch(() => ({}))
  if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível atualizar o mecânico.')
  await carregarEquipeAdmin()
  if (Number(id) === eu?.id) carregarPerfil()
}

listaEquipeAdmin.addEventListener('click', async (event) => {
  const cartao = event.target.closest('.mecanico-admin')
  if (!cartao) return
  const id = cartao.dataset.id

  const editar = event.target.closest('[data-editar]')
  const trocarSenha = event.target.closest('[data-senha]')
  const cancelar = event.target.closest('[data-cancelar]')

  if (editar || trocarSenha) {
    const alvo = cartao.querySelector(editar ? '[data-form-editar]' : '[data-form-senha]')
    const outro = cartao.querySelector(editar ? '[data-form-senha]' : '[data-form-editar]')
    outro.hidden = true
    alvo.hidden = !alvo.hidden
    if (!alvo.hidden) alvo.querySelector('input')?.focus()
    return
  }

  if (cancelar) {
    cancelar.closest('form').hidden = true
    return
  }

  const disponivel = cartao.querySelector('[data-disponivel]')
  const ativo = cartao.querySelector('[data-ativo]')
  const remover = cartao.querySelector('[data-remover]')
  const promover = cartao.querySelector('[data-promover]')
  const rebaixar = cartao.querySelector('[data-rebaixar]')
  const nomeDoCartao = cartao.querySelector('.mecanico-admin__id strong')?.textContent.trim()

  try {
    if (promover && event.target.closest('[data-promover]')) {
      if (
        !window.confirm(
          `Promover ${nomeDoCartao} a admin? A conta passa a ver todos os pedidos e a gerenciar a equipe.`,
        )
      ) {
        return
      }
      promover.disabled = true
      await atualizarMecanico(id, { perfil: 'admin' })
      if (okEquipe) {
        okEquipe.textContent = `${nomeDoCartao} agora é admin.`
        okEquipe.hidden = false
      }
      return
    }
    if (rebaixar && event.target.closest('[data-rebaixar]')) {
      if (
        !window.confirm(
          `Rebaixar ${nomeDoCartao} para mecânico? A conta volta a ver só os pedidos dela e deixa de gerenciar a equipe.`,
        )
      ) {
        return
      }
      rebaixar.disabled = true
      await atualizarMecanico(id, { perfil: 'mecanico' })
      if (okEquipe) {
        okEquipe.textContent = `${nomeDoCartao} agora é mecânico.`
        okEquipe.hidden = false
      }
      return
    }
    if (event.target.closest('[data-disponivel]')) {
      disponivel.disabled = true
      await atualizarMecanico(id, { disponivel: !disponivel.classList.contains('is-on') })
      return
    }
    if (event.target.closest('[data-ativo]')) {
      ativo.disabled = true
      await atualizarMecanico(id, { ativo: ativo.textContent.trim() === 'Ativar acesso' })
      return
    }
    if (event.target.closest('[data-remover]')) {
      if (!window.confirm('Remover esse mecânico do cadastro?')) return
      remover.disabled = true
      const resposta = await fetch(`/api/painel/mecanicos/${id}`, { method: 'DELETE' })
      const corpo = await resposta.json().catch(() => ({}))
      if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível remover.')
      await carregarEquipeAdmin()
    }
  } catch (error) {
    alert(error.message)
    await carregarEquipeAdmin()
  }
})

listaEquipeAdmin.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form-editar], form[data-form-senha]')
  if (!form) return
  event.preventDefault()

  const cartao = form.closest('.mecanico-admin')
  const erro = form.querySelector('[data-erro]')
  const dados = new FormData(form)
  erro.hidden = true

  const trocandoSenha = form.hasAttribute('data-form-senha')
  let patch

  if (trocandoSenha) {
    const senha = String(dados.get('senha') || '')
    if (senha.length < 6) {
      erro.textContent = 'A nova senha precisa ter pelo menos 6 caracteres.'
      erro.hidden = false
      return
    }
    patch = { senha }
  } else {
    const nome = String(dados.get('nome') || '').trim().replace(/\s+/g, ' ')
    if (nome.length < 3) {
      erro.textContent = 'O nome precisa ter pelo menos 3 caracteres.'
      erro.hidden = false
      return
    }
    const login = String(dados.get('login') || '').trim().toLowerCase()
    if (!/^[a-z0-9._-]{3,24}$/.test(login)) {
      erro.textContent =
        'O login precisa ter de 3 a 24 caracteres: letras, números, ponto, hífen ou underline.'
      erro.hidden = false
      return
    }
    const digitos = String(dados.get('telefone') || '').replace(/\D+/g, '')
    if (digitos.length !== 6) {
      erro.textContent = 'Use o telefone no formato 000-111 (6 dígitos).'
      erro.hidden = false
      return
    }
    const telefone = `${digitos.slice(0, 3)}-${digitos.slice(3)}`
    patch = {
      nome,
      login,
      telefone,
      funcao: String(dados.get('funcao') || '').trim(),
      discord_id: String(dados.get('discord_id') || '').trim(),
    }
  }

  const botao = form.querySelector('button[type="submit"]')
  const rotulo = botao.textContent
  botao.disabled = true
  botao.textContent = 'Salvando…'

  try {
    await atualizarMecanico(cartao.dataset.id, patch)
    if (okEquipe) {
      okEquipe.textContent = trocandoSenha
        ? 'Senha redefinida. Passa a nova senha pro mecânico.'
        : 'Dados do cadastro atualizados.'
      okEquipe.hidden = false
    }
  } catch (error) {
    erro.textContent = error.message
    erro.hidden = false
    botao.disabled = false
    botao.textContent = rotulo
  }
})

formMecanico.addEventListener('submit', async (event) => {
  event.preventDefault()
  erroMecanico.hidden = true
  okMecanico.hidden = true

  if (!formMecanico.reportValidity()) return

  const botao = formMecanico.querySelector('button[type="submit"]')
  botao.disabled = true
  botao.textContent = 'Cadastrando…'

  try {
    const resposta = await fetch('/api/painel/mecanicos', {
      method: 'POST',
      body: new FormData(formMecanico),
    })
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível cadastrar.')

    const nome = formMecanico.querySelector('input[name="nome"]').value
    formMecanico.reset()
    okMecanico.textContent = `${nome.split(' ')[0]} cadastrado. Passa o login e a senha pra ele.`
    okMecanico.hidden = false
    await carregarEquipeAdmin()
  } catch (error) {
    erroMecanico.textContent = error.message
    erroMecanico.hidden = false
  } finally {
    botao.disabled = false
    botao.textContent = 'Cadastrar mecânico'
  }
})

checarSessao()
