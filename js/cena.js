// Montagem da cena: fundo + multidão + iscas + Cashbot + objetos de frente,
// desenhada uma vez num canvas offscreen. Guarda a máscara de colisão do
// Cashbot já descontando tudo o que fica por cima dele (oclusão).

import { Rng } from "./rng.js";

const ALFA_ACERTO = 40;             // alfa mínimo para contar como pixel do Cashbot
const VARIACAO_ESCALA = 0.08;       // ±8% nos figurantes
const FATOR_BUSTO = 0.62;           // sprite sem pernas (estádio) representa ~62% de uma pessoa
const ESPACO_MULTIDAO = 0.42;       // distância mínima ≈ 0,42 × altura da pessoa no ponto
const EXCLUSAO_CENTRO = 0.15;       // ±15% do centro da visão inicial

// Altura de cada pose em relação a um adulto em pé (os sprites vêm todos com 512 px)
const FATOR_POSE = {
  acenando: 1, comemorando: 1.05, costas_olhando: 1, dormindo: 0.72, espiando: 0.95,
  lado: 1, lupa: 0.8, pipoca: 1, sentado: 0.72, coracao: 1, placa: 1.15,
};
// Sprites com texto não podem ser espelhados (o "cashcash" ficaria ao contrário)
const NAO_ESPELHAR = new Set(["cashbot", "quase"]);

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

// ------------------------------------------------------------------ assets

/** Índice do manifest por grupo/tipo/tema. */
export function indexarManifest(manifest) {
  const todos = Object.values(manifest.assets);
  const porCaminho = new Map(todos.map((a) => [a.caminho, a]));
  return {
    manifest,
    porCaminho,
    porId: manifest.assets,
    pessoas: (tema) => todos.filter((a) => a.grupo === "pessoa" && a.tema === tema),
    iscas: (tipo) => todos.filter((a) => a.grupo === "isca" && a.tipo === tipo),
    pose: (pose) => manifest.assets[`cashbot_${pose}`],
  };
}

/** Caminhos de todas as imagens que a fase precisa. */
export function assetsDaFase(fase, cena, idx) {
  const lista = new Set([cena.fundo]);
  cena.frente.forEach((f) => lista.add(f.img));
  Object.keys(cena.multidao).forEach((t) => idx.pessoas(t).forEach((a) => lista.add(a.caminho)));
  Object.keys(fase.iscas).forEach((t) => idx.iscas(t).forEach((a) => lista.add(a.caminho)));
  fase.poses.forEach((p) => idx.pose(p) && lista.add(idx.pose(p).caminho));
  if (idx.pose("comemorando")) lista.add(idx.pose("comemorando").caminho);
  return [...lista];
}

// ------------------------------------------------------------------ cena

export class Cena {
  /**
   * @param {object} p
   * @param {object} p.fase       entrada de data/fases.json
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
    this.visaoInicial = visaoInicial;
    this.avisos = [];

    this.zonas = cena.zonas.map((z) => ({ pol: z.poligono, area: areaPoligono(z.poligono), caixa: caixaPoligono(z.poligono) }));
    this.frente = cena.frente.map((f) => this._objetoFrente(f)).filter(Boolean);
    this.figurantes = [];
    this.cashbot = null;

    this._montar();
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.largura;
    this.canvas.height = this.altura;
    this.renderizar();
  }

  /** Escala de uma pessoa em pé com o pé na altura y (perspectiva). */
  escalaEm(y) {
    const { horizonteY, escalaLonge, escalaPerto } = this.dados;
    const t = Math.min(1, Math.max(0, (y - horizonteY) / (this.altura - horizonteY)));
    return escalaLonge + (escalaPerto - escalaLonge) * t;
  }

  // ---------------------------------------------------------- sprites

  _sprite(asset, x, y, escala, extra = {}) {
    const img = this.imagens.get(asset.caminho);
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
    return this._sprite(asset, f.x, f.y, f.escala ?? 1, { camada: "frente" });
  }

  _desenharSprite(ctx, s, deslocX = 0, deslocY = 0) {
    const pe = s.asset.pe ?? s.asset.base ?? [s.asset.largura / 2, s.asset.altura];
    ctx.save();
    ctx.translate(s.x - deslocX, s.y - deslocY);
    ctx.scale(s.espelhar ? -s.escala : s.escala, s.escala);
    ctx.drawImage(s.img, -pe[0], -pe[1], s.asset.largura, s.asset.altura);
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

  _naZona(x, y) {
    return this.zonas.some((z) => dentroPoligono(x, y, z.pol));
  }

  // ---------------------------------------------------------- oclusão

  _novaMascara(s) {
    const r = s.rect;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(r.w));
    c.height = Math.max(1, Math.ceil(r.h));
    const ctx = c.getContext("2d", { willReadFrequently: true });
    this._desenharSprite(ctx, s, r.x, r.y);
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
    for (const s of cobertores) this._desenharSprite(alvo.ctx, s, mascara.x, mascara.y);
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
    return this.escalaEm(y) * (this.fase.escalaCashbot ?? 1) * (FATOR_POSE[pose] ?? 1);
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
    const frenteCobre = (s) => this.frente.filter((f) => intersecta(f.rect, s.rect));
    const candidatos = [];

    const avaliar = (x, y, origem) => {
      const s = this._sprite(asset, x, y, this._escalaCashbot(y, pose), { cashbot: true, pose });
      if (this._fora(s.rect) || this._noCentroInicial(s.rect)) return;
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
        const largura = 512 * this.escalaEm(e.y) * 0.8;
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

  _escolherAsset(lista, x, y, raio) {
    let melhor = null;
    for (let t = 0; t < 6; t++) {
      const a = this.rng.escolher(lista);
      melhor = a;
      const repetido = this.figurantes.some(
        (f) => f.asset.id === a.id && Math.abs(f.x - x) < raio * 3 && Math.abs(f.y - y) < raio * 1.5);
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

    const pedidos = [];
    for (let i = 0; i < (fase.multidao ?? 0); i++) pedidos.push({ tipo: "pessoa" });
    for (const [tipo, n] of Object.entries(fase.iscas ?? {})) {
      for (let i = 0; i < n; i++) pedidos.push({ tipo: "isca", subtipo: tipo });
    }
    // iscas primeiro (são as que importam perto do Cashbot)
    pedidos.sort((a, b) => (a.tipo === "isca" ? -1 : 0) - (b.tipo === "isca" ? -1 : 0));

    const perto = fase.iscasPertoDoCashbot ?? 0;
    const raioPerto = cb.rect.h * 3;
    let colocados = 0;

    for (const pedido of pedidos) {
      let ok = false;
      for (let folga = 1; folga >= 0.45 && !ok; folga -= 0.15) {
        for (let t = 0; t < 25 && !ok; t++) {
          const pertoDele = pedido.tipo === "isca" && this.rng.chance(perto);
          const p = pertoDele
            ? this._pontoNasZonas((x, y) => Math.hypot(x - cb.x, (y - cb.y) * 1.6) < raioPerto)
            : this._pontoNasZonas();
          if (!p) continue;

          const escBase = this.escalaEm(p.y);
          let lista, escala;
          if (pedido.tipo === "pessoa") {
            const tema = this.rng.sortearPeso(this.dados.multidao);
            lista = this.idx.pessoas(tema);
            escala = escBase;
          } else {
            lista = this.idx.iscas(pedido.subtipo);
            escala = escBase * (fase.escalaCashbot ?? 1);
          }
          if (!lista.length) { ok = true; break; }   // sem sprites desse tipo: ignora
          const raio = 512 * escala * ESPACO_MULTIDAO;
          const livre = pontos.every((q) => {
            const d = Math.min(raio, q.r) * folga;
            return (p.x - q.x) ** 2 + ((p.y - q.y) * 2.2) ** 2 >= d * d;
          });
          if (!livre) continue;

          const asset = this._escolherAsset(lista, p.x, p.y, raio);
          let esc = escala * (1 + this.rng.entre(-VARIACAO_ESCALA, VARIACAO_ESCALA));
          if (asset.cortadoEmbaixo) esc *= FATOR_BUSTO;
          const espelhar = !NAO_ESPELHAR.has(asset.tipo) && this.rng.chance(0.5);
          const s = this._sprite(asset, p.x, p.y, esc, { espelhar, grupo: asset.grupo, tipo: asset.tipo });
          if (s.rect.x + s.rect.w < 0 || s.rect.x > this.largura) continue;

          // quem fica na frente do Cashbot não pode escondê-lo além do permitido
          if (p.y > cb.y && intersecta(s.rect, cb.rect)) {
            const vis = this._visibilidade(mascaraCb, [s]);
            if (vis + 1e-6 < visMin) continue;
            this._visibilidade(mascaraCb, [s], true);
          }
          this.figurantes.push(s);
          pontos.push({ x: p.x, y: p.y, r: raio });
          colocados++;
          ok = true;
        }
      }
    }
    if (colocados < pedidos.length) {
      this.avisos.push(`coloquei ${colocados} de ${pedidos.length} figurantes (zonas pequenas para essa densidade)`);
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
    for (const s of ordem) this._desenharSprite(ctx, s);
    for (const f of this.frente) this._desenharSprite(ctx, f);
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

  /** Dados serializáveis da partida (ranking/desafio do dia na fase 2). */
  resumo() {
    const cb = this.cashbot;
    return {
      fase: this.fase.numero, cena: this.dados.id, semente: this.semente, pose: this.pose,
      cashbot: { x: Math.round(cb.x), y: Math.round(cb.y), escala: +cb.escala.toFixed(3), origem: cb.origem },
      visivel: +this.visivel.toFixed(3), figurantes: this.figurantes.length,
    };
  }
}
