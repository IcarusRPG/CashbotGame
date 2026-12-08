// Câmera 2D: recorta e escala uma "fonte" (imagem ou canvas offscreen do tamanho da cena).
//
// Estado: (cx, cy) = ponto da cena no centro da tela; escala = px de tela (CSS) por px de cena.
// Zoom mínimo = cena inteira visível. Zoom máximo = ZOOM_MAX × "altura cheia"
// (escala em que a altura da cena preenche a tela).
//
// Controles:
//   toque: 1 dedo arrasta (com inércia), pinça dá zoom, duplo toque = zoom 2× no ponto
//   mouse: arrastar, roda = zoom no ponteiro, teclas + − 0
//   Movimento > LIMIAR_TOQUE px vira arrasto; senão vira toque (onToque).

const ZOOM_MAX = 4;
const LIMIAR_TOQUE = 8;          // px de tela
const DUPLO_TOQUE_MS = 300;
const DUPLO_TOQUE_PX = 30;
const ATRITO_MS = 325;           // constante de tempo da inércia
const VEL_MIN = 0.02;            // px/ms: abaixo disso a inércia para
const DPR_MAX = 2;               // limita resolução no celular (desempenho)

const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
const suavizar = (t) => 1 - Math.pow(1 - t, 3);

export class Camera {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onToque?: (x:number,y:number,ev:PointerEvent)=>void,
   *          desenharSobre?: (ctx:CanvasRenderingContext2D, cam:Camera)=>void,
   *          aoMudar?: (cam:Camera)=>void}} opcoes
   */
  constructor(canvas, opcoes = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.opcoes = opcoes;
    this.fonte = null;
    this.largura = 1;          // tamanho da cena
    this.altura = 1;
    this.cx = 0;
    this.cy = 0;
    this.escala = 1;
    this.vw = 1;               // tamanho da tela (CSS px)
    this.vh = 1;
    this.dpr = 1;
    this.ativa = true;

    this._ponteiros = new Map();   // id -> {x, y, x0, y0}
    this._gesto = null;            // {tipo:'arrasto'|'pinca', ...}
    this._amostras = [];           // [{t, x, y}] para a velocidade da inércia
    this._inercia = null;          // {vx, vy} em px de tela por ms
    this._animacao = null;
    this._ultimoToque = null;      // {t, x, y}
    this._sujo = true;
    this._ultimoQuadro = performance.now();

    this._ligarEventos();
    this.redimensionar();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  // ------------------------------------------------------------------ API

  /** Define a imagem/canvas da cena e enquadra conforme a orientação. */
  definirFonte(fonte, largura = fonte.width, altura = fonte.height) {
    this.fonte = fonte;
    this.largura = largura;
    this.altura = altura;
    this.enquadrarInicio();
  }

  get escalaMin() {
    return Math.min(this.vw / this.largura, this.vh / this.altura);
  }
  get escalaAlturaCheia() {
    return this.vh / this.altura;
  }
  get escalaMax() {
    return Math.max(this.escalaMin * 1.5, ZOOM_MAX * this.escalaAlturaCheia);
  }
  /** Zoom relativo à cena inteira (1 = tudo visível). */
  get zoomRelativo() {
    return this.escala / this.escalaMin;
  }

  /** Celular em pé: altura cheia (explora para os lados). Senão: cena inteira. */
  enquadrarInicio() {
    this._pararMovimento();
    const retrato = this.vh > this.vw;
    this.escala = retrato ? this.escalaAlturaCheia : this.escalaMin;
    this.cx = this.largura / 2;
    this.cy = this.altura / 2;
    this._limitarPosicao();
    this.sujar();
  }

  /** Converte ponto da tela (CSS px, relativo ao canvas) para a cena. */
  telaParaCena(px, py) {
    return {
      x: this.cx + (px - this.vw / 2) / this.escala,
      y: this.cy + (py - this.vh / 2) / this.escala,
    };
  }
  cenaParaTela(x, y) {
    return {
      x: (x - this.cx) * this.escala + this.vw / 2,
      y: (y - this.cy) * this.escala + this.vh / 2,
    };
  }

  /** Retângulo da cena visível agora. */
  get visivel() {
    const w = this.vw / this.escala, h = this.vh / this.escala;
    return { x: this.cx - w / 2, y: this.cy - h / 2, w, h };
  }

  /** Multiplica o zoom mantendo fixo o ponto de tela (px, py). */
  zoomNoPonto(fator, px = this.vw / 2, py = this.vh / 2, animado = false) {
    const alvo = limitar(this.escala * fator, this.escalaMin, this.escalaMax);
    const p = this.telaParaCena(px, py);
    const cx = p.x - (px - this.vw / 2) / alvo;
    const cy = p.y - (py - this.vh / 2) / alvo;
    if (animado) {
      this.animarPara({ cx, cy, escala: alvo }, 260);
    } else {
      this._pararMovimento();
      this.escala = alvo;
      this.cx = cx;
      this.cy = cy;
      this._limitarPosicao();
      this.sujar();
    }
  }

  /**
   * Anima até um ponto da cena. escala pode ser omitida (mantém).
   * Devolve uma Promise que resolve ao fim.
   */
  animarPara({ cx, cy, escala }, duracao = 600) {
    this._pararMovimento();
    const e1 = limitar(escala ?? this.escala, this.escalaMin, this.escalaMax);
    const fim = this._posicaoLimitada(cx, cy, e1);
    return new Promise((resolve) => {
      this._animacao = {
        t0: performance.now(), duracao,
        de: { cx: this.cx, cy: this.cy, le: Math.log(this.escala) },
        para: { cx: fim.cx, cy: fim.cy, le: Math.log(e1) },
        resolve,
      };
      this.sujar();
    });
  }

  /** Zoom animado para mostrar um ponto da cena a um zoom relativo (ex.: acerto). */
  focar(x, y, zoomRelativo = 3, duracao = 700) {
    return this.animarPara({ cx: x, cy: y, escala: this.escalaMin * zoomRelativo }, duracao);
  }

  sujar() {
    this._sujo = true;
  }

  redimensionar() {
    const r = this.canvas.getBoundingClientRect();
    const antigaMin = this.escalaMin;
    const zoomRel = this.escala / antigaMin;
    this.vw = Math.max(1, r.width);
    this.vh = Math.max(1, r.height);
    this.dpr = Math.min(DPR_MAX, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
    if (this.fonte) {
      // mantém o zoom relativo e o centro ao girar o celular
      this.escala = limitar(this.escalaMin * zoomRel, this.escalaMin, this.escalaMax);
      this._limitarPosicao();
    }
    this.sujar();
  }

  destruir() {
    this.ativa = false;
    this._desligar?.();
  }

  // ------------------------------------------------------------- interno

  _posicaoLimitada(cx, cy, escala) {
    const w = this.vw / escala, h = this.vh / escala;
    return {
      cx: w >= this.largura ? this.largura / 2 : limitar(cx, w / 2, this.largura - w / 2),
      cy: h >= this.altura ? this.altura / 2 : limitar(cy, h / 2, this.altura - h / 2),
    };
  }

  _limitarPosicao() {
    const p = this._posicaoLimitada(this.cx, this.cy, this.escala);
    const bateuX = p.cx !== this.cx, bateuY = p.cy !== this.cy;
    this.cx = p.cx;
    this.cy = p.cy;
    return { bateuX, bateuY };
  }

  _pararMovimento() {
    this._inercia = null;
    if (this._animacao) {
      this._animacao.resolve?.();
      this._animacao = null;
    }
  }

  _pontoLocal(ev) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  _ligarEventos() {
    const c = this.canvas;
    const on = (alvo, tipo, fn, opt) => {
      alvo.addEventListener(tipo, fn, opt);
      return () => alvo.removeEventListener(tipo, fn, opt);
    };
    const offs = [
      on(c, "pointerdown", (e) => this._aoApertar(e)),
      on(c, "pointermove", (e) => this._aoMover(e)),
      on(c, "pointerup", (e) => this._aoSoltar(e, false)),
      on(c, "pointercancel", (e) => this._aoSoltar(e, true)),
      on(c, "lostpointercapture", (e) => this._ponteiros.has(e.pointerId) && this._aoSoltar(e, true)),
      on(c, "wheel", (e) => this._aoRolar(e), { passive: false }),
      on(c, "contextmenu", (e) => e.preventDefault()),
      on(c, "pointerleave", () => this.opcoes.aoPairar?.(null, null)),
      // Safari: impede o zoom da página com pinça
      on(document, "gesturestart", (e) => e.preventDefault()),
      on(window, "resize", () => this.redimensionar()),
      on(window, "orientationchange", () => setTimeout(() => this.redimensionar(), 200)),
      on(window, "keydown", (e) => this._aoTeclar(e)),
    ];
    this._desligar = () => offs.forEach((f) => f());
  }

  _aoApertar(e) {
    if (!this.ativa || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ponteiro sintético/já solto */ }
    const p = this._pontoLocal(e);
    // editor: quem está por fora pode "capturar" o arrasto (mover vértice, objeto...)
    if (this._ponteiros.size === 0 && !this._externo && this.opcoes.capturar) {
      const c = this.telaParaCena(p.x, p.y);
      const alca = this.opcoes.capturar(c.x, c.y, e);
      if (alca) {
        this._pararMovimento();
        this._externo = { id: e.pointerId, alca };
        return;
      }
    }
    this._ponteiros.set(e.pointerId, { x: p.x, y: p.y, x0: p.x, y0: p.y, t0: e.timeStamp });
    this._pararMovimento();
    this._iniciarGesto();
  }

  _iniciarGesto() {
    const pts = [...this._ponteiros.values()];
    if (pts.length === 1) {
      const p = pts[0];
      this._gesto = { tipo: "arrasto", ancora: this.telaParaCena(p.x, p.y), moveu: false };
      this._amostras = [{ t: performance.now(), x: p.x, y: p.y }];
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      const meio = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this._gesto = {
        tipo: "pinca",
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        e0: this.escala,
        ancora: this.telaParaCena(meio.x, meio.y),
        moveu: true,
      };
    } else {
      this._gesto = null;
    }
  }

  _aoMover(e) {
    if (this._externo?.id === e.pointerId) {
      const q = this._pontoLocal(e);
      const c = this.telaParaCena(q.x, q.y);
      this._externo.alca.mover?.(c.x, c.y, e);
      this.sujar();
      return;
    }
    const pt = this._ponteiros.get(e.pointerId);
    if (!pt || !this._gesto) {
      if (this._ponteiros.size === 0 && this.opcoes.aoPairar) {
        const q = this._pontoLocal(e);
        const c = this.telaParaCena(q.x, q.y);
        this.opcoes.aoPairar(c.x, c.y, e);
      }
      return;
    }
    const p = this._pontoLocal(e);
    pt.x = p.x;
    pt.y = p.y;
    const g = this._gesto;

    if (g.tipo === "arrasto") {
      if (!g.moveu && Math.hypot(p.x - pt.x0, p.y - pt.y0) <= LIMIAR_TOQUE) return;
      if (!g.moveu) {
        g.moveu = true;
        this.canvas.classList.add("arrastando");
      }
      this.cx = g.ancora.x - (p.x - this.vw / 2) / this.escala;
      this.cy = g.ancora.y - (p.y - this.vh / 2) / this.escala;
      this._limitarPosicao();
      const agora = performance.now();
      this._amostras.push({ t: agora, x: p.x, y: p.y });
      while (this._amostras.length > 2 && agora - this._amostras[0].t > 100) this._amostras.shift();
    } else {
      const [a, b] = [...this._ponteiros.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const meio = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.escala = limitar(g.e0 * (d / g.d0), this.escalaMin, this.escalaMax);
      this.cx = g.ancora.x - (meio.x - this.vw / 2) / this.escala;
      this.cy = g.ancora.y - (meio.y - this.vh / 2) / this.escala;
      this._limitarPosicao();
    }
    this.sujar();
  }

  _aoSoltar(e, cancelado) {
    if (this._externo?.id === e.pointerId) {
      const alca = this._externo.alca;
      this._externo = null;
      alca.soltar?.(cancelado);
      this.sujar();
      return;
    }
    const pt = this._ponteiros.get(e.pointerId);
    if (!pt) return;
    this._ponteiros.delete(e.pointerId);
    const g = this._gesto;
    this.canvas.classList.remove("arrastando");

    if (this._ponteiros.size > 0) {
      // saiu um dedo da pinça: continua arrastando com o outro, sem virar toque
      this._iniciarGesto();
      if (this._gesto) this._gesto.moveu = true;
      return;
    }
    this._gesto = null;
    if (!g || cancelado) return;

    if (g.tipo === "arrasto" && g.moveu) {
      this._soltarComInercia();
      return;
    }
    if (g.tipo === "arrasto" && !g.moveu) {
      const p = { x: pt.x0, y: pt.y0 };
      const agora = performance.now();
      const u = this._ultimoToque;
      if (u && agora - u.t < DUPLO_TOQUE_MS && Math.hypot(p.x - u.x, p.y - u.y) < DUPLO_TOQUE_PX
          && e.pointerType !== "mouse") {
        this._ultimoToque = null;
        this._duploToque(p);
        return;
      }
      this._ultimoToque = { t: agora, x: p.x, y: p.y };
      const c = this.telaParaCena(p.x, p.y);
      this.opcoes.onToque?.(c.x, c.y, e);
    }
  }

  _duploToque(p) {
    // 2× no ponto; se já estiver no máximo, volta ao enquadramento inicial
    if (this.escala * 1.01 >= this.escalaMax) {
      const retrato = this.vh > this.vw;
      this.animarPara({ cx: this.cx, cy: this.cy, escala: retrato ? this.escalaAlturaCheia : this.escalaMin }, 300);
    } else {
      this.zoomNoPonto(2, p.x, p.y, true);
    }
  }

  _soltarComInercia() {
    const a = this._amostras;
    if (a.length < 2) return;
    const ini = a[0], fim = a[a.length - 1];
    const dt = Math.max(1, fim.t - ini.t);
    if (performance.now() - fim.t > 80) return;   // parou o dedo antes de soltar
    const vx = (fim.x - ini.x) / dt, vy = (fim.y - ini.y) / dt;
    if (Math.hypot(vx, vy) < VEL_MIN * 4) return;
    this._inercia = { vx, vy };
    this.sujar();
  }

  _aoRolar(e) {
    if (!this.ativa) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= this.vh;
    const p = this._pontoLocal(e);
    if (this.opcoes.aoRolar) {
      const c = this.telaParaCena(p.x, p.y);
      if (this.opcoes.aoRolar(c.x, c.y, dy, e)) {
        this.sujar();
        return;
      }
    }
    // trackpad (ctrl+roda) é mais sensível que a roda do mouse
    const fator = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015));
    this.zoomNoPonto(fator, p.x, p.y);
  }

  _aoTeclar(e) {
    if (!this.ativa || e.target?.closest?.("input, textarea")) return;
    if (e.key === "+" || e.key === "=") this.zoomNoPonto(1.5, undefined, undefined, true);
    else if (e.key === "-" || e.key === "_") this.zoomNoPonto(1 / 1.5, undefined, undefined, true);
    else if (e.key === "0") {
      this.animarPara({ cx: this.largura / 2, cy: this.altura / 2, escala: this.escalaMin }, 300);
    }
  }

  _passo(agora) {
    const dt = Math.min(50, agora - this._ultimoQuadro);
    this._ultimoQuadro = agora;

    const an = this._animacao;
    if (an) {
      const t = limitar((agora - an.t0) / an.duracao, 0, 1);
      const k = suavizar(t);
      this.cx = an.de.cx + (an.para.cx - an.de.cx) * k;
      this.cy = an.de.cy + (an.para.cy - an.de.cy) * k;
      this.escala = Math.exp(an.de.le + (an.para.le - an.de.le) * k);
      this._limitarPosicao();
      if (t >= 1) {
        this._animacao = null;
        an.resolve?.();
      }
      this.sujar();
    }

    const ine = this._inercia;
    if (ine) {
      this.cx -= (ine.vx * dt) / this.escala;
      this.cy -= (ine.vy * dt) / this.escala;
      const { bateuX, bateuY } = this._limitarPosicao();
      if (bateuX) ine.vx = 0;
      if (bateuY) ine.vy = 0;
      const f = Math.exp(-dt / ATRITO_MS);
      ine.vx *= f;
      ine.vy *= f;
      if (Math.hypot(ine.vx, ine.vy) < VEL_MIN) this._inercia = null;
      this.sujar();
    }
  }

  _loop(agora) {
    if (!this.ativa) return;
    this._passo(agora);
    const mexendo = !!(this._inercia || this._animacao || this._ponteiros.size);
    // ao parar de mexer, redesenha uma vez com suavização alta (nítido de novo)
    if (this._mexendo && !mexendo) this._sujo = true;
    this._mexendo = mexendo;
    if (this._sujo || this.opcoes.sempreDesenhar) {
      this._sujo = false;
      this._desenhar();
      this.opcoes.aoMudar?.(this);
    }
    requestAnimationFrame(this._loop);
  }

  _desenhar() {
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#0b3d17";
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.fonte) return;
    const s = this.escala * dpr;
    ctx.setTransform(s, 0, 0, s, dpr * (this.vw / 2 - this.cx * this.escala), dpr * (this.vh / 2 - this.cy * this.escala));
    ctx.imageSmoothingEnabled = true;
    // "high" reduzindo é caro no celular: só com a câmera parada; mexendo, "low" segura os 60 qps
    ctx.imageSmoothingQuality = this._mexendo ? "low" : this.escala < 1 ? "high" : "medium";
    // recorta só o pedaço visível da cena (menos pixels para o navegador reamostrar)
    const meiaL = this.vw / 2 / this.escala, meiaA = this.vh / 2 / this.escala;
    const x0 = Math.max(0, Math.floor(this.cx - meiaL - 2)), y0 = Math.max(0, Math.floor(this.cy - meiaA - 2));
    const x1 = Math.min(this.largura, Math.ceil(this.cx + meiaL + 2)), y1 = Math.min(this.altura, Math.ceil(this.cy + meiaA + 2));
    // (a fonte pode ter outra resolução que a cena: converte o recorte)
    const fx = (this.fonte.naturalWidth || this.fonte.width) / this.largura;
    const fy = (this.fonte.naturalHeight || this.fonte.height) / this.altura;
    if (x1 > x0 && y1 > y0) ctx.drawImage(this.fonte, x0 * fx, y0 * fy, (x1 - x0) * fx, (y1 - y0) * fy, x0, y0, x1 - x0, y1 - y0);
    this.opcoes.desenharSobre?.(ctx, this);
  }
}
