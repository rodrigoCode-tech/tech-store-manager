// Fase 0: importacao segura do banco da versao anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { criarAmbiente } = require('./helpers/ambiente');
const { criarBancoLegado } = require('./helpers/banco-legado');
const database = require('../src/db/database');

const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const contar = (tabela) => database.getDb().prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).get().n;

test('importa o banco antigo (pasta de dev) preservando todos os dados, inclusive o que estava no -wal', () => {
  const amb = criarAmbiente();
  const { db: legado, arquivo } = criarBancoLegado(path.join(amb.appData, 'diego-cell-os'));
  assert.ok(fs.existsSync(arquivo + '-wal'), 'fixture deve ter dados no -wal');
  const hashAntes = hash(arquivo);

  database.initDatabase(amb.userData, { appDataPath: amb.appData });

  assert.equal(path.basename(database.getDbFilePath()), 'tech-store-manager.db');
  assert.equal(contar('clientes'), 5);
  assert.equal(contar('ordens_servico'), 5);
  assert.equal(contar('usuarios'), 2);
  assert.equal(database.getDb().prepare("SELECT valor FROM config WHERE chave='nome_loja'").get().valor, 'Diego Cell',
    'o nome da loja antiga continua como DADO cadastrado');
  assert.equal(database.getInfoInicializacao().migradoDe, arquivo);

  // o original nao foi tocado
  assert.equal(hash(arquivo), hashAntes);

  // novas colunas/tabelas chegaram sem perder nada
  const cols = database.getDb().prepare('PRAGMA table_info(ordens_servico)').all().map((c) => c.name);
  assert.ok(cols.includes('senha_aparelho') && cols.includes('valor_pago_centavos'));
  assert.equal(contar('auditoria') >= 1, true);

  // backup automatico pre-migracao foi criado
  const pasta = path.join(amb.userData, 'backups-automaticos');
  assert.ok(fs.readdirSync(pasta).some((f) => f.startsWith('pre-migracao-v0-para-v4')));
  assert.ok(fs.existsSync(path.join(amb.userData, 'migracao.log')));

  database.closeDatabase(); legado.close(); amb.limpar();
});

test('encontra o banco antigo na pasta do app instalado (productName diferente)', () => {
  const amb = criarAmbiente();
  const { db: legado } = criarBancoLegado(path.join(amb.appData, 'Diego Cell - Assistencia Tecnica'));
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  assert.equal(contar('ordens_servico'), 5);
  database.closeDatabase(); legado.close(); amb.limpar();
});

test('com varios bancos antigos, usa o mais recentemente modificado', () => {
  const amb = criarAmbiente();
  const a = criarBancoLegado(path.join(amb.appData, 'diego-cell-os'));
  a.db.close();
  const b = criarBancoLegado(path.join(amb.appData, 'Diego Cell - Assistencia Tecnica'));
  b.db.prepare("INSERT INTO clientes (nome, telefone) VALUES ('Extra', '1')").run();
  b.db.close();
  const velho = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(a.arquivo, velho, velho);
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  assert.equal(contar('clientes'), 6);
  database.closeDatabase(); amb.limpar();
});

test('segunda abertura nao reimporta nem sobrescreve o banco novo', () => {
  const amb = criarAmbiente();
  const { db: legado } = criarBancoLegado(path.join(amb.appData, 'diego-cell-os'));
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  database.getDb().prepare("INSERT INTO clientes (nome, telefone) VALUES ('Novo depois da migracao', '999')").run();
  database.closeDatabase();

  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  assert.equal(contar('clientes'), 6);
  assert.equal(database.getInfoInicializacao().migradoDe, null);
  database.closeDatabase(); legado.close(); amb.limpar();
});

test('sem banco antigo, cria banco novo limpo e nao gera backup', () => {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  assert.equal(contar('usuarios'), 0);
  assert.equal(database.getDb().prepare("SELECT valor FROM config WHERE chave='nome_loja'").get().valor, 'Minha Loja');
  assert.equal(fs.existsSync(path.join(amb.userData, 'backups-automaticos')), false);
  database.closeDatabase(); amb.limpar();
});

test('banco antigo corrompido: nao importa, nao altera o original e avisa com erro claro', () => {
  const amb = criarAmbiente();
  const pasta = path.join(amb.appData, 'diego-cell-os');
  fs.mkdirSync(pasta, { recursive: true });
  const arquivo = path.join(pasta, 'diego-cell.db');
  fs.writeFileSync(arquivo, Buffer.from('isto nao e um banco sqlite valido '.repeat(200)));
  const hashAntes = hash(arquivo);

  assert.throws(() => database.initDatabase(amb.userData, { appDataPath: amb.appData }), /verifica|integridade|antigo/i);
  assert.equal(hash(arquivo), hashAntes);
  assert.equal(fs.existsSync(path.join(amb.userData, 'tech-store-manager.db')), false);
  amb.limpar();
});
