// Fase 1: runner de migracoes versionadas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const { rodarMigracoes, versaoAtual, MIGRACOES } = require('../src/db/migrations');

function bancoTemp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsm-mig-'));
  const arquivo = path.join(dir, 'x.db');
  const db = new Database(arquivo);
  db.pragma('foreign_keys = ON');
  return { dir, arquivo, db, pasta: path.join(dir, 'bk') };
}

test('banco novo chega na ultima versao sem gerar backup', () => {
  const t = bancoTemp();
  const r = rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  assert.equal(r.bancoNovo, true);
  assert.equal(r.backup, null);
  assert.equal(versaoAtual(t.db), Math.max(...MIGRACOES.map((m) => m.version)));
  t.db.close();
});

test('rodar de novo e idempotente: nada a aplicar, sem novo backup', () => {
  const t = bancoTemp();
  rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  const r2 = rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  assert.equal(r2.aplicadas.length, 0);
  assert.equal(r2.backup, null);
  t.db.close();
});

test('migracao com falha: reverte tudo daquela migracao e a versao nao avanca', () => {
  const t = bancoTemp();
  rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  t.db.prepare("INSERT INTO clientes (nome) VALUES ('Fulano')").run();
  const versaoAntes = versaoAtual(t.db);

  const ruim = {
    version: versaoAntes + 1,
    nome: 'ruim',
    up(db) {
      db.exec('CREATE TABLE tabela_nova (id INTEGER)');
      db.exec("INSERT INTO clientes (nome) VALUES ('Beltrano')");
      throw new Error('falha proposital');
    }
  };
  assert.throws(
    () => rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta, migracoes: [...MIGRACOES, ruim] }),
    /falha proposital/
  );
  assert.equal(versaoAtual(t.db), versaoAntes);
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='tabela_nova'").get().n, 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM clientes').get().n, 1);
  // e o backup previo existe
  assert.ok(fs.readdirSync(t.pasta).length >= 1);
  t.db.close();
});

test('banco criado por versao mais nova do sistema e recusado', () => {
  const t = bancoTemp();
  rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  t.db.prepare("INSERT INTO schema_version (version, nome) VALUES (999, 'futuro')").run();
  assert.throws(() => rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta }), /mais nova/);
  t.db.close();
});

test('migrar banco antigo com dados nao altera nenhum registro existente', () => {
  const t = bancoTemp();
  const { SCHEMA } = { SCHEMA: null };
  // banco "antigo": so baseline aplicado + dados
  rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta, migracoes: [MIGRACOES[0]] });
  t.db.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('A','a','h','administrador')").run();
  t.db.prepare("INSERT INTO clientes (nome, telefone) VALUES ('C','85999')").run();
  const antes = JSON.stringify(t.db.prepare('SELECT * FROM clientes').all());

  const r = rodarMigracoes(t.db, { dbFilePath: t.arquivo, pastaBackups: t.pasta });
  assert.deepEqual(r.aplicadas.map((a) => a.version), [2, 3, 4]);
  assert.ok(r.backup && fs.existsSync(r.backup));
  const depois = t.db.prepare('SELECT id, nome, telefone, criado_em FROM clientes').all();
  assert.equal(JSON.stringify(depois), JSON.stringify(JSON.parse(antes).map(({ id, nome, telefone, criado_em }) => ({ id, nome, telefone, criado_em }))));
  assert.equal(t.db.prepare('SELECT cpf FROM clientes').get().cpf, null);
  t.db.close();
});
