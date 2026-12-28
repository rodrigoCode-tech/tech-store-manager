// INTEGRACAO: garantias que atravessam varios modulos e o arquivo do banco.
//  - atomicidade: se uma etapa falha, TODAS as anteriores sao desfeitas
//  - fidelidade: backup + restauracao devolvem cada tabela exatamente igual
//  - durabilidade: dados confirmados sobrevivem a um desligamento brusco (WAL)
//  - volume: o sistema continua consistente e rapido com milhares de registros
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { iniciarApp, SENHA_PADRAO: SENHA } = require('../helpers/app');

let app; let A; let db;
const S = {};
const contar = (t, onde = '') => db.prepare(`SELECT COUNT(*) AS n FROM ${t} ${onde}`).get().n;
const um = (sql, ...p) => db.prepare(sql).get(...p);

// Injeta uma falha na ULTIMA etapa de uma operacao (um trigger que aborta) e remove depois.
function comFalhaEm(tabela, condicao, fn) {
  db.exec(`CREATE TRIGGER falha_forcada BEFORE INSERT ON ${tabela} ${condicao ? `WHEN ${condicao}` : ''} BEGIN SELECT RAISE(ABORT, 'falha forcada'); END;`);
  return Promise.resolve()
    .then(fn)
    .finally(() => db.exec('DROP TRIGGER IF EXISTS falha_forcada'));
}
const falha = (promessa) => assert.rejects(promessa, /falha forcada/);

test.before(async () => {
  app = await iniciarApp(); A = app.api; db = app.database.getDb();
  await A.auth.criarPrimeiroUsuario({ nome: 'Dono', usuario: 'dono', senha: SENHA });
  const cat = (await A.categorias.listar({}))[0].id;
  S.cat = cat;
  const p = await A.produtos.criar({ nome: 'Capa', sku: 'C1', categoriaId: cat, custoCentavos: 1000, precoCentavos: 3000, estoqueMinimo: 2, estoqueInicial: 10 });
  S.produto = p.id;
  const u = await A.auth.criarUsuario({ nome: 'Luana', usuario: 'luana', senha: 'Inicial#2026a', papel: 'atendente' });
  S.luana = u.usuario.id;
});
test.after(() => app.encerrar());

test('atomicidade: abrir uma OS grava cliente, aparelho, OS, numeracao e log (ou nada)', async () => {
  const antes = { clientes: contar('clientes'), aparelhos: contar('aparelhos'), os: contar('ordens_servico'), log: contar('log_alteracoes'), contador: um("SELECT COALESCE(SUM(valor),0) AS v FROM contadores").v };
  await comFalhaEm('log_alteracoes', null, () =>
    falha(A.ordens.criar({ clienteNome: 'Maria', clienteTelefone: '85988881111', modelo: 'iPhone', imei: '350', tipoServico: 'Tela', valor: 10 })));
  assert.deepEqual({ clientes: contar('clientes'), aparelhos: contar('aparelhos'), os: contar('ordens_servico'), log: contar('log_alteracoes'), contador: um("SELECT COALESCE(SUM(valor),0) AS v FROM contadores").v }, antes);

  const ok = await A.ordens.criar({ clienteNome: 'Maria', clienteTelefone: '85988881111', modelo: 'iPhone', imei: '350', tipoServico: 'Tela', valor: 10 });
  assert.match(ok.numero_os, /-000001$/, 'a tentativa que falhou nao "queimou" o numero da OS');
});

test('atomicidade: produto com estoque inicial, entrada com troca de custo e ajuste', async () => {
  await comFalhaEm('estoque_movimentacoes', null, () =>
    falha(A.produtos.criar({ nome: 'Pelicula', sku: 'P1', categoriaId: S.cat, precoCentavos: 100, estoqueInicial: 5 })));
  assert.equal(contar('produtos', "WHERE sku = 'P1'"), 0, 'o produto nao ficou sem o estoque inicial');

  const antes = { estoque: um('SELECT estoque_atual AS e FROM produtos WHERE id = ?', S.produto).e, custo: um('SELECT custo_centavos AS c FROM produtos WHERE id = ?', S.produto).c, movs: contar('estoque_movimentacoes') };
  await comFalhaEm('auditoria', "NEW.acao = 'produto.alterar_preco'", () =>
    falha(A.estoque.entrada({ produtoId: S.produto, quantidade: 7, custoUnitarioCentavos: 1234 })));
  assert.deepEqual({ estoque: um('SELECT estoque_atual AS e FROM produtos WHERE id = ?', S.produto).e, custo: um('SELECT custo_centavos AS c FROM produtos WHERE id = ?', S.produto).c, movs: contar('estoque_movimentacoes') }, antes, 'entrada desfeita por completo');

  await comFalhaEm('auditoria', "NEW.acao = 'estoque.ajustar'", () =>
    falha(A.estoque.ajustar({ produtoId: S.produto, novoEstoque: 3, motivo: 'contagem' })));
  assert.equal(um('SELECT estoque_atual AS e FROM produtos WHERE id = ?', S.produto).e, antes.estoque);
  assert.equal(contar('estoque_movimentacoes'), antes.movs);
});

test('atomicidade: troca de senha, recuperacao de acesso, exclusao de usuario e dados da loja', async () => {
  // troca de senha
  await comFalhaEm('auditoria', "NEW.acao = 'usuario.trocar_senha'", () =>
    falha(A.auth.trocarSenha(SENHA, 'Outra#Senha2026')));
  await A.auth.logout();
  assert.equal((await A.auth.login('dono', 'Outra#Senha2026')).ok, false, 'a senha nova nao foi gravada');
  assert.equal((await A.auth.login('dono', SENHA)).ok, true, 'a antiga continua valendo');

  // recuperacao: o codigo NAO pode ser gasto se a operacao falha
  const codigo = (await A.auth.gerarCodigoRecuperacao(SENHA)).codigo;
  await A.auth.logout();
  await comFalhaEm('auditoria', "NEW.acao = 'usuario.recuperar_senha'", () =>
    falha(A.auth.recuperarSenha({ usuario: 'dono', codigo, novaSenha: 'Recuperada#2026' })));
  assert.equal((await A.auth.login('dono', 'Recuperada#2026')).ok, false);
  const ok = await A.auth.recuperarSenha({ usuario: 'dono', codigo, novaSenha: 'Recuperada#2026' });
  assert.equal(ok.ok, true, 'o mesmo codigo ainda valia porque a falha desfez tudo');
  await A.auth.login('dono', 'Recuperada#2026');
  await A.auth.trocarSenha('Recuperada#2026', SENHA);

  // exclusao de usuario
  await comFalhaEm('auditoria', "NEW.acao = 'usuario.excluir'", () => falha(A.auth.excluirUsuario(S.luana)));
  assert.equal(um('SELECT ativo FROM usuarios WHERE id = ?', S.luana).ativo, 1);
  assert.equal(um('SELECT usuario FROM usuarios WHERE id = ?', S.luana).usuario, 'luana', 'o login nao foi renomeado');

  // dados da loja
  const loja = await A.loja.obter();
  await comFalhaEm('auditoria', "NEW.acao = 'loja.alterar'", () => falha(A.loja.salvar({ ...loja, nome: 'Nome Novo' })));
  assert.equal((await A.loja.obter()).nome, loja.nome);
});

test('fidelidade: backup + restauracao devolvem CADA tabela exatamente como estava', async () => {
  // monta um estado variado
  await A.ordens.criar({ clienteNome: 'Joao', clienteTelefone: '85977770000', modelo: 'Moto', imei: '9', tipoServico: 'Bateria', valor: 90.5 });
  await A.estoque.perda({ produtoId: S.produto, quantidade: 1, motivo: 'quebra' });
  await A.fornecedores.salvar({ nome: 'Atacado' });
  await A.loja.salvar({ nome: 'Loja Fiel', cnpj: '11222333000181', telefone: '(85) 99999-9999', endereco: 'Rua X', email: 'a@b.com', logo: 'data:image/png;base64,AAAA' });

  const tabelas = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  // auditoria cresce com o proprio backup/restauracao, e "ultimo_backup" e escrito depois da copia
  const instantaneo = () => Object.fromEntries(tabelas().filter((t) => t !== 'auditoria').map((t) => [t,
    crypto.createHash('sha256').update(JSON.stringify(db.prepare(`SELECT * FROM ${t} ${t === 'config' ? "WHERE chave <> 'ultimo_backup'" : ''} ORDER BY rowid`).all().map((r) => ({ ...r })))).digest('hex')]));
  const antes = instantaneo();
  // o instantaneo percorre TODAS as tabelas do banco (inclusive as que forem criadas nas proximas fases)
  const conhecidas = ['aparelhos', 'auditoria', 'categorias', 'clientes', 'config', 'contadores', 'estoque_movimentacoes', 'fornecedores', 'log_alteracoes', 'ordens_servico', 'produtos', 'schema_version', 'usuarios'];
  assert.deepEqual(conhecidas.filter((t) => !tabelas().includes(t)), [], 'tabela esperada nao existe');

  const pasta = path.join(app.amb.raiz, 'bk'); fs.mkdirSync(pasta);
  app.dialogo.open = { canceled: false, filePaths: [pasta] };
  const bk = await A.backup.escolherPastaEBackup();

  // bagunca: novos dados, alteracoes e exclusoes
  await A.ordens.atualizarStatus(1, 'Entregue');
  await A.produtos.criar({ nome: 'Depois do backup', sku: 'D1', categoriaId: S.cat, precoCentavos: 1 });
  await A.estoque.ajustar({ produtoId: S.produto, novoEstoque: 99, motivo: 'bagunca' });
  await A.auth.excluirUsuario(S.luana);
  await A.loja.salvar({ ...(await A.loja.obter()), nome: 'Outro Nome', logo: '' });
  assert.notDeepEqual(instantaneo(), antes);

  app.dialogo.open = { canceled: false, filePaths: [bk.arquivo] };
  assert.equal((await A.backup.escolherArquivoERestaurar()).ok, true);
  db = app.database.getDb(); // a conexao foi reaberta
  assert.deepEqual(instantaneo(), antes, 'todas as tabelas voltaram identicas (hash por tabela)');
  assert.equal(um('PRAGMA integrity_check').integrity_check, 'ok');
});

test('durabilidade: o que foi confirmado sobrevive a um desligamento brusco (copia do .db + .db-wal com o programa aberto)', async () => {
  await A.auth.login('dono', SENHA);
  const o = await A.ordens.criar({ clienteNome: 'Antes da queda de energia', clienteTelefone: '85966665555', modelo: 'Galaxy', imei: '777', tipoServico: 'Tela', valor: 10 });
  await A.estoque.perda({ produtoId: S.produto, quantidade: 1, motivo: 'antes da queda' });
  const esperado = { os: contar('ordens_servico'), movs: contar('estoque_movimentacoes'), estoque: um('SELECT estoque_atual AS e FROM produtos WHERE id = ?', S.produto).e };

  // "queda de energia": o disco fica com o que estava gravado naquele instante, sem fechar nada
  const origem = app.database.getDbFilePath();
  const pastaCopia = path.join(app.amb.raiz, 'disco-apos-queda'); fs.mkdirSync(pastaCopia);
  const copia = path.join(pastaCopia, 'tech-store-manager.db');
  fs.copyFileSync(origem, copia);
  if (fs.existsSync(origem + '-wal')) fs.copyFileSync(origem + '-wal', copia + '-wal');

  const recuperado = new Database(copia);
  assert.equal(recuperado.prepare('PRAGMA integrity_check').all()[0].integrity_check, 'ok');
  assert.equal(recuperado.prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, esperado.os);
  assert.equal(recuperado.prepare('SELECT COUNT(*) AS n FROM estoque_movimentacoes').get().n, esperado.movs);
  assert.equal(recuperado.prepare('SELECT estoque_atual AS e FROM produtos WHERE id = ?').get(S.produto).e, esperado.estoque);
  assert.equal(recuperado.prepare('SELECT cliente_id FROM ordens_servico WHERE id = ?').get(o.id).cliente_id, o.cliente_id);
  recuperado.close();
  assert.equal(String(app.database.getDb().pragma('journal_mode')[0].journal_mode).toLowerCase(), 'wal', 'o banco opera em modo WAL');
});

test('volume: milhares de produtos e OS continuam consistentes, usam indices e respondem rapido', async () => {
  const produtos = require('../../src/db/produtos');
  const queries = require('../../src/db/queries');
  const estoque = require('../../src/db/estoque');
  const admin = { id: 1, nome: 'Dono' };
  const N_PROD = 2000; const N_OS = 2000;

  const t0 = Date.now();
  db.transaction(() => {
    for (let i = 0; i < N_PROD; i++) {
      produtos.criarProduto({ nome: `Produto ${i} ${i % 3 ? 'capa' : 'cabo'}`, sku: `SKU-${i}`, codigoBarras: String(7890000000000 + i), categoriaId: S.cat, custoCentavos: 100 + i, precoCentavos: 500 + i, estoqueMinimo: i % 10, estoqueInicial: i % 25 }, admin);
    }
    for (let i = 0; i < N_OS; i++) {
      queries.criarOrdemServico({ clienteNome: `Cliente ${i % 800}`, clienteTelefone: `859${String(10000000 + (i % 800))}`, modelo: `Modelo ${i % 40}`, imei: String(100000 + i), tipoServico: 'Servico', valor: 10 + (i % 90) }, 1);
    }
  })();
  const cargaMs = Date.now() - t0;

  const medir = (nome, fn) => { const t = Date.now(); const r = fn(); const ms = Date.now() - t; assert.ok(ms < 1500, `${nome} demorou ${ms}ms`); return r; };
  assert.ok(medir('busca por texto', () => produtos.buscarProdutos({ termo: 'capa 17', limite: 50 })).length > 0);
  assert.equal(medir('codigo de barras', () => produtos.obterPorCodigo('7890000001500')).sku, 'SKU-1500');
  assert.equal(medir('sku', () => produtos.obterPorCodigo('sku-1999')).nome.startsWith('Produto 1999'), true);
  assert.ok(medir('pesquisa de OS', () => queries.pesquisarOrdens('Cliente 799')).length > 0);
  assert.equal(medir('cliente por telefone', () => queries.encontrarClientePorTelefone('85910000042')).nome, 'Cliente 42');
  assert.ok(medir('estoque baixo', () => produtos.contarEstoqueBaixo()) > 0);
  assert.ok(medir('painel', () => queries.obterIndicadores()).abertas >= N_OS);
  assert.ok(medir('relatorio mensal', () => queries.obterResumoFuncionariosPorMes(new Date().toISOString().slice(0, 7))).length >= 1);
  assert.equal(medir('movimentacoes', () => estoque.listarMovimentacoes({ limite: 200 })).length, 200);

  // consistencia em escala: o historico de estoque fecha para TODOS os produtos
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM produtos p WHERE p.estoque_atual <> COALESCE((SELECT SUM(quantidade) FROM estoque_movimentacoes WHERE produto_id = p.id), 0)`).get().n, 0);
  assert.equal(contar('clientes', "WHERE nome LIKE 'Cliente %'") >= 800, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM (SELECT cliente_id FROM ordens_servico GROUP BY cliente_id)').get().n >= 800, true);
  assert.equal(um('PRAGMA integrity_check').integrity_check, 'ok');

  // as consultas centrais usam indice (nao varrem a tabela inteira)
  const plano = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');
  assert.match(plano("SELECT * FROM produtos p WHERE p.codigo_barras = '7890000001500'"), /INDEX uq_produtos_codigo_barras/);
  assert.match(plano("SELECT * FROM produtos p WHERE p.sku = 'SKU-5' COLLATE NOCASE"), /INDEX uq_produtos_sku/);
  assert.match(plano("SELECT * FROM ordens_servico WHERE numero_os = 'OS-X'"), /INDEX/);
  assert.match(plano('SELECT * FROM estoque_movimentacoes WHERE produto_id = 5 ORDER BY id DESC'), /INDEX idx_estmov_produto/);
  assert.match(plano('SELECT * FROM ordens_servico WHERE cliente_id = 5'), /INDEX idx_os_cliente/);
  console.log(`   (volume: ${N_PROD} produtos + ${N_OS} OS gravados em ${cargaMs} ms)`);
});
