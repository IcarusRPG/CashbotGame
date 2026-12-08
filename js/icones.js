// Ícones em SVG inline no estilo da marca (verde/amarelo, contorno grosso e arredondado).
// Os ícones 3D (lupa, estrelas, cadeado, cronômetro, dica) vêm de assets/ui/.

const VERDE = "#0e791b";
const AMARELO = "#ffd21f";

const base = (conteudo) =>
  `<svg viewBox="0 0 48 48" fill="none" stroke="${VERDE}" stroke-width="6" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${conteudo}</svg>`;

export const icones = {
  mais: base(`<path d="M24 10v28M10 24h28"/>`),
  menos: base(`<path d="M10 24h28"/>`),
  fechar: base(`<path d="M13 13l22 22M35 13L13 35"/>`),
  voltar: base(`<path d="M28 10L14 24l14 14"/>`),
  pausa: base(`<path d="M18 12v24M30 12v24"/>`),
  play: base(`<path d="M16 11l22 13-22 13z" fill="${AMARELO}"/>`),
  somLigado: base(
    `<path d="M8 19h7l10-8v26l-10-8H8z" fill="${AMARELO}"/>` +
    `<path d="M32 17a9 9 0 0 1 0 14M37 12a16 16 0 0 1 0 24"/>`),
  somDesligado: base(
    `<path d="M8 19h7l10-8v26l-10-8H8z" fill="${AMARELO}"/>` +
    `<path d="M33 19l10 10M43 19L33 29"/>`),
  compartilhar: base(
    `<circle cx="13" cy="24" r="5" fill="${AMARELO}"/><circle cx="35" cy="12" r="5" fill="${AMARELO}"/>` +
    `<circle cx="35" cy="36" r="5" fill="${AMARELO}"/><path d="M18 21.5l12-7M18 26.5l12 7"/>`),
};

/** Coloca o SVG do ícone dentro do elemento. */
export function aplicarIcone(el, nome) {
  if (el && icones[nome]) el.innerHTML = icones[nome];
}
