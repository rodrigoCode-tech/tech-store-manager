// src/utils/seguranca.js
// Geracao de segredos (codigo de recuperacao, senha temporaria) e politica de
// senha. Tudo com crypto.randomBytes (CSPRNG), nunca Math.random.

const crypto = require('crypto');

// Alfabeto Crockford (32 simbolos, sem I, L, O, U): 5 bits por caractere e
// sem vies ao mapear bytes (256 e multiplo de 32). Evita confusao 0/O e 1/I/L
// quando o codigo e anotado a mao.
const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function caracteresAleatorios(n) {
  const bytes = crypto.randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += ALFABETO[bytes[i] & 31];
  return s;
}

// 20 caracteres = 100 bits de entropia. Formato: XXXXX-XXXXX-XXXXX-XXXXX
function gerarCodigoRecuperacao() {
  const c = caracteresAleatorios(20);
  return c.match(/.{5}/g).join('-');
}

// Aceita minusculas, espacos, hifens e as confusoes comuns (O->0, I/L->1).
function normalizarCodigo(codigo) {
  return String(codigo || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

// 12 caracteres (60 bits), uso unico: a pessoa e obrigada a trocar no 1o acesso.
function gerarSenhaTemporaria() {
  return caracteresAleatorios(12);
}

const SENHAS_COMUNS = new Set([
  '12345678', '123456789', '1234567890', '87654321', 'password', 'password1', 'senha123', 'senha1234',
  'qwertyui', 'qwerty123', 'abcd1234', 'abc12345', '11111111', '00000000', 'admin123', 'admin1234',
  'mudar123', 'trocar123', 'senhasenha', 'iloveyou', 'brasil123', 'teste1234'
]);

const LIMITE_BYTES_BCRYPT = 72; // bcrypt ignora o que passa disso: melhor recusar do que truncar em silencio

// Retorna uma mensagem de erro (pt-BR) ou null se a senha e aceitavel.
function validarSenha(senha, { login } = {}) {
  const s = typeof senha === 'string' ? senha : '';
  if (s.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (Buffer.byteLength(s) > LIMITE_BYTES_BCRYPT) return 'A senha é muito longa (máximo de 72 caracteres).';
  if (/^(.)\1+$/.test(s)) return 'A senha não pode ser formada por um único caractere repetido.';
  if (SENHAS_COMUNS.has(s.toLowerCase())) return 'Essa senha é muito comum. Escolha outra.';
  if (login && login.length >= 3 && s.toLowerCase().includes(String(login).toLowerCase())) {
    return 'A senha não pode conter o nome de usuário.';
  }
  return null;
}

module.exports = { gerarCodigoRecuperacao, normalizarCodigo, gerarSenhaTemporaria, validarSenha, ALFABETO };
