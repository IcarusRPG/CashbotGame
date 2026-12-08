// Boot, telas e roteamento do "Cadê o CashBot?".
// Parâmetros de teste: ?fase=1..6 (vai direto, ignora o cadeado)  ?seed=abc  ?ver=1  ?debug=1  ?editor=1
import { Camera } from "./camera.js";
import { Cena, indexarManifest, assetsDaFase } from "./cena.js";
import { Partida } from "./jogo.js";
import { novaSemente } from "./rng.js";
import { aplicarIcone, icones } from "./icones.js";
import * as progresso from "./progresso.js";
import { Audio } from "./audio.js";

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const reduzirMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const TELAS = ["tela-abertura", "tela-fases", "tela-briefing", "tela-pausa", "tela-resultado", "tela-final", "tela-como"];

const app = {
  manifest: null,
  fases: [],
  cta: null,
  idx: null,
  imagens: new Map(),
  cenas: new Map(),        // id -> JSON da cena
  cam: null,
  cena: null,
  partida: null,
  fase: null,
  semente: null,
  ultimoResultado: null,
  versaoAssets: "",        // "?v=…" do manifest: força baixar de novo quando os assets mudam
};
window.jogo = app;   // depuração no console
const som = new Audio();
app.som = som;

// ------------------------------------------------------------------ util

async function carregarJson(caminho) {
  const r = await fetch(caminho, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${caminho}: HTTP ${r.status}`);
  return r.json();
}

/** Carrega o que faltar, com progresso real (contagem de arquivos). */
async function carregarImagens(caminhos, aoProgresso) {
  const faltam = caminhos.filter((c) => !app.imagens.has(c));
  let prontos = 0;
  aoProgresso?.(0, faltam.length);
  await Promise.all(faltam.map((src) => new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    // sem img.decode(): em aba de fundo ela pode nunca resolver e o jogo trava no carregamento
    img.onload = () => { app.imagens.set(src, img); aoProgresso?.(++prontos, faltam.length); resolve(); };
    img.onerror = () => { console.warn(`não carregou ${src}`); aoProgresso?.(++prontos, faltam.length); resolve(); };
    img.src = src + app.versaoAssets;
  })));
}

function mostrarCarregando(texto = "Carregando…") {
  $("barra").style.width = "0%";
  $("carregando-texto").textContent = texto;
  $("carregando").classList.remove("some");
}
function progressoCarregando(feitos, total) {
  $("barra").style.width = `${total ? (feitos / total) * 100 : 100}%`;
  $("carregando-texto").textContent = total ? `Carregando… ${feitos}/${total}` : "Quase lá…";
}
const esconderCarregando = () => $("carregando").classList.add("some");

/** Mostra só a tela pedida (as outras somem). Modais podem ficar sobre o jogo. */
function mostrarTela(id) {
  for (const t of TELAS) $(t).hidden = t !== id;
}

const formatarTempo = (s) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const segundos = (s) => `${s.toFixed(1).replace(".", ",")} s`;

let avisoTimer = 0;
function aviso(texto) {
  const el = $("aviso");
  el.textContent = texto;
  el.classList.add("mostrar");
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => el.classList.remove("mostrar"), 2200);
}

function estrelasHtml(n, total = 3, classe = "") {
  let h = "";
  for (let i = 0; i < total; i++) {
    const cheia = i < n;
    h += `<img src="assets/ui/${cheia ? "icone_estrela" : "icone_estrela_vazia"}.webp" alt="${cheia ? "★" : "☆"}"` +
      ` class="${cheia ? `cheia ${classe}` : ""}" style="animation-delay:${0.25 + i * 0.28}s">`;
  }
  return h;
}

// ------------------------------------------------------------------ som

const urlAudio = (id) => app.manifest?.assets[id]?.caminho ?? null;
const musicaMenu = () => som.musica(urlAudio("musica_menu"), 1.2);
function aplicarVolumes() { som.definirVolumes(progresso.prefs()); }

function atualizarBotoesSom() {
  const mudo = progresso.prefs().mudo;
  for (const id of ["abertura-som", "pausa-som"]) {
    aplicarIcone($(id), mudo ? "somDesligado" : "somLigado");
    $(id).setAttribute("aria-label", mudo ? "Ligar som" : "Desligar som");
  }
}
function alternarSom() {
  progresso.definirPrefs({ mudo: !progresso.prefs().mudo });
  atualizarBotoesSom();
  aplicarVolumes();
  document.dispatchEvent(new CustomEvent("cashbot:volume"));
}

// ------------------------------------------------------------------ seleção de fases

function montarFases(destacar = null) {
  const grade = $("fases-grade");
  grade.innerHTML = "";
  for (const [i, fase] of app.fases.entries()) {
    const dados = progresso.dadosFase(fase.numero);
    const livre = progresso.faseLiberada(fase.numero);
    const cena = app.cenas.get(fase.cena);
    const mini = app.manifest.assets[`${fase.cena}_fundo_mini`]?.caminho;
    const b = document.createElement("button");
    b.style.setProperty("--i", i);
    b.className = `cartao-fase${livre ? "" : " cartao-fase--bloqueada"}${destacar === fase.numero ? " cartao-fase--nova" : ""}`;
    b.setAttribute("aria-label", `Fase ${fase.numero}, ${cena?.nome ?? fase.cena}${livre ? "" : ", bloqueada"}`);
    b.innerHTML = `
      <img class="cartao-fase__img" src="${mini}${app.versaoAssets}" alt="">
      ${livre ? "" : `<div class="cartao-fase__cadeado"><img src="assets/ui/icone_cadeado.webp" alt=""></div>`}
      <span class="cartao-fase__num">${fase.numero}</span>
      <div class="cartao-fase__info">
        <div class="cartao-fase__nome">${cena?.nome ?? fase.cena}</div>
        <div class="cartao-fase__estrelas">${estrelasHtml(dados.estrelas)}</div>
        <div class="cartao-fase__recorde">${dados.melhorTempo != null ? `Recorde: ${segundos(dados.melhorTempo)}` : !livre ? "Complete a anterior" : dados.jogadas ? "Ainda não achou" : "Ainda não jogada"}</div>
      </div>`;
    b.querySelectorAll(".cheia").forEach((i) => i.classList.remove("cheia"));
    b.addEventListener("click", () => {
      if (!livre) return aviso(`Complete a fase ${fase.numero - 1} para liberar`);
      iniciarFase(fase.numero);
    });
    grade.append(b);
  }
  $("fases-total").textContent = `${progresso.totalEstrelas()}/${app.fases.length * 3}`;
}

function irParaFases(destacar = null) {
  encerrarPartida();
  montarFases(destacar);
  mostrarTela("tela-fases");
  som.abafar(false);
  musicaMenu();
  $("hud").hidden = true;
  $("controles-zoom").hidden = true;
  $("palco").classList.remove("borrado");
}

// ------------------------------------------------------------------ partida

function encerrarPartida() {
  if (app.partida && app.partida.estado === "rodando") app.partida.pausar();
  app.partida = null;
}

async function iniciarFase(numero, semente = null) {
  encerrarPartida();
  const fase = app.fases.find((f) => f.numero === numero) ?? app.fases[0];
  app.fase = fase;
  app.semente = semente || novaSemente();
  mostrarTela(null);
  $("hud").hidden = true;
  $("palco").classList.remove("borrado");

  if (!app.cenas.has(fase.cena)) app.cenas.set(fase.cena, await carregarJson(`data/cenas/${fase.cena}.json`));
  const dadosCena = app.cenas.get(fase.cena);
  som.preCarregar(dadosCena.musica);
  const proxima = app.fases.find((f) => f.numero === numero + 1);
  if (proxima) som.preCarregar(app.cenas.get(proxima.cena)?.musica);
  som.preCarregarJingle(urlAudio("jingle_vitoria"));
  som.preCarregarJingle(urlAudio("jingle_derrota"));
  const caminhos = assetsDaFase(fase, dadosCena, app.idx);
  if (caminhos.some((c) => !app.imagens.has(c))) {
    mostrarCarregando();
    await carregarImagens(caminhos, progressoCarregando);
  }

  // enquadra com o fundo para saber a visão inicial (o Cashbot nunca nasce no centro dela)
  const fundoInfo = app.idx.porCaminho.get(dadosCena.fundo);
  app.cam.definirFonte(app.imagens.get(dadosCena.fundo), fundoInfo.largura, fundoInfo.altura);
  const t0 = performance.now();
  app.cena = new Cena({ fase, cena: dadosCena, idx: app.idx, imagens: app.imagens, semente: app.semente, visaoInicial: app.cam.visivel });
  app.cam.definirFonte(app.cena.canvas, app.cena.largura, app.cena.altura);
  console.info(`cena montada em ${Math.round(performance.now() - t0)} ms`, app.cena.resumo());
  app.cena.avisos.forEach((a) => console.warn(a));

  const partida = new Partida({
    cena: app.cena,
    camera: app.cam,
    aoTique: atualizarHudTempo,
    aoEvento: aoEventoPartida,
    // o resultado chega ~1 s depois; se o jogador já saiu da fase, ignora
    aoTerminar: (res) => { if (app.partida === partida) mostrarResultado(res); },
  });
  app.partida = partida;
  atualizarHudTempo(fase.tempo, fase.tempo);
  atualizarHudDicas();
  esconderCarregando();
  mostrarBriefing();
}

function mostrarBriefing() {
  const { fase, cena } = app;
  const dados = app.cenas.get(fase.cena);
  $("briefing-fase").textContent = `Fase ${fase.numero} · ${dados.nome}`;
  $("briefing-img").src = app.idx.pose(cena.pose).caminho + app.versaoAssets;
  $("briefing-tempo").textContent = `${fase.tempo} segundos`;
  $("briefing-meta").textContent = `3 estrelas: ache em até ${Math.floor(fase.tempo * 0.4)} s`;
  mostrarTela("tela-briefing");
  som.abafar(false);
  musicaMenu();
  $("briefing-comecar").focus({ preventScroll: true });
}

function comecar() {
  mostrarTela(null);
  $("hud").hidden = false;
  $("controles-zoom").hidden = false;
  app.partida?.iniciar();
  som.musica(app.cenas.get(app.fase.cena).musica, 1.5);
  som.preCarregar(urlAudio("musica_tempo_acabando"));
  document.dispatchEvent(new CustomEvent("cashbot:fase", { detail: { fase: app.fase, cena: app.cenas.get(app.fase.cena) } }));
}

let ultimoTique = null;
function atualizarHudTempo(restante) {
  const seg = Math.ceil(restante);
  if (app.partida?.estado === "rodando" && seg <= 5 && seg > 0 && seg !== ultimoTique) som.bipe("tique");
  ultimoTique = seg;
  $("hud-tempo").textContent = formatarTempo(restante);
  $("hud-tempo-caixa").classList.toggle("acabando", restante <= 15 && restante > 0);
}

function atualizarHudDicas() {
  const p = app.partida;
  const n = p ? p.dicasRestantes : 0;
  $("hud-dicas").textContent = n;
  $("hud-dica").disabled = !p || n <= 0;
  $("hud-dica").setAttribute("aria-label", `Usar dica (${n} restante${n === 1 ? "" : "s"})`);
}

function aoEventoPartida(tipo) {
  if (tipo === "erro") som.bipe("erro");
  if (tipo === "tempoAcabando") som.musica(urlAudio("musica_tempo_acabando"), 1);
  if (tipo === "acerto" || tipo === "derrota") {
    som.pararMusica(0.3);
    som.jingle(urlAudio(tipo === "acerto" ? "jingle_vitoria" : "jingle_derrota"));
  }
  if (tipo === "erro") {
    if (!reduzirMovimento()) {
      const palco = $("palco");
      palco.classList.remove("tremer");
      void palco.offsetWidth;
      palco.classList.add("tremer");
    }
    const pen = $("hud-penalidade");
    pen.classList.remove("mostrar");
    void pen.offsetWidth;
    pen.classList.add("mostrar");
  }
  if (tipo === "acerto" || tipo === "derrota") {
    $("hud").hidden = true;
    $("controles-zoom").hidden = true;
  }
  document.dispatchEvent(new CustomEvent(`cashbot:${tipo}`));
}

function usarDica() {
  const tipo = app.partida?.usarDica();
  atualizarHudDicas();
  if (tipo === "quadrante") aviso("Ele está na parte iluminada!");
  else if (tipo === "radar") aviso("Ele está perto dos círculos!");
  if (tipo) {
    som.bipe("dica");
    document.dispatchEvent(new CustomEvent("cashbot:dica"));
  }
}

function pausar() {
  const p = app.partida;
  if (!p || p.estado !== "rodando") return;
  p.pausar();
  $("palco").classList.add("borrado");
  $("vol-musica").value = progresso.prefs().musica;
  $("vol-efeitos").value = progresso.prefs().efeitos;
  mostrarTela("tela-pausa");
  som.abafar(true);
  document.dispatchEvent(new CustomEvent("cashbot:pausa"));
}

function continuar() {
  const p = app.partida;
  if (!p || p.estado !== "pausada") return;
  mostrarTela(null);
  $("palco").classList.remove("borrado");
  p.continuar();
  som.abafar(false);
  document.dispatchEvent(new CustomEvent("cashbot:continuar"));
}

function mostrarResultado(res) {
  const fase = app.fase;
  const reg = progresso.registrarResultado(fase.numero, res);
  app.ultimoResultado = { ...res, ...reg, nomeCena: app.cenas.get(fase.cena).nome };
  console.info("resultado", app.ultimoResultado);
  const ultima = fase.numero === app.fases.length;

  $("resultado-titulo").textContent = res.acertou ? "Achou o Cashbot!" : "O Cashbot escapou!";
  const est = $("resultado-estrelas");
  est.hidden = !res.acertou;
  est.innerHTML = res.acertou ? estrelasHtml(res.estrelas) : "";
  $("resultado-tempo").textContent = res.acertou
    ? `Em ${segundos(res.tempoGasto)}${res.erros ? ` · ${res.erros} erro${res.erros > 1 ? "s" : ""}` : ""}`
    : "Ele estava no círculo amarelo.";
  const rec = $("resultado-recorde");
  rec.classList.toggle("novo", reg.novoRecorde);
  rec.textContent = !res.acertou
    ? "Tenta de novo: ele muda de lugar a cada partida!"
    : reg.novoRecorde
      ? `Novo recorde! (antes: ${segundos(reg.recordeAnterior)})`
      : reg.recordeAnterior == null
        ? (res.usouDica ? "Com dica, o máximo é 2 estrelas." : "Primeira vez nesta fase!")
        : `Recorde: ${segundos(reg.melhorTempo)}`;

  const prox = $("resultado-proxima");
  prox.hidden = !res.acertou;
  prox.textContent = ultima ? "Ver final" : "Próxima fase";
  $("resultado-denovo").textContent = res.acertou ? "Jogar de novo" : "Tentar de novo";
  $("resultado-compartilhar").hidden = !res.acertou;
  mostrarTela("tela-resultado");
  // cada estrela "pinga" junto com a animação dela (atraso 0,25 + i·0,28 s no CSS)
  for (let i = 0; i < res.estrelas; i++) som.bipe("estrela", 0.35 + i * 0.28);
  if (reg.desbloqueou && !ultima) {
    aviso(`Fase ${fase.numero + 1} liberada!`);
    som.bipe("desbloqueio", 1.4);
  }
}

function proximaFase() {
  const n = app.fase.numero;
  if (n >= app.fases.length) return mostrarFinal();
  iniciarFase(n + 1);
}

function mostrarFinal() {
  encerrarPartida();
  $("final-estrelas").textContent = `${progresso.totalEstrelas()}/${app.fases.length * 3}`;
  const cta = app.cta ?? {};
  $("final-cta-texto").textContent = cta.texto ?? "";
  const link = $("final-cta");
  link.hidden = !cta.link;
  if (cta.link) {
    link.href = cta.link;
    link.textContent = cta.botao ?? "Conhecer a CashCash";
  }
  mostrarTela("tela-final");
  soltarConfete($("tela-final"));
  som.abafar(false);
  // tema_faz_um_cashcash entra sozinho quando o arquivo existir (o pipeline põe no manifest)
  som.musica(urlAudio("tema_faz_um_cashcash") ?? urlAudio("musica_menu"), 1.2);
  document.dispatchEvent(new CustomEvent("cashbot:final"));
}

function soltarConfete(tela) {
  if (reduzirMovimento() || tela.querySelector(".confete")) return;
  const caixa = document.createElement("div");
  caixa.className = "confete";
  const cores = ["#FFD21F", "#1E9E3A", "#ffffff", "#7BD88F", "#F5B800"];
  for (let i = 0; i < 40; i++) {
    const c = document.createElement("i");
    c.style.left = `${Math.random() * 100}%`;
    c.style.background = cores[i % cores.length];
    c.style.animationDuration = `${3 + Math.random() * 3}s`;
    c.style.animationDelay = `${-Math.random() * 6}s`;
    c.style.setProperty("--dx", `${(Math.random() - 0.5) * 160}px`);
    c.style.setProperty("--giro", `${(Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540)}deg`);
    if (i % 3 === 0) c.style.borderRadius = "50%";
    caixa.append(c);
  }
  tela.prepend(caixa);
}

// ------------------------------------------------------------------ compartilhar

function linkDoJogo() {
  return `${location.origin}${location.pathname}`;
}

async function compartilhar(texto) {
  const url = linkDoJogo();
  const completo = `${texto} ${url}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: "Cadê o CashBot?", text: texto, url });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(completo);
    aviso("Copiado! Cole no WhatsApp 😉");
  } catch {
    window.prompt("Copie e mande para a galera:", completo);
  }
}

function compartilharResultado() {
  const r = app.ultimoResultado;
  if (!r) return;
  const estrelas = "★".repeat(r.estrelas) + "☆".repeat(3 - r.estrelas);
  compartilhar(`Achei o Cashbot em ${Math.round(r.tempoGasto)} s na fase ${r.nomeCena}! ${estrelas} —`);
}

function compartilharFinal() {
  compartilhar(`Achei o Cashbot em todas as 6 fases do Cadê o CashBot? e fiz ${progresso.totalEstrelas()} ★! —`);
}

// ------------------------------------------------------------------ depuração

let fps = 0, quadros = 0, ultimoFps = performance.now();
function atualizarDepuracao(cam) {
  quadros++;
  const agora = performance.now();
  if (agora - ultimoFps > 500) {
    fps = Math.round((quadros * 1000) / (agora - ultimoFps));
    quadros = 0;
    ultimoFps = agora;
  }
  $("depuracao").textContent =
    `zoom ${cam.zoomRelativo.toFixed(2)}×  ${fps} quadros/s` +
    (app.cena ? `\nsemente ${app.semente}  visível ${(app.cena.visivel * 100).toFixed(0)}%  ${app.cena.figurantes.length} figurantes` : "");
}

function desenharGuias(ctx, cam) {
  const cena = app.cena;
  if (!cena) return;
  ctx.save();
  ctx.lineWidth = 3 / cam.escala;
  ctx.strokeStyle = "rgba(0,255,255,0.9)";
  for (const z of cena.dados.zonas) {
    ctx.beginPath();
    z.poligono.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  }
  const r = cena.cashbot.rect;
  ctx.strokeStyle = "#ff2d2d";
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.restore();
}

// ------------------------------------------------------------------ boot

function ligarInterface() {
  aplicarIcone($("zoom-mais"), "mais");
  aplicarIcone($("zoom-menos"), "menos");
  aplicarIcone($("fases-voltar"), "voltar");
  aplicarIcone($("hud-pausa"), "pausa");
  $("icone-compartilhar").innerHTML = icones.compartilhar;
  atualizarBotoesSom();

  $("abertura-jogar").addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("cashbot:interacao"));   // libera o áudio (etapa 6)
    irParaFases();
  });
  $("abertura-como").addEventListener("click", () => mostrarTela("tela-como"));
  $("abertura-som").addEventListener("click", alternarSom);
  $("como-ok").addEventListener("click", () => mostrarTela("tela-abertura"));
  $("fases-voltar").addEventListener("click", () => mostrarTela("tela-abertura"));

  $("briefing-comecar").addEventListener("click", comecar);
  $("briefing-voltar").addEventListener("click", () => irParaFases());

  $("hud-pausa").addEventListener("click", pausar);
  $("hud-dica").addEventListener("click", usarDica);
  $("zoom-mais").addEventListener("click", () => app.cam.zoomNoPonto(1.5, undefined, undefined, true));
  $("zoom-menos").addEventListener("click", () => app.cam.zoomNoPonto(1 / 1.5, undefined, undefined, true));

  $("pausa-continuar").addEventListener("click", continuar);
  $("pausa-reiniciar").addEventListener("click", () => iniciarFase(app.fase.numero));
  $("pausa-sair").addEventListener("click", () => irParaFases());
  $("pausa-som").addEventListener("click", alternarSom);
  for (const [id, chave] of [["vol-musica", "musica"], ["vol-efeitos", "efeitos"]]) {
    $(id).addEventListener("input", (e) => {
      progresso.definirPrefs({ [chave]: parseFloat(e.target.value) });
      aplicarVolumes();
      document.dispatchEvent(new CustomEvent("cashbot:volume"));
    });
  }

  $("resultado-proxima").addEventListener("click", proximaFase);
  $("resultado-denovo").addEventListener("click", () => iniciarFase(app.fase.numero));
  $("resultado-compartilhar").addEventListener("click", compartilharResultado);
  $("resultado-fases").addEventListener("click", () => irParaFases(app.ultimoResultado?.desbloqueou ? app.fase.numero + 1 : null));

  $("final-compartilhar").addEventListener("click", compartilharFinal);
  $("final-fases").addEventListener("click", () => irParaFases());

  $("vol-efeitos").addEventListener("change", () => som.bipe("estrela"));

  // qualquer toque libera o áudio (o navegador exige um gesto); botões fazem "clique"
  const liberar = () => som.desbloquear();
  document.addEventListener("pointerdown", liberar, { capture: true });
  document.addEventListener("keydown", liberar, { capture: true });
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("button, a.botao");
    if (b && b.id !== "hud-dica" && !b.disabled) som.bipe("clique");
  }, { capture: true });

  // pausa sozinho quando o jogador sai da aba / atende o telefone
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pausar();
    som.emSegundoPlano(document.hidden);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.key === "p" || e.key === "P") {
      if (app.partida?.estado === "rodando") pausar();
      else if (app.partida?.estado === "pausada") continuar();
    }
  });
}

async function iniciar() {
  ligarInterface();
  const [manifest, fasesJson] = await Promise.all([
    carregarJson("assets/manifest.json"),
    carregarJson("data/fases.json"),
  ]);
  app.manifest = manifest;
  app.versaoAssets = manifest.gerado ? `?v=${String(manifest.gerado).replace(/\D/g, "")}` : "";
  app.idx = indexarManifest(manifest);
  app.fases = fasesJson.fases;
  app.cta = fasesJson.cta;
  aplicarVolumes();
  // nomes das cenas para os cartões (arquivos pequenos)
  await Promise.all([...new Set(app.fases.map((f) => f.cena))].map(async (id) => {
    app.cenas.set(id, await carregarJson(`data/cenas/${id}.json`));
  }));

  const ver = params.get("ver") === "1";
  app.cam = new Camera($("palco"), {
    onToque: (x, y) => app.partida?.tocar(x, y),
    desenharSobre: (ctx, c) => {
      app.partida?.desenhar(ctx, c);
      if (ver) desenharGuias(ctx, c);
    },
    aoMudar: params.get("debug") === "1" ? atualizarDepuracao : undefined,
  });

  // imagens das telas antes de tirar o carregamento
  const ui = ["abertura_fundo_paisagem", "abertura_fundo_retrato", "icone_estrela", "icone_estrela_vazia", "icone_cadeado"]
    .map((id) => manifest.assets[id]?.caminho).filter(Boolean);
  await carregarImagens(ui, progressoCarregando);

  if (params.get("fase")) {
    await iniciarFase(parseInt(params.get("fase"), 10) || 1, params.get("seed"));
  } else {
    mostrarTela("tela-abertura");
    musicaMenu();          // só anota: começa no primeiro toque
    esconderCarregando();
  }
}

const inicio = params.get("editor") === "1"
  ? import("./editor.js").then((m) => m.iniciarEditor())
  : iniciar();
inicio.catch((erro) => {
  console.error(erro);
  $("carregando").classList.remove("some");
  $("carregando-texto").textContent = `Erro: ${erro.message}`;
});
