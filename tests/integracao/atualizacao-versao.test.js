// INTEGRACAO: o cliente real atualiza o programa. Existe um banco da versao
// ANTERIOR (com dados de verdade, no formato antigo, em outra pasta de dados)
// e o programa novo e aberto pela primeira vez. Tudo passa pela ponte real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const { iniciarApp } = require('../helpers/app');
const { SCHEMA_ANTIGO } = require('../helpers/schema-antigo');

const ANO = new Date().getFullYear();
const SENHA_ANTIGA = 'SenhaAntiga@1';
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let app; let A; let legado; let arquivoLegado; let hashAntes;

// Banco no formato da versao anterior: sem schema_version, sem auditoria, sem CPF, sem senha do aparelho.
function criarBancoDaVersaoAnterior(amb) {
  const pasta = path.join(amb.appData, 'diego-cell-os');
  fs.mkdirSync(pasta, { recursive: true });
  arquivoLegado = path.join(pasta, 'diego-cell.db');
  legado = new Database(arquivoLegado);
  legado.pragma('journal_mode = WAL');
  legado.pragma('foreign_keys = ON');
  legado.exec(SCHEMA_ANTIGO);
  legado.prepare("INSERT INTO config (chave, valor) VALUES ('nome_loja', 'Diego Cell')").run();
  legado.prepare("INSERT INTO config (chave, valor) VALUES ('ultimo_backup', '2026-01-02T10:00:00.000Z')").run();
  const hash = bcrypt.hashSync(SENHA_ANTIGA, 10);
  legado.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Diego Dono', 'diego', ?, 'administrador')").run(hash);
  legado.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Tec Antigo', 'tec', ?, 'tecnico')").run(hash);
  // 12 OS em 3 meses, alternando os autores (tec: pares; diego: impares)
  for (let i = 1; i <= 12; i++) {
    const mes = i <= 4 ? '08' : i <= 8 ? '09' : '10';
    legado.prepare('INSERT INTO clientes (nome, telefone) VALUES (?, ?)').run(`Cliente ${i}`, `859999000${String(i).padStart(2, '0')}`);
    legado.prepare('INSERT INTO aparelhos (cliente_id, modelo, imei) VALUES (?, ?, ?)').run(i, `Modelo ${i}`, `3500000000000${String(i).padStart(2, '0')}`);
    legado.prepare(
      `INSERT INTO ordens_servico (numero_os, cliente_id, aparelho_id, data, hora, tipo_servico, valor, forma_pagamento, status, criado_por, atualizado_por)
       VALUES (?, ?, ?, ?, '10:00', 'Troca de tela', ?, 'PIX', ?, ?, ?)`
    ).run(`OS-${ANO}-${String(i).padStart(6, '0')}`, i, i, `${ANO}-${mes}-1${i % 10}`, 100 + i * 10, i % 3 === 0 ? 'Entregue' : 'Recebido', i % 2 === 0 ? 2 : 1, i % 2 === 0 ? 2 : 1);
    legado.prepare("INSERT INTO log_alteracoes (ordem_id, usuario_id, acao, detalhes) VALUES (?, 1, 'CRIACAO', 'criada')").run(i);
  }
  legado.prepare('INSERT INTO contadores (chave, valor) VALUES (?, 12)').run(`os_${ANO}`);
  // o programa antigo estava aberto/fechado: o que vale e o arquivo do banco e o -wal (nao tocamos neles)
  hashAntes = { db: sha(arquivoLegado), wal: fs.existsSync(arquivoLegado + '-wal') ? sha(arquivoLegado + '-wal') : null };
}

test.before(async () => { app = await iniciarApp({ preparar: criarBancoDaVersaoAnterior }); A = app.api; });
test.after(() => { try { legado.close(); } catch (_) {} app.encerrar(); });

test('a primeira abertura importa o banco antigo sem alterar o original', async () => {
  const info = app.database.getInfoInicializacao();
  assert.equal(info.migradoDe, arquivoLegado);
  assert.equal(info.usandoBancoLegado, false);
  assert.equal(path.basename(app.database.getDbFilePath()), 'tech-store-manager.db');
  assert.deepEqual({ db: sha(arquivoLegado), wal: fs.existsSync(arquivoLegado + '-wal') ? sha(arquivoLegado + '-wal') : null }, hashAntes, 'o banco antigo continua byte a byte como estava');

  assert.equal(await A.auth.existeUsuario(), true, 'nao cai na configuracao inicial');
  assert.equal((await A.loja.publica()).nome, 'Diego Cell', 'o nome da loja antiga e DADO migrado, nao codigo');
});

test('os usuarios antigos entram com as senhas de sempre, sem troca forcada, e ganham as permissoes novas', async () => {
  assert.equal((await A.auth.login('diego', 'errada')).ok, false);
  const admin = await A.auth.login('diego', SENHA_ANTIGA);
  assert.equal(admin.ok, true);
  assert.equal(admin.trocarSenha, undefined, 'senha antiga nao exige troca');
  assert.equal(admin.usuario.temCodigoRecuperacao, false, 'ainda nao gerou o codigo');
  assert.ok(admin.usuario.permissoes.includes('produtos.gerenciar'));

  await A.auth.logout();
  const tec = await A.auth.login('tec', SENHA_ANTIGA);
  assert.equal(tec.ok, true);
  assert.ok(tec.usuario.permissoes.includes('produtos.ver'));
  assert.equal(tec.usuario.permissoes.includes('produtos.gerenciar'), false);
  await A.auth.logout();
});

test('todos os dados antigos aparecem pelas telas novas: busca, historico, OS e relatorio por funcionario', async () => {
  await A.auth.login('diego', SENHA_ANTIGA);
  const c3 = await A.ordens.pesquisar('Cliente 3');
  assert.deepEqual(c3.map((o) => o.numero_os), [`OS-${ANO}-000003`]);
  assert.equal((await A.ordens.pesquisar('3500000000000')).length, 12, 'pesquisa por IMEI parcial');
  assert.equal((await A.ordens.pesquisar('OS-')).length, 12);

  const cliente = (await A.clientes.buscar('Cliente 7'))[0];
  const h = await A.clientes.historico(cliente.id);
  assert.deepEqual([h.aparelhos.length, h.ordens.length, h.ordens[0].valor], [1, 1, 170]);
  const os7 = await A.ordens.obter(h.ordens[0].id);
  assert.deepEqual([os7.senha_aparelho, os7.valor_pago_centavos, os7.criado_por_nome], [null, 0, 'Diego Dono']);
  assert.equal((await A.clientes.encontrarPorTelefone('(85) 99990-0007')).nome, 'Cliente 7');

  // meses de 4 OS cada; autores alternados (2 de cada por mes)
  for (const mes of ['08', '09', '10']) {
    const r = await A.relatorios.resumoFuncionarios(`${ANO}-${mes}`);
    assert.deepEqual(Object.fromEntries(r.dados.map((f) => [f.usuario ? f.usuario : f.nome, f.quantidade])), { 'Diego Dono': 2, 'Tec Antigo': 2 }, `mes ${mes}`);
  }
  const ind = await A.dashboard.indicadores();
  assert.equal(ind.abertas, 8, '12 OS menos as 4 entregues');
  assert.equal(ind.estoqueBaixo, 0);
});

test('a numeracao das OS continua de onde parou (sem repetir numero) e as funcoes novas funcionam sobre os dados antigos', async () => {
  const nova = await A.ordens.criar({ clienteNome: 'Cliente 3', clienteTelefone: '85999900003', modelo: 'Modelo 3', imei: '350000000000003', tipoServico: 'Bateria', valor: 80 });
  assert.equal(nova.numero_os, `OS-${ANO}-000013`);
  const h = await A.clientes.historico(nova.cliente_id);
  assert.equal(h.ordens.length, 2, 'a OS nova entra no historico do cliente antigo');
  assert.equal(h.aparelhos.length, 1, 'e reaproveita o aparelho antigo (mesmo IMEI)');

  const cat = (await A.categorias.listar({}))[0];
  const prod = await A.produtos.criar({ nome: 'Capa', sku: 'C1', categoriaId: cat.id, precoCentavos: 3000, estoqueInicial: 5 });
  assert.equal(prod.ok, true);
  assert.equal((await A.auth.gerarCodigoRecuperacao(SENHA_ANTIGA)).ok, true, 'o administrador antigo gera o codigo de recuperacao');
  assert.equal((await A.auth.criarUsuario({ nome: 'Luana', usuario: 'luana', senha: 'Inicial#2026a', papel: 'atendente' })).ok, true);
});

test('o banco migrado: versoes, auditoria, backup automatico previo e integridade', async () => {
  const db = app.database.getDb();
  assert.deepEqual(db.prepare('SELECT version FROM schema_version ORDER BY version').all().map((r) => r.version), [1, 2, 3, 4]);
  const acoes = db.prepare('SELECT acao FROM auditoria').all().map((r) => r.acao);
  assert.ok(acoes.includes('sistema.migracao'));
  assert.ok(acoes.includes('sistema.importacao_banco_anterior'));
  assert.equal(db.pragma('integrity_check')[0].integrity_check, 'ok');
  assert.equal(db.pragma('foreign_key_check').length, 0);
  assert.equal(db.prepare("SELECT valor FROM config WHERE chave = 'ultimo_backup'").get().valor, '2026-01-02T10:00:00.000Z', 'configuracoes antigas preservadas');

  const pasta = path.join(app.amb.userData, 'backups-automaticos');
  const previo = fs.readdirSync(pasta).filter((f) => f.startsWith('pre-migracao-v0-para-v4'));
  assert.equal(previo.length, 1, 'copia de seguranca feita ANTES de migrar');
  const copia = new Database(path.join(pasta, previo[0]));
  assert.equal(copia.prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, 12, 'a copia tem os dados antigos');
  copia.close();
  assert.ok(fs.existsSync(path.join(app.amb.userData, 'migracao.log')));
});

test('fechar e abrir de novo: nao reimporta, nao migra de novo e nada muda', async () => {
  const antes = app.database.getDb().prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n;
  await app.reiniciar();
  const info = app.database.getInfoInicializacao();
  assert.equal(info.migradoDe, null, 'nao importa de novo');
  assert.equal(info.migracoes.aplicadas.length, 0, 'nenhuma migracao pendente');
  assert.equal(info.migracoes.backup, null, 'e nenhum backup desnecessario');
  assert.equal(app.database.getDb().prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, antes);
  assert.equal((await A.auth.login('diego', SENHA_ANTIGA)).ok, true);
  assert.equal((await A.ordens.pesquisar('OS-')).length, 13);
});
