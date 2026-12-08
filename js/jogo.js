// Regras da partida: cronômetro, toques (acerto/erro), vitória e derrota,
// e os efeitos desenhados por cima da cena (X do erro, confete, pulinho, círculo).

const PENALIDADE_ERRO = 3;          // s
const TOLERANCIA_TOQUE = 12;        // px de tela ao redor do dedo
const ZOOM_ACERTO = 3;              // zoom relativo ao focar no Cashbot
const DICAS_PADRAO = 3;             // por partida (fase jogada); 1ª = quadrante, 2ª e 3ª = radar
const RAIO_RADAR = 0.25;            // fração da largura da cena
const DESVIO_RADAR = 0.35;          // o pulso sai de perto dele (até 35% do raio), nunca do ponto exato
const DURACAO_QUADRANTE = 2.4;      // s (0,3 entra + 1,8 fica + 0,3 sai)
const CORES_CONFETE = ["#1e9e3a", "#ffd21f", "#ffffff", "#0e791b", "#ffe680"];

const reduzirMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function calcularEstrelas(restante, total, usouDica = false) {
  const f = total > 0 ? restante / total : 0;
  let e = f >= 0.6 ? 3 : f >= 0.3 ? 2 : 1;
  if (usouDica) e = Math.min(e, 2);
  return e;
}

export class Partida {
  /**
   * @param {object} p
   * @param {import('./cena.js').Cena} p.cena
   * @param {import('./camera.js').Camera} p.camera
   * @param {(res:object)=>void} p.aoTerminar
   * @param {(restante:number, total:number)=>void} [p.aoTique]
   * @param {(tipo:string)=>void} [p.aoEvento]  'erro' | 'acerto' | 'derrota' | 'tempoAcabando'
   */
  constructor({ cena, camera, aoTerminar, aoTique, aoEvento }) {
    this.cena = cena;
    this.camera = camera;
    this.aoTerminar = aoTerminar;
    this.aoTique = aoTique;
    this.aoEvento = aoEvento;
    this.total = cena.fase.tempo;
    this.restante = this.total;
    this.erros = 0;
    this.usouDica = false;
    this.dicasTotal = cena.fase.dicas ?? DICAS_PADRAO;
    this.dicasUsadas = 0;
    this.estado = "pronta";          // pronta | rodando | pausada | vitoria | derrota
    this.efeitos = [];
    this._avisouFim = false;
    this._ultimo = 0;
    this._tique = this._tique.bind(this);
  }

  iniciar() {
    if (this.estado !== "pronta" && this.estado !== "pausada") return;
    this.estado = "rodando";
    this._ultimo = performance.now();
    requestAnimationFrame(this._tique);
  }

  pausar() {
    if (this.estado === "rodando") this.estado = "pausada";
  }

  continuar() {
    if (this.estado === "pausada") this.iniciar();
  }

  _tique(agora) {
    if (this.estado !== "rodando") return;
    this.restante = Math.max(0, this.restante - (agora - this._ultimo) / 1000);
    this._ultimo = agora;
    if (!this._avisouFim && this.restante <= 15) {
      this._avisouFim = true;
      this.aoEvento?.("tempoAcabando");
    }
    this.aoTique?.(this.restante, this.total);
    if (this.restante <= 0) {
      this._derrota();
      return;
    }
    requestAnimationFrame(this._tique);
  }

  /** Toque na cena (coordenadas da cena). */
  tocar(x, y) {
    if (this.estado !== "rodando") return;
    const raio = TOLERANCIA_TOQUE / this.camera.escala;
    if (this.cena.tocouCashbot(x, y, raio)) {
      this._vitoria();
    } else {
      this.erros++;
      this.restante = Math.max(0, this.restante - PENALIDADE_ERRO);
      this.efeitos.push({ tipo: "x", x, y, t: performance.now() });
      this.aoEvento?.("erro");
      this.camera.sujar();
    }
  }

  get dicasRestantes() {
    return Math.max(0, this.dicasTotal - this.dicasUsadas);
  }

  /** Usa uma dica. Devolve o tipo ('quadrante' | 'radar') ou null se não deu. */
  usarDica() {
    if (this.estado !== "rodando" || this.dicasRestantes <= 0) return null;
    this.dicasUsadas++;
    this.usouDica = true;
    const cena = this.cena, cam = this.camera;
    const c = cena.centroCashbot;
    const agora = performance.now();
    if (this.dicasUsadas === 1) {
      // escurece 3/4 da cena, deixando claro o quadrante dele
      const qx = c.x < cena.largura / 2 ? 0 : 1, qy = c.y < cena.altura / 2 ? 0 : 1;
      this.efeitos = this.efeitos.filter((e) => e.tipo !== "quadrante");
      this.efeitos.push({ tipo: "quadrante", t: agora, qx, qy });
      cam.animarPara({ cx: cena.largura / 2, cy: cena.altura / 2, escala: cam.escalaMin }, reduzirMovimento() ? 0 : 450);
      return "quadrante";
    }
    // radar: pulsos saindo de um ponto perto dele (com desvio, não entrega o ponto exato)
    const raio = cena.largura * RAIO_RADAR;
    const ang = Math.random() * Math.PI * 2, dist = Math.random() * raio * DESVIO_RADAR;
    const x = c.x + Math.cos(ang) * dist, y = c.y + Math.sin(ang) * dist;
    this.efeitos.push({ tipo: "radar", t: agora, x, y, r: raio });
    const escala = Math.max(cam.escalaMin, Math.min(cam.vw, cam.vh) / (raio * 2.3));
    cam.animarPara({ cx: x, cy: y, escala: Math.min(cam.escala, escala) }, reduzirMovimento() ? 0 : 450);
    cam.sujar();
    return "radar";
  }

  resultado(acertou) {
    const gasto = this.total - this.restante;
    return {
      acertou,
      tempoGasto: +gasto.toFixed(2),
      tempoRestante: +this.restante.toFixed(2),
      estrelas: acertou ? calcularEstrelas(this.restante, this.total, this.usouDica) : 0,
      erros: this.erros,
      usouDica: this.usouDica,
      ...this.cena.resumo(),
    };
  }

  async _vitoria() {
    this.estado = "vitoria";
    this.aoEvento?.("acerto");
    const c = this.cena.centroCashbot;
    const cb = this.cena.cashbot;
    // troca a pose por "comemorando" no mesmo lugar, desenhada por cima (pulinho)
    const comemorando = this.cena.idx.pose("comemorando");
    if (comemorando && this.cena.imagens.get(comemorando.caminho)) {
      this.cena.renderizar({ semCashbot: true });
      const escala = this.cena._escalaCashbot(cb.y, "comemorando");
      this.efeitos.push({
        tipo: "comemorar", t: performance.now(), x: cb.x, y: cb.y,
        sprite: this.cena._sprite(comemorando, cb.x, cb.y, escala),
      });
    }
    this._confete(c.x, c.y, c.raio);
    await this.camera.focar(c.x, c.y, ZOOM_ACERTO, reduzirMovimento() ? 0 : 750);
    setTimeout(() => this.aoTerminar?.(this.resultado(true)), 900);
  }

  async _derrota() {
    this.estado = "derrota";
    this.aoEvento?.("derrota");
    const c = this.cena.centroCashbot;
    this.efeitos.push({ tipo: "aqui", x: c.x, y: c.y, r: c.raio, t: performance.now() });
    await this.camera.focar(c.x, c.y, ZOOM_ACERTO * 0.8, reduzirMovimento() ? 0 : 900);
    setTimeout(() => this.aoTerminar?.(this.resultado(false)), 1000);
  }

  _confete(x, y, raio) {
    const n = reduzirMovimento() ? 25 : 110;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.4 + Math.random() * 1.1) * raio * 2.2;
      this.efeitos.push({
        tipo: "confete", t: performance.now(), x, y: y - raio * 0.3,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - raio * 2.4,
        cor: CORES_CONFETE[i % CORES_CONFETE.length],
        tam: raio * (0.05 + Math.random() * 0.05), giro: Math.random() * 10, g: raio * 7,
      });
    }
  }

  /** Desenha os efeitos (contexto já em coordenadas de cena). */
  desenhar(ctx, cam) {
    const agora = performance.now();
    let ativo = false;
    for (let i = this.efeitos.length - 1; i >= 0; i--) {
      const e = this.efeitos[i];
      const idade = (agora - e.t) / 1000;
      if (e.tipo === "x") {
        if (idade > 0.7) { this.efeitos.splice(i, 1); continue; }
        const r = 18 / cam.escala;
        ctx.save();
        ctx.globalAlpha = 1 - idade / 0.7;
        ctx.strokeStyle = "#e5322d";
        ctx.lineWidth = 7 / cam.escala;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(e.x - r, e.y - r); ctx.lineTo(e.x + r, e.y + r);
        ctx.moveTo(e.x + r, e.y - r); ctx.lineTo(e.x - r, e.y + r);
        ctx.stroke();
        ctx.restore();
        ativo = true;
      } else if (e.tipo === "comemorar") {
        const pulo = reduzirMovimento() ? 0 : Math.abs(Math.sin(idade * 7)) * Math.max(0, 1 - idade / 2) * e.sprite.rect.h * 0.18;
        this.cena._desenharSprite(ctx, e.sprite, 0, pulo);
        ativo = ativo || idade < 2.2;
      } else if (e.tipo === "confete") {
        if (idade > 2.4) { this.efeitos.splice(i, 1); continue; }
        const g = e.g;
        const px = e.x + e.vx * idade;
        const py = e.y + e.vy * idade + 0.5 * g * idade * idade;
        ctx.save();
        ctx.globalAlpha = Math.min(1, 2.4 - idade);
        ctx.translate(px, py);
        ctx.rotate(e.giro * idade);
        ctx.fillStyle = e.cor;
        ctx.fillRect(-e.tam, -e.tam * 0.5, e.tam * 2, e.tam);
        ctx.restore();
        ativo = true;
      } else if (e.tipo === "quadrante") {
        if (idade > DURACAO_QUADRANTE) { this.efeitos.splice(i, 1); continue; }
        const entra = Math.min(1, idade / 0.3), sai = Math.min(1, (DURACAO_QUADRANTE - idade) / 0.3);
        const W = this.cena.largura / 2, H = this.cena.altura / 2;
        ctx.save();
        ctx.fillStyle = `rgba(6, 30, 12, ${0.72 * Math.min(entra, sai)})`;
        for (let qx = 0; qx < 2; qx++) {
          for (let qy = 0; qy < 2; qy++) {
            if (qx !== e.qx || qy !== e.qy) ctx.fillRect(qx * W, qy * H, W, H);
          }
        }
        ctx.globalAlpha = Math.min(entra, sai);
        ctx.strokeStyle = "#ffd21f";
        ctx.lineWidth = 10 / cam.escala;
        ctx.strokeRect(e.qx * W, e.qy * H, W, H);
        ctx.restore();
        ativo = true;
      } else if (e.tipo === "radar") {
        if (idade > 2.2) { this.efeitos.splice(i, 1); continue; }
        ctx.save();
        for (let k = 0; k < 3; k++) {
          const f = (idade - k * 0.35) / 1.4;
          if (f <= 0 || f >= 1) continue;
          ctx.globalAlpha = (1 - f) * 0.9;
          ctx.strokeStyle = "#ffd21f";
          ctx.lineWidth = (14 - 8 * f) / cam.escala;
          ctx.beginPath();
          ctx.arc(e.x, e.y, e.r * (0.15 + 0.85 * f), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
        ativo = true;
      } else if (e.tipo === "aqui") {
        const pulso = 1 + 0.12 * Math.sin(idade * 6);
        ctx.save();
        ctx.strokeStyle = "#ffd21f";
        ctx.shadowColor = "rgba(0,0,0,0.6)";
        ctx.shadowBlur = 12 / cam.escala;
        ctx.lineWidth = 8 / cam.escala;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * pulso, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ativo = true;
      }
    }
    if (ativo) cam.sujar();
  }
}
