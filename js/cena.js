// Montagem da cena: fundo + multidão + impostores + Cashbot + objetos de frente,
// desenhada uma vez num canvas offscreen. Guarda a máscara de colisão do
// Cashbot já descontando tudo o que fica por cima dele (oclusão).
//
// Demo v2:
// - escala por calibração (pontos {y, altura} medidos no editor): altura de um adulto
//   em qualquer y = interpolação; cada sprite usa a altura relativa do manifest
//   (adulto 1.0, criança 0.65, Cashbot 0.75, impostor 0.75);
// - sombra de contato e ajuste de cor por mapa ("grade") em todo sprite;
// - repetição controlada: cada pessoa no máx. 2× (3× se o mapa tem menos de 20),
//   cópias longe uma da outra e sempre espelhadas.

import { Rng } from "./rng.js";

const ALFA_ACERTO = 40;             // alfa mínimo para contar como pixel do Cashbot
const VARIACAO_ESCALA = 0.06;       // ±6% nos figurantes
const ESPACO_MULTIDAO = 0.42;       // distância mínima ≈ 0,42 × altura da pessoa no ponto (Poisson-disk)
const EXCLUSAO_CENTRO = 0.15;       // ±15% do centro da visão inicial
const REPETICAO_PADRAO = 2;         // cópias máximas de cada pessoa por cena
const REPETICAO_POUCAS = 3;         // ... quando o mapa tem menos de POUCAS_PESSOAS sprites
const POUCAS_PESSOAS = 20;
const DISTANCIA_COPIA = 0.4;        // cópias a pelo menos 40% da largura da tela inicial...
const DISTANCIA_COPIA_MAX = 0.28;   // ... sem passar de 28% da largura da cena
const RAIO_PERTO = 0.25;            // Difícil: impostores "perto" ficam num raio de 25% da largura da tela
const ALTURA_REL_PADRAO = { adulto: 1, crianca: 0.65, cashbot: 0.75, impostor: 0.75 };
const FATOR_SENTADO = 0.75;         // impostor sentado/agachado (sprite largo) é mais baixo

// Sombra de contato: elipse preta 35% sob os pés, largura 70% do sprite, borda suave
// (gradiente no lugar de blur de 6 px: funciona igual em todo navegador), um pouco para a direita.
const SOMBRA = { alfa: 0.35, largura: 0.7, achatamento: 0.22, deslocX: 0.05 };

// Altura de cada pose em relação ao Cashbot em pé (os sprites vêm todos com 512 px)
const FATOR_POSE = {
  acenando: 1, comemorando: 1.05, costas_olhando: 1, dormindo: 0.72, espiando: 0.95,
  lado: 1, lupa: 0.8, pipoca: 1, sentado: 0.72, coracao: 1, placa: 1.15,
};
// Sprites com texto não podem ser espelhados (o "cashcash" ficaria ao contrário)
const NAO_ESPELHAR = new Set(["cashbot", "quase"]);
// Variações de matiz dos impostores coloridos (graus)
const MATIZES_COLORIDO = [0, 0, 35, 150, 210, 290];

// ------------------------------------------------------------------ geometria

function dentroPoligono(x, y, pol) {
  let dentro = false;
  for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    const [xi, yi] = pol[i], [xj, yj] = pol[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function areaPoligono(pol) {
  let a = 0;
  for (let i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    a += (pol[j][0] + pol[i][0]) * (pol[j][1] - pol[i][1]);
  }
  return Math.abs(a / 2);
}

function caixaPoligono(pol) {
  const xs = pol.map((p) => p[0]), ys = pol.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

const intersecta = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ------------------------------------------------------------------ calibração

/**
 * Altura (px de cena) de um adulto em pé com o pé na linha y.
 * Usa os pontos `calibracao` [{y, altura}] da cena (interpolação linear, extrapola nas pontas);
 * sem calibração, cai no modelo antigo (horizonteY, escalaLonge, escalaPerto) × 512.
 */
export function alturaAdultoEm(dados, y, alturaCena) {
  const pts = (dados.calibracao ?? []).filter((p) => p.altura > 0).sort((a, b) => a.y - b.y);
  if (pts.length >= 2) {
    let a = pts[0], b = pts[1];
    for (let i = 1; i < pts.length; i++) {
      a = pts[i - 1]; b = pts[i];
      if (y <= b.y) break;
    }
    const t = (y - a.y) / (b.y - a.y || 1);
    return Math.max(12, a.altura + (b.altura - a.altura) * t);
  }
  if (pts.length === 1) return pts[0].altura;
  const { horizonteY = 0, escalaLonge = 0.5, escalaPerto = 0.85 } = dados;
  const t = Math.min(1, Math.max(0, (y - horizonteY) / ((alturaCena ?? 2048) - horizonteY)));
  return 512 * (escalaLonge + (escalaPerto - escalaLonge) * t);
}

// ------------------------------------------------------------------ cor (grade) e sombra

const cacheCor = new Map();   // "src|grade|matiz" -> canvas ajustado (vale para todas as partidas)

const gradeNeutra = (g) => !g || ((g.brilho ?? 1) === 1 && (g.saturacao ?? 1) === 1 && !(g.forca > 0));

function hexParaRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Matriz de rotação de matiz (mesma do filtro CSS hue-rotate). */
function matrizMatiz(graus) {
  const a = (graus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
  ];
}

/**
 * Versão do sprite com o ajuste de cor do mapa (brilho, saturação, tint × força)
 * e, opcionalmente, matiz girado. Pré-calculada num canvas e guardada em cache.
 */
export function imagemAjustada(img, chaveImg, grade, matiz = 0) {
  if (!img || (gradeNeutra(grade) && !matiz)) return img;
  const chave = `${chaveImg}|${JSON.stringify(grade ?? {})}|${matiz}`;
  const pronta = cacheCor.get(chave);
  if (pronta) return pronta;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  if (temFiltroCanvas()) {
    ajustarComFiltro(c, img, grade, matiz);
    cacheCor.set(chave, c);
    return c;
  }
  // navegador sem ctx.filter (Safari antigo): faz pixel a pixel
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const dados = ctx.getImageData(0, 0, w, h);
  const d = dados.data;
  const brilho = grade?.brilho ?? 1, sat = grade?.saturacao ?? 1, forca = grade?.forca ?? 0;
  const [tr, tg, tb] = hexParaRgb(grade?.tint).map((v) => v / 255);
  const M = matiz ? matrizMatiz(matiz) : null;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (M) {
      const r2 = M[0] * r + M[1] * g + M[2] * b;
      const g2 = M[3] * r + M[4] * g + M[5] * b;
      b = M[6] * r + M[7] * g + M[8] * b;
      r = r2; g = g2;
    }
    if (sat !== 1) {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    }
    r *= brilho; g *= brilho; b *= brilho;
    if (forca > 0) {   // tint por multiplicação, misturado pela força
      r += (r * tr - r) * forca; g += (g * tg - g) * forca; b += (b * tb - b) * forca;
    }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;   // Uint8ClampedArray já limita 0–255
  }
  ctx.putImageData(dados, 0, 0);
  cacheCor.set(chave, c);
  return c;
}

let filtroOk = null;
function temFiltroCanvas() {
  if (filtroOk === null) {
    const ctx = document.createElement("canvas").getContext("2d");
    filtroOk = typeof ctx.filter === "string";
    if (filtroOk) {
      ctx.filter = "saturate(0.5)";
      filtroOk = ctx.filter === "saturate(0.5)";
    }
  }
  return filtroOk;
}

/** Mesmo ajuste com o filtro nativo do canvas (rápido, na GPU) e o tint por "multiply". */
function ajustarComFiltro(c, img, grade, matiz) {
  const ctx = c.getContext("2d");
  const f = [];
  if (matiz) f.push(`hue-rotate(${matiz}deg)`);
  if ((grade?.saturacao ?? 1) !== 1) f.push(`saturate(${grade.saturacao})`);
  if ((grade?.brilho ?? 1) !== 1) f.push(`brightness(${grade.brilho})`);
  ctx.filter = f.length ? f.join(" ") : "none";
  ctx.drawImage(img, 0, 0);
  ctx.filter = "none";
  if (grade?.forca > 0) {
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = grade.forca;
    ctx.fillStyle = grade.tint ?? "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    // o multiply pintou o fundo transparente: devolve o recorte original
    ctx.globalCompositeOperation = "destination-in";
    ctx.globalAlpha = 1;
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  }
}

let texturaSombra = null;
function sombraBase() {
  if (texturaSombra) return texturaSombra;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.5, "rgba(0,0,0,1)");
  g.addColorStop(0.8, "rgba(0,0,0,0.45)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  texturaSombra = c;
  return c;
}

// ------------------------------------------------------------------ assets

/** Índice do manifest por grupo/tipo/tema. */
export function indexarManifest(manifest) {
  const todos = Object.values(manifest.assets);
  const porCaminho = new Map(todos.map((a) => [a.caminho, a]));
  return {
    manifest,
    porCaminho,
    porId: manifest.assets,
    alturaRel: { ...ALTURA_REL_PADRAO, ...(manifest.alturaRel ?? {}) },
    pessoas: (tema) => todos.filter((a) => a.grupo === "pessoa" && a.tema === tema),
    iscas: (tipo) => todos.filter((a) => a.grupo === "isca" && a.tipo === tipo),
    pose: (pose) => manifest.assets[`cashbot_${pose}`],
  };
}

/** Caminhos de todas as imagens que a partida precisa. */
export function assetsDaFase(fase, cena, idx) {
  const lista = new Set([cena.fundo]);
  (cena.frente ?? []).forEach((f) => lista.add(f.img));
  Object.keys({ ...cena.multidao, ...cena.multidaoExtra }).forEach((t) => idx.pessoas(t).forEach((a) => lista.add(a.caminho)));
  Object.keys(fase.iscas).forEach((t) => idx.iscas(t).forEach((a) => lista.add(a.caminho)));
  fase.poses.forEach((p) => idx.pose(p) && lista.add(idx.pose(p).caminho));
  if (idx.pose("comemorando")) lista.add(idx.pose("comemorando").caminho);
  return [...lista];
}

// ------------------------------------------------------------------ cena

export class Cena {
  /**
   * @param {object} p
   * @param {object} p.fase       configPartida(mapa, dificuldade) (js/mapas.js)
   * @param {object} p.cena       data/cenas/<id>.json
   * @param {object} p.idx        indexarManifest(manifest)
   * @param {Map<string,HTMLImageElement>} p.imagens  caminho -> imagem carregada
   * @param {string} p.semente
   * @param {{x:number,y:number,w:number,h:number}} [p.visaoInicial] área visível no início
   */
  constructor({ fase, cena, idx, imagens, semente, visaoInicial }) {
    this.fase = fase;
    this.dados = cena;
    this.idx = idx;
    this.imagens = imagens;
    this.semente = String(semente);
    this.rng = new Rng(`${fase.numero}:${cena.id}:${semente}`);
    const fundo = idx.porCaminho.get(cena.fundo);
    this.largura = fundo?.largura ?? imagens.get(cena.fundo).width;
    this.altura = fundo?.altura ?? imagens.get(cena.fundo).height;
    // sem visão inicial (prévia do editor): supõe um celular em pé vendo a altura toda
    this.visaoInicial = visaoInicial;
    this.larguraTela = visaoInicial?.w ?? this.altura * (9 / 19.5);
    // "tintForca" é aceito como sinônimo de "forca"
    this.grade = cena.grade ? { ...cena.grade, forca: cena.grade.forca ?? cena.grade.tintForca ?? 0 } : null;
    this.avisos = [];

    this.zonas = (cena.zonas ?? []).map((z) => ({ pol: z.poligono, area: areaPoligono(z.poligono), caixa: caixaPoligono(z.poligono) }));
    this.frente = (cena.frente ?? []).map((f) => this._objetoFrente(f)).filter(Boolean).sort((a, b) => a.y - b.y);
    this.figurantes = [];
    this.cashbot = null;

    this._montar();
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.largura;
    this.canvas.height = this.altura;
    this.renderizar();
  }

  /** Altura de um adulto com o pé em y. */
  alturaAdulto(y) {
    return alturaAdultoEm(this.dados, y, this.altura);
  }

  /** Escala de um adulto de 512 px com o pé em y (compatibilidade). */
  escalaEm(y) {
    return this.alturaAdulto(y) / 512;
  }

  /** Escala para que o sprite tenha a altura certa em y. */
  _escalaAsset(asset, y, fator = 1) {
    return (this.alturaAdulto(y) * fator) / asset.altura;
  }

  _relPessoa(asset) {
    return asset.alturaRel ?? this.idx.alturaRel[asset.faixa ?? "adulto"] ?? 1;
  }

  _relImpostor(asset) {
    const rel = asset.alturaRel ?? this.idx.alturaRel.impostor;
    return asset.largura / asset.altura > 0.85 ? rel * FATOR_SENTADO : rel;
  }

  // ---------------------------------------------------------- sprites

  _sprite(asset, x, y, escala, extra = {}) {
    const base = this.imagens.get(asset.caminho);
    const img = imagemAjustada(base, asset.caminho, this.grade, extra.matiz ?? 0);
    const pe = asset.pe ?? asset.base ?? [asset.largura / 2, asset.altura];
    const espelhar = !!extra.espelhar;
    const w = asset.largura * escala, h = asset.altura * escala;
    const esq = espelhar ? x - (asset.largura - pe[0]) * escala : x - pe[0] * escala;
    return {
      asset, img, x, y, escala, espelhar, ...extra,
      rect: { x: esq, y: y - pe[1] * escala, w, h },
    };
  }

  _objetoFrente(f) {
    const asset = this.idx.porCaminho.get(f.img);
    if (!asset || !this.imagens.get(f.img)) {
      this.avisos.push(`objeto de frente não encontrado: ${f.img}`);
      return null;
    }
    return this._sprite(asset, f.x, f.y, f.escala ?? 1, { camada: "frente", espelhar: !!f.espelhar });
  }

  /**
   * Desenha o sprite. mascara=true usa a imagem original (o alfa é o mesmo): as máscaras
   * de oclusão são lidas na CPU e copiar o canvas ajustado (GPU) para lá é lento.
   */
  _desenharSprite(ctx, s, deslocX = 0, deslocY = 0, mascara = false) {
    const pe = s.asset.pe ?? s.asset.base ?? [s.asset.largura / 2, s.asset.altura];
    const img = mascara ? (this.imagens.get(s.asset.caminho) ?? s.img) : s.img;
    ctx.save();
    ctx.translate(s.x - deslocX, s.y - deslocY);
    ctx.scale(s.espelhar ? -s.escala : s.escala, s.escala);
    ctx.drawImage(img, -pe[0], -pe[1], s.asset.largura, s.asset.altura);
    ctx.restore();
  }

  /** Sombra de contato sob os pés (antes do sprite, na mesma ordem de profundidade). */
  _desenharSombra(ctx, s) {
    const w = s.rect.w * SOMBRA.largura;
    const h = Math.max(4, w * SOMBRA.achatamento);
    const cx = s.x + s.rect.w * SOMBRA.deslocX;
    ctx.save();
    ctx.globalAlpha = SOMBRA.alfa;
    ctx.drawImage(sombraBase(), cx - w / 2, s.y - h * 0.6, w, h);
    ctx.restore();
  }

  // ---------------------------------------------------------- pontos

  _pontoNasZonas(filtro) {
    const total = this.zonas.reduce((s, z) => s + z.area, 0);
    for (let tentativa = 0; tentativa < 60; tentativa++) {
      let r = this.rng.proximo() * total;
      let zona = this.zonas[0];
      for (const z of this.zonas) {
        if ((r -= z.area) < 0) { zona = z; break; }
      }
      const { x0, x1, y0, y1 } = zona.caixa;
      for (let k = 0; k < 30; k++) {
        const x = this.rng.entre(x0, x1), y = this.rng.entre(y0, y1);
        if (dentroPoligono(x, y, zona.pol) && (!filtro || filtro(x, y))) return { x, y };
      }
    }
    return null;
  }

  // ---------------------------------------------------------- oclusão

  _novaMascara(s) {
    const r = s.rect;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(r.w) || 1);
    c.height = Math.max(1, Math.ceil(r.h) || 1);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    this._desenharSprite(ctx, s, r.x, r.y, true);
    return { canvas: c, ctx, x: r.x, y: r.y, total: this._contarPixels(ctx, c) };
  }

  _contarPixels(ctx, c) {
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > ALFA_ACERTO) n++;
    return n;
  }

  /** Visibilidade (0–1) do sprite da máscara se `cobertores` forem desenhados por cima. */
  _visibilidade(mascara, cobertores, aplicar = false) {
    let alvo = mascara;
    if (!aplicar) {
      const c = document.createElement("canvas");
      c.width = mascara.canvas.width;
      c.height = mascara.canvas.height;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(mascara.canvas, 0, 0);
      alvo = { ...mascara, canvas: c, ctx };
    }
    alvo.ctx.save();
    alvo.ctx.globalCompositeOperation = "destination-out";
    for (const s of cobertores) this._desenharSprite(alvo.ctx, s, mascara.x, mascara.y, true);
    alvo.ctx.restore();
    return mascara.total ? this._contarPixels(alvo.ctx, alvo.canvas) / mascara.total : 0;
  }

  // ---------------------------------------------------------- montagem

  _montar() {
    const { fase } = this;
    const pose = this.rng.escolher(fase.poses.filter((p) => this.idx.pose(p)));
    this.pose = pose;
    this._posicionarCashbot(pose);
    this._posicionarMultidao();
  }

  _escalaCashbot(y, pose) {
    const asset = this.idx.pose(pose);
    return this._escalaAsset(asset, y, this.idx.alturaRel.cashbot * (FATOR_POSE[pose] ?? 1) * (this.fase.escalaCashbot ?? 1));
  }

  /** Ficaria na frente de um objeto de frente e seria cortado por ele (eles são desenhados por cima)? */
  _naFrenteDeObjeto(s) {
    return this.frente.some((f) => s.y > f.y && intersecta(s.rect, f.rect));
  }

  _fora(rect) {
    return rect.x < 0 || rect.y < 0 || rect.x + rect.w > this.largura || rect.y + rect.h > this.altura;
  }

  _noCentroInicial(rect) {
    const v = this.visaoInicial;
    if (!v) return false;
    const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
    const zona = { x: cx - v.w * EXCLUSAO_CENTRO, y: cy - v.h * EXCLUSAO_CENTRO, w: v.w * EXCLUSAO_CENTRO * 2, h: v.h * EXCLUSAO_CENTRO * 2 };
    return intersecta(rect, zona);
  }

  _posicionarCashbot(pose) {
    const asset = this.idx.pose(pose);
    const visMin = this.fase.visivelMin ?? 1;
    // objetos de frente são sempre desenhados por cima de tudo
    const frenteCobre = (s) => this.frente.filter((f) => intersecta(f.rect, s.rect));
    const candidatos = [];

    const avaliar = (x, y, origem) => {
      const s = this._sprite(asset, x, y, this._escalaCashbot(y, pose), { cashbot: true, pose });
      if (this._fora(s.rect) || this._noCentroInicial(s.rect) || this._naFrenteDeObjeto(s)) return;
      const m = this._novaMascara(s);
      const vis = this._visibilidade(m, frenteCobre(s));
      if (vis + 1e-6 < visMin) return;
      candidatos.push({ s, vis, origem });
    };

    if (pose === "espiando" && this.frente.length) {
      // meio-corpo cortado à esquerda: encosta na lateral direita de um objeto de frente
      for (let t = 0; t < 40; t++) {
        const f = this.rng.escolher(this.frente);
        const esc = this._escalaCashbot(f.y, pose);
        const pe = asset.pe[0] * esc;
        const x = f.rect.x + f.rect.w - asset.largura * esc * this.rng.entre(0.12, 0.3) + pe;
        avaliar(x, f.y - this.rng.entre(5, 40), "espiando");
      }
    } else if (visMin < 1 && this.dados.esconderijos?.length) {
      for (let t = 0; t < 80; t++) {
        const e = this.rng.escolher(this.dados.esconderijos);
        const largura = this.alturaAdulto(e.y) * 0.4;
        avaliar(e.x + this.rng.entre(-largura, largura), e.y - this.rng.entre(0, 60), "esconderijo");
      }
      // quer que ele fique escondido de verdade (mas acima do mínimo)
      const escondidos = candidatos.filter((c) => c.vis < 0.97);
      if (escondidos.length) candidatos.splice(0, candidatos.length, ...escondidos);
    }

    if (!candidatos.length) {
      for (let t = 0; t < 200 && candidatos.length < 12; t++) {
        const p = this._pontoNasZonas();
        if (p) avaliar(p.x, p.y, "zona");
      }
    }
    if (!candidatos.length) {
      this.avisos.push("não achei lugar válido para o Cashbot; usando o centro da zona");
      const z = this.zonas[0].caixa;
      const s = this._sprite(asset, (z.x0 + z.x1) / 2, z.y1 - 10, this._escalaCashbot(z.y1 - 10, pose), { cashbot: true, pose });
      candidatos.push({ s, vis: 1, origem: "reserva" });
    }

    // esconderijo: o mais perto da meta (mínimo + 15%); zona aberta: qualquer um
    const meta = Math.min(1, visMin + 0.15);
    candidatos.sort((a, b) => Math.abs(a.vis - meta) - Math.abs(b.vis - meta));
    const pool = candidatos.slice(0, Math.max(1, Math.ceil(candidatos.length / 3)));
    const escolhido = this.rng.escolher(pool);
    this.cashbot = escolhido.s;
    this.cashbot.origem = escolhido.origem;
  }

  /**
   * Pessoa para o ponto p respeitando a repetição: no máximo `limite` cópias,
   * cópias longe umas das outras. Prefere quem foi menos usado.
   */
  _escolherPessoa(pool, usos, limite, p) {
    // no desktop a tela inicial mostra a cena inteira: limita para caberem as cópias permitidas
    const minDist = Math.min(this.larguraTela * DISTANCIA_COPIA, this.largura * DISTANCIA_COPIA_MAX);
    const livres = pool.filter((a) => {
      const u = usos.get(a.id) ?? [];
      return u.length < limite && u.every((c) => Math.hypot(c.x - p.x, c.y - p.y) >= minDist);
    });
    if (!livres.length) return null;
    const menor = Math.min(...livres.map((a) => (usos.get(a.id) ?? []).length));
    return this.rng.escolher(livres.filter((a) => (usos.get(a.id) ?? []).length === menor));
  }

  _escolherImpostor(lista, p, raio) {
    let melhor = null;
    for (let t = 0; t < 6; t++) {
      const a = this.rng.escolher(lista);
      melhor = a;
      const repetido = this.figurantes.some(
        (f) => f.asset.id === a.id && Math.abs(f.x - p.x) < raio * 3 && Math.abs(f.y - p.y) < raio * 1.5);
      if (!repetido) break;
    }
    return melhor;
  }

  _posicionarMultidao() {
    const { fase } = this;
    const cb = this.cashbot;
    const visMin = fase.visivelMin ?? 1;
    const mascaraCb = this._novaMascara(cb);
    // a frente sempre cobre: já desconta da máscara de trabalho
    this._visibilidade(mascaraCb, this.frente.filter((f) => intersecta(f.rect, cb.rect)), true);
    const pontos = [{ x: cb.x, y: cb.y, r: cb.rect.h * ESPACO_MULTIDAO }];

    // pessoas disponíveis (folhas v2 do mapa) e quantas cabem sem repetir demais
    const temas = Object.keys(this.dados.multidao ?? {});
    const pool = temas.flatMap((t) => this.idx.pessoas(t));
    const limite = fase.repeticaoMax ?? (pool.length < POUCAS_PESSOAS ? REPETICAO_POUCAS : REPETICAO_PADRAO);
    const pedidasPessoas = fase.multidao ?? 0;
    const nPessoas = Math.min(pedidasPessoas, pool.length * limite);
    if (nPessoas < pedidasPessoas) {
      this.avisos.push(`multidão reduzida de ${pedidasPessoas} para ${nPessoas}: só há ${pool.length} pessoas ` +
        `diferentes e cada uma aparece no máximo ${limite}×`);
    }
    const usos = new Map();   // id -> [{x, y, espelhar}]

    const pedidos = [];
    const totalImp = Object.values(fase.iscas ?? {}).reduce((s, n) => s + n, 0);
    const nPerto = Math.round(totalImp * (fase.iscasPertoDoCashbot ?? 0));
    let k = 0;
    // impostores primeiro (são os que importam perto do Cashbot), intercalando os tipos
    const filas = Object.entries(fase.iscas ?? {}).map(([tipo, n]) => Array.from({ length: n }, () => tipo));
    while (filas.some((f) => f.length)) {
      for (const f of filas) if (f.length) pedidos.push({ tipo: "isca", subtipo: f.shift(), perto: k++ < nPerto });
    }
    for (let i = 0; i < nPessoas; i++) pedidos.push({ tipo: "pessoa" });

    const raioPerto = this.larguraTela * RAIO_PERTO;
    let pessoas = 0, impostores = 0;

    for (const pedido of pedidos) {
      let ok = false;
      for (let folga = 1; folga >= 0.45 && !ok; folga -= 0.15) {
        for (let t = 0; t < 25 && !ok; t++) {
          const p = pedido.perto
            ? this._pontoNasZonas((x, y) => Math.hypot(x - cb.x, y - cb.y) < raioPerto)
            : this._pontoNasZonas();
          if (!p) continue;

          const adulto = this.alturaAdulto(p.y);
          const raio = adulto * ESPACO_MULTIDAO;
          const livre = pontos.every((q) => {
            const d = Math.min(raio, q.r) * folga;
            return (p.x - q.x) ** 2 + ((p.y - q.y) * 2.2) ** 2 >= d * d;
          });
          if (!livre) continue;

          let asset, rel, espelhar, matiz = 0;
          if (pedido.tipo === "pessoa") {
            asset = this._escolherPessoa(pool, usos, limite, p);
            if (!asset) continue;
            rel = this._relPessoa(asset);
            const anteriores = usos.get(asset.id) ?? [];
            // 1ª aparição: lado sorteado; cópias: sempre espelhadas em relação à anterior
            espelhar = anteriores.length ? !anteriores[anteriores.length - 1].espelhar : this.rng.chance(0.5);
          } else {
            const lista = this.idx.iscas(pedido.subtipo);
            if (!lista.length) { ok = true; break; }   // sem sprites desse tipo: ignora
            asset = this._escolherImpostor(lista, p, raio);
            rel = this._relImpostor(asset);
            espelhar = !NAO_ESPELHAR.has(asset.tipo) && this.rng.chance(0.5);
            if (asset.tipo === "colorido") matiz = this.rng.escolher(MATIZES_COLORIDO);
          }
          const esc = this._escalaAsset(asset, p.y, rel) * (1 + this.rng.entre(-VARIACAO_ESCALA, VARIACAO_ESCALA));
          const s = this._sprite(asset, p.x, p.y, esc, { espelhar, matiz, grupo: asset.grupo, tipo: asset.tipo });
          if (s.rect.x + s.rect.w < 0 || s.rect.x > this.largura || this._naFrenteDeObjeto(s)) continue;

          // quem fica na frente do Cashbot não pode escondê-lo além do permitido
          if (p.y > cb.y && intersecta(s.rect, cb.rect)) {
            const vis = this._visibilidade(mascaraCb, [s]);
            if (vis + 1e-6 < visMin) continue;
            this._visibilidade(mascaraCb, [s], true);
          }
          this.figurantes.push(s);
          pontos.push({ x: p.x, y: p.y, r: raio });
          if (pedido.tipo === "pessoa") {
            usos.set(asset.id, [...(usos.get(asset.id) ?? []), { x: p.x, y: p.y, espelhar }]);
            pessoas++;
          } else impostores++;
          ok = true;
        }
      }
    }
    this.contagem = { pessoas, impostores, pessoasPedidas: pedidasPessoas, impostoresPedidos: totalImp, limite, variedade: pool.length };
    if (pessoas < nPessoas || impostores < totalImp) {
      this.avisos.push(`coloquei ${pessoas}/${nPessoas} pessoas e ${impostores}/${totalImp} impostores ` +
        "(zonas pequenas ou pouca variedade para essa densidade)");
    }
  }

  // ---------------------------------------------------------- desenho

  /** Desenha a cena no canvas offscreen. semCashbot: para a animação de acerto. */
  renderizar({ semCashbot = false } = {}) {
    const ctx = this.canvas.getContext("2d");
    ctx.clearRect(0, 0, this.largura, this.altura);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.imagens.get(this.dados.fundo), 0, 0, this.largura, this.altura);
    const ordem = [...this.figurantes, ...(semCashbot ? [] : [this.cashbot])].sort((a, b) => a.y - b.y);
    for (const s of ordem) {
      this._desenharSombra(ctx, s);
      this._desenharSprite(ctx, s);
    }
    for (const f of this.frente) {
      this._desenharSombra(ctx, f);
      this._desenharSprite(ctx, f);
    }
    if (!semCashbot) this._calcularColisao(ordem);
  }

  _calcularColisao(ordem) {
    const cb = this.cashbot;
    const m = this._novaMascara(cb);
    const n = m.canvas.width * m.canvas.height;
    const d0 = m.ctx.getImageData(0, 0, m.canvas.width, m.canvas.height).data;
    const i = ordem.indexOf(cb);
    const porCima = [...ordem.slice(i + 1), ...this.frente].filter((s) => intersecta(s.rect, cb.rect));
    this.visivel = this._visibilidade(m, porCima, true);
    const d = m.ctx.getImageData(0, 0, m.canvas.width, m.canvas.height).data;
    // alfa = pixel do Cashbot que sobra visível. Só conta se o próprio Cashbot tem alfa > 40
    // E se pelo menos metade dele não está coberta (borda semitransparente de quem está na frente
    // apaga só parte do alfa e não pode contar como acerto).
    const alfa = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const base = d0[k * 4 + 3], resto = d[k * 4 + 3];
      alfa[k] = base > ALFA_ACERTO && resto * 2 >= base ? resto : 0;
    }
    this.colisao = { x: m.x, y: m.y, w: m.canvas.width, h: m.canvas.height, alfa };
  }

  _alfaEm(x, y) {
    const c = this.colisao;
    const ix = Math.floor(x - c.x), iy = Math.floor(y - c.y);
    if (ix < 0 || iy < 0 || ix >= c.w || iy >= c.h) return 0;
    return c.alfa[iy * c.w + ix];
  }

  /** Acerto: pixel visível do Cashbot sob o toque (com tolerância em px de cena). */
  tocouCashbot(x, y, raio = 0) {
    if (this._alfaEm(x, y) > ALFA_ACERTO) return true;
    if (raio <= 0) return false;
    for (const r of [raio / 2, raio]) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        if (this._alfaEm(x + Math.cos(a) * r, y + Math.sin(a) * r) > ALFA_ACERTO) return true;
      }
    }
    return false;
  }

  /** Centro do Cashbot (para o zoom de acerto e o "estava aqui"). */
  get centroCashbot() {
    const r = this.cashbot.rect;
    return { x: r.x + r.w / 2, y: r.y + r.h / 2, raio: Math.max(r.w, r.h) * 0.6 };
  }

  /** Dados serializáveis da partida (ranking/desafio do dia numa versão futura). */
  resumo() {
    const cb = this.cashbot;
    return {
      fase: this.fase.numero, cena: this.dados.id, semente: this.semente, pose: this.pose,
      cashbot: { x: Math.round(cb.x), y: Math.round(cb.y), escala: +cb.escala.toFixed(3), origem: cb.origem },
      visivel: +this.visivel.toFixed(3), figurantes: this.figurantes.length, ...this.contagem,
    };
  }
}
