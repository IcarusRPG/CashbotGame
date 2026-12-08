// Aleatório com semente (mulberry32). Mesma semente = mesma cena.

/** Converte texto/número em semente de 32 bits (FNV-1a). */
export function hashSemente(valor) {
  const s = String(valor);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Semente nova, curta e legível (para mostrar/compartilhar). */
export function novaSemente() {
  return Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, "0");
}

export class Rng {
  constructor(semente) {
    this.semente = String(semente);
    this.estado = hashSemente(semente) || 1;
  }
  /** [0, 1) */
  proximo() {
    let t = (this.estado = (this.estado + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  entre(a, b) {
    return a + (b - a) * this.proximo();
  }
  inteiro(a, b) {
    return Math.floor(this.entre(a, b + 1));
  }
  escolher(lista) {
    return lista[Math.floor(this.proximo() * lista.length)];
  }
  chance(p) {
    return this.proximo() < p;
  }
  /** Escolhe uma chave de {chave: peso}. */
  sortearPeso(pesos) {
    const itens = Object.entries(pesos);
    const total = itens.reduce((s, [, p]) => s + p, 0);
    let r = this.proximo() * total;
    for (const [k, p] of itens) {
      if ((r -= p) < 0) return k;
    }
    return itens[itens.length - 1][0];
  }
  embaralhar(lista) {
    const a = [...lista];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.proximo() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}
