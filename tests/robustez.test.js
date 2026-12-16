// Caminhos de falha e utilitarios: o que acontece quando algo da errado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { criarAmbiente } = require('./helpers/ambiente');
const { criarBancoLegado } = require('./helpers/banco-legado');
const database = require('../src/db/database');
const auth = require('../src/db/auth');
const queries = require('../src/db/queries');
const backup = require('../src/db/backup');
const auditoria = require('../src/db/auditoria');
const config = require('../src/db/config');
const { redefinirSenhaPorSuporte } = require('../src/db/suporte');
const docs = require('../src/utils/documentos');
const dinheiro = require('../src/utils/dinheiro');

const SENHA = 'Forte#2026x';

test('banco nao inicializado: getDb e reabrirDatabase falham com mensagem clara (nunca com erro obscuro)', () => {
  assert.throws(() => database.getDb(), /nao foi inicializado/);
  assert.throws(() => database.reabrirDatabase(), /nao foi inicializado|inicializad/);
  assert.doesNotThrow(() => database.closeDatabase());
  assert.doesNotThrow(() => database.closeDatabase(), 'fechar duas vezes e inofensivo');
});

test('restauracao que FALHA no meio volta sozinha ao banco anterior (nada se perde)', () => {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'dono', senha: SENHA, papel: 'administrador' }).usuario;
  queries.criarOrdemServico({ clienteNome: 'Ana', modelo: 'M', tipoServico: 'T', valor: 1 }, admin.id);

  // passa na validacao (tem as 3 tabelas e esta integro) mas e incompativel: a migracao vai falhar
  const estranho = path.join(amb.raiz, 'estranho.db');
  const d = new Database(estranho);
  d.exec('CREATE TABLE usuarios (id INTEGER); CREATE TABLE clientes (id INTEGER); CREATE TABLE ordens_servico (id INTEGER);');
  d.close();
  assert.equal(backup.validarArquivoBackup(estranho).ok, true, 'a validacao inicial nao detecta o problema');

  const r = backup.restaurarBackup(estranho);
  assert.equal(r.ok, false);
  assert.match(r.erro, /banco anterior foi mantido/);

  // o banco original voltou e esta aberto e funcionando
  assert.equal(database.getDb().prepare('SELECT COUNT(*) AS n FROM clientes').get().n, 1);
  assert.equal(database.getDb().prepare('SELECT COUNT(*) AS n FROM usuarios').get().n, 1);
  assert.equal(auth.login('dono', SENHA).ok, true);
  assert.ok(queries.criarOrdemServico({ clienteNome: 'Beto', modelo: 'M2', tipoServico: 'T', valor: 1 }, admin.id).id, 'segue gravando normalmente');
  database.closeDatabase(); amb.limpar();
});

test('banco antigo que nao pode ser copiado: usa o original no lugar, avisa e ainda faz backup antes de migrar', () => {
  const amb = criarAmbiente();
  const { db: legado, arquivo } = criarBancoLegado(path.join(amb.appData, 'diego-cell-os'));
  legado.pragma('wal_checkpoint(TRUNCATE)'); legado.close();
  fs.mkdirSync(amb.userData, { recursive: true });
  fs.mkdirSync(path.join(amb.userData, 'tech-store-manager.db.migrando')); // impede a copia

  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const info = database.getInfoInicializacao();
  assert.equal(info.usandoBancoLegado, true);
  assert.match(info.aviso, /Nao foi possivel copiar o banco antigo/);
  assert.equal(database.getDbFilePath(), arquivo);
  assert.equal(database.getDb().prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, 5, 'dados acessiveis');
  const cols = database.getDb().prepare('PRAGMA table_info(clientes)').all().map((c) => c.name);
  assert.ok(cols.includes('cpf'), 'migrou no lugar');
  assert.ok(fs.readdirSync(path.join(amb.userData, 'backups-automaticos')).some((f) => f.startsWith('pre-migracao')), 'com backup previo');
  database.closeDatabase(); amb.limpar();
});

test('suporte: recusa arquivo que nao e do sistema e banco ainda nao atualizado, sem tocar neles', () => {
  const amb = criarAmbiente();
  const outro = path.join(amb.raiz, 'outro.db');
  const d = new Database(outro); d.exec('CREATE TABLE coisa (a INTEGER)'); d.close();
  const r1 = redefinirSenhaPorSuporte(outro, 'admin');
  assert.equal(r1.ok, false);
  assert.match(r1.erro, /não parece/);

  const { db, arquivo } = criarBancoLegado(path.join(amb.raiz, 'velho'));
  db.pragma('wal_checkpoint(TRUNCATE)'); db.close();
  const r2 = redefinirSenhaPorSuporte(arquivo, 'admin');
  assert.equal(r2.ok, false);
  assert.match(r2.erro, /ainda não foi atualizado/);
  assert.equal(fs.readdirSync(path.join(amb.raiz, 'velho')).some((f) => f.endsWith('.bak')), false, 'nao criou copia sem necessidade');
  amb.limpar();
});

test('auditoria: filtros por entidade e usuario, ordem do mais recente e limite maximo', () => {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const db = database.getDb();
  const u1 = { id: 1, nome: 'Um' }; const u2 = { id: 2, nome: 'Dois' };
  auditoria.registrar(db, { usuario: u1, acao: 'a.um', entidade: 'x', entidadeId: 10, detalhes: { k: 1 } });
  auditoria.registrar(db, { usuario: u2, acao: 'a.dois', entidade: 'y' });
  auditoria.registrar(db, { usuario: null, acao: 'a.sistema', entidade: 'x' });

  const todos = auditoria.listar(db, {});
  assert.deepEqual(todos.map((e) => e.acao), ['a.sistema', 'a.dois', 'a.um'], 'mais recente primeiro');
  assert.deepEqual(auditoria.listar(db, { entidade: 'x' }).map((e) => e.acao), ['a.sistema', 'a.um']);
  assert.deepEqual(auditoria.listar(db, { usuarioId: 2 }).map((e) => e.acao), ['a.dois']);
  assert.equal(auditoria.listar(db, { limite: 1 }).length, 1);
  const sistema = todos[0];
  assert.deepEqual([sistema.usuario_id, sistema.usuario_nome, sistema.detalhes], [null, null, null]);
  assert.equal(todos[2].entidade_id, '10');
  assert.deepEqual(JSON.parse(todos[2].detalhes), { k: 1 });

  for (let i = 0; i < 600; i++) auditoria.registrar(db, { usuario: u1, acao: 'lote' });
  assert.equal(auditoria.listar(db, { limite: 100000 }).length, 500, 'teto de 500 por consulta');
  database.closeDatabase(); amb.limpar();
});

test('dados da loja: limites de tamanho, telefone, logo grande e padroes iniciais', () => {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const admin = { id: 1, nome: 'Adm' };
  assert.deepEqual(config.obterLoja(), { nome: 'Minha Loja', cnpj: '', telefone: '', endereco: '', email: '', logo: '' });

  assert.match(config.salvarLoja({ nome: 'x'.repeat(81) }, admin).erro, /80 caracteres/);
  assert.match(config.salvarLoja({ nome: 'Loja', endereco: 'x'.repeat(201) }, admin).erro, /200 caracteres/);
  assert.match(config.salvarLoja({ nome: 'Loja', telefone: '123' }, admin).erro, /Telefone/);
  const logoGrande = 'data:image/png;base64,' + 'A'.repeat(800 * 1024);
  assert.match(config.salvarLoja({ nome: 'Loja', logo: logoGrande }, admin).erro, /muito grande/);
  assert.equal(config.obterLoja().nome, 'Minha Loja', 'nenhuma tentativa invalida alterou os dados');

  // varios erros de uma vez sao reportados juntos
  const varios = config.salvarLoja({ nome: '', cnpj: '123', email: 'x' }, admin);
  assert.match(varios.erro, /nome da loja/);
  assert.match(varios.erro, /CNPJ/);
  assert.match(varios.erro, /E-mail/);

  // salvar sem mudar nada audita "nenhum campo"
  const antes = config.obterLoja();
  assert.equal(config.salvarLoja(antes, admin).ok, true);
  const ev = auditoria.listar(database.getDb(), { entidade: 'config' })[0];
  assert.deepEqual(JSON.parse(ev.detalhes).campos, []);
  database.closeDatabase(); amb.limpar();
});

test('CPF/CNPJ: formatacao e extracao de digitos', () => {
  assert.equal(docs.soDigitos('529.982.247-25'), '52998224725');
  assert.equal(docs.soDigitos(null), '');
  assert.equal(docs.formatarCpf('52998224725'), '529.982.247-25');
  assert.equal(docs.formatarCnpj('11222333000181'), '11.222.333/0001-81');
  assert.equal(docs.formatarCpf('123'), '123', 'valor incompleto fica como esta');
  assert.equal(docs.formatarCnpj(null), '');
  assert.equal(docs.validarCpf(null), false);
  assert.equal(docs.validarCnpj(''), false);
  assert.equal(docs.validarCpf('00000000000'), false);
});

test('dinheiro: entradas estranhas nao geram valores errados', () => {
  assert.equal(dinheiro.reaisParaCentavos(undefined), null);
  assert.equal(dinheiro.reaisParaCentavos('99999999999999999999'), null, 'acima do inteiro seguro');
  assert.equal(dinheiro.reaisParaCentavos(' R$ 5,5 '), 550);
  assert.equal(dinheiro.reaisParaCentavos(12), 1200);
  assert.equal(dinheiro.formatarCentavos(1.5), 'R$ 0,00', 'nao inteiro nao e aceito como centavos');
  assert.equal(dinheiro.formatarCentavos(undefined), 'R$ 0,00');
  assert.equal(dinheiro.formatarCentavos(100000000), 'R$ 1.000.000,00');
  assert.equal(dinheiro.centavosParaCampo(-5), '-0,05');
  // somar centavos inteiros nao acumula erro (0,1 + 0,2 em float da 0.30000000000000004)
  const soma = ['0,10', '0,20', '0,70'].map(dinheiro.reaisParaCentavos).reduce((a, b) => a + b, 0);
  assert.equal(soma, 100);
});
