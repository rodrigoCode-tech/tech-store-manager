// Ordens de servico, clientes, pesquisa, painel e relatorio mensal por funcionario.
// O fuso e fixado em America/Fortaleza (UTC-3), onde a loja opera e onde o erro
// "data em UTC, hora local" aparece. Em sistemas que ignoram process.env.TZ
// (como o Windows), vale o fuso da propria maquina: os instantes abaixo sao
// montados com o relogio LOCAL, entao o teste passa em qualquer fuso e so
// "pega" o erro nos fusos atras do UTC.
process.env.TZ = 'America/Fortaleza';
const local = (ano, mes, dia, hora = 12, min = 0) => new Date(ano, mes - 1, dia, hora, min, 0);

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarAmbiente } = require('./helpers/ambiente');
const database = require('../src/db/database');
const auth = require('../src/db/auth');
const queries = require('../src/db/queries');
const { ErroValidacao } = require('../src/erros');

const SENHA = 'Forte#2026x';

function iniciar() {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'dono', senha: SENHA, papel: 'administrador' }).usuario;
  const tec = auth.criarUsuario({ nome: 'Ana Tecnica', usuario: 'ana', senha: SENHA, papel: 'tecnico' }).usuario;
  return { amb, admin, tec };
}
const db = () => database.getDb();
const encerrar = (amb) => { database.closeDatabase(); amb.limpar(); };
const os = (extra = {}) => ({ clienteNome: 'Maria Silva', clienteTelefone: '(85) 98888-1111', modelo: 'iPhone 12', imei: '350000000000001', tipoServico: 'Troca de tela', valor: 300, ...extra });

test('data e hora da OS usam o fuso LOCAL (22h30 do dia 28 continua dia 28, nao vira dia 1)', (t) => {
  const { amb, admin } = iniciar();
  t.mock.timers.enable({ apis: ['Date'], now: local(2026, 2, 28, 22, 30) });
  const o = queries.criarOrdemServico(os(), admin.id);
  assert.equal(o.data, '2026-02-28');
  assert.equal(o.hora, '22:30');
  t.mock.timers.reset();
  encerrar(amb);
});

test('painel: "OS do dia" e o inicio do mes tambem seguem o dia LOCAL', (t) => {
  const { amb, admin } = iniciar();
  t.mock.timers.enable({ apis: ['Date'], now: local(2026, 2, 28, 22, 30) });
  queries.criarOrdemServico(os(), admin.id);
  assert.equal(queries.obterIndicadores().osDoDia, 1, 'a OS criada agora e "de hoje"');
  t.mock.timers.setTime(local(2026, 3, 1, 10, 0).getTime()); // virou o dia
  assert.equal(queries.obterIndicadores().osDoDia, 0);
  t.mock.timers.reset();
  encerrar(amb);
});

test('numero da OS: sequencial por ano, formato OS-AAAA-000001, sem repeticao', (t) => {
  const { amb, admin } = iniciar();
  t.mock.timers.enable({ apis: ['Date'], now: local(2026, 6, 10) });
  const numeros = [1, 2, 3].map((i) => queries.criarOrdemServico(os({ imei: `35000000000000${i}`, modelo: `M${i}` }), admin.id).numero_os);
  assert.deepEqual(numeros, ['OS-2026-000001', 'OS-2026-000002', 'OS-2026-000003']);

  t.mock.timers.setTime(local(2027, 1, 5).getTime());
  assert.equal(queries.criarOrdemServico(os({ modelo: 'M4' }), admin.id).numero_os, 'OS-2027-000001', 'reinicia a cada ano');
  assert.equal(queries.criarOrdemServico(os({ modelo: 'M5' }), admin.id).numero_os, 'OS-2027-000002');
  t.mock.timers.reset();
  encerrar(amb);
});

test('criar OS grava todos os campos, o autor e o log de criacao', () => {
  const { amb, admin } = iniciar();
  const o = queries.criarOrdemServico(os({
    possuiChip: true, telaTrincada: true, traseiraTrincada: false, cameraTrincada: true,
    observacoesAparelho: 'Risco na lateral', senhaAparelho: '1234', descricaoServico: 'Trocar display',
    formaPagamento: 'PIX', observacoes: 'Cliente volta amanha'
  }), admin.id);

  assert.deepEqual(
    [o.possui_chip, o.tela_trincada, o.traseira_trincada, o.camera_trincada],
    [1, 1, 0, 1]
  );
  assert.equal(o.senha_aparelho, '1234');
  assert.equal(o.observacoes_aparelho, 'Risco na lateral');
  assert.equal(o.descricao_servico, 'Trocar display');
  assert.equal(o.forma_pagamento, 'PIX');
  assert.equal(o.status, 'Recebido');
  assert.equal(o.valor, 300);
  assert.equal(o.criado_por, admin.id);
  assert.equal(o.criado_por_nome, 'Dono');
  assert.equal(o.cliente_nome, 'Maria Silva');
  assert.equal(o.aparelho_modelo, 'iPhone 12');
  assert.match(o.data, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(o.hora, /^\d{2}:\d{2}$/);

  const log = db().prepare('SELECT * FROM log_alteracoes WHERE ordem_id = ?').all(o.id);
  assert.equal(log.length, 1);
  assert.equal(log[0].acao, 'CRIACAO');
  assert.equal(log[0].usuario_id, admin.id);

  // valores padrao
  const simples = queries.criarOrdemServico({ clienteNome: 'Joao', modelo: 'A1', tipoServico: 'Bateria', valor: 0 }, admin.id);
  assert.deepEqual([simples.forma_pagamento, simples.status, simples.possui_chip, simples.senha_aparelho], ['Dinheiro', 'Recebido', 0, null]);
  encerrar(amb);
});

test('data e hora informadas manualmente prevalecem sobre o relogio', () => {
  const { amb, admin } = iniciar();
  const o = queries.criarOrdemServico(os({ data: '2025-12-31', hora: '08:05' }), admin.id);
  assert.deepEqual([o.data, o.hora], ['2025-12-31', '08:05']);
  encerrar(amb);
});

test('cliente e aparelho sao reaproveitados (sem duplicar) pelo telefone e pelo IMEI', () => {
  const { amb, admin } = iniciar();
  const a = queries.criarOrdemServico(os(), admin.id);
  const b = queries.criarOrdemServico(os({ clienteTelefone: '85988881111' }), admin.id);           // mesmo cliente e mesmo IMEI
  const c = queries.criarOrdemServico(os({ imei: '350000000000009', modelo: 'iPhone 15' }), admin.id); // mesmo cliente, aparelho novo
  assert.equal(a.cliente_id, b.cliente_id);
  assert.equal(a.aparelho_id, b.aparelho_id);
  assert.equal(c.cliente_id, a.cliente_id);
  assert.notEqual(c.aparelho_id, a.aparelho_id);

  // outro cliente com o MESMO IMEI: aparelho proprio dele
  const d = queries.criarOrdemServico(os({ clienteNome: 'Outra Pessoa', clienteTelefone: '85977770000' }), admin.id);
  assert.notEqual(d.cliente_id, a.cliente_id);
  assert.notEqual(d.aparelho_id, a.aparelho_id);

  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM clientes').get().n, 2);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM aparelhos').get().n, 3);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, 4);

  // o nome digitado no retorno atualiza o cadastro do mesmo cliente
  queries.criarOrdemServico(os({ clienteNome: 'Maria S. Silva' }), admin.id);
  assert.equal(db().prepare('SELECT nome FROM clientes WHERE id = ?').get(a.cliente_id).nome, 'Maria S. Silva');

  // sem IMEI nao ha como reaproveitar o aparelho: cada atendimento cria um
  queries.criarOrdemServico(os({ imei: '' }), admin.id);
  queries.criarOrdemServico(os({ imei: '' }), admin.id);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM aparelhos WHERE imei IS NULL").get().n, 2);
  encerrar(amb);
});

test('encontrarClientePorTelefone ignora a formatacao', () => {
  const { amb, admin } = iniciar();
  queries.criarOrdemServico(os(), admin.id);
  for (const t of ['85988881111', '(85) 98888-1111', '85 98888 1111']) {
    assert.equal(queries.encontrarClientePorTelefone(t).nome, 'Maria Silva', t);
  }
  assert.equal(queries.encontrarClientePorTelefone('85900000000'), null);
  assert.equal(queries.encontrarClientePorTelefone(''), null);
  assert.equal(queries.encontrarClientePorTelefone('abc'), null);
  encerrar(amb);
});

test('buscarClientes: parcial por nome e telefone', () => {
  const { amb, admin } = iniciar();
  queries.criarOrdemServico(os({ clienteNome: 'Joao da Silva', clienteTelefone: '85999990001' }), admin.id);
  queries.criarOrdemServico(os({ clienteNome: 'Maria Joaquina', clienteTelefone: '85999990002', imei: '2' }), admin.id);
  queries.criarOrdemServico(os({ clienteNome: 'Pedro', clienteTelefone: '85888880003', imei: '3' }), admin.id);
  assert.deepEqual(queries.buscarClientes('Joa').map((c) => c.nome), ['Joao da Silva', 'Maria Joaquina']);
  assert.deepEqual(queries.buscarClientes('9999').length, 2);
  assert.deepEqual(queries.buscarClientes('0003').map((c) => c.nome), ['Pedro']);
  assert.equal(queries.buscarClientes('zzz').length, 0);
  assert.equal(queries.buscarClientes('').length, 3, 'busca vazia lista todos');
  encerrar(amb);
});

test('historico do cliente: aparelhos e OS, da mais recente para a mais antiga', () => {
  const { amb, admin } = iniciar();
  const a = queries.criarOrdemServico(os({ data: '2026-01-10', hora: '09:00' }), admin.id);
  queries.criarOrdemServico(os({ data: '2026-03-05', hora: '15:30', imei: '9', modelo: 'iPhone 15', tipoServico: 'Bateria' }), admin.id);
  queries.criarOrdemServico(os({ data: '2026-03-05', hora: '10:00', tipoServico: 'Capa' }), admin.id);
  queries.criarOrdemServico(os({ clienteNome: 'Outro', clienteTelefone: '1', imei: '7' }), admin.id);

  const h = queries.obterClienteComHistorico(a.cliente_id);
  assert.equal(h.cliente.nome, 'Maria Silva');
  assert.equal(h.aparelhos.length, 2);
  assert.deepEqual(h.ordens.map((o) => `${o.data} ${o.hora}`), ['2026-03-05 15:30', '2026-03-05 10:00', '2026-01-10 09:00']);
  assert.ok(h.ordens.every((o) => o.cliente_id === a.cliente_id), 'nada de outro cliente');
  assert.equal(h.ordens[0].aparelho_modelo, 'iPhone 15');
  assert.equal(queries.obterClienteComHistorico(9999), null);
  encerrar(amb);
});

test('status da OS: atualiza, registra quem mudou e no log; recusa status invalido e OS inexistente', () => {
  const { amb, admin, tec } = iniciar();
  const o = queries.criarOrdemServico(os(), admin.id);
  const atualizada = queries.atualizarStatusOrdem(o.id, 'Em manutenção', tec.id);
  assert.equal(atualizada.status, 'Em manutenção');
  assert.equal(atualizada.atualizado_por, tec.id);
  assert.equal(atualizada.criado_por, admin.id, 'o autor original nao muda');

  const log = db().prepare("SELECT * FROM log_alteracoes WHERE ordem_id = ? AND acao = 'STATUS'").all(o.id);
  assert.equal(log.length, 1);
  assert.match(log[0].detalhes, /Em manutenção/);

  for (const s of ['Pronto', 'Entregue']) assert.equal(queries.atualizarStatusOrdem(o.id, s, admin.id).status, s);
  assert.throws(() => queries.atualizarStatusOrdem(o.id, 'Inventado', admin.id), ErroValidacao);
  assert.throws(() => queries.atualizarStatusOrdem(9999, 'Pronto', admin.id), (e) => e instanceof ErroValidacao && /não encontrada/.test(e.message));
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM log_alteracoes').get().n, 4, 'tentativas invalidas nao deixam log');
  encerrar(amb);
});

test('pesquisa global: nome, telefone, CPF, IMEI, modelo e numero da OS, mesmo com parte do texto', () => {
  const { amb, admin } = iniciar();
  const a = queries.criarOrdemServico(os({ clienteNome: 'Joao da Silva', clienteTelefone: '85999990001', clienteCpf: '529.982.247-25', imei: '350111222333444', modelo: 'Galaxy S23' }), admin.id);
  const b = queries.criarOrdemServico(os({ clienteNome: 'Maria', clienteTelefone: '85888880002', imei: '999', modelo: 'iPhone 13' }), admin.id);
  const ids = (termo) => queries.pesquisarOrdens(termo).map((o) => o.id);

  assert.deepEqual(ids('joao'), [a.id]);
  assert.deepEqual(ids('9999'), [a.id]);
  assert.deepEqual(ids('52998224725'), [a.id]);
  assert.deepEqual(ids('350111'), [a.id]);
  assert.deepEqual(ids('galaxy'), [a.id]);
  assert.deepEqual(ids('iphone'), [b.id]);
  assert.deepEqual(ids(b.numero_os), [b.id]);
  assert.deepEqual(ids('OS-').sort(), [a.id, b.id].sort(), 'o prefixo do numero encontra todas');
  assert.equal(ids('nao-existe').length, 0);
  const r = queries.pesquisarOrdens('joao')[0];
  assert.deepEqual([r.cliente_nome, r.aparelho_modelo, r.cliente_telefone], ['Joao da Silva', 'Galaxy S23', '85999990001']);
  encerrar(amb);
});

test('painel: contagens por status e OS do dia', () => {
  const { amb, admin } = iniciar();
  const criar = (status, n) => queries.criarOrdemServico(os({ status, imei: String(n), modelo: `M${n}` }), admin.id);
  ['Recebido', 'Em análise', 'Em manutenção', 'Aguardando aprovação', 'Pronto', 'Pronto', 'Entregue', 'Cancelado'].forEach((s, i) => criar(s, i));
  const ind = queries.obterIndicadores();
  assert.equal(ind.abertas, 6, 'tudo que nao foi entregue nem cancelado');
  assert.equal(ind.concluidas, 2, 'prontas');
  assert.equal(ind.aguardandoPagamento, 1, 'aguardando aprovacao');
  assert.equal(ind.osDoDia, 8);
  assert.equal(ind.estoqueBaixo, 0);
  assert.equal('faturamentoDia' in ind || 'faturamentoMes' in ind, false, 'faturamento foi removido do painel');
  encerrar(amb);
});

test('relatorio mensal: conta por funcionario e mes (fronteira 31/01 x 01/02), lista as OS e inclui quem tem zero', () => {
  const { amb, admin, tec } = iniciar();
  const nova = (usuario, data, hora, n) => queries.criarOrdemServico(os({ data, hora, imei: String(n), modelo: `M${n}` }), usuario.id);
  nova(tec, '2026-01-31', '23:50', 1);
  nova(tec, '2026-02-01', '00:10', 2);
  nova(tec, '2026-02-15', '10:00', 3);
  nova(admin, '2026-02-20', '11:00', 4);

  const jan = queries.obterResumoFuncionariosPorMes('2026-01');
  const fev = queries.obterResumoFuncionariosPorMes('2026-02');
  assert.deepEqual(jan.map((f) => [f.nome, f.quantidade]), [['Ana Tecnica', 1], ['Dono', 0]]);
  assert.deepEqual(fev.map((f) => [f.nome, f.quantidade]), [['Ana Tecnica', 2], ['Dono', 1]]);
  assert.deepEqual(queries.obterResumoFuncionariosPorMes('2025-12').map((f) => f.quantidade), [0, 0]);

  const listaTec = queries.obterOrdensDoFuncionarioNoMes(tec.id, '2026-02');
  assert.deepEqual(listaTec.map((o) => o.data), ['2026-02-15', '2026-02-01'], 'mais recentes primeiro');
  assert.ok(listaTec.every((o) => o.cliente_nome && o.aparelho_modelo));
  assert.equal(queries.obterOrdensDoFuncionarioNoMes(admin.id, '2026-01').length, 0);
  encerrar(amb);
});

test('ErroValidacao vem do modulo compartilhado (a camada IPC depende disso)', () => {
  assert.equal(queries.ErroValidacao, ErroValidacao);
  assert.ok(new ErroValidacao('x') instanceof Error);
});
