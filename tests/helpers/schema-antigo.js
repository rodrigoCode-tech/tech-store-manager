// tests/helpers/schema-antigo.js
// Esquema do banco da VERSAO ANTERIOR do sistema (sem schema_version, sem auditoria,
// sem CPF, sem senha do aparelho). Usado para fabricar bancos antigos nos testes.
const SCHEMA_ANTIGO = `
  CREATE TABLE usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, usuario TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL, papel TEXT NOT NULL DEFAULT 'tecnico', ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, telefone TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE aparelhos (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
    modelo TEXT NOT NULL, imei TEXT, criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE ordens_servico (id INTEGER PRIMARY KEY AUTOINCREMENT, numero_os TEXT NOT NULL UNIQUE,
    cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
    aparelho_id INTEGER NOT NULL REFERENCES aparelhos(id) ON DELETE RESTRICT,
    data TEXT NOT NULL, hora TEXT NOT NULL,
    possui_chip INTEGER NOT NULL DEFAULT 0, tela_trincada INTEGER NOT NULL DEFAULT 0,
    traseira_trincada INTEGER NOT NULL DEFAULT 0, camera_trincada INTEGER NOT NULL DEFAULT 0, observacoes_aparelho TEXT,
    tipo_servico TEXT NOT NULL, descricao_servico TEXT, valor REAL NOT NULL DEFAULT 0,
    forma_pagamento TEXT NOT NULL DEFAULT 'Dinheiro', status TEXT NOT NULL DEFAULT 'Recebido', observacoes TEXT,
    criado_por INTEGER REFERENCES usuarios(id), atualizado_por INTEGER REFERENCES usuarios(id),
    criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')), atualizado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE log_alteracoes (id INTEGER PRIMARY KEY AUTOINCREMENT, ordem_id INTEGER REFERENCES ordens_servico(id) ON DELETE SET NULL,
    usuario_id INTEGER REFERENCES usuarios(id), acao TEXT NOT NULL, detalhes TEXT, data TEXT NOT NULL DEFAULT (datetime('now','localtime')));
  CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT);
  CREATE TABLE contadores (chave TEXT PRIMARY KEY, valor INTEGER NOT NULL DEFAULT 0);
`;

module.exports = { SCHEMA_ANTIGO };
