// src/db/auth.js
// Login, cadastro e recuperacao de acesso.
//
// Boas praticas aplicadas:
//  - senhas e codigos de recuperacao so existem como hash (bcrypt)
//  - mensagens de erro genericas (nao revelam se o usuario existe)
//  - bloqueio temporario apos tentativas erradas (login e recuperacao)
//  - codigo de recuperacao: aleatorio (CSPRNG), 100 bits, uso unico (gira a cada uso)
//  - senha temporaria definida por administrador obriga troca no 1o acesso
//  - politica de senha (minimo 8, sem senhas comuns, sem o login)
//  - toda acao sensivel vai para a auditoria (nunca com a senha/codigo)
//
// Exclusao de usuario e LOGICA: o registro continua no banco (ativo = 0) para
// que ordens de servico, vendas e auditoria continuem apontando para quem fez.

const bcrypt = require('bcryptjs');
const { getDb } = require('./database');
const { PAPEIS } = require('../permissoes');
const auditoria = require('./auditoria');
const seg = require('../utils/seguranca');

const REGEX_LOGIN = /^[a-z0-9._-]{3,32}$/;
const MAX_FALHAS_LOGIN = 5;
const BLOQUEIO_LOGIN_MS = 5 * 60 * 1000;
const MAX_FALHAS_RECUPERACAO = 5;
const BLOQUEIO_RECUPERACAO_MS = 15 * 60 * 1000;

const ERRO_CREDENCIAIS = 'Usuário ou senha incorretos.';
const ERRO_RECUPERACAO = 'Não foi possível validar os dados de recuperação.';
const ERRO_SENHA_ATUAL = 'A senha atual está incorreta.';

// Hash "de mentira": quando o usuario nao existe, comparamos mesmo assim para
// que o tempo de resposta nao denuncie quais logins existem.
let hashFalso = null;
function compararFalso(texto) {
  if (!hashFalso) hashFalso = bcrypt.hashSync('senha-que-nao-existe', 10);
  bcrypt.compareSync(String(texto || ''), hashFalso);
}

function minutosRestantes(ate) {
  return Math.max(1, Math.ceil((ate - Date.now()) / 60000));
}
const msgBloqueio = (ate) => `Muitas tentativas incorretas. Tente novamente em ${minutosRestantes(ate)} minuto(s).`;

const normalizarLogin = (u) => String(u || '').trim().toLowerCase();
const hashSenha = (s) => bcrypt.hashSync(s, 10);

function buscarAtivoPorLogin(login) {
  return getDb().prepare('SELECT * FROM usuarios WHERE usuario = ? AND ativo = 1').get(login);
}
function buscarAtivoPorId(id) {
  return getDb().prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(Number(id));
}
const quem = (row) => ({ id: row.id, nome: row.nome });

function existeAlgumUsuario() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM usuarios WHERE ativo = 1').get().n > 0;
}

// ---------------------------------------------------------------------------
// Cadastro
// ---------------------------------------------------------------------------

function validarNovoUsuario({ nome, usuario, senha, papel }) {
  const login = normalizarLogin(usuario);
  if (!String(nome || '').trim()) return 'Informe o nome.';
  if (!REGEX_LOGIN.test(login)) return 'O usuário deve ter de 3 a 32 caracteres (letras, números, ponto, hífen ou sublinhado).';
  const erroSenha = seg.validarSenha(senha, { login });
  if (erroSenha) return erroSenha;
  if (!PAPEIS.includes(papel)) return 'Papel inválido.';
  return null;
}

// forcarTroca: senha definida por outra pessoa (um administrador) -> a pessoa
// precisa criar a propria senha no primeiro acesso.
// Retorna { ok, usuario } ou { ok: false, erro }.
function criarUsuario(dados, criadoPor = null, { forcarTroca = false } = {}) {
  const dadosFinais = { ...dados, papel: dados.papel || 'administrador' };
  const erro = validarNovoUsuario(dadosFinais);
  if (erro) return { ok: false, erro };

  const db = getDb();
  const login = normalizarLogin(dadosFinais.usuario);
  if (db.prepare('SELECT 1 FROM usuarios WHERE usuario = ?').get(login)) {
    return { ok: false, erro: 'Já existe um usuário com esse login.' };
  }

  const tx = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO usuarios (nome, usuario, senha_hash, papel, deve_trocar_senha, senha_alterada_em) VALUES (?, ?, ?, ?, ?, datetime(\'now\', \'localtime\'))')
      .run(dadosFinais.nome.trim(), login, hashSenha(dadosFinais.senha), dadosFinais.papel, forcarTroca ? 1 : 0);
    const novo = db.prepare('SELECT id, nome, usuario, papel FROM usuarios WHERE id = ?').get(info.lastInsertRowid);
    auditoria.registrar(db, {
      usuario: criadoPor,
      acao: 'usuario.criar',
      entidade: 'usuarios',
      entidadeId: novo.id,
      detalhes: { usuario: novo.usuario, papel: novo.papel, trocaObrigatoria: !!forcarTroca }
    });
    return novo;
  });
  return { ok: true, usuario: tx() };
}

// ---------------------------------------------------------------------------
// Login (com bloqueio por tentativas)
// ---------------------------------------------------------------------------

function dadosDeSessao(row) {
  return {
    id: row.id,
    nome: row.nome,
    usuario: row.usuario,
    papel: row.papel,
    temCodigoRecuperacao: !!row.codigo_recuperacao_hash
  };
}

// Conta uma falha de senha e aplica o bloqueio ao atingir o limite.
function registrarFalhaLogin(row) {
  const db = getDb();
  const falhas = (row.falhas_login || 0) + 1;
  if (falhas >= MAX_FALHAS_LOGIN) {
    const ate = Date.now() + BLOQUEIO_LOGIN_MS;
    db.prepare('UPDATE usuarios SET falhas_login = 0, bloqueado_ate = ? WHERE id = ?').run(ate, row.id);
    auditoria.registrar(db, {
      usuario: quem(row), acao: 'usuario.bloqueio_login', entidade: 'usuarios', entidadeId: row.id,
      detalhes: { minutos: BLOQUEIO_LOGIN_MS / 60000 }
    });
    return { ok: false, bloqueado: true, erro: msgBloqueio(ate) };
  }
  db.prepare('UPDATE usuarios SET falhas_login = ? WHERE id = ?').run(falhas, row.id);
  return null;
}

// Retorna { ok, usuario, deveTrocarSenha } ou { ok: false, erro, bloqueado? }.
function login(usuario, senha) {
  const db = getDb();
  const row = buscarAtivoPorLogin(normalizarLogin(usuario));
  if (!row) {
    compararFalso(senha);
    return { ok: false, erro: ERRO_CREDENCIAIS };
  }
  if (row.bloqueado_ate && row.bloqueado_ate > Date.now()) {
    return { ok: false, bloqueado: true, erro: msgBloqueio(row.bloqueado_ate) };
  }
  if (!bcrypt.compareSync(String(senha || ''), row.senha_hash)) {
    return registrarFalhaLogin(row) || { ok: false, erro: ERRO_CREDENCIAIS };
  }
  if (row.falhas_login || row.bloqueado_ate) {
    db.prepare('UPDATE usuarios SET falhas_login = 0, bloqueado_ate = NULL WHERE id = ?').run(row.id);
  }
  return { ok: true, usuario: dadosDeSessao(row), deveTrocarSenha: !!row.deve_trocar_senha };
}

// Dados atualizados da sessao (ex.: depois de gerar o codigo de recuperacao).
function obterDadosDeSessao(usuarioId) {
  const row = buscarAtivoPorId(usuarioId);
  return row ? dadosDeSessao(row) : null;
}

// ---------------------------------------------------------------------------
// Troca de senha
// ---------------------------------------------------------------------------

function gravarNovaSenha(db, row, novaSenha) {
  db.prepare(
    `UPDATE usuarios
     SET senha_hash = ?, deve_trocar_senha = 0, senha_alterada_em = datetime('now', 'localtime'),
         falhas_login = 0, bloqueado_ate = NULL
     WHERE id = ?`
  ).run(hashSenha(novaSenha), row.id);
}

// Usuario logado trocando a propria senha (exige a senha atual).
function trocarSenha(usuarioId, senhaAtual, novaSenha) {
  const db = getDb();
  const row = buscarAtivoPorId(usuarioId);
  if (!row) return { ok: false, erro: 'Usuário não encontrado.' };
  if (row.bloqueado_ate && row.bloqueado_ate > Date.now()) return { ok: false, bloqueado: true, erro: msgBloqueio(row.bloqueado_ate) };

  if (!bcrypt.compareSync(String(senhaAtual || ''), row.senha_hash)) {
    return registrarFalhaLogin(row) || { ok: false, erro: ERRO_SENHA_ATUAL };
  }
  const erro = seg.validarSenha(novaSenha, { login: row.usuario });
  if (erro) return { ok: false, erro };
  if (bcrypt.compareSync(novaSenha, row.senha_hash)) return { ok: false, erro: 'A nova senha deve ser diferente da atual.' };

  db.transaction(() => {
    gravarNovaSenha(db, row, novaSenha);
    auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.trocar_senha', entidade: 'usuarios', entidadeId: row.id });
  })();
  return { ok: true };
}

// Troca exigida apos uma redefinicao: a pessoa acabou de entrar com a senha
// temporaria (ja autenticada), entao nao pede a atual - mas a nova nao pode
// ser igual a temporaria.
function trocarSenhaObrigatoria(usuarioId, novaSenha) {
  const db = getDb();
  const row = buscarAtivoPorId(usuarioId);
  if (!row || !row.deve_trocar_senha) return { ok: false, erro: 'Nenhuma troca de senha pendente.' };

  const erro = seg.validarSenha(novaSenha, { login: row.usuario });
  if (erro) return { ok: false, erro };
  if (bcrypt.compareSync(novaSenha, row.senha_hash)) return { ok: false, erro: 'A nova senha deve ser diferente da senha temporária.' };

  db.transaction(() => {
    gravarNovaSenha(db, row, novaSenha);
    auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.trocar_senha', entidade: 'usuarios', entidadeId: row.id, detalhes: { obrigatoria: true } });
  })();
  return { ok: true };
}

// Administrador redefine a senha de OUTRO usuario: gera uma senha temporaria
// aleatoria (exibida uma unica vez) e obriga a troca no proximo acesso.
function redefinirSenhaDeOutro(alvoId, solicitante) {
  const db = getDb();
  if (solicitante && Number(solicitante.id) === Number(alvoId)) {
    return { ok: false, erro: 'Para trocar a sua própria senha, use "Minha conta".' };
  }
  const alvo = buscarAtivoPorId(alvoId);
  if (!alvo) return { ok: false, erro: 'Usuário não encontrado.' };

  const temporaria = seg.gerarSenhaTemporaria();
  db.transaction(() => {
    db.prepare(
      `UPDATE usuarios
       SET senha_hash = ?, deve_trocar_senha = 1, senha_alterada_em = datetime('now', 'localtime'),
           falhas_login = 0, bloqueado_ate = NULL
       WHERE id = ?`
    ).run(hashSenha(temporaria), alvo.id);
    auditoria.registrar(db, {
      usuario: solicitante, acao: 'usuario.redefinir_senha', entidade: 'usuarios', entidadeId: alvo.id,
      detalhes: { nome: alvo.nome, usuario: alvo.usuario } // a senha temporaria NUNCA vai para o log
    });
  })();
  return { ok: true, senhaTemporaria: temporaria, usuario: { nome: alvo.nome, usuario: alvo.usuario } };
}

// ---------------------------------------------------------------------------
// Codigo de recuperacao (somente administradores)
// ---------------------------------------------------------------------------

// Cria um codigo novo (invalida o anterior) e devolve o texto UMA unica vez.
function emitirCodigoRecuperacao(db, usuarioId) {
  const codigo = seg.gerarCodigoRecuperacao();
  db.prepare(
    `UPDATE usuarios
     SET codigo_recuperacao_hash = ?, codigo_recuperacao_gerado_em = datetime('now', 'localtime'),
         falhas_recuperacao = 0, recuperacao_bloqueada_ate = NULL
     WHERE id = ?`
  ).run(hashSenha(seg.normalizarCodigo(codigo)), usuarioId);
  return codigo;
}

// Usado na configuracao inicial (o administrador acabou de criar a conta).
function gerarCodigoRecuperacaoInicial(usuarioId) {
  const db = getDb();
  const row = buscarAtivoPorId(usuarioId);
  if (!row || row.papel !== 'administrador') return null;
  return db.transaction(() => {
    const codigo = emitirCodigoRecuperacao(db, row.id);
    auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.gerar_codigo_recuperacao', entidade: 'usuarios', entidadeId: row.id, detalhes: { inicial: true } });
    return codigo;
  })();
}

// Administrador logado gera (ou regenera) o proprio codigo. Exige a senha atual.
function gerarCodigoRecuperacao(usuarioId, senhaAtual) {
  const db = getDb();
  const row = buscarAtivoPorId(usuarioId);
  if (!row) return { ok: false, erro: 'Usuário não encontrado.' };
  if (row.papel !== 'administrador') return { ok: false, erro: 'Somente administradores possuem código de recuperação. Peça a um administrador para redefinir sua senha.' };
  if (row.bloqueado_ate && row.bloqueado_ate > Date.now()) return { ok: false, bloqueado: true, erro: msgBloqueio(row.bloqueado_ate) };
  if (!bcrypt.compareSync(String(senhaAtual || ''), row.senha_hash)) {
    return registrarFalhaLogin(row) || { ok: false, erro: ERRO_SENHA_ATUAL };
  }
  const codigo = db.transaction(() => {
    const c = emitirCodigoRecuperacao(db, row.id);
    auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.gerar_codigo_recuperacao', entidade: 'usuarios', entidadeId: row.id, detalhes: { substituiuAnterior: !!row.codigo_recuperacao_hash } });
    return c;
  })();
  return { ok: true, codigo };
}

// "Esqueci minha senha": tela de login, sem sessao. Valida o codigo, define a
// nova senha e GIRA o codigo (o usado deixa de valer). Retorna o codigo novo.
function recuperarSenhaComCodigo({ usuario, codigo, novaSenha }) {
  const db = getDb();
  const row = buscarAtivoPorLogin(normalizarLogin(usuario));
  if (!row || row.papel !== 'administrador' || !row.codigo_recuperacao_hash) {
    compararFalso(codigo);
    return { ok: false, erro: ERRO_RECUPERACAO };
  }
  if (row.recuperacao_bloqueada_ate && row.recuperacao_bloqueada_ate > Date.now()) {
    return { ok: false, bloqueado: true, erro: msgBloqueio(row.recuperacao_bloqueada_ate) };
  }

  if (!bcrypt.compareSync(seg.normalizarCodigo(codigo), row.codigo_recuperacao_hash)) {
    const falhas = (row.falhas_recuperacao || 0) + 1;
    if (falhas >= MAX_FALHAS_RECUPERACAO) {
      const ate = Date.now() + BLOQUEIO_RECUPERACAO_MS;
      db.prepare('UPDATE usuarios SET falhas_recuperacao = 0, recuperacao_bloqueada_ate = ? WHERE id = ?').run(ate, row.id);
      auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.bloqueio_recuperacao', entidade: 'usuarios', entidadeId: row.id, detalhes: { minutos: BLOQUEIO_RECUPERACAO_MS / 60000 } });
      return { ok: false, bloqueado: true, erro: msgBloqueio(ate) };
    }
    db.prepare('UPDATE usuarios SET falhas_recuperacao = ? WHERE id = ?').run(falhas, row.id);
    return { ok: false, erro: ERRO_RECUPERACAO };
  }

  // Codigo correto. Se a nova senha nao serve, nao gasta o codigo.
  const erroSenha = seg.validarSenha(novaSenha, { login: row.usuario });
  if (erroSenha) return { ok: false, erro: erroSenha };

  const novoCodigo = db.transaction(() => {
    gravarNovaSenha(db, row, novaSenha);
    db.prepare('UPDATE usuarios SET falhas_recuperacao = 0, recuperacao_bloqueada_ate = NULL WHERE id = ?').run(row.id);
    const c = emitirCodigoRecuperacao(db, row.id); // o codigo usado morre aqui
    auditoria.registrar(db, { usuario: quem(row), acao: 'usuario.recuperar_senha', entidade: 'usuarios', entidadeId: row.id, detalhes: { metodo: 'codigo_de_recuperacao' } });
    return c;
  })();
  return { ok: true, novoCodigo };
}

// ---------------------------------------------------------------------------
// Listagem e exclusao
// ---------------------------------------------------------------------------

function listarUsuarios() {
  return getDb()
    .prepare('SELECT id, nome, usuario, papel, ativo, deve_trocar_senha, criado_em FROM usuarios WHERE ativo = 1 ORDER BY nome COLLATE NOCASE')
    .all();
}

// Exclusao logica. Regras: nao pode excluir a si mesmo nem o ultimo
// administrador ativo. O login e liberado para reutilizacao (renomeado), mas
// o id e o nome permanecem para o historico.
function excluirUsuario(usuarioId, solicitante) {
  const db = getDb();
  const id = Number(usuarioId);
  if (solicitante && Number(solicitante.id) === id) {
    return { ok: false, erro: 'Você não pode excluir o próprio usuário enquanto está logado com ele.' };
  }
  const alvo = buscarAtivoPorId(id);
  if (!alvo) return { ok: false, erro: 'Usuário não encontrado.' };

  if (alvo.papel === 'administrador') {
    const restantes = db
      .prepare("SELECT COUNT(*) AS n FROM usuarios WHERE papel = 'administrador' AND ativo = 1 AND id <> ?")
      .get(id).n;
    if (restantes === 0) return { ok: false, erro: 'Não é possível excluir o único administrador do sistema.' };
  }

  db.transaction(() => {
    db.prepare(
      `UPDATE usuarios
       SET ativo = 0,
           excluido_em = datetime('now', 'localtime'),
           excluido_por = ?,
           codigo_recuperacao_hash = NULL,
           usuario = usuario || '#excluido-' || id
       WHERE id = ?`
    ).run(solicitante ? solicitante.id : null, id);
    auditoria.registrar(db, {
      usuario: solicitante, acao: 'usuario.excluir', entidade: 'usuarios', entidadeId: id,
      detalhes: { nome: alvo.nome, usuario: alvo.usuario, papel: alvo.papel }
    });
  })();
  return { ok: true };
}

module.exports = {
  existeAlgumUsuario, criarUsuario, login, obterDadosDeSessao,
  trocarSenha, trocarSenhaObrigatoria, redefinirSenhaDeOutro,
  gerarCodigoRecuperacaoInicial, gerarCodigoRecuperacao, recuperarSenhaComCodigo,
  listarUsuarios, excluirUsuario,
  MAX_FALHAS_LOGIN, MAX_FALHAS_RECUPERACAO
};
