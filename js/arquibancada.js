// Cena do tipo "arquibancada" (Estádio): fileiras retas de cadeiras vistas de frente.
// Quem está numa fileira fica com as pernas escondidas atrás dos encostos da fileira da
// frente: a faixa de encosto de cada fileira é redesenhada, recortada do próprio fundo,
// por cima dos personagens da fileira de trás (encaixa pixel a pixel, sem borda).
//
// data/cenas/estadio.json:
//   fileiras: [{ id, encosto: polígono, peY, alturaAdulto, lugares: [[x0, x1], ...] }]
//   escadas:  [{ pontos: [[xTopo, yTopo], [xBase, yBase]], largura, alturaTopo, alturaBase, degraus: [y...] }]
//   frente:   [{ img, fileira, x, escala }]   (desenhados junto com a fileira, por x)

import { Cena } from "./cena.js";

// distância entre torcedores (× altura do adulto) e fração de lugares vazios, por dificuldade.
// Uma cadeira tem ~0,22 × a altura do adulto: no Difícil o estádio fica lotado (ombro a ombro).
const ESPACO_FILEIRA = { facil: 0.34, normal: 0.24, dificil: 0.18 };
const VAOS = { facil: [0.12, 0.2], normal: [0.1, 0.15], dificil: [0.1, 0.12] };
const VARIACAO_ESCALA = 0.06;
const VARIACAO_Y = 4;               // px: ninguém fica alinhado demais
const CORTE_TOPO_MAX = 0.08;        // na fileira de cima, até 8% pode sair pela borda (adulto não cabe: fica criança/robô)
const REPETICAO = 3;
const POUCAS_PESSOAS_EXTRA = 0.2;   // até 20% de outro mapa (multidaoExtra) se faltar variedade
const DISTANCIA_COPIA = 0.4;        // cópias na mesma fileira: 40% da largura da tela inicial...
const DISTANCIA_COPIA_MAX = 0.28;   // ... sem passar de 28% da largura da cena
const SOMBRA_ENCOSTO = { alfa: 0.2, altura: 12, largura: 0.7 };
const ESPACO_ESCADA = 0.55;         // entre duas pessoas na mesma escada (× altura)
const POSES_SO_ESCADA = new Set(["sentado", "dormindo"]);
const AZUL = [185, 250];
const MATIZES_COLORIDO = [0, 0, 35, 150, 210, 290];
const NAO_ESPELHAR = new Set(["cashbot", "quase"]);
const ALFA_ACERTO = 40;

const intersecta = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const lerp = (a, b, t) => a + (b - a) * t;

/** Azul predominante (manifest: matiz e fracaoAzul, calculados pelo preparar_assets.py). */
export function ehAzul(asset, matizExtra = 0) {
  if (asset?.matiz == null) return false;
  const m = (((asset.matiz + matizExtra) % 360) + 360) % 360;
  return (m >= AZUL[0] && m <= AZUL[1]) || (!matizExtra && (asset.fracaoAzul ?? 0) > 0.35);
}

export class CenaArquibancada extends Cena {
  // ---------------------------------------------------------- geometria

  _prepararGeometria() {
    const d = this.dados;
    this.fileiras = [...(d.fileiras ?? [])].sort((a, b) => a.id - b.id).map((f, i) => {
      const ys = f.encosto.map((p) => p[1]);
      return { ...f, i, y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    this.escadas = (d.escadas ?? []).map((e, i) => {
      const [[xa, ya], [xb, yb]] = [...e.pontos].sort((p, q) => p[1] - q[1]);
      return { ...e, i, xa, ya, xb, yb, largura: e.largura ?? 240 };
    });
  }

  /** Centro da escada na altura y. */
  _xEscada(e, y) {
    return lerp(e.xa, e.xb, (y - e.ya) / (e.yb - e.ya || 1));
  }

  _alturaEscada(e, y) {
    return lerp(e.alturaTopo, e.alturaBase, Math.min(1, Math.max(0, (y - e.ya) / (e.yb - e.ya || 1))));
  }

  /** Altura de um adulto com o pé em y: interpolada entre as linhas de pé das fileiras. */
  alturaAdulto(y) {
    const f = this.fileiras;
    if (!f?.length) return super.alturaAdulto(y);
    if (y <= f[0].peY) return f[0].alturaAdulto;
    for (let k = 1; k < f.length; k++) {
      if (y <= f[k].peY) return lerp(f[k - 1].alturaAdulto, f[k].alturaAdulto, (y - f[k - 1].peY) / (f[k].peY - f[k - 1].peY));
    }
    return f[f.length - 1].alturaAdulto;
  }

  /** Caminho da faixa de encosto (sem os corredores das escadas, que não têm cadeira na frente). */
  _caminhoEncosto(ctx, fil, dx = 0, dy = 0) {
    ctx.beginPath();
    fil.encosto.forEach(([x, y], j) => (j ? ctx.lineTo(x - dx, y - dy) : ctx.moveTo(x - dx, y - dy)));
    ctx.closePath();
    for (const e of this.escadas) {
      const m = e.largura / 2;
      const xa = this._xEscada(e, fil.y0), xb = this._xEscada(e, fil.y1);
      ctx.moveTo(xa - m - dx, fil.y0 - 1 - dy);
      ctx.lineTo(xb - m - dx, fil.y1 + 1 - dy);
      ctx.lineTo(xb + m - dx, fil.y1 + 1 - dy);
      ctx.lineTo(xa + m - dx, fil.y0 - 1 - dy);
      ctx.closePath();
    }
  }

  // ---------------------------------------------------------- sprites

  _sprite(asset, x, y, escala, extra = {}) {
    // o Cashbot nunca recebe filtro de cor
    if (!extra.cashbot) return super._sprite(asset, x, y, escala, extra);
    const grade = this.grade;
    this.grade = null;
    try { return super._sprite(asset, x, y, escala, extra); } finally { this.grade = grade; }
  }

  _objetoFrente(f) {
    if (!this.fileiras) return null;   // chamado pelo construtor da Cena antes das fileiras: o _montar refaz
    const asset = this.idx.porCaminho.get(f.img);
    const fil = this.fileiras.find((r) => r.id === f.fileira);
    if (!asset || !this.imagens.get(f.img) || !fil) {
      this.avisos.push(`objeto de frente inválido: ${f.img} (fileira ${f.fileira})`);
      return null;
    }
    const y = f.y ?? fil.peY;
    const esc = (fil.alturaAdulto * (asset.alturaRel ?? 0.6) * (f.escala ?? 1)) / asset.altura;
    const s = this._sprite(asset, f.x, y, esc, { camada: "frente", espelhar: !!f.espelhar });
    s.fileira = fil;
    s.ordem = this._ordemFileira(fil, f.x);
    return s;
  }

  // ordem de desenho: k*1000 = encosto da fileira k; +100.. = escada; +500.. = fileira k por x
  _ordemFileira(fil, x) { return (fil.i + 1) * 1000 + 500 + x / 10; }
  _ordemEncosto(fil) { return (fil.i + 1) * 1000; }
  _ordemEscada(y) {
    const k = this.fileiras.findIndex((f) => y <= f.peY);
    return ((k < 0 ? this.fileiras.length : k) + 1) * 1000 + 100 + y / 100;
  }

  // ---------------------------------------------------------- vagas

  /** Lugares das fileiras com espaçamento mínimo e 10–20% de vãos vazios. */
  _vagasFileiras() {
    const vagas = [];
    const [v0, v1] = VAOS[this.fase.dificuldade] ?? VAOS.facil;
    const vazio = this.rng.entre(v0, v1);
    this.espaco = this.fase.espacoFileira ?? ESPACO_FILEIRA[this.fase.dificuldade] ?? ESPACO_FILEIRA.facil;
    for (const fil of this.fileiras) {
      const passo = fil.alturaAdulto * this.espaco;
      for (const [x0, x1] of fil.lugares ?? []) {
        let x = x0 + passo * this.rng.entre(0.3, 0.6);
        while (x <= x1) {
          if (!this.rng.chance(vazio)) vagas.push({ tipo: "fileira", fil, x, y: fil.peY + this.rng.entre(-VARIACAO_Y, VARIACAO_Y) });
          x += passo * this.rng.entre(1.0, 1.18);
        }
      }
    }
    return vagas;
  }

  /** Vaga na escada: o pé fica na borda de um degrau (escadas.degraus), nunca no meio dele. */
  _vagaEscada(e) {
    const degraus = (e.degraus ?? []).filter((y) => y >= e.ya && y <= e.yb);
    const y = degraus.length ? this.rng.escolher(degraus) + this.rng.entre(-3, 3) : this.rng.entre(e.ya, e.yb);
    return { tipo: "escada", escada: e, x: this._xEscada(e, y) + this.rng.entre(-0.18, 0.18) * e.largura, y };
  }

  /** Monta o sprite numa vaga (fileira ou escada) com a altura relativa `rel`. */
  _spriteNaVaga(asset, vaga, rel, extra = {}, variar = true) {
    const base = vaga.tipo === "escada" ? this._alturaEscada(vaga.escada, vaga.y) : vaga.fil.alturaAdulto;
    const v = variar ? 1 + this.rng.entre(-VARIACAO_ESCALA, VARIACAO_ESCALA) : 1;
    const s = this._sprite(asset, vaga.x, vaga.y, (base * rel * v) / asset.altura, extra);
    s.vaga = vaga;
    s.fileira = vaga.fil ?? null;
    s.ordem = vaga.tipo === "escada" ? this._ordemEscada(vaga.y) : this._ordemFileira(vaga.fil, vaga.x);
    return s;
  }

  /** Cabe na cena? Embaixo pode cortar (a fileira 7 pisa fora da imagem); em cima só figurante da fileira. */
  _cabe(s, podeCortarTopo) {
    const r = s.rect;
    if (r.x < 0 || r.x + r.w > this.largura) return false;
    if (r.y < 0 && !(podeCortarTopo && -r.y <= r.h * CORTE_TOPO_MAX)) return false;
    return true;
  }

  // ---------------------------------------------------------- oclusão

  /** O que é desenhado depois de `s` e encosta nele: encostos e sprites. */
  _cobertoresDe(s, sprites) {
    const lista = [];
    for (const fil of this.fileiras) {
      if (this._ordemEncosto(fil) > s.ordem && fil.y0 < s.rect.y + s.rect.h && fil.y1 > s.rect.y) lista.push({ encosto: fil });
    }
    for (const o of sprites) if (o !== s && o.ordem > s.ordem && intersecta(o.rect, s.rect)) lista.push(o);
    return lista;
  }

  /** Apaga da máscara o que cobre o sprite (encostos, sprites, e o que sai da cena). */
  _cobrir(mascara, cobertores) {
    const ctx = mascara.ctx;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    for (const c of cobertores) {
      if (c.encosto) {
        this._caminhoEncosto(ctx, c.encosto, mascara.x, mascara.y);
        ctx.fill("evenodd");
      } else {
        this._desenharSprite(ctx, c, mascara.x, mascara.y, true);
      }
    }
    // fora da imagem não aparece
    const { width: w, height: h } = mascara.canvas;
    ctx.fillRect(-mascara.x - 1e4, -1e4, 1e4, 3e4);
    ctx.fillRect(this.largura - mascara.x, -1e4, 1e4, 3e4);
    ctx.fillRect(-1e4, -mascara.y - 1e4, 3e4, 1e4);
    ctx.fillRect(-1e4, this.altura - mascara.y, 3e4, 1e4);
    ctx.restore();
    return w && h ? mascara.total : 0;
  }

  _visivelCom(s, cobertores) {
    const m = this._novaMascara(s);
    if (!m.total) return 0;
    this._cobrir(m, cobertores);
    return this._contarPixels(m.ctx, m.canvas) / m.total;
  }

  // ---------------------------------------------------------- montagem

  _montar() {
    this._prepararGeometria();
    // objetos de frente dependem das fileiras (o construtor da Cena os montou antes)
    this.frente = (this.dados.frente ?? []).map((f) => this._objetoFrente(f)).filter(Boolean);
    const { fase } = this;
    const poses = fase.poses.filter((p) => this.idx.pose(p));
    this.pose = this.rng.escolher(poses);
    // objetos ocupam o lugar deles na fileira: ninguém fica no mesmo trecho
    this.vagas = this._vagasFileiras().filter((v) => !this.frente.some((f) => f.fileira === v.fil &&
      v.x > f.rect.x - v.fil.alturaAdulto * 0.12 && v.x < f.rect.x + f.rect.w + v.fil.alturaAdulto * 0.12));
    this._posicionarCashbot(this.pose);
    this._posicionarMultidao();
  }

  _posicionarCashbot(pose) {
    const asset = this.idx.pose(pose);
    const visMin = this.fase.visivelMin ?? 1;
    const rel = this.idx.alturaRel.cashbot;
    const soEscada = POSES_SO_ESCADA.has(pose) || !this.vagas.length;
    const candidatos = [];
    const avaliar = (vaga) => {
      const s = this._spriteNaVaga(asset, vaga, rel, { cashbot: true, pose }, false);
      if (!this._cabe(s, false) || this._noCentroInicial(s.rect)) return;
      const vis = this._visivelCom(s, this._cobertoresDe(s, this.frente));
      if (vis + 1e-6 < visMin) return;
      candidatos.push({ s, vis, vaga });
    };
    if (!soEscada) {
      for (const vaga of this.rng.embaralhar([...this.vagas]).slice(0, 40)) avaliar(vaga);
    }
    if (this.escadas.length && (soEscada || !candidatos.length || this.rng.chance(0.15))) {
      for (let t = 0; t < 40; t++) avaliar(this._vagaEscada(this.rng.escolher(this.escadas)));
    }
    if (!candidatos.length) {
      this.avisos.push(`não achei lugar para o Cashbot (${pose}, visível ≥ ${visMin}); usando o melhor possível`);
      for (const vaga of this.vagas.slice(0, 30)) {
        const s = this._spriteNaVaga(asset, vaga, rel, { cashbot: true, pose }, false);
        if (this._cabe(s, false)) candidatos.push({ s, vis: this._visivelCom(s, this._cobertoresDe(s, this.frente)), vaga });
      }
      candidatos.sort((a, b) => b.vis - a.vis);
      candidatos.splice(1);
    }
    // perto da meta (mínimo + 15%) quando ele pode ficar escondido
    const meta = Math.min(1, visMin + 0.15);
    candidatos.sort((a, b) => Math.abs(a.vis - meta) - Math.abs(b.vis - meta));
    const escolhido = this.rng.escolher(candidatos.slice(0, Math.max(1, Math.ceil(candidatos.length / 3))));
    this.cashbot = escolhido.s;
    this.cashbot.origem = escolhido.vaga.tipo;
    this.vagas = this.vagas.filter((v) => v !== escolhido.vaga && !(v.fil === escolhido.vaga.fil &&
      Math.abs(v.x - escolhido.vaga.x) < escolhido.vaga.fil.alturaAdulto * Math.max(this.espaco, 0.3) * 0.9));
  }

  /** Pessoas permitidas: sem azul predominante (camuflaria nas cadeiras). */
  _poolPessoas() {
    const temas = Object.keys(this.dados.multidao ?? {});
    const principal = temas.flatMap((t) => this.idx.pessoas(t)).filter((a) => !ehAzul(a));
    const extra = Object.keys(this.dados.multidaoExtra ?? {}).flatMap((t) => this.idx.pessoas(t)).filter((a) => !ehAzul(a));
    return { principal, extra };
  }

  _impostoresPermitidos(tipo) {
    const dificil = this.fase.dificuldade === "dificil";
    return this.idx.iscas(tipo).filter((a) => dificil || !ehAzul(a));
  }

  _posicionarMultidao() {
    const { fase } = this;
    const cb = this.cashbot;
    const visMin = fase.visivelMin ?? 1;
    const mascaraCb = this._novaMascara(cb);
    this._cobrir(mascaraCb, this._cobertoresDe(cb, this.frente));

    const { principal, extra } = this._poolPessoas();
    const pedidas = fase.multidao ?? 0;
    const totalImp = Object.values(fase.iscas ?? {}).reduce((s, n) => s + n, 0);
    const nEscada = Math.min(fase.pessoasEscada ?? 0, this.escadas.length ? 99 : 0);
    const maxExtra = Math.floor(pedidas * POUCAS_PESSOAS_EXTRA);
    const capVariedade = principal.length * REPETICAO + Math.min(maxExtra, extra.length * REPETICAO);
    const vagasLivres = this.vagas.length;
    const nFileira = Math.max(0, pedidas - nEscada);
    const cabem = Math.min(nFileira, capVariedade, Math.max(0, vagasLivres - totalImp));
    if (cabem < nFileira) {
      this.avisos.push(`multidão reduzida de ${pedidas} para ${cabem + nEscada}: ` +
        `${vagasLivres} lugares livres nas fileiras para ${totalImp} impostores e as pessoas` +
        (capVariedade < nFileira ? ` (variedade: ${principal.length} pessoas × ${REPETICAO})` : ""));
    }

    // vagas: impostores "perto" ficam nas fileiras vizinhas à do Cashbot
    let vagas = this.rng.embaralhar([...this.vagas]);
    const filCb = cb.fileira ?? this.fileiras.reduce((a, f) => (Math.abs(f.peY - cb.y) < Math.abs(a.peY - cb.y) ? f : a));
    const vizinha = (v) => Math.abs(v.fil.i - filCb.i) <= 1;
    const tirar = (filtro) => {
      const i = vagas.findIndex(filtro);
      return i < 0 ? null : vagas.splice(i, 1)[0];
    };

    const usos = new Map();
    const minDist = Math.min(this.larguraTela * DISTANCIA_COPIA, this.largura * DISTANCIA_COPIA_MAX);
    const escolherPessoa = (vaga, extras, filtro = null) => {
      // quem pode sentar aqui: até 3 vezes na cena, cópias longe na mesma fileira
      const pode = (a) => {
        const u = usos.get(a.id) ?? [];
        if (u.length >= REPETICAO || (filtro && !filtro(a))) return false;
        const fila = u.filter((c) => c.fil === vaga.fil);
        if (fila.some((c) => Math.abs(c.x - vaga.x) < minDist)) return false;
        // entre duas cópias viradas para lados opostos não dá para ficar espelhado em relação às duas
        const esq = fila.filter((c) => c.x < vaga.x).sort((p, q) => q.x - p.x)[0];
        const dir = fila.filter((c) => c.x > vaga.x).sort((p, q) => p.x - q.x)[0];
        return !(esq && dir && esq.espelhar !== dir.espelhar);
      };
      // o outro mapa (multidaoExtra) só entra quando ninguém do Estádio pode ocupar a vaga
      let livres = principal.filter(pode);
      if (!livres.length && extras < maxExtra) livres = extra.filter(pode);
      if (!livres.length) return null;
      const menor = Math.min(...livres.map((a) => (usos.get(a.id) ?? []).length));
      return this.rng.escolher(livres.filter((a) => (usos.get(a.id) ?? []).length === menor));
    };

    const sprites = [];
    // cobre o Cashbot além do permitido?
    const aceitar = (s) => {
      if (s.ordem > cb.ordem && intersecta(s.rect, cb.rect)) {
        const tmp = { ...mascaraCb };
        const c = document.createElement("canvas");
        c.width = mascaraCb.canvas.width;
        c.height = mascaraCb.canvas.height;
        tmp.canvas = c;
        tmp.ctx = c.getContext("2d", { willReadFrequently: true });
        tmp.ctx.drawImage(mascaraCb.canvas, 0, 0);
        this._cobrir(tmp, [s]);
        if (this._contarPixels(tmp.ctx, c) / mascaraCb.total + 1e-6 < visMin) return false;
        this._cobrir(mascaraCb, [s]);
      }
      sprites.push(s);
      return true;
    };

    // 1) impostores (intercalando os tipos); no Difícil, parte nas fileiras vizinhas
    const filas = Object.entries(fase.iscas ?? {}).map(([tipo, n]) => Array.from({ length: n }, () => tipo));
    const pedidosImp = [];
    while (filas.some((f) => f.length)) for (const f of filas) if (f.length) pedidosImp.push(f.shift());
    const nPerto = Math.round(totalImp * (fase.iscasPertoDoCashbot ?? 0));
    let impostores = 0;
    pedidosImp.forEach((tipo, k) => {
      const lista = this._impostoresPermitidos(tipo);
      if (!lista.length) return;
      for (let t = 0; t < 12; t++) {
        const vaga = k < nPerto ? (tirar(vizinha) ?? tirar(() => true)) : tirar(() => true);
        if (!vaga) return;
        const asset = this.rng.escolher(lista);
        let matiz = 0;
        if (asset.tipo === "colorido") {
          const ok = MATIZES_COLORIDO.filter((m) => fase.dificuldade === "dificil" || !ehAzul(asset, m) || m === 0);
          matiz = this.rng.escolher(ok.filter((m) => m === 0 || !ehAzul(asset, m)));
        }
        const rel = this._relImpostor(asset);
        const espelhar = !NAO_ESPELHAR.has(asset.tipo) && this.rng.chance(0.5);
        const s = this._spriteNaVaga(asset, vaga, rel, { espelhar, matiz, grupo: asset.grupo, tipo: asset.tipo });
        if (this._cabe(s, true) && aceitar(s)) { impostores++; return; }
      }
    });

    // 2) pessoas nas fileiras
    let pessoas = 0, extras = 0;
    for (let n = 0; n < cabem;) {
      const vaga = tirar(() => true);
      if (!vaga) break;
      // quem não cabe (adulto na fileira de cima) dá lugar a alguém menor
      let asset = null, s = null, anteriores = [], espelhar = false;
      for (const filtro of [null, (a) => this._relPessoa(a) < 0.8]) {
        asset = escolherPessoa(vaga, extras, filtro);
        if (!asset) continue;
        anteriores = usos.get(asset.id) ?? [];
        // cópia na mesma fileira sai espelhada em relação à mais próxima dela; senão, alterna com a última
        const naFileira = anteriores.filter((c) => c.fil === vaga.fil)
          .sort((p, q) => Math.abs(p.x - vaga.x) - Math.abs(q.x - vaga.x));
        const ref = naFileira[0] ?? anteriores[anteriores.length - 1];
        espelhar = ref ? !ref.espelhar : this.rng.chance(0.5);
        s = this._spriteNaVaga(asset, vaga, this._relPessoa(asset), { espelhar, grupo: "pessoa", tipo: "pessoa" });
        if (this._cabe(s, true)) break;
        s = null;
      }
      if (!s || !aceitar(s)) continue;
      usos.set(asset.id, [...anteriores, { fil: vaga.fil, x: vaga.x, espelhar }]);
      if (!principal.includes(asset)) extras++;
      pessoas++;
      n++;
    }

    // 3) escadas: poucas pessoas, longe umas das outras
    let naEscada = 0;
    for (let t = 0; t < nEscada * 30 && naEscada < nEscada; t++) {
      const e = this.rng.escolher(this.escadas);
      const vaga = this._vagaEscada(e);
      const asset = escolherPessoa({ fil: null, x: vaga.x }, extras);
      if (!asset) break;
      const s = this._spriteNaVaga(asset, vaga, this._relPessoa(asset), { espelhar: this.rng.chance(0.5), grupo: "pessoa", tipo: "pessoa" });
      if (!this._cabe(s, false)) continue;
      const perto = [...sprites, cb].some((o) => o.vaga?.tipo === "escada" && o.vaga.escada === e &&
        Math.abs(o.y - s.y) < s.rect.h * ESPACO_ESCADA);
      if (perto || !aceitar(s)) continue;
      usos.set(asset.id, [...(usos.get(asset.id) ?? []), { fil: null, x: vaga.x, espelhar: s.espelhar }]);
      naEscada++;
      pessoas++;
    }

    this.figurantes = sprites;
    this.contagem = {
      pessoas, impostores, pessoasPedidas: pedidas, impostoresPedidos: totalImp,
      limite: REPETICAO, variedade: principal.length, naEscada, lugares: vagasLivres,
    };
    if (impostores < totalImp) this.avisos.push(`coloquei ${impostores}/${totalImp} impostores`);
    if (pessoas < pedidas && cabem >= nFileira) {
      this.avisos.push(`multidão reduzida de ${pedidas} para ${pessoas}: faltou lugar que não esconda o Cashbot além do permitido`);
    }
  }

  // ---------------------------------------------------------- desenho

  _passosDesenho(semCashbot) {
    const passos = [];
    for (const fil of this.fileiras) if (fil.i > 0) passos.push({ ordem: this._ordemEncosto(fil), encosto: fil });
    for (const s of [...this.figurantes, ...this.frente, ...(semCashbot ? [] : [this.cashbot])]) passos.push({ ordem: s.ordem, s });
    return passos.sort((a, b) => a.ordem - b.ordem);
  }

  renderizar({ semCashbot = false } = {}) {
    const ctx = this.canvas.getContext("2d");
    const fundo = this.imagens.get(this.dados.fundo);
    ctx.clearRect(0, 0, this.largura, this.altura);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fundo, 0, 0, this.largura, this.altura);
    const todos = [...this.figurantes, ...this.frente, ...(semCashbot ? [] : [this.cashbot])];
    for (const p of this._passosDesenho(semCashbot)) {
      if (p.encosto) {
        const fil = p.encosto;
        ctx.save();
        this._caminhoEncosto(ctx, fil);
        ctx.clip("evenodd");
        ctx.drawImage(fundo, 0, 0, this.largura, this.altura);
        // sombra suave nas costas do encosto, logo abaixo de quem está na fileira de trás
        const atras = this.fileiras[fil.i - 1];
        for (const s of todos) if (s.fileira === atras) this._sombraEncosto(ctx, s, fil);
        ctx.restore();
      } else {
        if (p.s.vaga?.tipo === "escada") this._desenharSombra(ctx, p.s);
        this._desenharSprite(ctx, p.s);
      }
    }
    if (!semCashbot) this._calcularColisao();
  }

  _sombraEncosto(ctx, s, fil) {
    const w = s.rect.w * SOMBRA_ENCOSTO.largura;
    const g = ctx.createLinearGradient(0, fil.y0, 0, fil.y0 + SOMBRA_ENCOSTO.altura);
    g.addColorStop(0, `rgba(0,0,0,${SOMBRA_ENCOSTO.alfa})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    // pontas arredondadas: elipse achatada em vez de retângulo
    ctx.beginPath();
    ctx.ellipse(s.x, fil.y0, w / 2, SOMBRA_ENCOSTO.altura, 0, 0, Math.PI);
    ctx.fill();
  }

  _calcularColisao() {
    const cb = this.cashbot;
    const m = this._novaMascara(cb);
    const n = m.canvas.width * m.canvas.height;
    const d0 = m.ctx.getImageData(0, 0, m.canvas.width, m.canvas.height).data;
    this._cobrir(m, this._cobertoresDe(cb, [...this.figurantes, ...this.frente]));
    const d = m.ctx.getImageData(0, 0, m.canvas.width, m.canvas.height).data;
    const alfa = new Uint8Array(n);
    let vis = 0;
    for (let k = 0; k < n; k++) {
      const base = d0[k * 4 + 3], resto = d[k * 4 + 3];
      alfa[k] = base > ALFA_ACERTO && resto * 2 >= base ? resto : 0;
      if (resto > ALFA_ACERTO) vis++;
    }
    this.visivel = m.total ? vis / m.total : 0;
    this.colisao = { x: m.x, y: m.y, w: m.canvas.width, h: m.canvas.height, alfa };
  }
}

/** Cria a cena certa para o tipo do JSON. */
export function criarCena(opcoes) {
  return opcoes.cena?.tipo === "arquibancada" ? new CenaArquibancada(opcoes) : new Cena(opcoes);
}
