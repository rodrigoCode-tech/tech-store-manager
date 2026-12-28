// INTEGRACAO: a jornada completa de uma loja, de ponta a ponta, usando SOMENTE
// a ponte window.api (preload.js real -> main.js real -> banco em arquivo).
// Os testes sao sequenciais e compartilham o estado, como numa semana de uso:
// configurar -> cadastrar -> equipe -> atendimento -> administracao -> reiniciar -> restaurar -> recuperar acesso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { iniciarApp, SENHA_PADRAO: SENHA } = require('../helpers/app');

let app; let A;
const chamadas = new Set();
const mesAtual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const S = {}; // estado compartilhado entre as etapas

// Registra toda funcao da ponte usada (no fim, exigimos que TODAS tenham sido exercitadas).
function rastrear(api) {
  return new Proxy(api, {
    get: (o, ns) => new Proxy(o[ns], { get: (g, fn) => { chamadas.add(`${ns}.${fn}`); return g[fn]; } })
  });
}
const db = () => app.database.getDb();
const contar = (t) => db().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
const baseProduto = (extra = {}) => ({ nome: 'Capa iPhone 15', sku: 'CAP-1', codigoBarras: '7891234567895', categoriaId: S.catCapas, custoCentavos: 1500, precoCentavos: 3990, estoqueMinimo: 3, unidade: 'un', ...extra });
const os = (extra = {}) => ({ clienteNome: 'Maria Silva', clienteTelefone: '(85) 98888-1111', modelo: 'iPhone 12', imei: '350000000000001', tipoServico: 'Troca de tela', valor: 300, formaPagamento: 'PIX', ...extra });

test.before(async () => { app = await iniciarApp(); A = rastrear(app.api); });
test.after(() => app.encerrar());

test('1. sistema novo: ninguem entra, so a tela de configuracao inicial esta disponivel', async () => {
  assert.equal(await A.auth.existeUsuario(), false);
  assert.equal((await A.loja.publica()).nome, 'Minha Loja');
  assert.equal(await A.auth.usuarioAtual(), null);
  await assert.rejects(() => A.dashboard.indicadores(), /Sessão não iniciada/);
  await assert.rejects(() => A.produtos.buscar({}), /Sessão não iniciada/);
});

test('2. configuracao inicial: administrador, codigo de recuperacao e dados da loja', async () => {
  const r = await A.auth.criarPrimeiroUsuario({ nome: 'Dono da Loja', usuario: 'dono', senha: SENHA });
  assert.equal(r.ok, true);
  assert.match(r.codigoRecuperacao, /^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
  assert.equal(r.usuario.papel, 'administrador');
  assert.ok(r.usuario.permissoes.includes('backup.restaurar'));
  assert.equal((await A.auth.usuarioAtual()).usuario, 'dono', 'ja entra logado');
  S.codigoInicial = r.codigoRecuperacao;

  const logo = 'data:image/png;base64,' + Buffer.from('png-de-teste').toString('base64');
  const salvo = await A.loja.salvar({ nome: 'Tech Cell Fortaleza', cnpj: '11222333000181', telefone: '(85) 99999-9999', endereco: 'Rua A, 10', email: 'contato@techcell.com', logo });
  assert.equal(salvo.ok, true);
  assert.equal((await A.loja.obter()).cnpj, '11.222.333/0001-81');
  assert.deepEqual(await A.loja.publica(), { nome: 'Tech Cell Fortaleza', logo });

  assert.equal((await A.auth.criarPrimeiroUsuario({ nome: 'Intruso', usuario: 'intruso', senha: SENHA })).ok, false);
});

test('3. cadastros: categorias, fornecedores e produtos (preco/estoque em centavos e unidades)', async () => {
  const cats = await A.categorias.listar({});
  assert.equal(cats.length, 12);
  S.catCapas = cats.find((c) => c.nome === 'Capas').id;
  S.catPeliculas = cats.find((c) => c.nome === 'Películas').id;
  const nova = await A.categorias.criar('Games');
  assert.equal(nova.ok, true);
  assert.equal((await A.categorias.renomear(nova.id, 'Jogos')).ok, true);
  assert.equal((await A.categorias.alternarAtivo(nova.id, false)).ok, true);
  assert.equal((await A.categorias.listar({})).some((c) => c.nome === 'Jogos'), false);
  assert.equal((await A.categorias.listar({ incluirInativas: true })).some((c) => c.nome === 'Jogos'), true);

  const forn = await A.fornecedores.salvar({ nome: 'Atacado XYZ', telefone: '(85) 3333-4444', email: 'vendas@xyz.com' });
  assert.equal(forn.ok, true);
  S.fornecedor = forn.id;
  const outro = await A.fornecedores.salvar({ nome: 'Fornecedor Temporario' });
  await A.fornecedores.alternarAtivo(outro.id, false);
  assert.deepEqual((await A.fornecedores.listar({})).map((f) => f.nome), ['Atacado XYZ']);
  assert.equal((await A.fornecedores.listar({ incluirInativos: true })).length, 2);

  const capa = await A.produtos.criar(baseProduto({ estoqueInicial: 10 }));
  const pelicula = await A.produtos.criar({ nome: 'Película 3D', sku: 'PEL-1', codigoBarras: '7890000000017', categoriaId: S.catPeliculas, custoCentavos: 400, precoCentavos: 1500, estoqueMinimo: 5, estoqueInicial: 2 });
  const cabo = await A.produtos.criar({ nome: 'Cabo USB-C', sku: 'CAB-1', precoCentavos: 2500 });
  for (const r of [capa, pelicula, cabo]) assert.equal(r.ok, true);
  Object.assign(S, { capa: capa.id, pelicula: pelicula.id, cabo: cabo.id });

  assert.equal((await A.produtos.atualizar(S.capa, baseProduto({ precoCentavos: 4490 }))).ok, true);
  const p = await A.produtos.obter(S.capa);
  assert.deepEqual([p.preco_centavos, p.custo_centavos, p.estoque_atual, p.categoria_nome], [4490, 1500, 10, 'Capas']);
  assert.equal((await A.produtos.porCodigo('7891234567895')).id, S.capa);
  assert.equal((await A.produtos.porCodigo('PEL-1')).id, S.pelicula);
  assert.deepEqual((await A.produtos.buscar({ termo: 'capa' })).map((x) => x.id), [S.capa]);
  assert.equal((await A.produtos.alternarAtivo(S.cabo, false)).ok, true);
  assert.equal((await A.produtos.buscar({})).length, 2);
  assert.equal((await A.produtos.alternarAtivo(S.cabo, true)).ok, true);
  assert.equal((await A.produtos.buscar({})).length, 3);
});

test('4. equipe: usuarios com senha inicial, troca obrigatoria e o que cada papel consegue fazer', async () => {
  const atendente = await A.auth.criarUsuario({ nome: 'Luana Atendente', usuario: 'luana', senha: 'Inicial#2026a', papel: 'atendente' });
  const tecnico = await A.auth.criarUsuario({ nome: 'Carlos Tecnico', usuario: 'carlos', senha: 'Inicial#2026b', papel: 'tecnico' });
  assert.equal(atendente.ok && tecnico.ok, true);
  S.luana = atendente.usuario.id; S.carlos = tecnico.usuario.id;
  const lista = await A.auth.listarUsuarios();
  assert.deepEqual(lista.map((u) => u.usuario).sort(), ['carlos', 'dono', 'luana']);
  assert.equal(lista.find((u) => u.usuario === 'luana').deve_trocar_senha, 1);

  await A.auth.logout();
  const login = await A.auth.login('luana', 'Inicial#2026a');
  assert.equal(login.trocarSenha, true);
  await assert.rejects(() => A.produtos.buscar({}), /Sessão não iniciada/, 'senha inicial nao da acesso');
  assert.equal((await A.auth.trocarSenhaObrigatoria(SENHA)).ok, true);
  assert.equal((await A.auth.usuarioAtual()).papel, 'atendente');

  // entrada de mercadoria (permitida ao atendente), sem enxergar custo
  const entrada = await A.estoque.entrada({ produtoId: S.pelicula, quantidade: 20, fornecedorId: S.fornecedor, motivo: 'NF 321', custoUnitarioCentavos: 1 });
  assert.deepEqual([entrada.movimentacao.estoqueAnterior, entrada.movimentacao.estoquePosterior], [2, 22]);
  const lista2 = await A.produtos.buscar({});
  assert.ok(lista2.every((p) => !('custo_centavos' in p)));
  assert.equal(db().prepare('SELECT custo_centavos FROM produtos WHERE id = ?').get(S.pelicula).custo_centavos, 400, 'o custo informado pelo atendente foi ignorado');

  // atendimento
  const a = await A.ordens.criar(os());
  const b = await A.ordens.criar(os({ imei: '350000000000009', modelo: 'iPhone 15', tipoServico: 'Bateria', valor: 180 }));
  assert.equal(a.cliente_id, b.cliente_id, 'mesmo telefone = mesmo cliente');
  assert.notEqual(a.aparelho_id, b.aparelho_id);
  assert.equal(a.criado_por_nome, 'Luana Atendente');
  Object.assign(S, { os1: a.id, os2: b.id, cliente: a.cliente_id });

  // o que ela NAO pode
  await assert.rejects(() => A.produtos.criar(baseProduto({ sku: 'X', codigoBarras: '' })), /permissão/);
  await assert.rejects(() => A.estoque.ajustar({ produtoId: S.capa, novoEstoque: 1, motivo: 'x' }), /permissão/);
  await assert.rejects(() => A.auth.criarUsuario({ nome: 'x', usuario: 'xyz', senha: SENHA, papel: 'administrador' }), /permissão/);
  assert.equal((await A.relatorios.resumoFuncionarios(mesAtual())).ok, false);
  await A.auth.logout();
});

test('5. tecnico: atende, atualiza status, consulta clientes e historico', async () => {
  assert.equal((await A.auth.login('carlos', 'Inicial#2026b')).trocarSenha, true);
  assert.equal((await A.auth.trocarSenhaObrigatoria(SENHA)).ok, true);

  const c = await A.ordens.criar(os({ clienteNome: 'Jose Santos', clienteTelefone: '85977776666', modelo: 'Moto G', imei: '3500', tipoServico: 'Conector', valor: 90 }));
  S.os3 = c.id;
  const st = await A.ordens.atualizarStatus(S.os1, 'Em manutenção');
  assert.deepEqual([st.status, st.atualizado_por], ['Em manutenção', S.carlos]);
  assert.equal(st.criado_por, S.luana, 'o autor original continua sendo quem abriu');
  await A.ordens.atualizarStatus(S.os1, 'Pronto');

  assert.deepEqual((await A.clientes.buscar('Mar')).map((x) => x.nome), ['Maria Silva']);
  assert.equal((await A.clientes.encontrarPorTelefone('85 98888 1111')).id, S.cliente);
  const h = await A.clientes.historico(S.cliente);
  assert.equal(h.ordens.length, 2);
  assert.equal(h.aparelhos.length, 2);
  assert.equal((await A.ordens.obter(S.os2)).aparelho_modelo, 'iPhone 15');
  assert.equal((await A.ordens.pesquisar('iphone')).length, 2);
  assert.equal((await A.ordens.pesquisar('Moto')).length, 1);

  assert.equal((await A.estoque.movimentacoes({})).length, 3, 'consulta o historico de estoque (2 estoques iniciais + 1 entrada)');
  assert.ok(Array.isArray(await A.produtos.estoqueBaixo()));
  await assert.rejects(() => A.estoque.entrada({ produtoId: S.capa, quantidade: 1 }), /permissão/, 'tecnico so consulta o estoque');
  await A.auth.logout();
});

test('6. administracao: painel, ajustes, relatorios, senhas, usuarios, impressao e backup', async () => {
  assert.equal((await A.auth.login('dono', SENHA)).ok, true);

  const ind = await A.dashboard.indicadores();
  assert.deepEqual([ind.abertas, ind.concluidas, ind.osDoDia], [3, 1, 3]); // "abertas" = nao entregues/canceladas (a OS pronta ainda nao foi entregue)
  assert.equal(ind.estoqueBaixo, (await A.produtos.estoqueBaixo()).length);

  // estoque: ajuste, perda, configuracao e historico que fecha
  const aj = await A.estoque.ajustar({ produtoId: S.capa, novoEstoque: 8, motivo: 'Contagem do inventario' });
  assert.deepEqual([aj.movimentacao.estoqueAnterior, aj.movimentacao.quantidade, aj.movimentacao.estoquePosterior], [10, -2, 8]);
  const perda = await A.estoque.perda({ produtoId: S.capa, quantidade: 1, motivo: 'Quebrou no balcao' });
  assert.equal(perda.movimentacao.estoquePosterior, 7);
  const movs = await A.estoque.movimentacoes({ produtoId: S.capa });
  assert.equal(movs.reduce((s, m) => s + m.quantidade, 0), 7);
  assert.ok(movs.every((m) => 'custo_unitario_centavos' in m), 'administrador ve o custo no historico');
  assert.equal((await A.estoque.obterConfig()).permitirNegativo, false);
  assert.equal((await A.estoque.salvarConfig({ permitirNegativo: true })).config.permitirNegativo, true);
  assert.equal((await A.estoque.salvarConfig({ permitirNegativo: false })).config.permitirNegativo, false);
  assert.equal((await A.produtos.obter(S.capa)).custo_centavos, 1500);

  // relatorio mensal por funcionario
  const resumo = await A.relatorios.resumoFuncionarios(mesAtual());
  assert.equal(resumo.ok, true);
  const por = Object.fromEntries(resumo.dados.map((f) => [f.nome, f.quantidade]));
  assert.deepEqual(por, { 'Luana Atendente': 2, 'Carlos Tecnico': 1, 'Dono da Loja': 0 });
  assert.equal((await A.relatorios.ordensFuncionario(S.luana, mesAtual())).dados.length, 2);

  // senha propria, codigo de recuperacao e redefinicao de outro usuario
  assert.equal((await A.auth.trocarSenha(SENHA, 'Temporaria#2026z')).ok, true);
  assert.equal((await A.auth.trocarSenha('Temporaria#2026z', SENHA)).ok, true);
  const novoCodigo = await A.auth.gerarCodigoRecuperacao(SENHA);
  assert.equal(novoCodigo.ok, true);
  assert.notEqual(novoCodigo.codigo, S.codigoInicial);
  S.codigoRecuperacao = novoCodigo.codigo;
  const reset = await A.auth.redefinirSenha(S.carlos);
  assert.match(reset.senhaTemporaria, /^[0-9A-Z]{12}$/);

  // exclusao logica: o historico do ex-funcionario continua
  assert.equal((await A.auth.excluirUsuario(S.carlos)).ok, true);
  assert.deepEqual((await A.auth.listarUsuarios()).map((u) => u.usuario).sort(), ['dono', 'luana']);
  const resumo2 = (await A.relatorios.resumoFuncionarios(mesAtual())).dados;
  assert.equal(resumo2.find((f) => f.nome === 'Carlos Tecnico').quantidade, 1, 'ex-funcionario segue no relatorio do mes');
  assert.equal((await A.ordens.obter(S.os3)).criado_por_nome, 'Carlos Tecnico');
  assert.equal((await A.auth.login('carlos', 'Inicial#2026b')).ok, false);
  await A.auth.logout(); await A.auth.login('dono', SENHA);

  // auditoria registra o que importa
  const acoes = new Set((await A.auditoria.listar({ limite: 300 })).map((e) => e.acao));
  for (const esperada of ['usuario.criar', 'usuario.excluir', 'usuario.redefinir_senha', 'usuario.trocar_senha', 'usuario.gerar_codigo_recuperacao',
    'produto.criar', 'produto.alterar_preco', 'estoque.ajustar', 'estoque.perda', 'estoque.configurar', 'loja.alterar', 'categoria.criar', 'fornecedor.criar']) {
    assert.ok(acoes.has(esperada), `auditoria sem ${esperada}`);
  }

  // comprovante: imprimir e salvar PDF
  assert.equal((await A.impressao.imprimirHtml('<p>comprovante</p>')).ok, true);
  assert.equal(app.janelas.impressoes, 1);
  const pdf = path.join(app.amb.raiz, 'os.pdf');
  app.dialogo.save = { canceled: false, filePath: pdf };
  assert.equal((await A.impressao.salvarPdf('<p>x</p>', 'os.pdf')).ok, true);
  assert.equal(fs.readFileSync(pdf, 'utf8'), '%PDF-fake');

  // backup
  const pasta = path.join(app.amb.raiz, 'backups'); fs.mkdirSync(pasta);
  assert.equal(await A.backup.ultimoBackup(), null);
  app.dialogo.open = { canceled: false, filePaths: [pasta] };
  const bk = await A.backup.escolherPastaEBackup();
  assert.equal(bk.ok, true);
  S.backup = bk.arquivo;
  assert.ok(await A.backup.ultimoBackup());

  S.antes = { clientes: contar('clientes'), os: contar('ordens_servico'), produtos: contar('produtos'), movs: contar('estoque_movimentacoes'), usuarios: contar('usuarios') };
  // movimentacoes: 2 estoques iniciais + 1 entrada + 1 ajuste + 1 perda; usuarios inclui o excluido (exclusao logica)
  assert.deepEqual(S.antes, { clientes: 2, os: 3, produtos: 3, movs: 5, usuarios: 3 });
});

test('7. fechar e abrir o programa: nada se perde e as regras seguem valendo', async () => {
  await app.reiniciar();
  assert.equal(await A.auth.usuarioAtual(), null, 'a sessao nao sobrevive ao reinicio');
  assert.equal((await A.loja.publica()).nome, 'Tech Cell Fortaleza');
  assert.equal((await A.auth.login('dono', SENHA)).ok, true);

  assert.deepEqual({ clientes: contar('clientes'), os: contar('ordens_servico'), produtos: contar('produtos'), movs: contar('estoque_movimentacoes'), usuarios: contar('usuarios') }, S.antes);
  const inconsistentes = db().prepare(
    `SELECT p.id FROM produtos p
     WHERE p.estoque_atual <> COALESCE((SELECT SUM(quantidade) FROM estoque_movimentacoes WHERE produto_id = p.id), 0)`).all();
  assert.deepEqual(inconsistentes, [], 'o estoque de cada produto bate com o historico');
  assert.equal(db().pragma('integrity_check')[0].integrity_check, 'ok');
  assert.equal((await A.ordens.obter(S.os1)).status, 'Pronto');
  assert.match((await A.ordens.criar(os({ imei: '777', modelo: 'Pos-reinicio' }))).numero_os, /^OS-\d{4}-000004$/, 'a numeracao continua de onde parou');
});

test('8. restaurar o backup: volta ao momento do backup, encerra a sessao e audita', async () => {
  assert.equal(contar('ordens_servico'), 4);
  app.dialogo.open = { canceled: false, filePaths: [S.backup] };
  const r = await A.backup.escolherArquivoERestaurar();
  assert.deepEqual([r.ok, r.reiniciar], [true, true]);
  assert.equal(await A.auth.usuarioAtual(), null);
  assert.equal(contar('ordens_servico'), S.antes.os, 'a OS criada depois do backup saiu');
  assert.equal((await A.auth.login('dono', SENHA)).ok, true);
  assert.ok((await A.auditoria.listar({ limite: 20 })).some((e) => e.acao === 'backup.restaurar'));
  assert.equal((await A.auth.login('carlos', 'Inicial#2026b')).ok, false, 'quem foi excluido antes do backup continua excluido');
});

test('9. esqueci a senha do administrador: o codigo de recuperacao devolve o acesso (e so uma vez)', async () => {
  await A.auth.logout();
  assert.equal((await A.auth.recuperarSenha({ usuario: 'dono', codigo: S.codigoInicial, novaSenha: 'Recuperada#2026' })).ok, false, 'o codigo antigo foi substituido');
  assert.equal((await A.auth.recuperarSenha({ usuario: 'luana', codigo: S.codigoRecuperacao, novaSenha: 'Recuperada#2026' })).ok, false, 'atendente nao tem codigo');
  const r = await A.auth.recuperarSenha({ usuario: 'dono', codigo: S.codigoRecuperacao.toLowerCase().replace(/-/g, ' '), novaSenha: 'Recuperada#2026' });
  assert.equal(r.ok, true);
  assert.equal(await A.auth.usuarioAtual(), null);
  assert.equal((await A.auth.login('dono', SENHA)).ok, false);
  assert.equal((await A.auth.login('dono', 'Recuperada#2026')).ok, true);
  assert.equal((await A.auth.recuperarSenha({ usuario: 'dono', codigo: S.codigoRecuperacao, novaSenha: 'Outra#Senha2026' })).ok, false, 'codigo usado nao vale de novo');
  assert.ok(r.novoCodigo);
});

test('10. cobertura da ponte: TODA funcao do preload foi exercitada nesta jornada', () => {
  const todas = Object.entries(app.api).flatMap(([ns, grupo]) => Object.keys(grupo).map((fn) => `${ns}.${fn}`));
  assert.ok(todas.length >= 50, `a ponte parece incompleta: ${todas.length} funcoes`);
  const faltando = todas.filter((f) => !chamadas.has(f));
  assert.deepEqual(faltando, [], 'funcoes da ponte nunca chamadas (acrescente ao cenario)');
});
