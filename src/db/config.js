// src/db/config.js
// Dados da loja (configuraveis pelo administrador). "Tech Store Manager" e o
// nome do software; o nome da loja, CNPJ, telefone, endereco, e-mail e logo
// pertencem a cada estabelecimento e ficam na tabela config.

const { getDb } = require('./database');
const { validarCnpj, soDigitos, formatarCnpj } = require('../utils/documentos');
const auditoria = require('./auditoria');

const LIMITE_LOGO_BYTES = 700 * 1024;
const REGEX_LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function lerConfig() {
  const linhas = getDb().prepare('SELECT chave, valor FROM config').all();
  const cfg = {};
  for (const l of linhas) cfg[l.chave] = l.valor;
  return cfg;
}

function obterLoja() {
  const c = lerConfig();
  return {
    nome: c.nome_loja || '',
    cnpj: c.cnpj || '',
    telefone: c.telefone_loja || '',
    endereco: c.endereco_loja || '',
    email: c.email_loja || '',
    logo: c.logo || ''
  };
}

// Somente o necessario para a tela de login (antes de autenticar).
function obterLojaPublica() {
  const l = obterLoja();
  return { nome: l.nome, logo: l.logo };
}

function validarLoja(d) {
  const erros = [];
  const nome = String(d.nome || '').trim();
  if (!nome) erros.push('Informe o nome da loja.');
  if (nome.length > 80) erros.push('O nome da loja deve ter no maximo 80 caracteres.');

  let cnpj = String(d.cnpj || '').trim();
  if (cnpj) {
    if (!validarCnpj(cnpj)) erros.push('CNPJ invalido. Confira os numeros ou deixe o campo em branco.');
    else cnpj = formatarCnpj(cnpj);
  }

  const email = String(d.email || '').trim();
  if (email && !REGEX_EMAIL.test(email)) erros.push('E-mail invalido.');

  const telefone = String(d.telefone || '').trim();
  if (telefone && soDigitos(telefone).length < 8) erros.push('Telefone invalido.');

  const endereco = String(d.endereco || '').trim();
  if (endereco.length > 200) erros.push('O endereco deve ter no maximo 200 caracteres.');

  const logo = String(d.logo || '');
  if (logo) {
    if (!REGEX_LOGO.test(logo)) erros.push('A logo deve ser uma imagem PNG, JPEG ou WEBP.');
    else if (Buffer.byteLength(logo) > LIMITE_LOGO_BYTES) erros.push('A logo e muito grande (maximo ~700 KB).');
  }

  return { erros, valores: { nome, cnpj, telefone, endereco, email, logo } };
}

function salvarLoja(dados, usuario) {
  const { erros, valores } = validarLoja(dados || {});
  if (erros.length) return { ok: false, erro: erros.join(' ') };

  const db = getDb();
  const antes = obterLoja();
  const mapa = {
    nome_loja: valores.nome,
    cnpj: valores.cnpj,
    telefone_loja: valores.telefone,
    endereco_loja: valores.endereco,
    email_loja: valores.email,
    logo: valores.logo
  };
  const tx = db.transaction(() => {
    const up = db.prepare('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');
    for (const [k, v] of Object.entries(mapa)) up.run(k, v);

    const alterados = Object.keys(valores).filter((k) => antes[k] !== valores[k]);
    auditoria.registrar(db, {
      usuario,
      acao: 'loja.alterar',
      entidade: 'config',
      detalhes: { campos: alterados } // nao grava a logo inteira no log
    });
  });
  tx();
  return { ok: true, loja: obterLoja() };
}

module.exports = { obterLoja, obterLojaPublica, salvarLoja, validarLoja, lerConfig };
