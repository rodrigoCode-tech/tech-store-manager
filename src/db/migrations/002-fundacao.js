// src/db/migrations/002-fundacao.js
// Fase 1: auditoria, exclusao logica de usuario, CPF opcional do cliente e
// coluna para o pagamento da OS (usada pela integracao financeira futura).
// Somente ADD COLUMN / CREATE: nenhum dado existente e alterado.

const { adicionarColuna } = require('./util');

module.exports = {
  version: 2,
  nome: 'fundacao_auditoria_exclusao_logica_cpf',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS auditoria (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER,            -- sem FK de proposito: o log sobrevive a qualquer mudanca de usuario
        usuario_nome TEXT,             -- "foto" do nome no momento da acao
        acao TEXT NOT NULL,            -- ex.: usuario.excluir, loja.alterar, backup.restaurar
        entidade TEXT,                 -- ex.: usuarios, config, vendas
        entidade_id TEXT,
        detalhes TEXT,                 -- JSON com o que mudou
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_auditoria_criado_em ON auditoria(criado_em);
      CREATE INDEX IF NOT EXISTS idx_auditoria_entidade ON auditoria(entidade, entidade_id);
      CREATE INDEX IF NOT EXISTS idx_auditoria_usuario ON auditoria(usuario_id);
    `);

    adicionarColuna(db, 'usuarios', 'excluido_em', 'TEXT');
    adicionarColuna(db, 'usuarios', 'excluido_por', 'INTEGER');

    adicionarColuna(db, 'clientes', 'cpf', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_clientes_cpf ON clientes(cpf)');

    adicionarColuna(db, 'ordens_servico', 'valor_pago_centavos', 'INTEGER NOT NULL DEFAULT 0');
  }
};
