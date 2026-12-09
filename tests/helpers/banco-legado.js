// tests/helpers/banco-legado.js
// Fabrica um banco "da versao anterior" (sem schema_version, sem a coluna
// senha_aparelho, sem auditoria) com dados reais de exemplo, mantendo parte
// dos dados no arquivo -wal (como um banco usado e nao fechado).
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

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

// Retorna { db, arquivo } com a conexao AINDA ABERTA (dados no -wal).
function criarBancoLegado(pasta, nomeArquivo = 'diego-cell.db') {
  fs.mkdirSync(pasta, { recursive: true });
  const arquivo = path.join(pasta, nomeArquivo);
  const db = new Database(arquivo);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA_ANTIGO);
  db.prepare("INSERT INTO config (chave, valor) VALUES ('nome_loja', 'Diego Cell')").run();
  db.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Admin Antigo', 'admin', 'hash-x', 'administrador')").run();
  db.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Tec Antigo', 'tec', 'hash-y', 'tecnico')").run();
  for (let i = 1; i <= 5; i++) {
    db.prepare('INSERT INTO clientes (nome, telefone) VALUES (?, ?)').run('Cliente ' + i, '8599999000' + i);
    db.prepare('INSERT INTO aparelhos (cliente_id, modelo, imei) VALUES (?, ?, ?)').run(i, 'Modelo ' + i, '35000000000000' + i);
    db.prepare(`INSERT INTO ordens_servico (numero_os, cliente_id, aparelho_id, data, hora, tipo_servico, valor, forma_pagamento, criado_por)
                VALUES (?, ?, ?, '2026-09-1' || ?, '10:00', 'Troca de tela', ?, 'PIX', ?)`)
      .run('OS-2026-00000' + i, i, i, String(i), 100 * i, i % 2 === 0 ? 2 : 1);
  }
  return { db, arquivo };
}

module.exports = { criarBancoLegado };
