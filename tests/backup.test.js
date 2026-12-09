// Backup e restauracao (nome novo, validacao do arquivo, reversao automatica).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { criarAmbiente } = require('./helpers/ambiente');
const database = require('../src/db/database');
const backup = require('../src/db/backup');
const auth = require('../src/db/auth');
const queries = require('../src/db/queries');

function iniciar() {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  return amb;
}
const nClientes = () => database.getDb().prepare('SELECT COUNT(*) AS n FROM clientes').get().n;

test('backup usa o nome novo, registra a data e restaura o estado anterior', () => {
  const amb = iniciar();
  const u = auth.criarUsuario({ nome: 'A', usuario: 'adm', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  queries.criarOrdemServico({ clienteNome: 'Ana', modelo: 'M', tipoServico: 'T', valor: 1 }, u.id);

  const pastaBk = path.join(amb.raiz, 'bk');
  fs.mkdirSync(pastaBk);
  const arq = backup.fazerBackup(pastaBk);
  assert.match(path.basename(arq), /^tech-store-manager-backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.db$/);
  assert.ok(backup.obterUltimoBackup());

  queries.criarOrdemServico({ clienteNome: 'Beto', modelo: 'M', tipoServico: 'T', valor: 1 }, u.id);
  assert.equal(nClientes(), 2);

  const r = backup.restaurarBackup(arq);
  assert.equal(r.ok, true);
  assert.equal(nClientes(), 1);
  assert.ok(fs.existsSync(r.salvaguarda), 'copia do banco anterior guardada');
  database.closeDatabase(); amb.limpar();
});

test('arquivo invalido (nao e banco / banco de outro sistema) e recusado sem tocar no banco atual', () => {
  const amb = iniciar();
  const u = auth.criarUsuario({ nome: 'A', usuario: 'adm', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  queries.criarOrdemServico({ clienteNome: 'Ana', modelo: 'M', tipoServico: 'T', valor: 1 }, u.id);

  const lixo = path.join(amb.raiz, 'lixo.db');
  fs.writeFileSync(lixo, 'nao sou um banco '.repeat(500));
  assert.equal(backup.restaurarBackup(lixo).ok, false);

  const Database = require('better-sqlite3');
  const outro = path.join(amb.raiz, 'outro.db');
  const d = new Database(outro); d.exec('CREATE TABLE coisa (x INTEGER)'); d.close();
  const r2 = backup.restaurarBackup(outro);
  assert.equal(r2.ok, false);
  assert.match(r2.erro, /nao parece ser um backup/);

  assert.equal(nClientes(), 1); // banco atual intacto e aberto
  database.closeDatabase(); amb.limpar();
});

test('backup antigo (formato da versao anterior) pode ser restaurado e e migrado', () => {
  const amb = criarAmbiente();
  const { criarBancoLegado } = require('./helpers/banco-legado');
  const { db: legado, arquivo } = criarBancoLegado(path.join(amb.raiz, 'antigo'), 'diego-cell-backup-2026-01-01.db');
  legado.pragma('wal_checkpoint(TRUNCATE)'); legado.close();

  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const r = backup.restaurarBackup(arquivo);
  assert.equal(r.ok, true);
  assert.equal(nClientes(), 5);
  const cols = database.getDb().prepare('PRAGMA table_info(clientes)').all().map((c) => c.name);
  assert.ok(cols.includes('cpf'), 'schema atualizado apos restaurar backup antigo');
  database.closeDatabase(); amb.limpar();
});
