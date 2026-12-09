// Boot, telas e roteamento do "Cadê o CashBot?".
// Parâmetros de teste: ?mapa=escritorio&dif=facil (vai direto)  ?seed=abc  ?ver=1  ?debug=1  ?editor=1
//                      ?zerar=1 (apaga o progresso da demo)
import { Camera } from "./camera.js";
import { indexarManifest, assetsDaFase } from "./cena.js";
import { criarCena } from "./arquibancada.js";
import { Partida } from "./jogo.js";
import { novaSemente } from "./rng.js";
import { aplicarIcone, icones } from "./icones.js";
import * as progresso from "./progresso.js";
import { Audio } from "./audio.js";
import { indexarMapas, configPartida } from "./mapas.js";

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const reduzirMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const TELAS = ["tela-abertura", "tela-mapas", "tela-dificuldade", "tela-briefing", "tela-pausa", "tela-resultado",
  "tela-final", "tela-como"];

const app = {
  manifest: null,
  mapas: null,             // indexarMapas(data/mapas.json)
  mapaEscolhido: null,     // id do mapa na tela de dificuldade
  idx: null,
  imagens: new Map(),
  cenas: new Map(),        // id -> JSON da cena
  cam: null,
  cena: null,
  partida: null,
  fase: null,              // configPartida(mapa, dificuldade) da partida atual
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

// ------------------------------------------------------------------ escolha do mapa

const totalPossivel = () => app.mapas.jogaveis.length * app.mapas.dificuldades.length * 3;

function linhasEstrelas(mapa) {
  return app.mapas.dificuldades.map((d) => {
    const r = progresso.recorde(mapa.id, d.id);
    return `<div class="cartao-fase__linha" title="${d.nome}"><b>${d.letra}</b>${estrelasHtml(r.estrelas)}</div>`;
  }).join("");
}

function montarMapas() {
  const grade = $("mapas-grade");
  grade.innerHTML = "";
  const ordem = app.mapas.jogaveis.map((m) => m.id);
  for (const [i, mapa] of app.mapas.mapas.entries()) {
    const b = document.createElement("button");
    b.style.setProperty("--i", i);
    if (!mapa.jogavel) {
      const mini = app.manifest.assets[`${mapa.id}_bloqueado_mini`]?.caminho;
      b.className = "cartao-fase cartao-fase--bloqueada cartao-fase--proxima";
      b.setAttribute("aria-label", `${mapa.nome}: liberado na próxima versão`);
      b.innerHTML = `
        <img class="cartao-fase__img" src="${mini}${app.versaoAssets}" alt="">
        <div class="cartao-fase__cadeado"><img src="assets/ui/icone_cadeado.webp" alt=""></div>
        <div class="cartao-fase__faixa"><span>Liberado na próxima versão</span></div>
        <div class="cartao-fase__info">
          <div class="cartao-fase__nome">${mapa.nome}</div>
          <div class="cartao-fase__recorde">Em breve</div>
        </div>`;
      b.addEventListener("click", () => aviso("Liberado na próxima versão"));
    } else {
      const livre = progresso.mapaLiberado(mapa.id, ordem, app.mapas.desbloqueioProgressivo);
      const mini = app.manifest.assets[`${mapa.id}_fundo_mini`]?.caminho;
      b.className = `cartao-fase${livre ? "" : " cartao-fase--bloqueada"}`;
      b.setAttribute("aria-label", `${mapa.nome}${livre ? "" : ", bloqueado"}`);
      b.innerHTML = `
        <img class="cartao-fase__img" src="${mini}${app.versaoAssets}" alt="">
        ${livre ? "" : `<div class="cartao-fase__cadeado"><img src="assets/ui/icone_cadeado.webp" alt=""></div>`}
        <div class="cartao-fase__info">
          <div class="cartao-fase__nome">${mapa.nome}</div>
          <div class="cartao-fase__linhas">${linhasEstrelas(mapa)}</div>
        </div>`;
      b.addEventListener("click", () => {
        const anterior = app.mapas.jogaveis[ordem.indexOf(mapa.id) - 1];
        if (!livre) return aviso(`Ache o Cashbot no mapa ${anterior?.nome ?? "anterior"} para liberar`);
        mostrarDificuldade(mapa.id);
      });
    }
    b.querySelectorAll(".cheia").forEach((img) => img.classList.remove("cheia"));
    grade.append(b);
  }
  $("mapas-total").textContent = `${progresso.totalEstrelas()}/${totalPossivel()}`;
}

/** Volta para os menus: para a partida, tira HUD e borrão, toca a música do menu. */
function sairParaMenu() {
  encerrarPartida();
  som.abafar(false);
  musicaMenu();
  $("hud").hidden = true;
  $("controles-zoom").hidden = true;
  $("palco").classList.remove("borrado");
}

function irParaMapas() {
  sairParaMenu();
  montarMapas();
  mostrarTela("tela-mapas");
}

// ------------------------------------------------------------------ escolha da dificuldade

function mostrarDificuldade(idMapa = app.mapaEscolhido) {
  sairParaMenu();
  const mapa = app.mapas.mapa(idMapa);
  app.mapaEscolhido = mapa.id;
  $("dif-titulo").textContent = mapa.nome;
  const ultima = progresso.ultimaDificuldade(null);   // só marca "Última" se o jogador já escolheu
  const lista = $("dif-lista");
  lista.innerHTML = "";
  for (const [i, d] of app.mapas.dificuldades.entries()) {
    const n = mapa.dificuldades[d.id];
    const r = progresso.recorde(mapa.id, d.id);
    const b = document.createElement("button");
    b.className = `botao-dif botao-dif--${d.id}${d.id === ultima ? " botao-dif--ultima" : ""}`;
    b.style.setProperty("--i", i);
    b.setAttribute("aria-label", `${d.nome}: ${d.resumo}`);
    b.innerHTML = `
      <span class="botao-dif__nome">${d.nome}</span>
      <span class="botao-dif__resumo">${d.resumo}</span>
      <span class="botao-dif__detalhes">${n.pessoas} pessoas · ${n.impostores} impostores · ${n.tempo} s</span>
      <span class="botao-dif__estrelas">${estrelasHtml(r.estrelas)}</span>
      <span class="botao-dif__recorde">${r.melhorTempo != null ? `Recorde: ${segundos(r.melhorTempo)}` : r.jogadas ? "Ainda não achou" : "Ainda não jogou"}</span>`;
    b.querySelectorAll(".cheia").forEach((img) => img.classList.remove("cheia"));
    b.addEventListener("click", () => {
      progresso.definirDificuldade(d.id);
      iniciarPartida(mapa.id, d.id);
    });
    lista.append(b);
  }
  mostrarTela("tela-dificuldade");
  (lista.querySelector(".botao-dif--ultima") ?? lista.querySelector(`.botao-dif--${app.mapas.dificuldadePadrao}`))
    ?.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ partida

function encerrarPartida() {
  if (app.partida && app.partida.estado === "rodando") app.partida.pausar();
  app.partida = null;
}

async function iniciarPartida(idMapa, idDif, semente = null) {
  encerrarPartida();
  const fase = configPartida(app.mapas, idMapa, idDif);
  app.fase = fase;
  app.mapaEscolhido = fase.mapa;
  app.semente = semente || novaSemente();
  mostrarTela(null);
  $("hud").hidden = true;
  $("palco").classList.remove("borrado");

  if (!app.cenas.has(fase.cena)) app.cenas.set(fase.cena, await carregarJson(`data/cenas/${fase.cena}.json`));
  const dadosCena = app.cenas.get(fase.cena);
  som.preCarregar(urlAudio(fase.musica));
  som.preCarregar(urlAudio("musica_tempo_acabando"));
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
  app.cena = criarCena({ fase, cena: dadosCena, idx: app.idx, imagens: app.imagens, semente: app.semente, visaoInicial: app.cam.visivel });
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
  $("briefing-fase").textContent = `${fase.nomeMapa} · ${fase.nomeDificuldade}`;
  $("briefing-img").src = app.idx.pose(cena.pose).caminho + app.versaoAssets;
  $("briefing-tempo").textContent = `${fase.tempo} segundos`;
  $("briefing-meta").textContent = `3 estrelas: ache em até ${Math.floor(fase.tempo * 0.4)} s`;
  $("briefing-dicas").textContent = fase.dicas === 1 ? "1 dica" : `${fase.dicas} dicas`;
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
  som.musica(urlAudio(app.fase.musica), 1.5);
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
  const ids = app.mapas.jogaveis.map((m) => m.id);
  const reg = progresso.registrarResultado(fase.mapa, fase.dificuldade, res, ids);
  app.ultimoResultado = { ...res, ...reg, nomeMapa: fase.nomeMapa, emMapa: fase.emMapa, nomeDificuldade: fase.nomeDificuldade };
  console.info("resultado", app.ultimoResultado);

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
      ? `Novo recorde no ${fase.nomeDificuldade}! (antes: ${segundos(reg.recordeAnterior)})`
      : reg.recordeAnterior == null
        ? (res.usouDica ? "Com dica, o máximo é 2 estrelas." : `Primeira vez no ${fase.nomeDificuldade}!`)
        : `Recorde no ${fase.nomeDificuldade}: ${segundos(reg.melhorTempo)}`;

  $("resultado-denovo").textContent = res.acertou ? "Jogar de novo" : "Tentar de novo";
  const prox = app.mapas.proximaDificuldade(fase.dificuldade);
  $("resultado-subir").hidden = !prox;
  if (prox) $("resultado-subir").textContent = `Ir para o ${prox.nome}`;
  $("resultado-compartilhar").hidden = !res.acertou;
  mostrarTela("tela-resultado");
  // cada estrela "pinga" junto com a animação dela (atraso 0,25 + i·0,28 s no CSS)
  for (let i = 0; i < res.estrelas; i++) som.bipe("estrela", 0.35 + i * 0.28);
  // completou todos os mapas jogáveis pela 1ª vez (quem já tinha os 3 vê de novo ao achar no Estádio): o botão principal leva à tela final da demo
  $("resultado-final").hidden = !reg.completouDemo;
  $("resultado-denovo").classList.toggle("botao--grande", !reg.completouDemo);
  $("resultado-denovo").classList.toggle("botao--claro", reg.completouDemo);
}

function subirDificuldade() {
  const prox = app.mapas.proximaDificuldade(app.fase.dificuldade);
  if (!prox) return;
  progresso.definirDificuldade(prox.id);
  iniciarPartida(app.fase.mapa, prox.id);
}

function mostrarFinal() {
  encerrarPartida();
  $("final-estrelas").textContent = `${progresso.totalEstrelas()}/${totalPossivel()}`;
  // index.html antigo em cache (logo após publicar) não tem o id: procura pela classe
  const titulo = $("final-titulo") ?? document.querySelector("#tela-final .cartao__titulo");
  if (titulo) titulo.textContent = `Você achou o Cashbot nos ${app.mapas.jogaveis.length} mapas!`;
  const cta = app.mapas.cta ?? {};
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
  musicaMenu();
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
  compartilhar(`Achei o Cashbot em ${Math.round(r.tempoGasto)} s ${r.emMapa ?? `em ${r.nomeMapa}`} (${r.nomeDificuldade})! ${estrelas} —`);
}

function compartilharFinal() {
  compartilhar(`Achei o Cashbot nos ${app.mapas.jogaveis.length} mapas do Cadê o CashBot? e fiz ${progresso.totalEstrelas()} ★! —`);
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
  aplicarIcone($("mapas-voltar"), "voltar");
  aplicarIcone($("dif-voltar"), "voltar");
  aplicarIcone($("hud-pausa"), "pausa");
  $("icone-compartilhar").innerHTML = icones.compartilhar;
  atualizarBotoesSom();

  $("abertura-jogar").addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("cashbot:interacao"));   // libera o áudio (etapa 6)
    irParaMapas();
  });
  $("abertura-como").addEventListener("click", () => mostrarTela("tela-como"));
  $("abertura-som").addEventListener("click", alternarSom);
  $("como-ok").addEventListener("click", () => mostrarTela("tela-abertura"));
  $("mapas-voltar").addEventListener("click", () => mostrarTela("tela-abertura"));
  $("dif-voltar").addEventListener("click", () => irParaMapas());

  $("briefing-comecar").addEventListener("click", comecar);
  $("briefing-voltar").addEventListener("click", () => mostrarDificuldade());

  $("hud-pausa").addEventListener("click", pausar);
  $("hud-dica").addEventListener("click", usarDica);
  $("zoom-mais").addEventListener("click", () => app.cam.zoomNoPonto(1.5, undefined, undefined, true));
  $("zoom-menos").addEventListener("click", () => app.cam.zoomNoPonto(1 / 1.5, undefined, undefined, true));

  $("pausa-continuar").addEventListener("click", continuar);
  $("pausa-reiniciar").addEventListener("click", () => iniciarPartida(app.fase.mapa, app.fase.dificuldade));
  $("pausa-dificuldade").addEventListener("click", () => mostrarDificuldade());
  $("pausa-sair").addEventListener("click", () => irParaMapas());
  $("pausa-som").addEventListener("click", alternarSom);
  for (const [id, chave] of [["vol-musica", "musica"], ["vol-efeitos", "efeitos"]]) {
    $(id).addEventListener("input", (e) => {
      progresso.definirPrefs({ [chave]: parseFloat(e.target.value) });
      aplicarVolumes();
      document.dispatchEvent(new CustomEvent("cashbot:volume"));
    });
  }

  $("resultado-denovo").addEventListener("click", () => iniciarPartida(app.fase.mapa, app.fase.dificuldade));
  $("resultado-mapas").addEventListener("click", () => irParaMapas());
  $("resultado-final").addEventListener("click", mostrarFinal);
  $("resultado-subir").addEventListener("click", subirDificuldade);
  $("resultado-compartilhar").addEventListener("click", compartilharResultado);

  $("final-compartilhar").addEventListener("click", compartilharFinal);
  $("final-fases").addEventListener("click", () => irParaMapas());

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
  if (params.get("zerar") === "1") progresso.zerar();
  ligarInterface();
  const [manifest, mapasJson] = await Promise.all([
    carregarJson("assets/manifest.json"),
    carregarJson("data/mapas.json"),
  ]);
  app.manifest = manifest;
  app.versaoAssets = manifest.gerado ? `?v=${String(manifest.gerado).replace(/\D/g, "")}` : "";
  app.idx = indexarManifest(manifest);
  app.mapas = indexarMapas(mapasJson);
  aplicarVolumes();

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
  const ui = ["abertura_fundo_paisagem", "abertura_fundo_retrato", "icone_estrela", "icone_estrela_vazia", "icone_cadeado",
    ...app.mapas.jogaveis.map((m) => `${m.id}_fundo_mini`), ...app.mapas.bloqueados.map((m) => `${m.id}_bloqueado_mini`)]
    .map((id) => manifest.assets[id]?.caminho).filter(Boolean);
  await carregarImagens(ui, progressoCarregando);

  const mapaUrl = app.mapas.mapa(params.get("mapa"));
  // ?mapa= também abre um mapa em teste (com dificuldades, mas ainda com cadeado no cartão)
  if (mapaUrl?.jogavel || mapaUrl?.dificuldades) {
    const dif = app.mapas.dificuldade(params.get("dif"))?.id ?? progresso.ultimaDificuldade(app.mapas.dificuldadePadrao);
    await iniciarPartida(mapaUrl.id, dif, params.get("seed"));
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
