// src/utils/documentos.js
// Validacao de CPF/CNPJ (com digitos verificadores) e helpers de formatacao.

function soDigitos(v) {
  return String(v == null ? '' : v).replace(/\D/g, '');
}

function validarCpf(valor) {
  const c = soDigitos(valor);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (const t of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(c[i]) * (t + 1 - i);
    const d = ((soma * 10) % 11) % 10;
    if (d !== Number(c[t])) return false;
  }
  return true;
}

function validarCnpj(valor) {
  const c = soDigitos(valor);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const calc = (tam) => {
    const pesos = tam === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let soma = 0;
    for (let i = 0; i < tam; i++) soma += Number(c[i]) * pesos[i];
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
}

function formatarCpf(valor) {
  const c = soDigitos(valor);
  return c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : String(valor || '');
}

function formatarCnpj(valor) {
  const c = soDigitos(valor);
  return c.length === 14 ? c.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : String(valor || '');
}

module.exports = { soDigitos, validarCpf, validarCnpj, formatarCpf, formatarCnpj };
