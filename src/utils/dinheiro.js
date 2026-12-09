// src/utils/dinheiro.js
// Valores monetarios sempre em CENTAVOS INTEIROS (nunca float), para que somas,
// descontos e troco nunca tenham erro de arredondamento.
// Arquivo "universal": usado pelo processo principal (require) e pela
// interface (<script>, expondo window.dinheiro).

(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.dinheiro = api;
})(typeof window !== 'undefined' ? window : this, function () {
  // "39,90" | "39.90" | "1.234,56" | "R$ 1.234,5" | "1234" -> centavos (int) ou null se invalido
  function reaisParaCentavos(texto) {
    if (texto === null || texto === undefined) return null;
    let s = String(texto).replace(/R\$/gi, '').replace(/\s/g, '');
    if (s === '' || s.startsWith('-')) return null;
    if (s.includes(',')) {
      s = s.replace(/\./g, '').replace(',', '.');           // 1.234,56 -> 1234.56
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, '');                              // 1.234 -> 1234 (milhar)
    }
    const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const inteiro = Number(m[1]);
    const cents = Number((m[2] || '').padEnd(2, '0') || '0');
    const total = inteiro * 100 + cents;
    return Number.isSafeInteger(total) ? total : null;
  }

  // 3990 -> "R$ 39,90" (so aritmetica inteira)
  function formatarCentavos(c) {
    const n = Number.isInteger(c) ? c : 0;
    const sinal = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    const reais = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${sinal}R$ ${reais},${String(abs % 100).padStart(2, '0')}`;
  }

  // 3990 -> "39,90" (para preencher campos de formulario)
  function centavosParaCampo(c) {
    return formatarCentavos(Number.isInteger(c) ? c : 0).replace('R$ ', '');
  }

  return { reaisParaCentavos, formatarCentavos, centavosParaCampo };
});
