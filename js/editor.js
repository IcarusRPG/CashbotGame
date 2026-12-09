// Editor de zonas (?editor=1) — só para desktop.
//
//   clique ............ novo vértice do polígono em construção (Enter fecha, Esc cancela)
//   Alt + clique ...... insere vértice na aresta de uma zona existente
//   H + clique ........ esconderijo
//   F + clique ........ coloca o objeto de frente selecionado na lista
//   arrastar .......... move vértice, objeto, esconderijo ou a linha do horizonte
//                       (no vazio, arrastar move a câmera)
//   roda sobre objeto . muda a escala do objeto (fora dele, zoom)
//   Delete ............ apaga o selecionado (Shift+Delete com vértice: apaga a zona inteira)
//
// O rascunho fica salvo no navegador (localStorage) por cena até você descartar.

import { Camera } from "./camera.js";
import { indexarManifest, assetsDaFase, alturaAdultoEm } from "./cena.js";
import { criarCena } from "./arquibancada.js";
import { modoArquibancada, PAINEL_ARQUIBANCADA, AJUDA_ARQUIBANCADA } from "./editor_arquibancada.js";
import { novaSemente } from "./rng.js";
import { aplicarIcone } from "./icones.js";
import { indexarMapas, configPartida } from "./mapas.js";

const CENAS = ["escritorio", "cidade", "praia", "estadio"];   // mapas com cena editável
const RAIO_ALCA = 10;               // px de tela para pegar vértice/esconderijo
const CHAVE_RASCUNHO = (id) => `cadeCashbot.editor.${id}`;

const $ = (id) => document.getElementById(id);
const arred = (v, casas = 0) => +v.toFixed(casas);

async function carregarJson(caminho) {
  const r = await fetch(caminho, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${caminho}: HTTP ${r.status}`);
  return r.json();
}

function carregarImagem(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function distPontoSegmento(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t };
}

const PAINEL = `
<aside class="editor" id="editor">
  <h1 class="editor__titulo">Editor de cenas</h1>
  <label class="editor__campo">Cena
    <select id="ed-cena"></select>
  </label>
  <div id="ed-perspectiva">
    <div class="editor__secao">Calibração <small>(C + clique na cabeça, depois no pé de uma pessoa do fundo)</small></div>
    <div class="editor__calib" id="ed-calib"></div>
  </div>
  <div id="ed-arq" hidden>${PAINEL_ARQUIBANCADA}</div>
  <div class="editor__info" id="ed-horizonte"></div>

  <div class="editor__secao">Cor do mapa <small>(aplicada em todos os sprites)</small></div>
  <div class="editor__linha editor__linha--cor">
    <label class="editor__campo">Brilho <input id="ed-brilho" type="number" step="0.01" min="0.5" max="1.5"></label>
    <label class="editor__campo">Saturação <input id="ed-sat" type="number" step="0.01" min="0" max="2"></label>
    <label class="editor__campo">Tint <input id="ed-tint" type="color"></label>
    <label class="editor__campo">Força <input id="ed-forca" type="number" step="0.01" min="0" max="1"></label>
  </div>

  <div class="editor__secao">Objetos de frente <small>(selecione e use F + clique)</small></div>
  <div class="editor__objetos" id="ed-objetos"></div>

  <div class="editor__secao">Selecionado</div>
  <div class="editor__info" id="ed-selecionado">nada</div>

  <div class="editor__secao">Pré-visualizar com a dificuldade</div>
  <div class="editor__linha">
    <select id="ed-fase"></select>
    <button class="editor__botao" id="ed-previa">Pré-visualizar</button>
  </div>

  <div class="editor__botoes">
    <button class="editor__botao editor__botao--forte" id="ed-copiar">Copiar JSON</button>
    <button class="editor__botao" id="ed-baixar">Baixar JSON</button>
    <button class="editor__botao editor__botao--perigo" id="ed-descartar">Descartar rascunho</button>
  </div>
  <div class="editor__status" id="ed-status"></div>

  <details class="editor__ajuda" open>
    <summary>Atalhos</summary>
    <ul id="ed-ajuda-arq" hidden>${AJUDA_ARQUIBANCADA}</ul>
    <ul id="ed-ajuda-persp">
      <li><b>clique</b>: vértice da nova zona · <b>Enter</b> fecha · <b>Esc</b> cancela</li>
      <li><b>Alt + clique</b> na borda de uma zona: insere vértice</li>
      <li><b>C + clique</b> na cabeça e depois no pé: ponto de calibração (altura de um adulto)</li>
      <li><b>H + clique</b>: esconderijo · <b>F + clique</b>: objeto de frente</li>
      <li><b>arrastar</b>: move vértice, objeto, esconderijo ou ponto de calibração (pé move; cabeça muda a altura)</li>
      <li><b>roda sobre objeto</b>: escala · fora dele: zoom</li>
      <li><b>Delete</b>: apaga · <b>Shift + Delete</b> num vértice: apaga a zona</li>
      <li>o bonequinho fantasma mostra o tamanho de uma pessoa naquele ponto</li>
    </ul>
  </details>
</aside>`;

export async function iniciarEditor() {
  document.body.classList.add("modo-editor");
  document.body.insertAdjacentHTML("beforeend", PAINEL);
  ["briefing", "resultado", "hud"].forEach((id) => $(id) && ($(id).hidden = true));

  const params = new URLSearchParams(location.search);
  const [manifest, mapasJson] = await Promise.all([
    carregarJson("assets/manifest.json"),
    carregarJson("data/mapas.json"),
  ]);
  const mapas = indexarMapas(mapasJson);
  const idx = indexarManifest(manifest);

  const ed = {
    idCena: CENAS.includes(params.get("cena")) ? params.get("cena") : "escritorio",
    original: null,        // JSON do arquivo
    dados: null,           // JSON em edição
    imagens: new Map(),
    construindo: [],       // vértices da zona nova
    sel: null,             // {tipo, i, j}
    objetoAtual: null,     // caminho do objeto de frente para F + clique
    teclas: new Set(),
    mouse: null,           // posição na cena (fantasma)
    fantasma: null,        // asset de pessoa
    previa: null,          // Cena montada (modo pré-visualização)
    calibCabeca: null,     // 1º clique da calibração (cabeça) esperando o pé
  };

  const cam = new Camera($("palco"), {
    onToque: (x, y, e) => aoClicar(x, y, e),
    capturar: (x, y) => capturar(x, y),
    aoPairar: (x, y) => { ed.mouse = x === null ? null : { x, y }; cam.sujar(); },
    aoRolar: (x, y, dy) => rolarObjeto(x, y, dy),
    desenharSobre: (ctx, c) => desenhar(ctx, c),
  });
  cam.redimensionar();
  window.editor = { ed, cam };
  aplicarIcone($("zoom-mais"), "mais");
  aplicarIcone($("zoom-menos"), "menos");
  $("zoom-mais").addEventListener("click", () => cam.zoomNoPonto(1.5, undefined, undefined, true));
  $("zoom-menos").addEventListener("click", () => cam.zoomNoPonto(1 / 1.5, undefined, undefined, true));

  // ---------------------------------------------------------------- utilidades
  // modo arquibancada (Estádio): criado depois das funções abaixo
  let modoArq = null;
  const arq = () => (ed.dados?.tipo === "arquibancada" ? modoArq : null);

  const assetDe = (caminho) => idx.porCaminho.get(caminho);

  /** Altura de um adulto com o pé em y (pela calibração). */
  const alturaEm = (y) => alturaAdultoEm(ed.dados, y, cam.altura);
  const GRADE_PADRAO = { brilho: 1, saturacao: 1, tint: "#FFFFFF", forca: 0 };

  /** Converte o modelo antigo (horizonte + escalas) em 2 pontos de calibração. */
  function garantirCalibracao(d) {
    if (d.calibracao?.length) return;
    const h = d.horizonteY ?? 700;
    d.calibracao = [
      { x: Math.round(cam.largura / 2), y: Math.round(h), altura: Math.round(512 * (d.escalaLonge ?? 0.5)) },
      { x: Math.round(cam.largura / 2), y: Math.round(cam.altura), altura: Math.round(512 * (d.escalaPerto ?? 0.85)) },
    ];
  }

  function retanguloObjeto(f) {
    const a = assetDe(f.img);
    if (!a) return null;
    const base = a.base ?? a.pe ?? [a.largura / 2, a.altura];
    const e = f.escala ?? 1;
    return { x: f.x - base[0] * e, y: f.y - base[1] * e, w: a.largura * e, h: a.altura * e };
  }

  function desenharAsset(ctx, asset, img, x, y, escala, alfa = 1) {
    const pe = asset.base ?? asset.pe ?? [asset.largura / 2, asset.altura];
    ctx.save();
    ctx.globalAlpha = alfa;
    ctx.translate(x, y);
    ctx.scale(escala, escala);
    ctx.drawImage(img, -pe[0], -pe[1], asset.largura, asset.altura);
    ctx.restore();
  }

  function status(msg) {
    $("ed-status").textContent = msg;
  }

  function jsonFinal() {
    if (arq()) return arq().jsonFinal();
    const d = ed.dados;
    return {
      id: d.id,
      nome: d.nome,
      fundo: d.fundo,
      musica: d.musica,
      multidao: d.multidao,
      calibracao: [...d.calibracao].sort((a, b) => a.y - b.y)
        .map((c) => ({ ...(c.x != null ? { x: Math.round(c.x) } : {}), y: Math.round(c.y), altura: Math.round(c.altura) })),
      grade: {
        brilho: arred(d.grade?.brilho ?? 1, 3), saturacao: arred(d.grade?.saturacao ?? 1, 3),
        tint: (d.grade?.tint ?? "#FFFFFF").toUpperCase(), forca: arred(d.grade?.forca ?? 0, 3),
      },
      frente: d.frente.map((f) => ({ img: f.img, x: Math.round(f.x), y: Math.round(f.y), escala: arred(f.escala ?? 1, 3) })),
      zonas: d.zonas.map((z) => ({ poligono: z.poligono.map(([x, y]) => [Math.round(x), Math.round(y)]) })),
      esconderijos: (d.esconderijos ?? []).map((e) => ({
        x: Math.round(e.x), y: Math.round(e.y), tipo: e.tipo ?? "atras", oclusaoMax: e.oclusaoMax ?? 0.6,
      })),
    };
  }

  function mudou() {
    try { localStorage.setItem(CHAVE_RASCUNHO(ed.idCena), JSON.stringify(jsonFinal())); } catch { /* sem storage */ }
    atualizarPainel();
    cam.sujar();
  }

  // ---------------------------------------------------------------- carregar cena

  async function abrirCena(id) {
    ed.idCena = id;
    ed.sel = null;
    ed.construindo = [];
    ed.previa = null;
    $("ed-previa").textContent = "Pré-visualizar";
    status("carregando…");
    ed.original = await carregarJson(`data/cenas/${id}.json`);
    let rascunho = null;
    try { rascunho = JSON.parse(localStorage.getItem(CHAVE_RASCUNHO(id)) || "null"); } catch { /* ok */ }
    ed.dados = structuredClone(rascunho ?? ed.original);
    ed.dados.esconderijos ??= [];
    ed.dados.grade = { ...GRADE_PADRAO, ...(ed.dados.grade ?? {}) };
    if (ed.dados.grade.forca == null || (ed.dados.grade.tintForca != null && !ed.dados.grade.forca)) {
      ed.dados.grade.forca = ed.dados.grade.tintForca ?? 0;
    }
    delete ed.dados.grade.tintForca;
    ed.calibCabeca = null;
    ed.dados.frente ??= [];
    ed.dados.zonas ??= [];
    const ehArq = ed.dados.tipo === "arquibancada";
    $("ed-arq").hidden = !ehArq;
    $("ed-perspectiva").hidden = ehArq;
    $("ed-ajuda-arq").hidden = !ehArq;
    $("ed-ajuda-persp").hidden = ehArq;
    if (ehArq) modoArq.normalizar();

    const objetos = Object.values(manifest.assets).filter((a) => a.grupo === "frente" && a.tema === id);
    const caminhos = [ed.dados.fundo, ...objetos.map((a) => a.caminho), ...ed.dados.frente.map((f) => f.img)];
    await Promise.all([...new Set(caminhos)].filter((c) => !ed.imagens.has(c)).map(async (c) => {
      const img = await carregarImagem(c);
      if (img) ed.imagens.set(c, img);
    }));
    const pessoas = Object.keys(ed.dados.multidao ?? {}).flatMap((t) => idx.pessoas(t));
    ed.fantasma = pessoas.find((p) => p.faixa !== "crianca") ?? pessoas[0] ?? null;
    if (ed.fantasma && !ed.imagens.has(ed.fantasma.caminho)) {
      const img = await carregarImagem(ed.fantasma.caminho);
      if (img) ed.imagens.set(ed.fantasma.caminho, img);
    }

    const fundoInfo = assetDe(ed.dados.fundo);
    cam.definirFonte(ed.imagens.get(ed.dados.fundo), fundoInfo.largura, fundoInfo.altura);
    cam.animarPara({ cx: cam.largura / 2, cy: cam.altura / 2, escala: cam.escalaMin }, 0);
    if (!ehArq) garantirCalibracao(ed.dados);

    // lista de objetos de frente
    ed.objetoAtual = objetos[0]?.caminho ?? null;
    $("ed-objetos").innerHTML = objetos.map((a) => `
      <button class="editor__objeto" data-img="${a.caminho}" title="${a.id}">
        <img src="${a.caminho}" alt="${a.id}"><span>${a.id.replace(`frente_${id}_`, "#")}</span>
      </button>`).join("");
    $("ed-objetos").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      ed.objetoAtual = b.dataset.img;
      atualizarPainel();
    }));

    // pré-visualizar: uma opção por dificuldade do mapa desta cena
    const mapa = mapas.mapas.find((m) => m.cena === id && m.dificuldades) ?? mapas.jogaveis[0];
    $("ed-fase").innerHTML = mapas.dificuldades.map((d) => {
      const n = mapa.dificuldades[d.id];
      return `<option value="${mapa.id}|${d.id}">${d.nome} (${n.pessoas} pessoas, ${n.impostores} impostores)</option>`;
    }).join("");

    status(rascunho ? "rascunho do navegador carregado (Descartar volta ao arquivo)" : `data/cenas/${id}.json carregado`);
    history.replaceState(null, "", `?editor=1&cena=${id}`);
    atualizarPainel();
  }

  function atualizarPainel() {
    if (arq()) {
      $("ed-objetos").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.img === ed.objetoAtual));
      atualizarCor();
      return arq().atualizarPainel();
    }
    const d = ed.dados;
    const pts = [...d.calibracao].map((c, i) => ({ ...c, i })).sort((a, b) => a.y - b.y);
    $("ed-calib").innerHTML = pts.map((c) => `
      <div class="editor__calib-item${ed.sel?.tipo === "calib" && ed.sel.i === c.i ? " ativo" : ""}">
        <span>pé y=${Math.round(c.y)} · adulto ${Math.round(c.altura)} px</span>
        <button class="editor__botao editor__botao--mini" data-apagar-calib="${c.i}" title="Apagar ponto">✕</button>
      </div>`).join("") + (d.calibracao.length < 2 ? `<div class="editor__aviso">use pelo menos 2 pontos (longe e perto)</div>` : "");
    $("ed-calib").querySelectorAll("[data-apagar-calib]").forEach((b) => b.addEventListener("click", () => {
      d.calibracao.splice(+b.dataset.apagarCalib, 1);
      ed.sel = null;
      mudou();
    }));
    atualizarCor();
    $("ed-horizonte").textContent =
      `${d.zonas.length} zona(s) · ${d.frente.length} objeto(s) · ${d.esconderijos.length} esconderijo(s)` +
      (ed.construindo.length ? ` · nova zona: ${ed.construindo.length} vértice(s)` : "") +
      (ed.calibCabeca ? " · calibração: agora clique no pé (C + clique)" : "");
    $("ed-objetos").querySelectorAll("button").forEach((b) => b.classList.toggle("ativo", b.dataset.img === ed.objetoAtual));
    const s = ed.sel;
    let txt = "nada";
    if (s?.tipo === "vertice") {
      const [x, y] = d.zonas[s.i].poligono[s.j];
      txt = `vértice ${s.j + 1} da zona ${s.i + 1} (${Math.round(x)}, ${Math.round(y)})`;
    } else if (s?.tipo === "frente") {
      const f = d.frente[s.i];
      txt = `${assetDe(f.img)?.id ?? f.img} em (${Math.round(f.x)}, ${Math.round(f.y)}) escala ${arred(f.escala ?? 1, 3)}`;
    } else if (s?.tipo === "esconderijo") {
      const e = d.esconderijos[s.i];
      txt = `esconderijo ${s.i + 1} em (${Math.round(e.x)}, ${Math.round(e.y)})`;
    } else if (s?.tipo === "calib") {
      const c = d.calibracao[s.i];
      txt = `calibração: pé y=${Math.round(c.y)}, adulto com ${Math.round(c.altura)} px`;
    }
    $("ed-selecionado").textContent = txt;
  }

  // ---------------------------------------------------------------- acertar coisas

  function atualizarCor() {
    const g = ed.dados.grade;
    if (document.activeElement?.closest?.(".editor__linha--cor") == null) {
      $("ed-brilho").value = g.brilho;
      $("ed-sat").value = g.saturacao;
      $("ed-tint").value = g.tint.toLowerCase();
      $("ed-forca").value = g.forca;
    }
  }

  function acharAlca(x, y) {
    if (arq()) return arq().acharAlca(x, y);
    const raio = RAIO_ALCA / cam.escala;
    const d = ed.dados;
    for (let i = d.zonas.length - 1; i >= 0; i--) {
      const pol = d.zonas[i].poligono;
      for (let j = 0; j < pol.length; j++) {
        if (Math.hypot(pol[j][0] - x, pol[j][1] - y) <= raio) return { tipo: "vertice", i, j };
      }
    }
    for (let i = d.esconderijos.length - 1; i >= 0; i--) {
      const e = d.esconderijos[i];
      if (Math.hypot(e.x - x, e.y - y) <= raio * 1.3) return { tipo: "esconderijo", i };
    }
    // desenhando uma zona nova, clicar sobre objeto adiciona vértice (não seleciona o objeto)
    for (let i = ed.construindo.length ? -1 : d.frente.length - 1; i >= 0; i--) {
      const r = retanguloObjeto(d.frente[i]);
      if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { tipo: "frente", i };
    }
    for (let i = d.calibracao.length - 1; i >= 0; i--) {
      const c = d.calibracao[i], cx = c.x ?? cam.largura / 2;
      if (Math.hypot(cx - x, c.y - y) <= raio * 1.3) return { tipo: "calib", i, parte: "pe" };
      if (Math.hypot(cx - x, c.y - c.altura - y) <= raio * 1.3) return { tipo: "calib", i, parte: "cabeca" };
    }
    return null;
  }

  function capturar(x, y) {
    if (ed.previa) return null;
    if (arq()) return arq().capturar(x, y);
    if (ed.previa || ed.teclas.has("h") || ed.teclas.has("f") || ed.teclas.has("c")) return null;
    const alvo = acharAlca(x, y);
    if (!alvo) return null;
    ed.sel = alvo;
    atualizarPainel();
    const d = ed.dados;
    let ini;
    if (alvo.tipo === "frente") ini = { x: d.frente[alvo.i].x - x, y: d.frente[alvo.i].y - y };
    else if (alvo.tipo === "esconderijo") ini = { x: d.esconderijos[alvo.i].x - x, y: d.esconderijos[alvo.i].y - y };
    else if (alvo.tipo === "calib") ini = { x: (d.calibracao[alvo.i].x ?? cam.largura / 2) - x, y: d.calibracao[alvo.i].y - y };
    let moveu = false;
    return {
      mover: (nx, ny) => {
        moveu = true;
        if (alvo.tipo === "vertice") d.zonas[alvo.i].poligono[alvo.j] = [nx, ny];
        else if (alvo.tipo === "frente") Object.assign(d.frente[alvo.i], { x: nx + ini.x, y: ny + ini.y });
        else if (alvo.tipo === "esconderijo") Object.assign(d.esconderijos[alvo.i], { x: nx + ini.x, y: ny + ini.y });
        else if (alvo.tipo === "calib") {
          const c = d.calibracao[alvo.i];
          if (alvo.parte === "pe") Object.assign(c, { x: nx + ini.x, y: ny + ini.y });
          else c.altura = Math.max(10, c.y - ny);
        }
        ed.mouse = { x: nx, y: ny };
        atualizarPainel();
      },
      soltar: () => { if (moveu) mudou(); else cam.sujar(); },
    };
  }

  function aoClicar(x, y, e) {
    if (ed.previa) return;
    if (arq()) return arq().aoClicar(x, y, e);
    const d = ed.dados;
    if (ed.teclas.has("c")) {
      if (!ed.calibCabeca) {
        ed.calibCabeca = { x, y };
        status("calibração: agora C + clique no pé da mesma pessoa");
        atualizarPainel();
        return cam.sujar();
      }
      const cab = ed.calibCabeca;
      ed.calibCabeca = null;
      if (y - cab.y < 10) return status("o pé precisa ficar abaixo da cabeça; comece de novo");
      d.calibracao.push({ x: (cab.x + x) / 2, y, altura: y - cab.y });
      ed.sel = { tipo: "calib", i: d.calibracao.length - 1 };
      status(`ponto de calibração: adulto de ${Math.round(y - cab.y)} px com o pé em y=${Math.round(y)}`);
      return mudou();
    }
    if (ed.teclas.has("h")) {
      d.esconderijos.push({ x, y, tipo: "atras", oclusaoMax: 0.6 });
      ed.sel = { tipo: "esconderijo", i: d.esconderijos.length - 1 };
      return mudou();
    }
    if (ed.teclas.has("f")) {
      if (!ed.objetoAtual) return status("nenhum objeto de frente selecionado na lista");
      const a = assetDe(ed.objetoAtual);
      // tamanho inicial: ~1,4× a altura de uma pessoa naquele ponto (ajuste na roda)
      const escala = (alturaEm(y) * 1.4) / a.altura;
      d.frente.push({ img: ed.objetoAtual, x, y, escala: arred(escala, 3) });
      ed.sel = { tipo: "frente", i: d.frente.length - 1 };
      return mudou();
    }
    if (e?.altKey) {
      let melhor = null;
      d.zonas.forEach((z, i) => z.poligono.forEach((a, j) => {
        const b = z.poligono[(j + 1) % z.poligono.length];
        const r = distPontoSegmento(x, y, a[0], a[1], b[0], b[1]);
        if (!melhor || r.d < melhor.d) melhor = { ...r, i, j };
      }));
      if (melhor && melhor.d * cam.escala < 14) {
        d.zonas[melhor.i].poligono.splice(melhor.j + 1, 0, [x, y]);
        ed.sel = { tipo: "vertice", i: melhor.i, j: melhor.j + 1 };
        return mudou();
      }
      return status("Alt + clique: clique em cima da borda de uma zona");
    }
    // clique simples no vazio: vértice da zona em construção
    ed.sel = null;
    ed.construindo.push([x, y]);
    atualizarPainel();
    cam.sujar();
  }

  function rolarObjeto(x, y, dy) {
    if (ed.previa) return false;
    if (arq()) return arq().rolar(x, y, dy);
    const alvo = acharAlca(x, y);
    if (alvo?.tipo !== "frente") return false;
    const f = ed.dados.frente[alvo.i];
    f.escala = Math.max(0.03, Math.min(4, (f.escala ?? 1) * Math.exp(-dy * 0.0012)));
    ed.sel = alvo;
    mudou();
    return true;
  }

  // ---------------------------------------------------------------- teclado

  window.addEventListener("keydown", (e) => {
    if (e.target?.closest?.("input, select, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "h" || k === "f" || k === "c") ed.teclas.add(k);
    if (arq()) {
      if (arq().teclas.includes(k)) ed.teclas.add(k);
      if (!ed.previa) arq().tecla(e);
      return;
    }
    const d = ed.dados;
    if (e.key === "Enter" && ed.construindo.length) {
      if (ed.construindo.length < 3) return status("uma zona precisa de pelo menos 3 vértices");
      d.zonas.push({ poligono: ed.construindo });
      ed.construindo = [];
      ed.sel = { tipo: "vertice", i: d.zonas.length - 1, j: 0 };
      mudou();
      status("zona criada");
    } else if (e.key === "Escape") {
      ed.construindo = [];
      ed.calibCabeca = null;
      ed.sel = null;
      atualizarPainel();
      cam.sujar();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (ed.construindo.length) {
        ed.construindo.pop();
        atualizarPainel();
        return cam.sujar();
      }
      const s = ed.sel;
      if (!s) return;
      if (s.tipo === "vertice") {
        const pol = d.zonas[s.i].poligono;
        if (e.shiftKey || pol.length <= 3) d.zonas.splice(s.i, 1);
        else pol.splice(s.j, 1);
      } else if (s.tipo === "frente") d.frente.splice(s.i, 1);
      else if (s.tipo === "esconderijo") d.esconderijos.splice(s.i, 1);
      else if (s.tipo === "calib") d.calibracao.splice(s.i, 1);
      ed.sel = null;
      mudou();
    }
  });
  window.addEventListener("keyup", (e) => ed.teclas.delete(e.key.toLowerCase()));
  window.addEventListener("blur", () => ed.teclas.clear());

  // ---------------------------------------------------------------- painel

  $("ed-cena").innerHTML = CENAS.map((c) => `<option value="${c}">${c}</option>`).join("");
  $("ed-cena").value = ed.idCena;
  $("ed-cena").addEventListener("change", (e) => abrirCena(e.target.value));
  for (const [id, campo] of [["ed-brilho", "brilho"], ["ed-sat", "saturacao"], ["ed-forca", "forca"], ["ed-tint", "tint"]]) {
    $(id).addEventListener("input", (e) => {
      const v = campo === "tint" ? e.target.value : parseFloat(e.target.value);
      if (campo === "tint" || Number.isFinite(v)) { ed.dados.grade[campo] = v; mudou(); }
    });
  }

  $("ed-copiar").addEventListener("click", async () => {
    const txt = JSON.stringify(jsonFinal(), null, 2);
    try {
      await navigator.clipboard.writeText(txt);
    } catch {
      const ta = Object.assign(document.createElement("textarea"), { value: txt });
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    status(`JSON copiado: cole em data/cenas/${ed.idCena}.json`);
  });

  $("ed-baixar").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(jsonFinal(), null, 2) + "\n"], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${ed.idCena}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status(`${ed.idCena}.json baixado: substitua data/cenas/${ed.idCena}.json`);
  });

  $("ed-descartar").addEventListener("click", () => {
    if (!confirm("Descartar o rascunho e voltar ao arquivo da cena?")) return;
    try { localStorage.removeItem(CHAVE_RASCUNHO(ed.idCena)); } catch { /* ok */ }
    abrirCena(ed.idCena);
  });

  $("ed-previa").addEventListener("click", async () => {
    if (ed.previa) {
      ed.previa = null;
      $("ed-previa").textContent = "Pré-visualizar";
      cam.definirFonte(ed.imagens.get(ed.dados.fundo), cam.largura, cam.altura);
      cam.animarPara({ cx: cam.largura / 2, cy: cam.altura / 2, escala: cam.escalaMin }, 0);
      return status("voltou à edição");
    }
    const [idMapa, idDif] = $("ed-fase").value.split("|");
    const fase = configPartida(mapas, idMapa, idDif);
    const dados = { ...jsonFinal() };
    status("montando…");
    const faltam = assetsDaFase(fase, dados, idx).filter((c) => !ed.imagens.has(c));
    await Promise.all(faltam.map(async (c) => {
      const img = await carregarImagem(c);
      if (img) ed.imagens.set(c, img);
    }));
    const semente = novaSemente();
    const t0 = performance.now();
    ed.previa = criarCena({ fase, cena: dados, idx, imagens: ed.imagens, semente });
    cam.definirFonte(ed.previa.canvas, ed.previa.largura, ed.previa.altura);
    cam.animarPara({ cx: cam.largura / 2, cy: cam.altura / 2, escala: cam.escalaMin }, 0);
    $("ed-previa").textContent = "Voltar a editar";
    const r = ed.previa.resumo();
    status(`prévia ${fase.nomeMapa} ${fase.nomeDificuldade}, semente ${semente} (${Math.round(performance.now() - t0)} ms): ` +
      `${r.figurantes} figurantes, Cashbot ${r.pose} ${Math.round(r.visivel * 100)}% visível (${r.cashbot.origem})` +
      (ed.previa.avisos.length ? ` · ${ed.previa.avisos.join(" · ")}` : ""));
  });

  // ---------------------------------------------------------------- desenho

  function desenhar(ctx, c) {
    const d = ed.dados;
    if (!d) return;
    const lw = 2 / c.escala;
    if (ed.previa) {
      // na prévia, mostra só o contorno do Cashbot
      const r = ed.previa.cashbot.rect;
      ctx.strokeStyle = "#ff2d2d";
      ctx.lineWidth = lw * 2;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      return;
    }
    if (arq()) return arq().desenhar(ctx, c);

    // objetos de frente
    d.frente.forEach((f, i) => {
      const a = assetDe(f.img), img = ed.imagens.get(f.img);
      if (a && img) desenharAsset(ctx, a, img, f.x, f.y, f.escala ?? 1);
      const r = retanguloObjeto(f);
      if (r) {
        ctx.strokeStyle = ed.sel?.tipo === "frente" && ed.sel.i === i ? "#ffd21f" : "rgba(255,255,255,0.6)";
        ctx.lineWidth = lw * (ed.sel?.tipo === "frente" && ed.sel.i === i ? 2 : 1);
        ctx.setLineDash([8 / c.escala, 6 / c.escala]);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([]);
      }
    });

    // zonas
    d.zonas.forEach((z, i) => {
      ctx.beginPath();
      z.poligono.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = "rgba(0,229,255,0.12)";
      ctx.fill();
      ctx.strokeStyle = "rgba(0,229,255,0.95)";
      ctx.lineWidth = lw * 1.5;
      ctx.stroke();
      z.poligono.forEach(([x, y], j) => {
        const sel = ed.sel?.tipo === "vertice" && ed.sel.i === i && ed.sel.j === j;
        const t = (sel ? 9 : 6) / c.escala;
        ctx.fillStyle = sel ? "#ffd21f" : "#00e5ff";
        ctx.strokeStyle = "#003a44";
        ctx.lineWidth = lw;
        ctx.fillRect(x - t, y - t, t * 2, t * 2);
        ctx.strokeRect(x - t, y - t, t * 2, t * 2);
      });
    });

    // zona em construção
    if (ed.construindo.length) {
      ctx.beginPath();
      ed.construindo.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (ed.mouse) ctx.lineTo(ed.mouse.x, ed.mouse.y);
      ctx.strokeStyle = "#ffd21f";
      ctx.lineWidth = lw * 1.5;
      ctx.setLineDash([10 / c.escala, 6 / c.escala]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffd21f";
      ed.construindo.forEach(([x, y]) => ctx.fillRect(x - 6 / c.escala, y - 6 / c.escala, 12 / c.escala, 12 / c.escala));
    }

    // pontos de calibração: régua do pé até a cabeça de um adulto
    d.calibracao.forEach((p, i) => {
      const sel = ed.sel?.tipo === "calib" && ed.sel.i === i;
      const x = p.x ?? c.largura / 2;
      ctx.strokeStyle = sel ? "#ffd21f" : "#ff00ff";
      ctx.lineWidth = lw * (sel ? 3 : 2);
      ctx.beginPath();
      ctx.moveTo(x, p.y);
      ctx.lineTo(x, p.y - p.altura);
      ctx.moveTo(x - 14 / c.escala, p.y);
      ctx.lineTo(x + 14 / c.escala, p.y);
      ctx.moveTo(x - 10 / c.escala, p.y - p.altura);
      ctx.lineTo(x + 10 / c.escala, p.y - p.altura);
      ctx.stroke();
      ctx.fillStyle = sel ? "#ffd21f" : "#ff00ff";
      ctx.font = `bold ${13 / c.escala}px sans-serif`;
      ctx.fillText(`${Math.round(p.altura)} px`, x + 12 / c.escala, p.y - p.altura / 2);
    });
    if (ed.calibCabeca) {
      const k = ed.calibCabeca;
      ctx.fillStyle = "#ffd21f";
      ctx.beginPath();
      ctx.arc(k.x, k.y, 7 / c.escala, 0, Math.PI * 2);
      ctx.fill();
      if (ed.mouse) {
        ctx.strokeStyle = "#ffd21f";
        ctx.setLineDash([8 / c.escala, 6 / c.escala]);
        ctx.beginPath();
        ctx.moveTo(k.x, k.y);
        ctx.lineTo(k.x, ed.mouse.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // esconderijos
    d.esconderijos.forEach((e, i) => {
      const sel = ed.sel?.tipo === "esconderijo" && ed.sel.i === i;
      ctx.beginPath();
      ctx.arc(e.x, e.y, (sel ? 11 : 8) / c.escala, 0, Math.PI * 2);
      ctx.fillStyle = sel ? "#ffd21f" : "#ff00ff";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${12 / c.escala}px sans-serif`;
      ctx.fillText("H", e.x - 4 / c.escala, e.y + 4 / c.escala);
    });

    // bonequinho fantasma no tamanho de perspectiva
    if (ed.mouse && ed.fantasma && ed.imagens.get(ed.fantasma.caminho)) {
      const esc = (alturaEm(ed.mouse.y) * (ed.fantasma.alturaRel ?? 1)) / ed.fantasma.altura;
      if (ed.teclas.has("f") && ed.objetoAtual && ed.imagens.get(ed.objetoAtual)) {
        const a = assetDe(ed.objetoAtual);
        desenharAsset(ctx, a, ed.imagens.get(ed.objetoAtual), ed.mouse.x, ed.mouse.y, (alturaEm(ed.mouse.y) * 1.4) / a.altura, 0.55);
      } else {
        desenharAsset(ctx, ed.fantasma, ed.imagens.get(ed.fantasma.caminho), ed.mouse.x, ed.mouse.y, esc, 0.5);
      }
    }
  }

  modoArq = modoArquibancada({ ed, cam, assetDe, status, mudou, desenharAsset, $ });
  modoArq.ligarPainel();
  await abrirCena(ed.idCena);
  $("carregando").classList.add("some");
}
