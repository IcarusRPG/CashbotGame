// Ferramentas do editor (?editor=1&cena=estadio) para cenas do tipo "arquibancada".
//
//   L + 4 cliques ..... nova fileira (cantos da faixa de encosto); arraste os vértices
//   arrastar a linha .. pontilhada de cada fileira = linha do pé (peY)
//   A + roda .......... altura do adulto da fileira sob o cursor (o fantasma mostra)
//   G + arrastar ...... marca um trecho de lugares na fileira; arraste as pontas para ajustar
//   E + 2 cliques ..... nova escada (topo e base); arraste as pontas
//   D + clique ........ degrau (borda do degrau onde o pé apoia) na escada mais perto
//   F + clique ........ objeto de frente selecionado na lista, na fileira do clique
//   roda sobre objeto . escala do objeto
//   Delete ............ apaga o selecionado

const RAIO = 10;
const CORES = ["#00e5ff", "#ffd21f", "#7CFC00", "#ff7af5", "#ff9f40", "#b39dff", "#4dd0e1"];
const arred = (v, c = 0) => +(+v).toFixed(c);
const lerp = (a, b, t) => a + (b - a) * t;

export const AJUDA_ARQUIBANCADA = `
  <li><b>L + 4 cliques</b>: nova fileira (cantos da faixa de encosto) · arraste os vértices</li>
  <li><b>arrastar a linha pontilhada</b>: linha do pé da fileira</li>
  <li><b>A + roda</b>: altura do adulto da fileira sob o cursor (veja o fantasma)</li>
  <li><b>G + arrastar</b>: trecho de lugares · arraste as pontas para ajustar</li>
  <li><b>E + 2 cliques</b>: nova escada (topo e base) · <b>D + clique</b>: degrau</li>
  <li><b>F + clique</b>: objeto na fileira do clique · <b>roda sobre ele</b>: escala</li>
  <li><b>Delete</b>: apaga o selecionado · <b>Esc</b>: cancela</li>`;

export const PAINEL_ARQUIBANCADA = `
  <div class="editor__secao">Fileiras <small>(L + 4 cliques nos cantos do encosto)</small></div>
  <div class="editor__calib" id="arq-fileiras"></div>
  <div class="editor__linha">
    <label class="editor__campo">Redução por fileira (%)
      <input id="arq-reducao" type="number" step="1" value="5">
    </label>
    <button class="editor__botao" id="arq-copiar-escala" title="A partir da fileira selecionada, cada fileira acima fica X% menor">Copiar escala para as próximas</button>
  </div>
  <div class="editor__secao">Escada selecionada</div>
  <div class="editor__linha" id="arq-escada">
    <label class="editor__campo">Altura no topo <input id="arq-alt-topo" type="number" step="10"></label>
    <label class="editor__campo">Altura na base <input id="arq-alt-base" type="number" step="10"></label>
    <label class="editor__campo">Largura <input id="arq-larg" type="number" step="10"></label>
  </div>`;

/**
 * @param {object} api  { ed, cam, assetDe, status, mudou, desenharAsset, $ }
 */
export function modoArquibancada(api) {
  const { ed, cam, assetDe, status, mudou, desenharAsset, $ } = api;
  const st = { cantos: [], escadaTopo: null, alvoRoda: null };
  const d = () => ed.dados;

  // ------------------------------------------------------------ geometria

  const faixa = (f) => {
    const ys = f.encosto.map((p) => p[1]), xs = f.encosto.map((p) => p[0]);
    return { y0: Math.min(...ys), y1: Math.max(...ys), x0: Math.min(...xs), x1: Math.max(...xs) };
  };
  const ordenadas = () => [...d().fileiras].sort((a, b) => faixa(a).y0 - faixa(b).y0);

  /** Renumera as fileiras de cima para baixo e mantém os objetos na mesma fileira. */
  function renumerar() {
    const mapa = new Map();
    ordenadas().forEach((f, i) => { mapa.set(f.id, i + 1); });
    for (const o of d().frente) o.fileira = mapa.get(o.fileira) ?? o.fileira;
    for (const f of d().fileiras) f.id = mapa.get(f.id);
    d().fileiras.sort((a, b) => a.id - b.id);
  }

  /** Fileira de um ponto: a que tem o encosto ou o pé mais perto acima/abaixo. */
  function fileiraEm(y) {
    let melhor = null, dist = Infinity;
    for (const f of d().fileiras) {
      const { y0 } = faixa(f);
      const dd = y >= y0 && y <= f.peY ? 0 : Math.min(Math.abs(y - y0), Math.abs(y - f.peY));
      if (dd < dist) { dist = dd; melhor = f; }
    }
    return melhor;
  }

  const fileiraPorId = (id) => d().fileiras.find((f) => f.id === id);
  const escadaPontos = (e) => [...e.pontos].sort((a, b) => a[1] - b[1]);
  const xEscada = (e, y) => {
    const [[xa, ya], [xb, yb]] = escadaPontos(e);
    return lerp(xa, xb, (y - ya) / (yb - ya || 1));
  };

  function escalaObjeto(o) {
    const a = assetDe(o.img), f = fileiraPorId(o.fileira);
    if (!a || !f) return 1;
    return (f.alturaAdulto * (a.alturaRel ?? 0.6) * (o.escala ?? 1)) / a.altura;
  }
  function retObjeto(o) {
    const a = assetDe(o.img), f = fileiraPorId(o.fileira);
    if (!a || !f) return null;
    const e = escalaObjeto(o), b = a.base ?? a.pe ?? [a.largura / 2, a.altura];
    return { x: o.x - b[0] * e, y: f.peY - b[1] * e, w: a.largura * e, h: a.altura * e };
  }

  // ------------------------------------------------------------ JSON

  function normalizar() {
    const x = d();
    x.tipo = "arquibancada";
    x.fileiras ??= [];
    x.escadas ??= [];
    x.frente ??= [];
    x.zonas ??= [];
    x.esconderijos ??= [];
    x.escadas.forEach((e) => { e.degraus ??= []; e.largura ??= 240; });
    x.fileiras.forEach((f) => { f.lugares ??= []; });
    st.cantos = [];
    st.escadaTopo = null;
  }

  function jsonFinal() {
    const x = d();
    return {
      id: x.id, nome: x.nome, tipo: "arquibancada", fundo: x.fundo, musica: x.musica,
      multidao: x.multidao, ...(x.multidaoExtra ? { multidaoExtra: x.multidaoExtra } : {}),
      fileiras: ordenadas().map((f) => ({
        id: f.id,
        encosto: f.encosto.map(([px, py]) => [Math.round(px), Math.round(py)]),
        peY: Math.round(f.peY),
        alturaAdulto: Math.round(f.alturaAdulto),
        lugares: [...f.lugares].sort((a, b) => a[0] - b[0]).map(([a, b]) => [Math.round(a), Math.round(b)]),
      })),
      escadas: x.escadas.map((e) => ({
        pontos: escadaPontos(e).map(([px, py]) => [Math.round(px), Math.round(py)]),
        largura: Math.round(e.largura), alturaTopo: Math.round(e.alturaTopo), alturaBase: Math.round(e.alturaBase),
        degraus: [...e.degraus].sort((a, b) => a - b).map(Math.round),
      })),
      frente: x.frente.map((o) => ({ img: o.img, fileira: o.fileira, x: Math.round(o.x), escala: arred(o.escala ?? 1, 3) })),
      zonas: [], esconderijos: [],
      grade: {
        brilho: arred(x.grade?.brilho ?? 1, 3), saturacao: arred(x.grade?.saturacao ?? 1, 3),
        tint: (x.grade?.tint ?? "#FFFFFF").toUpperCase(), forca: arred(x.grade?.forca ?? x.grade?.tintForca ?? 0, 3),
      },
    };
  }

  // ------------------------------------------------------------ painel

  function atualizarPainel() {
    const s = ed.sel;
    $("arq-fileiras").innerHTML = ordenadas().map((f, i) => {
      const ativo = s?.fil === f.id ? " ativo" : "";
      const n = f.lugares.reduce((t, [a, b]) => t + (b - a), 0);
      return `<div class="editor__calib-item${ativo}" style="border-left:6px solid ${CORES[i % CORES.length]}">
        <span><b>F${f.id}</b> · pé y=${Math.round(f.peY)} · adulto
          <input class="arq-altura" data-fil="${f.id}" type="number" step="10" value="${Math.round(f.alturaAdulto)}" style="width:64px"> px
          · lugares ${Math.round(n)} px</span>
        <button class="editor__botao editor__botao--mini" data-sel-fil="${f.id}" title="Selecionar">●</button>
      </div>`;
    }).join("") || `<div class="editor__aviso">nenhuma fileira: L + 4 cliques nos cantos do encosto</div>`;
    $("arq-fileiras").querySelectorAll(".arq-altura").forEach((inp) => inp.addEventListener("change", () => {
      const f = fileiraPorId(+inp.dataset.fil), v = parseFloat(inp.value);
      if (f && v > 20) { f.alturaAdulto = v; mudou(); }
    }));
    $("arq-fileiras").querySelectorAll("[data-sel-fil]").forEach((b) => b.addEventListener("click", () => {
      ed.sel = { tipo: "fileira", fil: +b.dataset.selFil };
      atualizarPainel();
      cam.sujar();
    }));
    const e = s?.tipo === "escada" || s?.tipo === "degrau" ? d().escadas[s.i] : null;
    $("arq-escada").style.opacity = e ? 1 : 0.4;
    for (const [id, campo] of [["arq-alt-topo", "alturaTopo"], ["arq-alt-base", "alturaBase"], ["arq-larg", "largura"]]) {
      $(id).disabled = !e;
      if (document.activeElement !== $(id)) $(id).value = e ? Math.round(e[campo]) : "";
    }
    let txt = "nada";
    if (s?.tipo === "fil-vertice") txt = `vértice ${s.j + 1} do encosto da fileira ${s.fil}`;
    else if (s?.tipo === "fil-pe" || s?.tipo === "fileira") txt = `fileira ${s.fil} (pé y=${Math.round(fileiraPorId(s.fil)?.peY ?? 0)})`;
    else if (s?.tipo === "lugar") txt = `lugares ${s.j + 1} da fileira ${s.fil}`;
    else if (s?.tipo === "escada") txt = `escada ${s.i + 1}`;
    else if (s?.tipo === "degrau") txt = `degrau y=${Math.round(d().escadas[s.i].degraus[s.j])} da escada ${s.i + 1}`;
    else if (s?.tipo === "obj") {
      const o = d().frente[s.i];
      txt = `${assetDe(o.img)?.id ?? o.img} na fileira ${o.fileira}, x=${Math.round(o.x)}, escala ${arred(o.escala ?? 1, 2)}`;
    }
    $("ed-selecionado").textContent = txt;
    const partes = [];
    if (st.cantos.length) partes.push(`nova fileira: ${st.cantos.length}/4 cantos`);
    if (st.escadaTopo) partes.push("nova escada: agora E + clique na base");
    $("ed-horizonte").textContent = `${d().fileiras.length} fileira(s) · ${d().escadas.length} escada(s) · ${d().frente.length} objeto(s)` +
      (partes.length ? ` · ${partes.join(" · ")}` : "");
  }

  function ligarPainel() {
    for (const [id, campo] of [["arq-alt-topo", "alturaTopo"], ["arq-alt-base", "alturaBase"], ["arq-larg", "largura"]]) {
      $(id).addEventListener("change", () => {
        const s = ed.sel;
        const e = s?.tipo === "escada" || s?.tipo === "degrau" ? d().escadas[s.i] : null;
        const v = parseFloat($(id).value);
        if (e && v > 0) { e[campo] = v; mudou(); }
      });
    }
    $("arq-copiar-escala").addEventListener("click", () => {
      const f = ed.sel?.fil ? fileiraPorId(ed.sel.fil) : null;
      if (!f) return status("selecione uma fileira (botão ● na lista) para copiar a escala dela");
      const r = (parseFloat($("arq-reducao").value) || 0) / 100;
      const lista = ordenadas();
      const k = lista.indexOf(f);
      // as próximas = as de cima (mais longe), cada uma X% menor que a de baixo
      for (let i = k - 1, n = 1; i >= 0; i--, n++) lista[i].alturaAdulto = f.alturaAdulto * (1 - r) ** n;
      status(`escala da fileira ${f.id} copiada para ${k} fileira(s) acima, ${Math.round(r * 100)}% menor a cada uma`);
      mudou();
    });
  }

  // ------------------------------------------------------------ pegar coisas

  function acharAlca(x, y) {
    const raio = RAIO / cam.escala;
    const x0 = d();
    for (const f of x0.fileiras) {
      for (let j = 0; j < f.encosto.length; j++) {
        if (Math.hypot(f.encosto[j][0] - x, f.encosto[j][1] - y) <= raio) return { tipo: "fil-vertice", fil: f.id, j };
      }
    }
    for (let i = 0; i < x0.escadas.length; i++) {
      const e = x0.escadas[i];
      for (let j = 0; j < 2; j++) if (Math.hypot(e.pontos[j][0] - x, e.pontos[j][1] - y) <= raio * 1.3) return { tipo: "escada", i, ponta: j };
      for (let j = 0; j < e.degraus.length; j++) {
        const yy = e.degraus[j];
        if (Math.abs(yy - y) <= raio * 0.7 && Math.abs(xEscada(e, yy) - x) <= e.largura / 2) return { tipo: "degrau", i, j };
      }
    }
    for (let i = x0.frente.length - 1; i >= 0; i--) {
      const r = retObjeto(x0.frente[i]);
      if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { tipo: "obj", i };
    }
    for (const f of x0.fileiras) {
      for (let j = 0; j < f.lugares.length; j++) {
        const [a, b] = f.lugares[j];
        if (Math.abs(y - f.peY) <= raio * 1.6) {
          if (Math.abs(x - a) <= raio * 1.5) return { tipo: "lugar", fil: f.id, j, ponta: 0 };
          if (Math.abs(x - b) <= raio * 1.5) return { tipo: "lugar", fil: f.id, j, ponta: 1 };
        }
      }
      const { x0: fx0, x1: fx1 } = faixa(f);
      if (Math.abs(y - f.peY) <= raio * 0.8 && x >= fx0 && x <= fx1) return { tipo: "fil-pe", fil: f.id };
    }
    return null;
  }

  function capturar(x, y) {
    if (ed.teclas.has("g")) {
      // novo trecho de lugares na fileira do clique
      const f = fileiraEm(y);
      if (!f) return null;
      const novo = [x, x];
      f.lugares.push(novo);
      ed.sel = { tipo: "lugar", fil: f.id, j: f.lugares.length - 1 };
      return {
        mover: (nx) => { novo[0] = Math.min(x, nx); novo[1] = Math.max(x, nx); cam.sujar(); },
        soltar: () => {
          if (novo[1] - novo[0] < 40) { f.lugares.pop(); ed.sel = null; status("trecho curto demais: arraste na horizontal"); }
          else mesclarLugares(f);
          mudou();
        },
      };
    }
    if (["l", "e", "f", "d", "a"].some((k) => ed.teclas.has(k))) return null;
    const alvo = acharAlca(x, y);
    if (!alvo) return null;
    ed.sel = alvo;
    atualizarPainel();
    const x0 = d();
    let moveu = false;
    const ini = alvo.tipo === "obj" ? x0.frente[alvo.i].x - x : 0;
    return {
      mover: (nx, ny) => {
        moveu = true;
        if (alvo.tipo === "fil-vertice") fileiraPorId(alvo.fil).encosto[alvo.j] = [nx, ny];
        else if (alvo.tipo === "fil-pe") fileiraPorId(alvo.fil).peY = ny;
        else if (alvo.tipo === "lugar") fileiraPorId(alvo.fil).lugares[alvo.j][alvo.ponta] = nx;
        else if (alvo.tipo === "escada") x0.escadas[alvo.i].pontos[alvo.ponta] = [nx, ny];
        else if (alvo.tipo === "degrau") x0.escadas[alvo.i].degraus[alvo.j] = ny;
        else if (alvo.tipo === "obj") {
          const o = x0.frente[alvo.i];
          o.x = nx + ini;
          const f = fileiraEm(ny);
          if (f) o.fileira = f.id;
        }
        ed.mouse = { x: nx, y: ny };
        atualizarPainel();
        cam.sujar();
      },
      soltar: () => {
        if (!moveu) return cam.sujar();
        if (alvo.tipo === "lugar") {
          const l = fileiraPorId(alvo.fil).lugares[alvo.j];
          l.sort((a, b) => a - b);
          mesclarLugares(fileiraPorId(alvo.fil));
        }
        if (alvo.tipo === "fil-vertice") renumerar();
        mudou();
      },
    };
  }

  function mesclarLugares(f) {
    const l = [...f.lugares].sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const t of l) {
      if (out.length && t[0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], t[1]);
      else out.push([...t]);
    }
    f.lugares = out;
  }

  // ------------------------------------------------------------ cliques e teclas

  function aoClicar(x, y) {
    const x0 = d();
    if (ed.teclas.has("l")) {
      st.cantos.push([x, y]);
      if (st.cantos.length < 4) {
        status(`nova fileira: ${st.cantos.length}/4 cantos (L + clique)`);
        atualizarPainel();
        return cam.sujar();
      }
      const ys = st.cantos.map((p) => p[1]), xs = st.cantos.map((p) => p[0]);
      const y0 = Math.min(...ys), y1 = Math.max(...ys), h = y1 - y0;
      // ordena os cantos em volta do centro (polígono sem cruzar)
      const cx = xs.reduce((a, b) => a + b) / 4, cy = ys.reduce((a, b) => a + b) / 4;
      const encosto = [...st.cantos].sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
      const f = { id: 999, encosto, peY: y1 + h * 0.6, alturaAdulto: h * 3,
        lugares: [[Math.min(...xs) + 30, Math.max(...xs) - 30]] };
      x0.fileiras.push(f);
      st.cantos = [];
      renumerar();
      ed.sel = { tipo: "fileira", fil: f.id };
      status(`fileira ${f.id} criada: ajuste a linha do pé (pontilhada), a altura (A + roda) e os lugares (G + arrastar)`);
      return mudou();
    }
    if (ed.teclas.has("e")) {
      if (!st.escadaTopo) {
        st.escadaTopo = [x, y];
        status("nova escada: agora E + clique na base");
        atualizarPainel();
        return cam.sujar();
      }
      const topo = st.escadaTopo;
      st.escadaTopo = null;
      const alt = (yy) => {
        const f = fileiraEm(yy);
        return f?.alturaAdulto ?? 600;
      };
      x0.escadas.push({ pontos: [topo, [x, y]], largura: 240, alturaTopo: alt(Math.min(topo[1], y)), alturaBase: alt(Math.max(topo[1], y)), degraus: [] });
      ed.sel = { tipo: "escada", i: x0.escadas.length - 1, ponta: 1 };
      status("escada criada: marque os degraus com D + clique (borda onde o pé apoia)");
      return mudou();
    }
    if (ed.teclas.has("d")) {
      let melhor = null;
      x0.escadas.forEach((e, i) => {
        const [[, ya], [, yb]] = escadaPontos(e);
        if (y < ya - 40 || y > yb + 40) return;
        const dist = Math.abs(xEscada(e, y) - x);
        if (dist <= e.largura && (!melhor || dist < melhor.dist)) melhor = { i, dist };
      });
      if (!melhor) return status("D + clique: clique em cima de uma escada");
      x0.escadas[melhor.i].degraus.push(y);
      ed.sel = { tipo: "degrau", i: melhor.i, j: x0.escadas[melhor.i].degraus.length - 1 };
      return mudou();
    }
    if (ed.teclas.has("f")) {
      if (!ed.objetoAtual) return status("nenhum objeto selecionado na lista");
      const f = fileiraEm(y);
      if (!f) return status("crie as fileiras antes dos objetos");
      x0.frente.push({ img: ed.objetoAtual, fileira: f.id, x, escala: 1 });
      ed.sel = { tipo: "obj", i: x0.frente.length - 1 };
      status(`objeto na fileira ${f.id}: a base dele fica atrás do encosto da fileira seguinte`);
      return mudou();
    }
    // clique simples: seleciona (ou limpa)
    ed.sel = acharAlca(x, y);
    atualizarPainel();
    cam.sujar();
  }

  function rolar(x, y, dy) {
    if (ed.teclas.has("a")) {
      const f = fileiraEm(y);
      if (!f) return false;
      f.alturaAdulto = Math.max(40, f.alturaAdulto * Math.exp(-Math.sign(dy) * 0.04));   // ~4% por clique da roda
      ed.sel = { tipo: "fileira", fil: f.id };
      mudou();
      return true;
    }
    const alvo = acharAlca(x, y);
    if (alvo?.tipo !== "obj") return false;
    const o = d().frente[alvo.i];
    o.escala = Math.max(0.1, Math.min(4, (o.escala ?? 1) * Math.exp(-dy * 0.0012)));
    ed.sel = alvo;
    mudou();
    return true;
  }

  /** Teclas que o modo trata; devolve true se tratou. */
  function tecla(e) {
    const x0 = d();
    if (e.key === "Escape") {
      st.cantos = [];
      st.escadaTopo = null;
      ed.sel = null;
      atualizarPainel();
      cam.sujar();
      return true;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (st.cantos.length) { st.cantos.pop(); atualizarPainel(); cam.sujar(); return true; }
      const s = ed.sel;
      if (!s) return true;
      if (s.tipo === "fileira" || s.tipo === "fil-vertice" || s.tipo === "fil-pe") {
        x0.fileiras = x0.fileiras.filter((f) => f.id !== s.fil);
        x0.frente = x0.frente.filter((o) => o.fileira !== s.fil);
        renumerar();
      } else if (s.tipo === "lugar") fileiraPorId(s.fil).lugares.splice(s.j, 1);
      else if (s.tipo === "escada") x0.escadas.splice(s.i, 1);
      else if (s.tipo === "degrau") x0.escadas[s.i].degraus.splice(s.j, 1);
      else if (s.tipo === "obj") x0.frente.splice(s.i, 1);
      ed.sel = null;
      mudou();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ desenho

  function desenhar(ctx, c) {
    const x0 = d();
    const lw = 2 / c.escala;
    const fonte = (t) => `bold ${t / c.escala}px sans-serif`;

    // objetos (atrás das marcações)
    x0.frente.forEach((o, i) => {
      const a = assetDe(o.img), img = ed.imagens.get(o.img), f = fileiraPorId(o.fileira);
      if (a && img && f) desenharAsset(ctx, a, img, o.x, f.peY, escalaObjeto(o));
      const r = retObjeto(o);
      if (r) {
        const sel = ed.sel?.tipo === "obj" && ed.sel.i === i;
        ctx.strokeStyle = sel ? "#ffd21f" : "rgba(255,255,255,0.7)";
        ctx.lineWidth = lw * (sel ? 2 : 1);
        ctx.setLineDash([8 / c.escala, 6 / c.escala]);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([]);
        ctx.fillStyle = "#fff";
        ctx.font = fonte(12);
        ctx.fillText(`F${o.fileira}`, r.x + 4 / c.escala, r.y + 14 / c.escala);
      }
    });

    // fileiras: encosto, linha do pé, lugares
    ordenadas().forEach((f, k) => {
      const cor = CORES[k % CORES.length];
      const sel = ed.sel?.fil === f.id;
      const { y0, x0: fx0, x1: fx1 } = faixa(f);
      ctx.beginPath();
      f.encosto.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = cor + "22";
      ctx.fill();
      ctx.strokeStyle = cor;
      ctx.lineWidth = lw * (sel ? 2.5 : 1.2);
      ctx.stroke();
      f.encosto.forEach(([px, py], j) => {
        const s = ed.sel?.tipo === "fil-vertice" && ed.sel.fil === f.id && ed.sel.j === j;
        const t = (s ? 9 : 6) / c.escala;
        ctx.fillStyle = s ? "#fff" : cor;
        ctx.fillRect(px - t, py - t, t * 2, t * 2);
      });
      ctx.fillStyle = cor;
      ctx.font = fonte(20);
      ctx.fillText(`F${f.id}`, fx0 + 8 / c.escala, y0 + 22 / c.escala);
      // linha do pé
      ctx.strokeStyle = cor;
      ctx.lineWidth = lw * (ed.sel?.tipo === "fil-pe" && sel ? 2.5 : 1.5);
      ctx.setLineDash([14 / c.escala, 10 / c.escala]);
      ctx.beginPath();
      ctx.moveTo(fx0, f.peY);
      ctx.lineTo(fx1, f.peY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = fonte(12);
      ctx.fillText(`pé F${f.id} · adulto ${Math.round(f.alturaAdulto)}`, fx1 - 190 / c.escala, f.peY - 6 / c.escala);
      // lugares
      f.lugares.forEach(([a, b], j) => {
        const s = ed.sel?.tipo === "lugar" && ed.sel.fil === f.id && ed.sel.j === j;
        ctx.fillStyle = s ? "rgba(255,210,31,0.75)" : cor + "88";
        ctx.fillRect(a, f.peY - 7 / c.escala, b - a, 14 / c.escala);
        ctx.fillStyle = "#fff";
        ctx.fillRect(a - 3 / c.escala, f.peY - 11 / c.escala, 6 / c.escala, 22 / c.escala);
        ctx.fillRect(b - 3 / c.escala, f.peY - 11 / c.escala, 6 / c.escala, 22 / c.escala);
      });
    });

    // cantos da fileira em construção
    if (st.cantos.length) {
      ctx.fillStyle = "#ffd21f";
      ctx.strokeStyle = "#ffd21f";
      ctx.lineWidth = lw * 1.5;
      ctx.beginPath();
      st.cantos.forEach(([px, py], j) => (j ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      if (ed.mouse) ctx.lineTo(ed.mouse.x, ed.mouse.y);
      ctx.stroke();
      st.cantos.forEach(([px, py]) => ctx.fillRect(px - 6 / c.escala, py - 6 / c.escala, 12 / c.escala, 12 / c.escala));
    }

    // escadas
    x0.escadas.forEach((e, i) => {
      const sel = (ed.sel?.tipo === "escada" || ed.sel?.tipo === "degrau") && ed.sel.i === i;
      const [[xa, ya], [xb, yb]] = escadaPontos(e);
      const m = e.largura / 2;
      ctx.beginPath();
      ctx.moveTo(xa - m, ya); ctx.lineTo(xb - m, yb); ctx.lineTo(xb + m, yb); ctx.lineTo(xa + m, ya);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,0,255,0.12)";
      ctx.fill();
      ctx.strokeStyle = sel ? "#ffd21f" : "#ff00ff";
      ctx.lineWidth = lw * (sel ? 2.5 : 1.5);
      ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(xb, yb); ctx.stroke();
      for (const [px, py] of [[xa, ya], [xb, yb]]) {
        ctx.beginPath(); ctx.arc(px, py, 8 / c.escala, 0, Math.PI * 2);
        ctx.fillStyle = sel ? "#ffd21f" : "#ff00ff"; ctx.fill();
      }
      e.degraus.forEach((yy, j) => {
        const s = ed.sel?.tipo === "degrau" && ed.sel.i === i && ed.sel.j === j;
        const cx = xEscada(e, yy);
        ctx.strokeStyle = s ? "#ffd21f" : "rgba(255,255,255,0.9)";
        ctx.lineWidth = lw * (s ? 2.5 : 1.2);
        ctx.beginPath(); ctx.moveTo(cx - m * 0.8, yy); ctx.lineTo(cx + m * 0.8, yy); ctx.stroke();
      });
      ctx.fillStyle = "#ff00ff";
      ctx.font = fonte(14);
      ctx.fillText(`escada ${i + 1} · ${Math.round(e.alturaTopo)}→${Math.round(e.alturaBase)}`, xa + m + 6 / c.escala, ya + 16 / c.escala);
    });
    if (st.escadaTopo && ed.mouse) {
      ctx.strokeStyle = "#ffd21f";
      ctx.setLineDash([8 / c.escala, 6 / c.escala]);
      ctx.beginPath(); ctx.moveTo(...st.escadaTopo); ctx.lineTo(ed.mouse.x, ed.mouse.y); ctx.stroke();
      ctx.setLineDash([]);
    }

    // fantasma: torcedor real na escala da fileira sob o cursor, pé na linha do pé
    if (ed.mouse && ed.fantasma && ed.imagens.get(ed.fantasma.caminho) && !st.cantos.length) {
      if (ed.teclas.has("f") && ed.objetoAtual && ed.imagens.get(ed.objetoAtual)) {
        const f = fileiraEm(ed.mouse.y), a = assetDe(ed.objetoAtual);
        if (f && a) desenharAsset(ctx, a, ed.imagens.get(ed.objetoAtual), ed.mouse.x, f.peY, (f.alturaAdulto * (a.alturaRel ?? 0.6)) / a.altura, 0.55);
      } else {
        const f = fileiraEm(ed.mouse.y);
        if (f) {
          const esc = (f.alturaAdulto * (ed.fantasma.alturaRel ?? 1)) / ed.fantasma.altura;
          desenharAsset(ctx, ed.fantasma, ed.imagens.get(ed.fantasma.caminho), ed.mouse.x, f.peY, esc, 0.55);
        }
      }
    }
  }

  return {
    normalizar, jsonFinal, atualizarPainel, ligarPainel, acharAlca, capturar, aoClicar, rolar, tecla, desenhar,
    teclas: ["l", "e", "f", "g", "d", "a"],
  };
}
