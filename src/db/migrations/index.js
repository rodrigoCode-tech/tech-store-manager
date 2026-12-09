// src/db/migrations/index.js
// Runner de migracoes versionadas.
//
// - Cada migracao roda dentro de UMA transacao junto com o registro em
//   schema_version: ou aplica tudo, ou nada.
// - Antes de aplicar migracoes pendentes em um banco que ja tem dados, faz uma
//   copia de seguranca automatica do arquivo .db.
// - Ao final roda integrity_check e foreign_key_check.

const fs = require('fs');
const path = require('path');

const MIGRACOES = [require('./001-baseline'), require('./002-fundacao'), require('./003-recuperacao-de-senha'), require('./004-produtos-e-estoque')];

function bancoVazio(db) {
  const n = db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .get().n;
  return n === 0;
}

function versaoAtual(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      nome TEXT NOT NULL,
      aplicada_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_version').get();
  return row && row.v ? row.v : 0;
}

function ultimaVersaoConhecida(migracoes = MIGRACOES) {
  return Math.max(...migracoes.map((m) => m.version));
}

function carimbo() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

// Copia segura do banco antes de migrar. Retorna o caminho da copia.
function backupPreMigracao(db, dbFilePath, pasta, de, para) {
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) { /* melhor esforco */ }
  fs.mkdirSync(pasta, { recursive: true });
  const destino = path.join(pasta, `pre-migracao-v${de}-para-v${para}-${carimbo()}.db`);
  fs.copyFileSync(dbFilePath, destino);
  return destino;
}

function rodarMigracoes(db, { dbFilePath, pastaBackups, migracoes = MIGRACOES } = {}) {
  const vazio = bancoVazio(db);
  const de = versaoAtual(db);
  const alvo = ultimaVersaoConhecida(migracoes);

  if (de > alvo) {
    throw new Error(
      `Este banco de dados foi criado por uma versao mais nova do sistema (schema v${de}, esta versao conhece ate v${alvo}). Atualize o programa.`
    );
  }

  const pendentes = migracoes.filter((m) => m.version > de).sort((a, b) => a.version - b.version);
  const resultado = { de, para: alvo, aplicadas: [], backup: null, bancoNovo: vazio };
  if (pendentes.length === 0) return resultado;

  // Banco que ja tinha dados: copia de seguranca antes de qualquer alteracao.
  if (!vazio && dbFilePath && pastaBackups) {
    resultado.backup = backupPreMigracao(db, dbFilePath, pastaBackups, de, alvo);
  }

  const registrar = db.prepare('INSERT INTO schema_version (version, nome) VALUES (?, ?)');
  for (const m of pendentes) {
    const aplicar = db.transaction(() => {
      m.up(db);
      registrar.run(m.version, m.nome);
    });
    aplicar(); // se lancar, a transacao desta migracao e revertida e o erro sobe
    resultado.aplicadas.push({ version: m.version, nome: m.nome });
  }

  verificarIntegridade(db);
  return resultado;
}

function verificarIntegridade(db) {
  const integridade = db.pragma('integrity_check');
  const ok = integridade.length === 1 && Object.values(integridade[0])[0] === 'ok';
  if (!ok) {
    throw new Error('Falha na verificacao de integridade do banco apos a migracao: ' + JSON.stringify(integridade));
  }
  const fk = db.pragma('foreign_key_check');
  if (fk.length > 0) {
    throw new Error('Foram encontradas violacoes de chave estrangeira apos a migracao: ' + JSON.stringify(fk.slice(0, 5)));
  }
}

module.exports = { MIGRACOES, rodarMigracoes, versaoAtual, ultimaVersaoConhecida, verificarIntegridade, carimbo };
