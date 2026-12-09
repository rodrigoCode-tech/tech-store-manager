// src/db/migrations/001-baseline.js
// Schema original do sistema (assistencia tecnica). Todos os comandos sao
// idempotentes (IF NOT EXISTS), entao rodar esta migracao sobre um banco que
// ja existe e tem dados NAO altera nenhum registro.

const { adicionarColuna } = require('./util');

module.exports = {
  version: 1,
  nome: 'baseline_assistencia_tecnica',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        usuario TEXT NOT NULL UNIQUE,
        senha_hash TEXT NOT NULL,
        papel TEXT NOT NULL DEFAULT 'tecnico', -- administrador | tecnico | atendente
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS clientes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        telefone TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(nome);
      CREATE INDEX IF NOT EXISTS idx_clientes_telefone ON clientes(telefone);

      CREATE TABLE IF NOT EXISTS aparelhos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
        modelo TEXT NOT NULL,
        imei TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_aparelhos_imei ON aparelhos(imei);
      CREATE INDEX IF NOT EXISTS idx_aparelhos_modelo ON aparelhos(modelo);
      CREATE INDEX IF NOT EXISTS idx_aparelhos_cliente ON aparelhos(cliente_id);

      CREATE TABLE IF NOT EXISTS ordens_servico (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        numero_os TEXT NOT NULL UNIQUE,
        cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
        aparelho_id INTEGER NOT NULL REFERENCES aparelhos(id) ON DELETE RESTRICT,
        data TEXT NOT NULL,
        hora TEXT NOT NULL,

        possui_chip INTEGER NOT NULL DEFAULT 0,
        tela_trincada INTEGER NOT NULL DEFAULT 0,
        traseira_trincada INTEGER NOT NULL DEFAULT 0,
        camera_trincada INTEGER NOT NULL DEFAULT 0,
        observacoes_aparelho TEXT,
        senha_aparelho TEXT,

        tipo_servico TEXT NOT NULL,
        descricao_servico TEXT,
        valor REAL NOT NULL DEFAULT 0,
        forma_pagamento TEXT NOT NULL DEFAULT 'Dinheiro',

        status TEXT NOT NULL DEFAULT 'Recebido',
        observacoes TEXT,

        criado_por INTEGER REFERENCES usuarios(id),
        atualizado_por INTEGER REFERENCES usuarios(id),
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_os_numero ON ordens_servico(numero_os);
      CREATE INDEX IF NOT EXISTS idx_os_cliente ON ordens_servico(cliente_id);
      CREATE INDEX IF NOT EXISTS idx_os_aparelho ON ordens_servico(aparelho_id);
      CREATE INDEX IF NOT EXISTS idx_os_status ON ordens_servico(status);
      CREATE INDEX IF NOT EXISTS idx_os_data ON ordens_servico(data);

      CREATE TABLE IF NOT EXISTS log_alteracoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ordem_id INTEGER REFERENCES ordens_servico(id) ON DELETE SET NULL,
        usuario_id INTEGER REFERENCES usuarios(id),
        acao TEXT NOT NULL,
        detalhes TEXT,
        data TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS config (
        chave TEXT PRIMARY KEY,
        valor TEXT
      );

      CREATE TABLE IF NOT EXISTS contadores (
        chave TEXT PRIMARY KEY,
        valor INTEGER NOT NULL DEFAULT 0
      );
    `);

    // Bancos criados antes da coluna "senha do aparelho" existir.
    adicionarColuna(db, 'ordens_servico', 'senha_aparelho', 'TEXT');
  }
};
