// src/db/migrations/util.js
// Helpers para escrever migracoes idempotentes.

function colunaExiste(db, tabela, coluna) {
  return db.prepare(`PRAGMA table_info(${tabela})`).all().some((c) => c.name === coluna);
}

// SQLite nao tem "ADD COLUMN IF NOT EXISTS": verificamos antes.
function adicionarColuna(db, tabela, coluna, definicao) {
  if (!colunaExiste(db, tabela, coluna)) {
    db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${definicao}`);
  }
}

module.exports = { colunaExiste, adicionarColuna };
