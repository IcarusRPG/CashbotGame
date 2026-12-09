// Progresso e preferências no localStorage (chaves com prefixo cashbot_demo_v2_).
// Recordes por mapa E dificuldade. Tudo com try/catch: sem storage (aba anônima,
// navegador embutido) o jogo funciona, só não lembra entre visitas.

const PREFIXO = "cashbot_demo_v2_";
const CHAVES = {
  recordes: `${PREFIXO}recordes`,       // {"escritorio:facil": {estrelas, melhorTempo, jogadas, concluida}}
  concluidos: `${PREFIXO}concluidos`,   // ["escritorio", ...]: mapas achados em qualquer dificuldade
  dificuldade: `${PREFIXO}dificuldade`, // "facil" | "normal" | "dificil"
  prefs: `${PREFIXO}prefs`,             // {musica, efeitos, mudo}
};
const PREFS_PADRAO = { musica: 0.8, efeitos: 0.9, mudo: false };

const memoria = {};   // cópia em memória (vale mesmo sem storage)

function ler(chave, padrao) {
  if (chave in memoria) return memoria[chave];
  let v = null;
  try { v = JSON.parse(localStorage.getItem(chave) ?? "null"); } catch { /* sem storage */ }
  memoria[chave] = v ?? padrao;
  return memoria[chave];
}

function gravar(chave, valor) {
  memoria[chave] = valor;
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem storage */ }
}

const vazio = () => ({ concluida: false, estrelas: 0, melhorTempo: null, jogadas: 0 });

export function recorde(mapa, dif) {
  return { ...vazio(), ...(ler(CHAVES.recordes, {})[`${mapa}:${dif}`] ?? {}) };
}

export function mapasConcluidos() {
  const c = ler(CHAVES.concluidos, []);
  return Array.isArray(c) ? c : [];
}

/** Estrelas somadas de todos os mapas e dificuldades. */
export function totalEstrelas() {
  return Object.values(ler(CHAVES.recordes, {})).reduce((s, r) => s + (r.estrelas || 0), 0);
}

export function ultimaDificuldade(padrao) {
  return ler(CHAVES.dificuldade, padrao);
}
export function definirDificuldade(dif) {
  gravar(CHAVES.dificuldade, dif);
}

/**
 * Mapa liberado? Com desbloqueio progressivo, só depois de concluir o anterior
 * (em qualquer dificuldade); sem ele (padrão da demo), todos os jogáveis estão livres.
 */
export function mapaLiberado(idMapa, ordemJogaveis, progressivo) {
  if (!progressivo) return true;
  const i = ordemJogaveis.indexOf(idMapa);
  return i <= 0 || mapasConcluidos().includes(ordemJogaveis[i - 1]);
}

/**
 * Registra o fim de uma partida. Devolve o que mudou, para a tela de resultado.
 * @returns {{novoRecorde:boolean, recordeAnterior:number|null, melhorTempo:number|null,
 *            primeiraConclusaoDoMapa:boolean, completouDemo:boolean}}
 */
export function registrarResultado(mapa, dif, res, idsJogaveis = []) {
  const todos = { ...ler(CHAVES.recordes, {}) };
  const atual = recorde(mapa, dif);
  const recordeAnterior = atual.melhorTempo;
  const novo = { ...atual, jogadas: (atual.jogadas || 0) + 1 };
  let novoRecorde = false;
  const concluidosAntes = mapasConcluidos();
  if (res.acertou) {
    novo.concluida = true;
    novo.estrelas = Math.max(atual.estrelas || 0, res.estrelas);
    if (recordeAnterior == null || res.tempoGasto < recordeAnterior) {
      novo.melhorTempo = res.tempoGasto;
      novoRecorde = recordeAnterior != null;
    }
  }
  todos[`${mapa}:${dif}`] = novo;
  gravar(CHAVES.recordes, todos);

  let concluidos = concluidosAntes;
  if (res.acertou && !concluidosAntes.includes(mapa)) {
    concluidos = [...concluidosAntes, mapa];
    gravar(CHAVES.concluidos, concluidos);
  }
  const completo = (lista) => idsJogaveis.length > 0 && idsJogaveis.every((id) => lista.includes(id));
  return {
    novoRecorde,
    recordeAnterior,
    melhorTempo: novo.melhorTempo,
    primeiraConclusaoDoMapa: res.acertou && !concluidosAntes.includes(mapa),
    completouDemo: !completo(concluidosAntes) && completo(concluidos),
  };
}

export function demoCompleta(idsJogaveis) {
  const c = mapasConcluidos();
  return idsJogaveis.length > 0 && idsJogaveis.every((id) => c.includes(id));
}

export function prefs() {
  const p = ler(CHAVES.prefs, null);
  memoria[CHAVES.prefs] = { ...PREFS_PADRAO, ...(p && typeof p === "object" ? p : {}) };
  return memoria[CHAVES.prefs];
}

export function definirPrefs(mudancas) {
  gravar(CHAVES.prefs, { ...prefs(), ...mudancas });
}

/** Apaga tudo da demo (para testes: ?zerar=1). */
export function zerar() {
  for (const c of Object.values(CHAVES)) {
    delete memoria[c];
    try { localStorage.removeItem(c); } catch { /* sem storage */ }
  }
}
