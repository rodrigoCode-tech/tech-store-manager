// Fase 2: produtos, categorias, fornecedores e estoque.
const test = require('node:test');
const assert = require('node:assert/strict');

const { criarAmbiente } = require('./helpers/ambiente');
const database = require('../src/db/database');
const auth = require('../src/db/auth');
const auditoria = require('../src/db/auditoria');
const produtos = require('../src/db/produtos');
const estoque = require('../src/db/estoque');
const permissoes = require('../src/permissoes');
const dinheiro = require('../src/utils/dinheiro');
const { ErroValidacao } = require('../src/erros');

const SENHA = 'Forte#2026x';

function iniciar() {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'dono', senha: SENHA, papel: 'administrador' }).usuario;
  return { amb, admin };
}
const db = () => database.getDb();
const encerrar = (amb) => { database.closeDatabase(); amb.limpar(); };
const base = (extra = {}) => ({ nome: 'Capa iPhone 15', sku: 'CAP-IP15-001', codigoBarras: '7891234567895', custoCentavos: 1500, precoCentavos: 3990, estoqueMinimo: 3, ...extra });
const idCategoria = (nome) => db().prepare('SELECT id FROM categorias WHERE nome = ?').get(nome).id;
const falha = (fn, re) => assert.throws(fn, (e) => e instanceof ErroValidacao && (!re || re.test(e.message)));

test('dinheiro: converte e formata em centavos inteiros', () => {
  const casos = [['39,90', 3990], ['39.90', 3990], ['1.234,56', 123456], ['R$ 1.234,5', 123450], ['1234', 123400], ['1.234', 123400], ['0,05', 5], ['3,9', 390]];
  for (const [entrada, esperado] of casos) assert.equal(dinheiro.reaisParaCentavos(entrada), esperado, entrada);
  for (const ruim of ['12,345', '-3', 'abc', '', null, undefined, '1,2,3']) assert.equal(dinheiro.reaisParaCentavos(ruim), null, String(ruim));
  assert.equal(dinheiro.formatarCentavos(123456), 'R$ 1.234,56');
  assert.equal(dinheiro.formatarCentavos(5), 'R$ 0,05');
  assert.equal(dinheiro.centavosParaCampo(3990), '39,90');
  // sem erro de arredondamento de ponto flutuante
  assert.equal(dinheiro.reaisParaCentavos('0,10') + dinheiro.reaisParaCentavos('0,20'), 30);
});

test('migracao 004: cria tabelas, as 12 categorias iniciais e nao altera dados existentes', () => {
  const { amb } = iniciar();
  const cats = produtos.listarCategorias().map((c) => c.nome);
  for (const n of ['Capas', 'Películas', 'Cabos', 'Carregadores', 'Fones', 'Fontes', 'Adaptadores', 'Suportes', 'Memória', 'Informática', 'Acessórios', 'Outros']) {
    assert.ok(cats.includes(n), n);
  }
  assert.equal(cats.length, 12);
  assert.equal(db().prepare("SELECT valor FROM config WHERE chave='permitir_estoque_negativo'").get().valor, '0');
  encerrar(amb);
});

test('categorias: criar (sem duplicar, ignorando maiusculas), renomear e inativar', () => {
  const { amb, admin } = iniciar();
  assert.equal(produtos.criarCategoria('Games', admin).ok, true);
  falha(() => produtos.criarCategoria('games', admin), /Já existe/);
  falha(() => produtos.criarCategoria('x', admin), /2 a 40/);
  const id = idCategoria('Games');
  assert.equal(produtos.renomearCategoria(id, 'Jogos', admin).ok, true);
  falha(() => produtos.renomearCategoria(id, 'capas', admin), /Já existe/);
  produtos.alternarAtivoCategoria(id, false, admin);
  assert.equal(produtos.listarCategorias().some((c) => c.nome === 'Jogos'), false);
  assert.equal(produtos.listarCategorias({ incluirInativas: true }).some((c) => c.nome === 'Jogos'), true);
  falha(() => produtos.criarProduto(base({ categoriaId: id }), admin), /inativa/);
  encerrar(amb);
});

test('produto: cria com estoque inicial gerando movimentacao e auditoria', () => {
  const { amb, admin } = iniciar();
  const r = produtos.criarProduto(base({ categoriaId: idCategoria('Capas'), estoqueInicial: 12 }), admin);
  assert.equal(r.ok, true);
  const p = produtos.obterProduto(r.id);
  assert.equal(p.estoque_atual, 12);
  assert.equal(p.estoque_minimo, 3);
  assert.equal(p.categoria_nome, 'Capas');
  assert.equal(p.preco_centavos, 3990);
  assert.equal(p.estoque_baixo, 0);

  const movs = estoque.listarMovimentacoes({ produtoId: r.id });
  assert.equal(movs.length, 1);
  assert.deepEqual([movs[0].tipo, movs[0].quantidade, movs[0].estoque_anterior, movs[0].estoque_posterior, movs[0].motivo],
    ['Entrada', 12, 0, 12, 'Estoque inicial']);
  assert.ok(auditoria.listar(db(), { entidade: 'produtos' }).some((e) => e.acao === 'produto.criar'));
  encerrar(amb);
});

test('produto: sem categoria cai em "Outros"; sku/barras vazios viram NULL e podem repetir', () => {
  const { amb, admin } = iniciar();
  const a = produtos.criarProduto({ nome: 'Produto A', precoCentavos: 100 }, admin).id;
  const b = produtos.criarProduto({ nome: 'Produto B', precoCentavos: 100, sku: '  ', codigoBarras: '' }, admin).id;
  assert.equal(produtos.obterProduto(a).categoria_nome, 'Outros');
  assert.equal(produtos.obterProduto(b).sku, null);
  assert.equal(produtos.obterProduto(b).codigo_barras, null);
  encerrar(amb);
});

test('produto: validacoes (nome, valores, SKU, codigo de barras, duplicidade, unidade)', () => {
  const { amb, admin } = iniciar();
  produtos.criarProduto(base(), admin);
  falha(() => produtos.criarProduto(base({ nome: 'x' }), admin), /nome/i);
  falha(() => produtos.criarProduto(base({ sku: 'cap-ip15-001', codigoBarras: '' }), admin), /SKU/);       // duplicado, ignorando caixa
  falha(() => produtos.criarProduto(base({ sku: 'OUTRO', codigoBarras: '7891234567895' }), admin), /código de barras/i);
  falha(() => produtos.criarProduto(base({ sku: 'com espaco', codigoBarras: '' }), admin), /SKU inválido/);
  falha(() => produtos.criarProduto(base({ sku: 'N1', codigoBarras: 'a b' }), admin), /barras inválido/);
  falha(() => produtos.criarProduto(base({ sku: 'N2', codigoBarras: '', precoCentavos: -1 }), admin), /Preço/);
  falha(() => produtos.criarProduto(base({ sku: 'N3', codigoBarras: '', precoCentavos: 12.5 }), admin), /Preço/);
  falha(() => produtos.criarProduto(base({ sku: 'N4', codigoBarras: '', custoCentavos: 'abc' }), admin), /Custo/);
  falha(() => produtos.criarProduto(base({ sku: 'N5', codigoBarras: '', estoqueMinimo: -2 }), admin), /mínimo/);
  falha(() => produtos.criarProduto(base({ sku: 'N6', codigoBarras: '', estoqueInicial: 1.5 }), admin), /inicial/);
  falha(() => produtos.criarProduto(base({ sku: 'N7', codigoBarras: '', unidade: 'litro' }), admin), /Unidade/);
  falha(() => produtos.criarProduto(base({ sku: 'N8', codigoBarras: '', categoriaId: 9999 }), admin), /Categoria/);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM produtos').get().n, 1, 'nenhum produto invalido foi gravado');
  encerrar(amb);
});

test('produto: editar nao mexe no estoque, audita preco/custo e respeita a unicidade', () => {
  const { amb, admin } = iniciar();
  const a = produtos.criarProduto(base({ estoqueInicial: 5 }), admin).id;
  const b = produtos.criarProduto(base({ nome: 'Pelicula 3D', sku: 'PEL-3D', codigoBarras: '111222333' }), admin).id;

  produtos.atualizarProduto(a, base({ precoCentavos: 4490, custoCentavos: 1700, marca: 'Acme', estoqueAtual: 999 }), admin);
  const p = produtos.obterProduto(a);
  assert.equal(p.preco_centavos, 4490);
  assert.equal(p.marca, 'Acme');
  assert.equal(p.estoque_atual, 5, 'estoque so muda por movimentacao');

  const ev = auditoria.listar(db(), { entidade: 'produtos' });
  const preco = ev.find((e) => e.acao === 'produto.alterar_preco');
  assert.ok(preco);
  const det = JSON.parse(preco.detalhes);
  assert.deepEqual(det.preco, { de: 3990, para: 4490 });
  assert.deepEqual(det.custo, { de: 1500, para: 1700 });

  // o proprio SKU nao conta como duplicado; o de outro produto conta
  assert.equal(produtos.atualizarProduto(a, base({ precoCentavos: 4490, custoCentavos: 1700, marca: 'Acme' }), admin).ok, true);
  falha(() => produtos.atualizarProduto(b, { nome: 'Pelicula 3D', sku: 'CAP-IP15-001' }, admin), /SKU/);
  falha(() => produtos.atualizarProduto(9999, base(), admin), /não encontrado/);
  encerrar(amb);
});

test('produto: inativar tira da listagem padrao, mas preserva o historico; reativar volta', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base({ estoqueInicial: 4 }), admin).id;
  produtos.alternarAtivoProduto(id, false, admin);
  assert.equal(produtos.buscarProdutos({}).length, 0);
  assert.equal(produtos.buscarProdutos({ status: 'inativos' }).length, 1);
  assert.equal(produtos.buscarProdutos({ status: 'todos' }).length, 1);
  assert.equal(estoque.listarMovimentacoes({ produtoId: id }).length, 1);
  falha(() => estoque.registrarEntrada({ produtoId: id, quantidade: 1 }, admin), /inativo/);
  produtos.alternarAtivoProduto(id, true, admin);
  assert.equal(produtos.buscarProdutos({}).length, 1);
  encerrar(amb);
});

test('busca: parcial, varias palavras, por codigo/sku/marca/categoria, e curingas do LIKE sao literais', () => {
  const { amb, admin } = iniciar();
  produtos.criarProduto(base({ categoriaId: idCategoria('Capas'), marca: 'Acme', modelo: 'IP15' }), admin);
  produtos.criarProduto({ nome: 'Película 3D Samsung A54', sku: 'PEL-A54', codigoBarras: '555000111', categoriaId: idCategoria('Películas'), precoCentavos: 2000 }, admin);
  produtos.criarProduto({ nome: 'Cabo 100% cobre', sku: 'CAB-1', precoCentavos: 1000, categoriaId: idCategoria('Cabos') }, admin);
  const n = (f) => produtos.buscarProdutos(f).map((p) => p.nome);

  assert.deepEqual(n({ termo: 'capa' }), ['Capa iPhone 15']);
  assert.deepEqual(n({ termo: 'iphone 15' }), ['Capa iPhone 15']);
  assert.deepEqual(n({ termo: '3d a54' }), ['Película 3D Samsung A54']);
  assert.deepEqual(n({ termo: 'PEL-a' }), ['Película 3D Samsung A54']);
  assert.deepEqual(n({ termo: '555000' }), ['Película 3D Samsung A54']);
  assert.deepEqual(n({ termo: 'acme' }), ['Capa iPhone 15']);
  assert.deepEqual(n({ termo: 'películas' }), ['Película 3D Samsung A54']);   // categoria
  assert.deepEqual(n({ categoriaId: idCategoria('Cabos') }), ['Cabo 100% cobre']);
  assert.equal(n({ termo: '%' }).length, 1, '% casa apenas com o caractere %, nao com tudo');
  assert.equal(n({ termo: '_' }).length, 0);
  assert.equal(n({ termo: 'inexistente' }).length, 0);

  assert.equal(produtos.obterPorCodigo('7891234567895').nome, 'Capa iPhone 15');
  assert.equal(produtos.obterPorCodigo('pel-a54').nome, 'Película 3D Samsung A54');
  assert.equal(produtos.obterPorCodigo('7891234567'), null, 'codigo de barras e correspondencia exata');
  assert.equal(produtos.obterPorCodigo(''), null);
  encerrar(amb);
});

test('estoque: entrada soma, registra anterior/posterior, fornecedor e atualiza o ultimo custo com auditoria', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto({ nome: 'Película 3D', precoCentavos: 1500, custoCentavos: 300, estoqueInicial: 10 }, admin).id;
  const forn = produtos.salvarFornecedor({ nome: 'Atacado XYZ' }, admin).id;

  const m = estoque.registrarEntrada({ produtoId: id, quantidade: 50, custoUnitarioCentavos: 400, fornecedorId: forn, motivo: 'NF 123' }, admin);
  assert.deepEqual([m.estoqueAnterior, m.quantidade, m.estoquePosterior], [10, 50, 60]);
  assert.equal(produtos.obterProduto(id).estoque_atual, 60);
  assert.equal(produtos.obterProduto(id).custo_centavos, 400);

  const mov = estoque.listarMovimentacoes({ produtoId: id })[0];
  assert.deepEqual([mov.tipo, mov.custo_unitario_centavos, mov.fornecedor_nome, mov.motivo, mov.usuario_nome], ['Entrada', 400, 'Atacado XYZ', 'NF 123', 'Dono']);
  const ev = auditoria.listar(db(), { entidade: 'produtos' }).find((e) => e.acao === 'produto.alterar_preco');
  assert.equal(JSON.parse(ev.detalhes).origem, 'entrada_de_estoque');

  // sem custo informado: nao mexe no custo; motivo padrao
  const m2 = estoque.registrarEntrada({ produtoId: id, quantidade: 1 }, admin);
  assert.equal(produtos.obterProduto(id).custo_centavos, 400);
  assert.equal(estoque.listarMovimentacoes({ produtoId: id })[0].motivo, 'Compra');
  assert.equal(m2.estoquePosterior, 61);
  encerrar(amb);
});

test('estoque: validacoes da entrada (quantidade, custo, fornecedor, produto)', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base(), admin).id;
  const forn = produtos.salvarFornecedor({ nome: 'Fornecedor' }, admin).id;
  for (const q of [0, -3, 1.5, 'abc', null, 2000000]) falha(() => estoque.registrarEntrada({ produtoId: id, quantidade: q }, admin), /Quantidade/);
  falha(() => estoque.registrarEntrada({ produtoId: id, quantidade: 1, custoUnitarioCentavos: -5 }, admin), /Custo/);
  falha(() => estoque.registrarEntrada({ produtoId: id, quantidade: 1, fornecedorId: 9999 }, admin), /Fornecedor/);
  falha(() => estoque.registrarEntrada({ produtoId: 9999, quantidade: 1 }, admin), /não encontrado/);
  produtos.alternarAtivoFornecedor(forn, false, admin);
  falha(() => estoque.registrarEntrada({ produtoId: id, quantidade: 1, fornecedorId: forn }, admin), /inativo/);
  assert.equal(produtos.obterProduto(id).estoque_atual, 0);
  assert.equal(estoque.listarMovimentacoes({}).length, 0, 'tentativas invalidas nao deixam rastro');
  encerrar(amb);
});

test('estoque: ajuste exige motivo, calcula a diferenca e audita; perda baixa e audita', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base({ estoqueInicial: 10 }), admin).id;

  falha(() => estoque.ajustarEstoque({ produtoId: id, novoEstoque: 7, motivo: '' }, admin), /motivo/);
  falha(() => estoque.ajustarEstoque({ produtoId: id, novoEstoque: -1, motivo: 'contagem' }, admin), /Novo estoque/);
  falha(() => estoque.ajustarEstoque({ produtoId: id, novoEstoque: 10, motivo: 'contagem' }, admin), /Nada a ajustar/);

  const a = estoque.ajustarEstoque({ produtoId: id, novoEstoque: 7, motivo: 'Contagem do inventário' }, admin);
  assert.deepEqual([a.tipo, a.quantidade, a.estoqueAnterior, a.estoquePosterior], ['Ajuste', -3, 10, 7]);
  const a2 = estoque.ajustarEstoque({ produtoId: id, novoEstoque: 9, motivo: 'Achei 2 na gaveta' }, admin);
  assert.equal(a2.quantidade, 2);

  falha(() => estoque.registrarPerda({ produtoId: id, quantidade: 1, motivo: '' }, admin), /motivo/);
  const perda = estoque.registrarPerda({ produtoId: id, quantidade: 2, motivo: 'Quebrou no balcão' }, admin);
  assert.deepEqual([perda.tipo, perda.quantidade, perda.estoquePosterior], ['Perda', -2, 7]);

  const acoes = auditoria.listar(db(), { entidade: 'produtos' }).map((e) => e.acao);
  assert.ok(acoes.includes('estoque.ajustar') && acoes.includes('estoque.perda'));
  encerrar(amb);
});

test('estoque: nunca fica negativo, salvo configuracao administrativa explicita', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base({ estoqueInicial: 2 }), admin).id;
  falha(() => estoque.registrarPerda({ produtoId: id, quantidade: 3, motivo: 'teste' }, admin), /Estoque insuficiente/);
  assert.equal(produtos.obterProduto(id).estoque_atual, 2);

  // baixo nivel (usado pela venda): tambem protegido
  falha(() => db().transaction(() => estoque.movimentar(db(), { produtoId: id, tipo: 'Saída por venda', delta: -5, usuario: admin }))(), /Estoque insuficiente/);

  assert.equal(estoque.salvarConfig({ permitirNegativo: true }, admin).permitirNegativo, true);
  estoque.registrarPerda({ produtoId: id, quantidade: 5, motivo: 'teste' }, admin);
  assert.equal(produtos.obterProduto(id).estoque_atual, -3);
  assert.ok(auditoria.listar(db(), { entidade: 'config' }).some((e) => e.acao === 'estoque.configurar'));

  estoque.salvarConfig({ permitirNegativo: false }, admin);
  falha(() => estoque.registrarPerda({ produtoId: id, quantidade: 1, motivo: 'teste' }, admin), /Estoque insuficiente/);
  encerrar(amb);
});

test('estoque: movimentar dentro de uma transacao que falha volta TUDO (estoque e historico)', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base({ estoqueInicial: 10 }), admin).id;
  assert.throws(() => db().transaction(() => {
    estoque.movimentar(db(), { produtoId: id, tipo: 'Saída por venda', delta: -4, usuario: admin });
    assert.equal(produtos.obterProduto(id).estoque_atual, 6);
    throw new Error('falha no meio da venda');
  })(), /falha no meio/);
  assert.equal(produtos.obterProduto(id).estoque_atual, 10);
  assert.equal(estoque.listarMovimentacoes({ produtoId: id }).length, 1);
  encerrar(amb);
});

test('estoque: sinais obrigatorios por tipo (saida nunca positiva, entrada nunca negativa)', () => {
  const { amb, admin } = iniciar();
  const id = produtos.criarProduto(base({ estoqueInicial: 5 }), admin).id;
  const mov = (tipo, delta) => db().transaction(() => estoque.movimentar(db(), { produtoId: id, tipo, delta }))();
  assert.throws(() => mov('Saída por venda', 2), /sinal/);
  assert.throws(() => mov('Perda', 1), /sinal/);
  assert.throws(() => mov('Entrada', -1), /sinal/);
  assert.throws(() => mov('Cancelamento', -1), /sinal/);
  falha(() => mov('Inventado', 1), /Tipo/);
  falha(() => mov('Entrada', 0), /Quantidade/);
  assert.equal(mov('Devolução', 2).estoquePosterior, 7);
  assert.equal(mov('Cancelamento', 1).estoquePosterior, 8);
  encerrar(amb);
});

test('estoque: o historico sempre fecha (soma das movimentacoes = estoque atual) apos operacoes variadas', () => {
  const { amb, admin } = iniciar();
  const ids = [1, 2, 3].map((i) => produtos.criarProduto({ nome: `Produto ${i}`, sku: `P${i}`, estoqueInicial: i * 3 }, admin).id);
  for (let i = 0; i < 60; i++) {
    const id = ids[i % 3];
    const atual = produtos.obterProduto(id).estoque_atual;
    try {
      if (i % 4 === 0) estoque.registrarEntrada({ produtoId: id, quantidade: (i % 7) + 1 }, admin);
      else if (i % 4 === 1) estoque.registrarPerda({ produtoId: id, quantidade: (i % 5) + 1, motivo: 'perda' }, admin);
      else if (i % 4 === 2) estoque.ajustarEstoque({ produtoId: id, novoEstoque: (atual + i) % 11, motivo: 'inventario' }, admin);
      else db().transaction(() => estoque.movimentar(db(), { produtoId: id, tipo: 'Saída por venda', delta: -((i % 3) + 1) }))();
    } catch (e) { if (!(e instanceof ErroValidacao)) throw e; }
  }
  for (const id of ids) {
    const soma = db().prepare('SELECT COALESCE(SUM(quantidade), 0) AS s FROM estoque_movimentacoes WHERE produto_id = ?').get(id).s;
    assert.equal(soma, produtos.obterProduto(id).estoque_atual);
    const movs = db().prepare('SELECT * FROM estoque_movimentacoes WHERE produto_id = ? ORDER BY id').all(id);
    movs.forEach((m, i) => {
      assert.equal(m.estoque_posterior, m.estoque_anterior + m.quantidade);
      if (i > 0) assert.equal(m.estoque_anterior, movs[i - 1].estoque_posterior);
    });
  }
  encerrar(amb);
});

test('movimentacoes: filtros por produto, tipo e periodo', () => {
  const { amb, admin } = iniciar();
  const a = produtos.criarProduto({ nome: 'A1', sku: 'A1', estoqueInicial: 5 }, admin).id;
  const b = produtos.criarProduto({ nome: 'B1', sku: 'B1', estoqueInicial: 5 }, admin).id;
  estoque.registrarPerda({ produtoId: a, quantidade: 1, motivo: 'quebra' }, admin);
  assert.equal(estoque.listarMovimentacoes({}).length, 3);
  assert.equal(estoque.listarMovimentacoes({ produtoId: a }).length, 2);
  assert.equal(estoque.listarMovimentacoes({ produtoId: b }).length, 1);
  assert.equal(estoque.listarMovimentacoes({ tipo: 'Perda' }).length, 1);
  const hoje = new Date().toISOString().slice(0, 10);
  assert.equal(estoque.listarMovimentacoes({ de: '2999-01-01' }).length, 0);
  assert.equal(estoque.listarMovimentacoes({ ate: '2000-01-01' }).length, 0);
  assert.equal(estoque.listarMovimentacoes({ de: '2000-01-01', ate: '2999-12-31' }).length, 3);
  assert.equal(estoque.listarMovimentacoes({ de: 'lixo', ate: "'; DROP TABLE produtos;--" }).length, 3, 'datas invalidas sao ignoradas');
  assert.ok(hoje);
  encerrar(amb);
});

test('estoque baixo: atual <= minimo, so produtos ativos; entra no indicador do painel', () => {
  const { amb, admin } = iniciar();
  const queries = require('../src/db/queries');
  const ok = produtos.criarProduto({ nome: 'Cheio', sku: 'C1', estoqueMinimo: 3, estoqueInicial: 10 }, admin).id;
  const igual = produtos.criarProduto({ nome: 'No limite', sku: 'C2', estoqueMinimo: 3, estoqueInicial: 3 }, admin).id;
  const abaixo = produtos.criarProduto({ nome: 'Abaixo', sku: 'C3', estoqueMinimo: 5, estoqueInicial: 1 }, admin).id;
  const zerado = produtos.criarProduto({ nome: 'Zerado', sku: 'C4', estoqueMinimo: 2 }, admin).id;
  const inativo = produtos.criarProduto({ nome: 'Inativo', sku: 'C5', estoqueMinimo: 2 }, admin).id;
  produtos.alternarAtivoProduto(inativo, false, admin);

  const nomes = produtos.buscarProdutos({ apenasEstoqueBaixo: true }).map((p) => p.nome).sort();
  assert.deepEqual(nomes, ['Abaixo', 'No limite', 'Zerado']);
  assert.equal(produtos.contarEstoqueBaixo(), 3);
  assert.equal(queries.obterIndicadores().estoqueBaixo, 3);
  assert.equal(produtos.obterProduto(ok).estoque_baixo, 0);
  assert.equal(produtos.obterProduto(igual).estoque_baixo, 1);
  assert.ok(abaixo && zerado);
  encerrar(amb);
});

test('fornecedores: criar, editar, validar e inativar', () => {
  const { amb, admin } = iniciar();
  const id = produtos.salvarFornecedor({ nome: 'Atacado A', telefone: '85 3333-4444', email: 'a@atacado.com' }, admin).id;
  falha(() => produtos.salvarFornecedor({ nome: 'x' }, admin), /nome/i);
  falha(() => produtos.salvarFornecedor({ nome: 'Valido', email: 'sem-arroba' }, admin), /E-mail/);
  produtos.salvarFornecedor({ id, nome: 'Atacado A Ltda' }, admin);
  assert.equal(produtos.listarFornecedores()[0].nome, 'Atacado A Ltda');
  falha(() => produtos.salvarFornecedor({ id: 9999, nome: 'Qualquer' }, admin), /não encontrado/);
  produtos.alternarAtivoFornecedor(id, false, admin);
  assert.equal(produtos.listarFornecedores().length, 0);
  assert.equal(produtos.listarFornecedores({ incluirInativos: true }).length, 1);
  encerrar(amb);
});

test('custo e margem ficam ocultos para quem nao gerencia produtos', () => {
  const { amb, admin } = iniciar();
  produtos.criarProduto(base(), admin);
  const lista = produtos.buscarProdutos({});
  assert.equal(lista[0].custo_centavos, 1500);
  for (const oculto of [produtos.ocultarCusto(lista), [produtos.ocultarCusto(lista[0])]]) {
    assert.equal('custo_centavos' in oculto[0], false);
    assert.equal(oculto[0].preco_centavos, 3990);
  }
  assert.equal(produtos.ocultarCusto(null), null);
  encerrar(amb);
});

test('permissoes da fase 2: tecnico so consulta; atendente da entrada; administrador faz tudo', () => {
  const todas = ['produtos.ver', 'produtos.gerenciar', 'categorias.gerenciar', 'fornecedores.ver', 'fornecedores.gerenciar', 'estoque.ver', 'estoque.entrada', 'estoque.ajustar', 'estoque.configurar'];
  for (const p of todas) assert.equal(permissoes.pode('administrador', p), true, p);
  assert.deepEqual(todas.filter((p) => permissoes.pode('tecnico', p)), ['produtos.ver', 'estoque.ver']);
  assert.deepEqual(todas.filter((p) => permissoes.pode('atendente', p)), ['produtos.ver', 'fornecedores.ver', 'estoque.ver', 'estoque.entrada']);
});

test('backup inclui produtos e estoque (mesmo arquivo do banco)', () => {
  const { amb, admin } = iniciar();
  const fs = require('fs');
  const path = require('path');
  const backup = require('../src/db/backup');
  produtos.criarProduto(base({ estoqueInicial: 8 }), admin);
  const pasta = path.join(amb.raiz, 'bk'); fs.mkdirSync(pasta);
  const arq = backup.fazerBackup(pasta);
  produtos.criarProduto(base({ nome: 'Outro', sku: 'OUT', codigoBarras: '' }), admin);
  assert.equal(produtos.buscarProdutos({}).length, 2);
  assert.equal(backup.restaurarBackup(arq).ok, true);
  const lista = produtos.buscarProdutos({});
  assert.equal(lista.length, 1);
  assert.equal(lista[0].estoque_atual, 8);
  assert.equal(estoque.listarMovimentacoes({}).length, 1);
  encerrar(amb);
});
