// Fase 1: usuarios (exclusao logica), permissoes, auditoria, CPF/CNPJ.
const test = require('node:test');
const assert = require('node:assert/strict');

const { criarAmbiente } = require('./helpers/ambiente');
const database = require('../src/db/database');
const auth = require('../src/db/auth');
const queries = require('../src/db/queries');
const auditoria = require('../src/db/auditoria');
const config = require('../src/db/config');
const permissoes = require('../src/permissoes');
const { validarCpf, validarCnpj } = require('../src/utils/documentos');

function iniciar() {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  return amb;
}

test('permissoes: admin tudo; tecnico/atendente sem gestao de usuarios, restauracao e configuracao da loja', () => {
  for (const p of permissoes.TODAS) assert.equal(permissoes.pode('administrador', p), true);
  for (const papel of ['tecnico', 'atendente']) {
    assert.equal(permissoes.pode(papel, 'os.criar'), true);
    assert.equal(permissoes.pode(papel, 'backup.fazer'), true);
    for (const p of ['usuarios.gerenciar', 'usuarios.ver', 'backup.restaurar', 'loja.configurar', 'relatorios.funcionarios', 'auditoria.ver']) {
      assert.equal(permissoes.pode(papel, p), false, `${papel} nao deveria ter ${p}`);
    }
  }
  assert.equal(permissoes.pode('papel-inexistente', 'os.ver'), false);
});

test('criar usuario valida dados, impede login duplicado e audita', () => {
  const amb = iniciar();
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'Dono', senha: 'Forte#2026x', papel: 'administrador' });
  assert.equal(admin.ok, true);
  assert.equal(admin.usuario.usuario, 'dono');

  assert.equal(auth.criarUsuario({ nome: 'X', usuario: 'dono', senha: 'Forte#2026x', papel: 'tecnico' }).ok, false);
  assert.equal(auth.criarUsuario({ nome: 'X', usuario: 'ab', senha: 'Forte#2026x', papel: 'tecnico' }).ok, false);
  assert.equal(auth.criarUsuario({ nome: 'X', usuario: 'novo', senha: '123', papel: 'tecnico' }).ok, false);
  assert.equal(auth.criarUsuario({ nome: 'X', usuario: 'novo', senha: 'Forte#2026x', papel: 'hacker' }).ok, false);

  const eventos = auditoria.listar(database.getDb(), { entidade: 'usuarios' });
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].acao, 'usuario.criar');
  database.closeDatabase(); amb.limpar();
});

test('exclusao logica: preserva historico, bloqueia login, libera o login e audita', () => {
  const amb = iniciar();
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'dono', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  const tec = auth.criarUsuario({ nome: 'Joao Tecnico', usuario: 'joao', senha: 'Forte#2026x', papel: 'tecnico' }).usuario;

  const os1 = queries.criarOrdemServico({
    clienteNome: 'Maria', clienteTelefone: '85988887777', modelo: 'iPhone 12', tipoServico: 'Troca de tela', valor: 300
  }, tec.id);

  const r = auth.excluirUsuario(tec.id, admin);
  assert.equal(r.ok, true);

  // registro continua no banco, inativo
  const linha = database.getDb().prepare('SELECT * FROM usuarios WHERE id = ?').get(tec.id);
  assert.equal(linha.ativo, 0);
  assert.ok(linha.excluido_em);
  assert.equal(linha.excluido_por, admin.id);
  assert.equal(linha.nome, 'Joao Tecnico');

  // sumiu das listagens e nao consegue logar
  assert.deepEqual(auth.listarUsuarios().map((u) => u.usuario), ['dono']);
  assert.equal(auth.login('joao', 'Forte#2026x').ok, false);

  // a OS continua apontando para ele (antes, o DELETE fisico falhava por FK)
  const ordem = queries.obterOrdemPorId(os1.id);
  assert.equal(ordem.criado_por_nome, 'Joao Tecnico');

  // o login pode ser reutilizado
  assert.equal(auth.criarUsuario({ nome: 'Outro Joao', usuario: 'joao', senha: 'Forte#2026x', papel: 'atendente' }).ok, true);

  // relatorio mensal ainda mostra o ex-funcionario no mes em que trabalhou
  const mes = os1.data.slice(0, 7);
  const resumo = queries.obterResumoFuncionariosPorMes(mes);
  const exFunc = resumo.find((f) => f.id === tec.id);
  assert.ok(exFunc && exFunc.quantidade === 1);
  // mas nao aparece em meses sem OS dele
  assert.equal(queries.obterResumoFuncionariosPorMes('2001-01').some((f) => f.id === tec.id), false);

  const ev = auditoria.listar(database.getDb(), { entidade: 'usuarios' }).find((e) => e.acao === 'usuario.excluir');
  assert.ok(ev && ev.usuario_nome === 'Dono' && ev.entidade_id === String(tec.id));
  database.closeDatabase(); amb.limpar();
});

test('nao permite excluir a si mesmo, nem o unico administrador, nem usuario inexistente', () => {
  const amb = iniciar();
  const a1 = auth.criarUsuario({ nome: 'A1', usuario: 'adm1', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  const tec = auth.criarUsuario({ nome: 'T', usuario: 'tec', senha: 'Forte#2026x', papel: 'tecnico' }).usuario;

  assert.equal(auth.excluirUsuario(a1.id, a1).ok, false);               // a si mesmo
  assert.equal(auth.excluirUsuario(a1.id, tec).ok, false);              // unico administrador
  assert.equal(auth.excluirUsuario(9999, a1).ok, false);                // inexistente

  const a2 = auth.criarUsuario({ nome: 'A2', usuario: 'adm2', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  assert.equal(auth.excluirUsuario(a1.id, a2).ok, true);                // agora ha outro admin
  database.closeDatabase(); amb.limpar();
});

test('CPF e CNPJ: digitos verificadores', () => {
  assert.equal(validarCpf('529.982.247-25'), true);
  assert.equal(validarCpf('111.111.111-11'), false);
  assert.equal(validarCpf('529.982.247-24'), false);
  assert.equal(validarCnpj('11.222.333/0001-81'), true);
  assert.equal(validarCnpj('00.000.000/0001-00'), false);
  assert.equal(validarCnpj('11.222.333/0001-80'), false);
});

test('cliente: reaproveita por telefone ou CPF, valida CPF e busca por CPF', () => {
  const amb = iniciar();
  const u = auth.criarUsuario({ nome: 'A', usuario: 'adm', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  const base = { modelo: 'Galaxy', tipoServico: 'Bateria', valor: 80 };

  const o1 = queries.criarOrdemServico({ ...base, clienteNome: 'Ana', clienteTelefone: '(85) 98888-1111' }, u.id);
  // mesmo telefone, formatado diferente, agora com CPF: reaproveita e completa o CPF
  const o2 = queries.criarOrdemServico({ ...base, clienteNome: 'Ana', clienteTelefone: '85988881111', clienteCpf: '529.982.247-25' }, u.id);
  assert.equal(o1.cliente_id, o2.cliente_id);
  // mesmo CPF, telefone diferente: ainda e o mesmo cliente
  const o3 = queries.criarOrdemServico({ ...base, clienteNome: 'Ana', clienteTelefone: '85977770000', clienteCpf: '52998224725' }, u.id);
  assert.equal(o3.cliente_id, o1.cliente_id);
  assert.equal(database.getDb().prepare('SELECT COUNT(*) AS n FROM clientes').get().n, 1);
  assert.equal(queries.buscarClientes('5299822').length, 1);

  assert.throws(() => queries.criarOrdemServico({ ...base, clienteNome: 'Bia', clienteCpf: '123.456.789-00' }, u.id), /CPF/);
  database.closeDatabase(); amb.limpar();
});

test('OS: validacoes no backend (valor negativo, status invalido, campos vazios)', () => {
  const amb = iniciar();
  const u = auth.criarUsuario({ nome: 'A', usuario: 'adm', senha: 'Forte#2026x', papel: 'administrador' }).usuario;
  const ok = { clienteNome: 'Ana', modelo: 'M', tipoServico: 'T', valor: 10 };
  assert.ok(queries.criarOrdemServico(ok, u.id).id);
  for (const ruim of [{ valor: -1 }, { valor: 'abc' }, { clienteNome: ' ' }, { modelo: '' }, { tipoServico: '' }, { status: 'Inventado' }, { formaPagamento: 'Cheque' }]) {
    assert.throws(() => queries.criarOrdemServico({ ...ok, ...ruim }, u.id), queries.ErroValidacao);
  }
  const o = queries.criarOrdemServico(ok, u.id);
  assert.throws(() => queries.atualizarStatusOrdem(o.id, 'Qualquer', u.id), queries.ErroValidacao);
  database.closeDatabase(); amb.limpar();
});

test('dados da loja: valida CNPJ/e-mail/logo, salva e audita sem gravar a logo no log', () => {
  const amb = iniciar();
  const u = auth.criarUsuario({ nome: 'A', usuario: 'adm', senha: 'Forte#2026x', papel: 'administrador' }).usuario;

  assert.equal(config.salvarLoja({ nome: '' }, u).ok, false);
  assert.equal(config.salvarLoja({ nome: 'Loja', cnpj: '00.000.000/0001-00' }, u).ok, false);
  assert.equal(config.salvarLoja({ nome: 'Loja', email: 'sem-arroba' }, u).ok, false);
  assert.equal(config.salvarLoja({ nome: 'Loja', logo: 'data:text/html;base64,AAAA' }, u).ok, false);

  const logo = 'data:image/png;base64,' + Buffer.from('png-fake').toString('base64');
  const r = config.salvarLoja({
    nome: 'Smart Tech', cnpj: '11222333000181', telefone: '(85) 99999-9999',
    endereco: 'Rua A, 10', email: 'contato@smart.com', logo
  }, u);
  assert.equal(r.ok, true);
  assert.equal(r.loja.cnpj, '11.222.333/0001-81');
  assert.equal(config.obterLojaPublica().nome, 'Smart Tech');
  assert.deepEqual(Object.keys(config.obterLojaPublica()).sort(), ['logo', 'nome']);

  const ev = auditoria.listar(database.getDb(), { entidade: 'config' })[0];
  assert.equal(ev.acao, 'loja.alterar');
  assert.ok(!ev.detalhes.includes('base64'));
  database.closeDatabase(); amb.limpar();
});
