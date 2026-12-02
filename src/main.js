import './style.css'
import { esc, formatarData, formatarHorario } from './comum.js'

const header = document.querySelector('.site-header')
const navToggle = document.querySelector('.nav-toggle')
const nav = document.querySelector('#nav')

/* Header ganha fundo sólido ao rolar a página */
const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 24)
onScroll()
window.addEventListener('scroll', onScroll, { passive: true })

/* Menu mobile */
const setMenu = (open) => {
  header.classList.toggle('nav-open', open)
  navToggle.setAttribute('aria-expanded', String(open))
  navToggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu')
  document.body.classList.toggle('menu-aberto', open)
}

navToggle.addEventListener('click', () => setMenu(!header.classList.contains('nav-open')))
nav.querySelectorAll('a, button').forEach((item) =>
  item.addEventListener('click', () => setMenu(false)),
)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setMenu(false)
})
window.addEventListener('resize', () => {
  if (window.innerWidth > 900) setMenu(false)
})

/* Animação suave de entrada das seções */
const reveals = document.querySelectorAll('.reveal')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

if (reducedMotion || !('IntersectionObserver' in window)) {
  reveals.forEach((element) => element.classList.add('is-visible'))
} else {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible')
          observer.unobserve(entry.target)
        }
      })
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
  )
  reveals.forEach((element) => observer.observe(element))
}

/* Ano atual no rodapé */
document.querySelector('#ano').textContent = new Date().getFullYear()

/* ---------------- utilidades ---------------- */

const STATUS = {
  novo: 'Novo',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
}

/* ---------------- pop-ups ---------------- */

const modalDesign = document.querySelector('#modal-design')
const modalPedidos = document.querySelector('#modal-pedidos')

const abrir = (dialog) => {
  if (!dialog || dialog.open) return
  if (typeof dialog.showModal === 'function') dialog.showModal()
  else dialog.setAttribute('open', '')
  document.body.classList.add('modal-aberto')
}

const fechar = (dialog) => {
  if (!dialog) return
  if (typeof dialog.close === 'function') dialog.close()
  else dialog.removeAttribute('open')
  if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-aberto')
}

/* ---------------- design de referência no pedido ---------------- */

const designsPorId = new Map()
const campoDesign = document.querySelector('#form-design input[name="design_id"]')
const campoMensagem = document.querySelector('#form-design textarea[name="mensagem"]')
const refDesign = document.querySelector('[data-ref-design]')
const refImagem = document.querySelector('[data-ref-imagem]')
const refTitulo = document.querySelector('[data-ref-titulo]')
const refVeiculo = document.querySelector('[data-ref-veiculo]')
let mensagemDoDesign = ''

function usarDesign(design) {
  if (!campoDesign) return
  campoDesign.value = String(design.id)
  mensagemDoDesign = `Quero esse design: ${design.titulo} (${design.veiculo}).`
  if (campoMensagem && !campoMensagem.value.trim()) campoMensagem.value = mensagemDoDesign
  if (!refDesign) return
  refDesign.hidden = false
  refImagem.src = design.imagem
  refImagem.alt = `Design ${design.titulo} no ${design.veiculo}`
  refTitulo.textContent = design.titulo
  refVeiculo.textContent = design.veiculo
}

function limparDesign() {
  if (campoDesign) campoDesign.value = ''
  if (campoMensagem && campoMensagem.value.trim() === mensagemDoDesign.trim()) {
    campoMensagem.value = ''
  }
  mensagemDoDesign = ''
  if (refDesign) refDesign.hidden = true
}

document.addEventListener('click', (event) => {
  const alvo = event.target.closest(
    '[data-abrir-design], [data-abrir-pedidos], [data-fechar], [data-quero-design], [data-ref-remover]',
  )
  if (!alvo) return

  if (alvo.hasAttribute('data-quero-design')) {
    const design = designsPorId.get(Number(alvo.dataset.queroDesign))
    if (design) usarDesign(design)
    fechar(modalPedidos)
    abrir(modalDesign)
    return
  }
  if (alvo.hasAttribute('data-ref-remover')) {
    limparDesign()
    return
  }
  if (alvo.hasAttribute('data-abrir-design')) {
    limparDesign()
    fechar(modalPedidos)
    abrir(modalDesign)
    return
  }
  if (alvo.hasAttribute('data-abrir-pedidos')) {
    carregarPedidos()
    abrir(modalPedidos)
    return
  }
  fechar(alvo.closest('dialog'))
})

;[modalDesign, modalPedidos].forEach((dialog) => {
  if (!dialog) return
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) fechar(dialog)
  })
  dialog.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-aberto')
  })
})

/* ---------------- envio do pedido ---------------- */

const formDesign = document.querySelector('#form-design')
const erroDesign = document.querySelector('#erro-design')
const sucessoDesign = document.querySelector('[data-sucesso]')

document.querySelectorAll('[data-upload]').forEach((input) => {
  input.addEventListener('change', () => {
    const caixa = input.closest('.upload')
    const rotulo = caixa.querySelector('[data-upload-nome]')
    const arquivo = input.files && input.files[0]
    rotulo.textContent = arquivo ? arquivo.name : 'Já tem a referência? Anexe a foto'
    caixa.classList.toggle('tem-arquivo', Boolean(arquivo))
  })
})

if (formDesign) {
  formDesign.addEventListener('submit', async (event) => {
    event.preventDefault()
    erroDesign.hidden = true

    if (!formDesign.reportValidity()) return

    const botao = formDesign.querySelector('button[type="submit"]')
    const rotuloOriginal = botao.textContent
    botao.disabled = true
    botao.textContent = 'Enviando…'

    try {
      const resposta = await fetch('/api/pedidos', {
        method: 'POST',
        body: new FormData(formDesign),
      })
      const corpo = await resposta.json().catch(() => ({}))
      if (!resposta.ok) throw new Error(corpo.erro || 'Não foi possível enviar o pedido.')

      formDesign.reset()
      limparDesign()
      formDesign.hidden = true
      sucessoDesign.hidden = false
      carregarPedidos()
    } catch (error) {
      erroDesign.textContent = error.message
      erroDesign.hidden = false
    } finally {
      botao.disabled = false
      botao.textContent = rotuloOriginal
    }
  })
}

const resetarUpload = () => {
  document.querySelectorAll('[data-upload]').forEach((input) => {
    const caixa = input.closest('.upload')
    caixa.classList.remove('tem-arquivo')
    caixa.querySelector('[data-upload-nome]').textContent = 'Já tem a referência? Anexe a foto'
  })
}

/* Quando o pop-up reabre depois de um envio, volta para o formulário */
modalDesign?.addEventListener('close', () => {
  if (!sucessoDesign.hidden) {
    sucessoDesign.hidden = true
    formDesign.hidden = false
    resetarUpload()
  }
})

/* ---------------- galeria de designs (carrossel) ---------------- */

const galeria = document.querySelector('#galeria-designs')
const carrossel = document.querySelector('[data-carrossel]')
const contadorCarrossel = document.querySelector('[data-carrossel-count]')
const botaoAnterior = document.querySelector('[data-carrossel-prev]')
const botaoProximo = document.querySelector('[data-carrossel-next]')
let autoCarrossel = null

const passoCarrossel = () => {
  const card = galeria?.querySelector('.design-card')
  if (!card) return galeria?.clientWidth || 0
  const gap = parseFloat(getComputedStyle(galeria).columnGap || '0') || 0
  return card.offsetWidth + gap
}

const maxCarrossel = () => Math.max(0, (galeria?.scrollWidth || 0) - (galeria?.clientWidth || 0))

function atualizarCarrossel() {
  if (!galeria) return
  const total = galeria.querySelectorAll('.design-card').length
  if (!total) return
  const indice = Math.min(total - 1, Math.round(galeria.scrollLeft / passoCarrossel()))
  if (contadorCarrossel) {
    contadorCarrossel.textContent = `${String(indice + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`
  }
  // O carrossel dá a volta nos dois sentidos, então as setas só somem com um card.
  if (botaoAnterior) botaoAnterior.disabled = total <= 1
  if (botaoProximo) botaoProximo.disabled = total <= 1
}

function moverCarrossel(direcao, suave = true) {
  if (!galeria) return
  const comportamento = suave && !reducedMotion ? 'smooth' : 'auto'
  const max = maxCarrossel()
  if (direcao > 0 && galeria.scrollLeft >= max - 4) {
    galeria.scrollTo({ left: 0, behavior: comportamento })
    return
  }
  if (direcao < 0 && galeria.scrollLeft <= 4) {
    galeria.scrollTo({ left: max, behavior: comportamento })
    return
  }
  galeria.scrollBy({ left: direcao * passoCarrossel(), behavior: comportamento })
}

function pararAuto() {
  clearInterval(autoCarrossel)
  autoCarrossel = null
}

function ligarAuto() {
  pararAuto()
  if (reducedMotion || !galeria) return
  if (galeria.querySelectorAll('.design-card').length < 2) return
  autoCarrossel = setInterval(() => {
    if (document.hidden) return
    moverCarrossel(1)
  }, 4500)
}

botaoAnterior?.addEventListener('click', () => moverCarrossel(-1))
botaoProximo?.addEventListener('click', () => moverCarrossel(1))
galeria?.addEventListener('scroll', atualizarCarrossel, { passive: true })
carrossel?.addEventListener('pointerenter', pararAuto)
carrossel?.addEventListener('pointerleave', ligarAuto)
carrossel?.addEventListener('focusin', pararAuto)
carrossel?.addEventListener('focusout', ligarAuto)

const cardDesign = (item) => `
  <article class="design-card">
    <div class="design-card__frame">
      <img src="${esc(item.imagem)}" alt="Design ${esc(item.titulo)} aplicado no ${esc(item.veiculo)}" loading="lazy" />
      <span class="design-card__stamp">Sangria</span>
    </div>
    <div class="design-card__body">
      <span class="design-card__tag">${esc(item.veiculo)}</span>
      <h3>${esc(item.titulo)}</h3>
      ${item.descricao ? `<p>${esc(item.descricao)}</p>` : ''}
      <footer>
        <span>por ${esc(item.autor)}</span>
        <time datetime="${esc(item.criado_em)}">${esc(formatarData(item.criado_em))}</time>
      </footer>
      <div class="design-card__cta">
        <button class="btn btn--red design-card__btn" type="button" data-quero-design="${item.id}">
          Quero esse design
        </button>
        <a class="design-card__link" href="/designs/${item.id}">Ver página</a>
      </div>
    </div>
  </article>
`

async function carregarDesigns() {
  if (!galeria) return
  try {
    const resposta = await fetch('/api/designs')
    if (!resposta.ok) throw new Error('falhou')
    const { designs } = await resposta.json()

    if (!designs || designs.length === 0) {
      if (carrossel) carrossel.classList.add('carrossel--vazio')
      galeria.innerHTML = `
        <div class="designs__vazio">
          <p class="designs__vazio-titulo">Nenhum design publicado ainda.</p>
          <p>Assim que o primeiro carro sair da estética, a foto aparece aqui.</p>
          <button class="btn btn--red" type="button" data-abrir-design>Pedir meu design</button>
        </div>
      `
      return
    }

    designsPorId.clear()
    designs.forEach((design) => designsPorId.set(design.id, design))

    if (carrossel) carrossel.classList.remove('carrossel--vazio')
    galeria.innerHTML = designs.map(cardDesign).join('')
    atualizarCarrossel()
    ligarAuto()

    // Link compartilhado do design abre o pedido já com a referência.
    const designDaUrl = Number(new URLSearchParams(window.location.search).get('design'))
    if (designDaUrl && designsPorId.has(designDaUrl)) {
      usarDesign(designsPorId.get(designDaUrl))
      abrir(modalDesign)
    }
  } catch {
    galeria.innerHTML =
      '<p class="designs__aviso">A galeria não carregou agora. Recarrega a página em instantes.</p>'
  }
}

/* ---------------- lista de pedidos ---------------- */

const listaPedidos = document.querySelector('#lista-pedidos')
const resumoPedidos = document.querySelector('#pedidos-resumo')
const badgePedidos = document.querySelector('[data-pedidos-badge]')

const linhaPedido = (pedido) => `
  <li class="order">
    <div class="order__top">
      <strong>${esc(pedido.veiculo)}</strong>
      <span class="pill pill--${esc(pedido.status)}">${esc(STATUS[pedido.status] || pedido.status)}</span>
    </div>
    <p class="order__meta">${esc(pedido.nome)} · quer vir ${esc(formatarHorario(pedido.horario))}</p>
    ${pedido.mecanico ? `<p class="order__mecanico">Aceito por ${esc(pedido.mecanico)}</p>` : ''}
    <p class="order__when">
      Pedido feito em ${esc(formatarData(pedido.criado_em))}${pedido.tem_foto ? ' · com foto de referência' : ''}
    </p>
  </li>
`

async function carregarPedidos() {
  if (!listaPedidos) return
  try {
    const resposta = await fetch('/api/pedidos')
    if (!resposta.ok) throw new Error('falhou')
    const { pedidos, fila } = await resposta.json()

    listaPedidos.innerHTML =
      pedidos && pedidos.length
        ? `<ul class="orders__list">${pedidos.map(linhaPedido).join('')}</ul>`
        : '<p class="orders__vazio">Nenhum pedido ainda. Seja o primeiro a mandar o seu.</p>'

    if (resumoPedidos) {
      resumoPedidos.textContent = fila
        ? `${fila} ${fila === 1 ? 'pedido na fila' : 'pedidos na fila'}`
        : 'Fila zerada agora'
    }
    if (badgePedidos) {
      badgePedidos.textContent = String(fila || 0)
      badgePedidos.hidden = !fila
    }
  } catch {
    listaPedidos.innerHTML =
      '<p class="orders__vazio">Não foi possível carregar os pedidos agora. Tenta de novo em instantes.</p>'
  }
}

/* ---------------- mecânicos de plantão ---------------- */

const listaEquipe = document.querySelector('#equipe-mecanicos')

const iniciais = (nome) =>
  String(nome || '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((parte) => parte[0] || '')
    .join('')
    .toUpperCase()

const telHref = (telefone) => {
  const digitos = String(telefone || '').replace(/\D+/g, '')
  if (!digitos) return ''
  return `tel:+${digitos.length <= 11 ? `55${digitos}` : digitos}`
}

const cardMecanico = (mecanico) => `
  <article class="mecanico-card">
    <div class="mecanico-card__top">
      <span class="mecanico-card__avatar" aria-hidden="true">${esc(iniciais(mecanico.nome))}</span>
      <div class="mecanico-card__id">
        <h3>${esc(mecanico.nome)}</h3>
        <p>${esc(mecanico.funcao)}</p>
      </div>
      <span class="mecanico-card__status"><span class="dot"></span>Disponível</span>
    </div>
    <p class="mecanico-card__hist">
      <strong>${esc(mecanico.atendimentos)}</strong>
      ${mecanico.atendimentos === 1 ? 'atendimento concluído' : 'atendimentos concluídos'}
    </p>
    <a class="mecanico-card__tel" href="${esc(telHref(mecanico.telefone))}">
      <svg aria-hidden="true"><use href="#telefone" /></svg>
      ${esc(mecanico.telefone)}
    </a>
  </article>
`

async function carregarEquipe() {
  if (!listaEquipe) return
  try {
    const resposta = await fetch('/api/mecanicos')
    if (!resposta.ok) throw new Error('falhou')
    const { mecanicos } = await resposta.json()

    listaEquipe.innerHTML =
      mecanicos && mecanicos.length
        ? mecanicos.map(cardMecanico).join('')
        : `<div class="equipe__vazio">
            <p class="equipe__vazio-titulo">Nenhum mecânico de plantão agora.</p>
            <p>Manda o pedido de design pelo site que a equipe chama assim que abrir um box.</p>
            <button class="btn btn--red" type="button" data-abrir-design>Pedir meu design</button>
          </div>`
  } catch {
    listaEquipe.innerHTML =
      '<p class="equipe__aviso">A lista da equipe não carregou agora. Recarrega a página em instantes.</p>'
  }
}

carregarDesigns()
carregarPedidos()
carregarEquipe()
