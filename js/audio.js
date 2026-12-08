// Áudio do "Cadê o CashBot?" com Web Audio API.
//
// Músicas (2 a 3 MB cada) tocam por <audio> ligado ao grafo do Web Audio: assim o
// navegador vai baixando aos poucos e não guarda 40+ MB de áudio decodificado por
// faixa (celular simples agradece). O loop é feito com DOIS elementos alternando:
// faltando 1,5 s para acabar, o outro começa do zero e os dois se cruzam (esconde a
// emenda das faixas do Suno). Jingles são curtos: esses vão decodificados para a memória.
// Os bipes (clique, erro, estrela, dica, tique) são gerados na hora, sem arquivo.
//
//   ctx ─┬─ musica (volume música) ── faixa (fade) ── <audio> A / <audio> B
//        └─ efeitos (volume efeitos) ── jingles e bipes

const CROSSFADE_LOOP = 1.5;
const VOLUME_PAUSA = 0.3;          // música abaixa durante a pausa

export class Audio {
  constructor() {
    this.ctx = null;
    this.liberado = false;
    this.volumes = { musica: 0.8, efeitos: 0.9, mudo: false };
    this.faixa = null;             // {url, ganho, elementos[2], ativo, timer}
    this.desejada = null;          // faixa pedida antes do 1º toque (toca quando liberar)
    this.pre = new Map();          // url -> <audio> pré-carregado (próxima fase)
    this.buffers = new Map();      // url -> Promise<AudioBuffer> (jingles)
    this._abafada = false;
  }

  // ---------------------------------------------------------------- base

  _garantirCtx() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.gMusica = this.ctx.createGain();
    this.gEfeitos = this.ctx.createGain();
    this.gMusica.connect(this.ctx.destination);
    this.gEfeitos.connect(this.ctx.destination);
    this._aplicarVolumes(0);
    return this.ctx;
  }

  /** Chamar dentro de um toque/clique: navegadores só liberam som depois de um gesto. */
  desbloquear() {
    const ctx = this._garantirCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (!this.liberado) {
      this.liberado = true;
      // iOS: um buffer mudo tocado no gesto destrava o áudio de vez
      const b = ctx.createBuffer(1, 1, 22050);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
      if (this.desejada) {
        const { url, fade } = this.desejada;
        this.desejada = null;
        this.musica(url, fade);
      }
    }
  }

  definirVolumes({ musica, efeitos, mudo }) {
    this.volumes = { musica, efeitos, mudo };
    this._aplicarVolumes(0.08);
  }

  _aplicarVolumes(rampa) {
    if (!this.ctx) return;
    const { musica, efeitos, mudo } = this.volumes;
    const alvoM = mudo ? 0 : musica * (this._abafada ? VOLUME_PAUSA : 1);
    const alvoE = mudo ? 0 : efeitos;
    const t = this.ctx.currentTime;
    for (const [g, v] of [[this.gMusica, alvoM], [this.gEfeitos, alvoE]]) {
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(v * v, t + rampa);   // curva quadrática soa mais natural
    }
  }

  /** Pausa do jogo: música baixinha, efeitos normais. */
  abafar(sim) {
    this._abafada = sim;
    this._aplicarVolumes(0.25);
  }

  /** Aba escondida / app em segundo plano: silêncio total, retoma de onde parou. */
  emSegundoPlano(sim) {
    if (!this.ctx) return;
    const els = this.faixa?.elementos ?? [];
    if (sim) {
      els.forEach((e) => e.pause());
      this.ctx.suspend().catch(() => {});
    } else if (this.liberado) {
      this.ctx.resume().catch(() => {});
      if (this.faixa) this.faixa.elementos[this.faixa.ativo].play().catch(() => {});
    }
  }

  // ---------------------------------------------------------------- músicas

  /** Pré-carrega uma música (só baixa; não decodifica tudo na memória). */
  preCarregar(url) {
    if (!url || this.pre.has(url) || this.faixa?.url === url) return;
    const el = this._novoElemento(url);
    this.pre.set(url, el);
    // guarda no máximo 3 (as outras o navegador descarta)
    while (this.pre.size > 3) this.pre.delete(this.pre.keys().next().value);
  }

  _novoElemento(url) {
    const el = new window.Audio();
    el.preload = "auto";
    el.crossOrigin = "anonymous";
    el.src = url;
    return el;
  }

  /**
   * Troca a música com crossfade de `fade` segundos. Mesma faixa já tocando: não faz nada.
   * Antes do primeiro toque, só anota o pedido.
   */
  musica(url, fade = 1.5) {
    if (!url) return this.pararMusica(fade);
    if (!this.liberado || !this._garantirCtx()) {
      this.desejada = { url, fade };
      return;
    }
    if (this.faixa?.url === url) return;
    this.pararMusica(fade);

    const ctx = this.ctx;
    const ganho = ctx.createGain();
    ganho.gain.value = 0;
    ganho.connect(this.gMusica);
    const t = ctx.currentTime;
    ganho.gain.setValueAtTime(0, t);
    ganho.gain.linearRampToValueAtTime(1, t + Math.max(0.05, fade));

    const primeiro = this.pre.get(url) ?? this._novoElemento(url);
    this.pre.delete(url);
    const faixa = { url, ganho, elementos: [], ganhosEl: [], ativo: 0, timer: 0, trocando: false };
    for (const el of [primeiro, this._novoElemento(url)]) {
      const g = ctx.createGain();
      g.gain.value = 0;
      ctx.createMediaElementSource(el).connect(g);
      g.connect(ganho);
      faixa.elementos.push(el);
      faixa.ganhosEl.push(g);
    }
    faixa.ganhosEl[0].gain.value = 1;
    this.faixa = faixa;
    primeiro.currentTime = 0;
    primeiro.play().catch((e) => console.warn("música não tocou:", e?.message));

    // vigia o fim para cruzar com o outro elemento
    faixa.timer = setInterval(() => this._vigiarLoop(faixa), 150);
    primeiro.addEventListener("ended", () => this._cruzar(faixa, 0.05));
    faixa.elementos[1].addEventListener("ended", () => this._cruzar(faixa, 0.05));
  }

  _vigiarLoop(faixa) {
    if (this.faixa !== faixa || faixa.trocando) return;
    const el = faixa.elementos[faixa.ativo];
    if (!el.duration || el.paused) return;
    if (el.duration - el.currentTime <= CROSSFADE_LOOP) this._cruzar(faixa, el.duration - el.currentTime);
  }

  _cruzar(faixa, dur) {
    if (this.faixa !== faixa || faixa.trocando) return;
    faixa.trocando = true;
    const ctx = this.ctx;
    const de = faixa.ativo, para = 1 - de;
    const elDe = faixa.elementos[de], elPara = faixa.elementos[para];
    const gDe = faixa.ganhosEl[de], gPara = faixa.ganhosEl[para];
    const t = ctx.currentTime;
    const d = Math.max(0.05, Math.min(CROSSFADE_LOOP, dur));
    elPara.currentTime = 0;
    elPara.play().catch(() => {});
    gPara.gain.cancelScheduledValues(t);
    gPara.gain.setValueAtTime(0, t);
    gPara.gain.linearRampToValueAtTime(1, t + d);
    gDe.gain.cancelScheduledValues(t);
    gDe.gain.setValueAtTime(gDe.gain.value, t);
    gDe.gain.linearRampToValueAtTime(0, t + d);
    faixa.ativo = para;
    setTimeout(() => {
      elDe.pause();
      faixa.trocando = false;
    }, d * 1000 + 100);
  }

  pararMusica(fade = 1) {
    this.desejada = null;
    const f = this.faixa;
    if (!f) return;
    this.faixa = null;
    clearInterval(f.timer);
    const t = this.ctx.currentTime;
    f.ganho.gain.cancelScheduledValues(t);
    f.ganho.gain.setValueAtTime(f.ganho.gain.value, t);
    f.ganho.gain.linearRampToValueAtTime(0, t + Math.max(0.03, fade));
    setTimeout(() => {
      f.elementos.forEach((e) => { e.pause(); e.removeAttribute("src"); e.load(); });
      f.ganho.disconnect();
    }, Math.max(0.03, fade) * 1000 + 150);
  }

  // ---------------------------------------------------------------- jingles

  _buffer(url) {
    if (!this.buffers.has(url)) {
      const ctx = this._garantirCtx();
      const p = fetch(url)
        .then((r) => r.arrayBuffer())
        .then((ab) => new Promise((ok, erro) => ctx.decodeAudioData(ab, ok, erro)))
        .catch((e) => { console.warn(`áudio ${url}:`, e); this.buffers.delete(url); return null; });
      this.buffers.set(url, p);
    }
    return this.buffers.get(url);
  }

  preCarregarJingle(url) {
    if (url && this._garantirCtx()) this._buffer(url);
  }

  async jingle(url) {
    if (!this.liberado || !url) return;
    const buf = await this._buffer(url);
    if (!buf) return;
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.connect(this.gEfeitos);
    s.start();
  }

  // ---------------------------------------------------------------- bipes

  /** Nota curta: freq (Hz) ou [de, para], tipo de onda, duração, volume, atraso. */
  _nota(freq, { tipo = "sine", dur = 0.12, vol = 0.3, atraso = 0 } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + atraso;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = tipo;
    const [f0, f1] = Array.isArray(freq) ? freq : [freq, freq];
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.gEfeitos);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  bipe(tipo, atraso = 0) {
    if (!this.liberado || !this.ctx || this.ctx.state !== "running") return;
    switch (tipo) {
      case "clique":
        this._nota([900, 650], { tipo: "triangle", dur: 0.07, vol: 0.18, atraso });
        break;
      case "erro":
        this._nota([220, 140], { tipo: "square", dur: 0.22, vol: 0.12, atraso });
        this._nota([180, 110], { tipo: "sawtooth", dur: 0.22, vol: 0.06, atraso: atraso + 0.02 });
        break;
      case "estrela":
        this._nota(988, { tipo: "triangle", dur: 0.16, vol: 0.25, atraso });
        this._nota(1319, { tipo: "triangle", dur: 0.28, vol: 0.22, atraso: atraso + 0.07 });
        break;
      case "dica":
        this._nota(784, { dur: 0.18, vol: 0.25, atraso });
        this._nota(1175, { dur: 0.3, vol: 0.22, atraso: atraso + 0.12 });
        break;
      case "tique":
        this._nota(1400, { tipo: "square", dur: 0.04, vol: 0.08, atraso });
        break;
      case "desbloqueio":
        [659, 784, 988, 1319].forEach((f, i) => this._nota(f, { tipo: "triangle", dur: 0.18, vol: 0.2, atraso: atraso + i * 0.08 }));
        break;
    }
  }
}
