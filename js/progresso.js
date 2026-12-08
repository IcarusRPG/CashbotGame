// Progresso (fases, estrelas, recordes) e preferências (volume), no localStorage.
// Tudo com try/catch: sem storage (aba anônima, navegador embutido) o jogo funciona,
// só não lembra entre visitas.

const CHAVE = "cadeCashbot.v1";

const PADRAO = () => ({
  versao: 1,
  fases: {},                                   // "1": {concluida, estrelas, melhorTempo, jogadas}
  prefs: { musica: 0.8, efeitos: 0.9, mudo: false },
});

let memoria = null;   // cópia em memória (vale mesmo sem storage)

export function carregar() {
  if (memoria) return memoria;
  let dados = null;
  try { dados = JSON.parse(localStorage.getItem(CHAVE) || "null"); } catch { /* sem storage */ }
  const base = PADRAO();
  memoria = {
    ...base,
    ...(dados && typeof dados === "object" ? dados : {}),
    fases: { ...(dados?.fases ?? {}) },
    prefs: { ...base.prefs, ...(dados?.prefs ?? {}) },
  };
  return memoria;
}

export function salvar() {
  try { localStorage.setItem(CHAVE, JSON.stringify(carregar())); } catch { /* sem storage */ }
}

export function dadosFase(numero) {
  return carregar().fases[numero] ?? { concluida: false, estrelas: 0, melhorTempo: null, jogadas: 0 };
}

/** A fase 1 sempre está liberada; as outras, quando a anterior foi concluída. */
export function faseLiberada(numero) {
  return numero <= 1 || dadosFase(numero - 1).concluida;
}

export function totalEstrelas() {
  return Object.values(carregar().fases).reduce((s, f) => s + (f.estrelas || 0), 0);
}

/**
 * Registra o fim de uma partida. Devolve o que mudou, para a tela de resultado.
 * @returns {{novoRecorde:boolean, recordeAnterior:number|null, melhorTempo:number|null, desbloqueou:boolean}}
 */
export function registrarResultado(numero, res) {
  const p = carregar();
  const atual = dadosFase(numero);
  const recordeAnterior = atual.melhorTempo;
  const proxBloqueada = !faseLiberada(numero + 1);
  const novo = { ...atual, jogadas: (atual.jogadas || 0) + 1 };
  let novoRecorde = false;
  if (res.acertou) {
    novo.concluida = true;
    novo.estrelas = Math.max(atual.estrelas || 0, res.estrelas);
    if (recordeAnterior == null || res.tempoGasto < recordeAnterior) {
      novo.melhorTempo = res.tempoGasto;
      novoRecorde = recordeAnterior != null;
    }
  }
  p.fases[numero] = novo;
  salvar();
  return {
    novoRecorde,
    recordeAnterior,
    melhorTempo: novo.melhorTempo,
    desbloqueou: proxBloqueada && faseLiberada(numero + 1),
  };
}

export function prefs() {
  return carregar().prefs;
}

export function definirPrefs(mudancas) {
  Object.assign(carregar().prefs, mudancas);
  salvar();
}
