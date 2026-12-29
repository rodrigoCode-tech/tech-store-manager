// tests/helpers/banco-legado.js
// Fabrica um banco "da versao anterior" (sem schema_version, sem a coluna
// senha_aparelho, sem auditoria) com dados reais de exemplo, mantendo parte
// dos dados no arquivo -wal (como um banco usado e nao fechado).
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { SCHEMA_ANTIGO } = require('./schema-antigo');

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

module.exports = { criarBancoLegado, SCHEMA_ANTIGO };
