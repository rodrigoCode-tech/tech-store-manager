// src/db/suporte.js
// Ultimo recurso para quando NAO ha como entrar: o administrador esqueceu a
// senha E perdeu o codigo de recuperacao. Usado SOMENTE pelo script
// scripts/resetar-senha.js, executado por quem tem acesso a pasta do projeto
// (suporte tecnico), com o programa fechado. Nao e empacotado no instalador e
// nao existe nenhuma tela ou atalho no aplicativo para isso.

const fs = require('fs');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const seg = require('../utils/seguranca');
const auditoria = require('./auditoria');

// Retorna { ok, senhaTemporaria, copiaDeSeguranca } ou { ok: false, erro }.
function redefinirSenhaPorSuporte(arquivoBanco, login) {
  if (!fs.existsSync(arquivoBanco)) return { ok: false, erro: `Banco de dados não encontrado: ${arquivoBanco}` };

  const db = new Database(arquivoBanco);
  try {
    const ok = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='usuarios'").get();
    if (!ok) return { ok: false, erro: 'Este arquivo não parece ser um banco do Tech Store Manager.' };

    const colunas = db.prepare('PRAGMA table_info(usuarios)').all().map((c) => c.name);
    if (!colunas.includes('deve_trocar_senha')) {
      return { ok: false, erro: 'O banco ainda não foi atualizado. Abra o programa uma vez (ele atualiza o banco) e tente de novo.' };
    }

    const alvo = db.prepare('SELECT * FROM usuarios WHERE usuario = ? AND ativo = 1').get(String(login || '').trim().toLowerCase());
    if (!alvo) {
      const lista = db.prepare('SELECT usuario, papel FROM usuarios WHERE ativo = 1 ORDER BY usuario').all();
      return { ok: false, erro: 'Usuário não encontrado.', usuarios: lista };
    }

    db.pragma('wal_checkpoint(TRUNCATE)');
    const copia = `${arquivoBanco}.antes-reset-${Date.now()}.bak`;
    fs.copyFileSync(arquivoBanco, copia);

    const temporaria = seg.gerarSenhaTemporaria();
    db.transaction(() => {
      db.prepare(
        `UPDATE usuarios
         SET senha_hash = ?, deve_trocar_senha = 1, senha_alterada_em = datetime('now', 'localtime'),
             falhas_login = 0, bloqueado_ate = NULL, falhas_recuperacao = 0, recuperacao_bloqueada_ate = NULL
         WHERE id = ?`
      ).run(bcrypt.hashSync(temporaria, 10), alvo.id);
      auditoria.registrar(db, {
        usuario: null, acao: 'suporte.redefinir_senha', entidade: 'usuarios', entidadeId: alvo.id,
        detalhes: { usuario: alvo.usuario, origem: 'scripts/resetar-senha.js' }
      });
    })();

    return { ok: true, senhaTemporaria: temporaria, copiaDeSeguranca: copia, usuario: alvo.usuario };
  } finally {
    db.close();
  }
}

module.exports = { redefinirSenhaPorSuporte };
