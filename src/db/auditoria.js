// src/db/auditoria.js
// Registro de operacoes importantes (quem, quando, o que, em qual registro).

function registrar(db, { usuario, acao, entidade, entidadeId, detalhes }) {
  db.prepare(
    `INSERT INTO auditoria (usuario_id, usuario_nome, acao, entidade, entidade_id, detalhes)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    usuario && usuario.id != null ? usuario.id : null,
    usuario && usuario.nome ? usuario.nome : null,
    acao,
    entidade || null,
    entidadeId != null ? String(entidadeId) : null,
    detalhes === undefined || detalhes === null ? null : JSON.stringify(detalhes)
  );
}

function listar(db, { limite = 100, entidade, usuarioId } = {}) {
  const filtros = [];
  const params = [];
  if (entidade) { filtros.push('entidade = ?'); params.push(entidade); }
  if (usuarioId) { filtros.push('usuario_id = ?'); params.push(usuarioId); }
  const where = filtros.length ? 'WHERE ' + filtros.join(' AND ') : '';
  params.push(Math.min(Number(limite) || 100, 500));
  return db
    .prepare(`SELECT * FROM auditoria ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params);
}

module.exports = { registrar, listar };
