// Mapas e dificuldades da demo (data/mapas.json): quem é jogável, os números de
// cada dificuldade e a configuração de uma partida (mapa + dificuldade).

/** Espalha `n` impostores pelos tipos, em rodízio (o 1º tipo leva a sobra). */
export function distribuirImpostores(n, tipos) {
  const saida = {};
  if (!tipos?.length) return saida;
  for (let i = 0; i < n; i++) {
    const t = tipos[i % tipos.length];
    saida[t] = (saida[t] ?? 0) + 1;
  }
  return saida;
}

export function indexarMapas(json) {
  const mapas = json.mapas ?? [];
  const difs = json.dificuldades ?? [];
  return {
    json,
    mapas,
    jogaveis: mapas.filter((m) => m.jogavel),
    bloqueados: mapas.filter((m) => !m.jogavel),
    dificuldades: difs,
    desbloqueioProgressivo: !!json.desbloqueioProgressivo,
    dificuldadePadrao: json.dificuldadePadrao ?? difs[0]?.id ?? "facil",
    cta: json.cta ?? null,
    mapa: (id) => mapas.find((m) => m.id === id) ?? null,
    dificuldade: (id) => difs.find((d) => d.id === id) ?? null,
    /** Dificuldade seguinte (ou null se já é a mais difícil). */
    proximaDificuldade(id) {
      const i = difs.findIndex((d) => d.id === id);
      return i >= 0 && i < difs.length - 1 ? difs[i + 1] : null;
    },
  };
}

/**
 * Configuração de uma partida. Mantém os nomes que a cena e a partida já usam
 * (multidao, iscas, visivelMin, tempo, dicas, poses).
 */
export function configPartida(idx, mapaId, difId) {
  const mapa = idx.mapa(mapaId);
  if (!mapa?.dificuldades) throw new Error(`mapa sem dificuldades: ${mapaId}`);
  const dif = idx.dificuldade(difId) ?? idx.dificuldade(idx.dificuldadePadrao);
  const d = mapa.dificuldades[dif.id];
  return {
    numero: `${mapa.id}-${dif.id}`,     // usado na semente da cena
    mapa: mapa.id,
    nomeMapa: mapa.nome,
    emMapa: mapa.em ?? `em ${mapa.nome}`,   // "no Estádio", "na Praia"
    dificuldade: dif.id,
    nomeDificuldade: dif.nome,
    cena: mapa.cena,
    musica: mapa.musica,
    poses: mapa.poses,
    multidao: d.pessoas,
    impostores: d.impostores,
    tiposImpostor: d.tipos,
    iscas: distribuirImpostores(d.impostores, d.tipos),
    visivelMin: d.visivelMin,
    dicas: d.dicas,
    tempo: d.tempo,
    iscasPertoDoCashbot: d.impostoresPerto ?? 0,
    pessoasEscada: d.pessoasEscada ?? 0,
    escalaCashbot: 1,
  };
}
