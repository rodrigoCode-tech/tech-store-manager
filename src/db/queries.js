// src/db/queries.js
// Toda a logica de negocio do sistema (fora de cima do banco cru) vive aqui:
// geracao de numero de OS, busca "fuzzy" de clientes/aparelhos/ordens,
// reaproveitamento de cliente existente, CRUD de ordens de servico, etc.

const { getDb } = require('./database');
const { validarCpf, soDigitos } = require('../utils/documentos');

const { ErroValidacao } = require('../erros');

// Data e hora no fuso LOCAL da loja (nao UTC): uma OS aberta as 22h30 do dia 28
// precisa ficar no dia 28, senao o relatorio mensal e o "OS do dia" erram.
const dois = (n) => String(n).padStart(2, '0');
function dataLocal(d = new Date()) { return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`; }
function horaLocal(d = new Date()) { return `${dois(d.getHours())}:${dois(d.getMinutes())}`; }

// ---------- Numero de OS ----------
// Formato: OS-2026-000123  (reinicia a cada ano, nunca reutiliza numero)
function gerarNumeroOS() {
  const db = getDb();
  const ano = new Date().getFullYear().toString();
  const chave = `os_${ano}`;

  const tx = db.transaction(() => {
    let row = db.prepare('SELECT valor FROM contadores WHERE chave = ?').get(chave);
    if (!row) {
      db.prepare('INSERT INTO contadores (chave, valor) VALUES (?, 0)').run(chave);
      row = { valor: 0 };
    }
    const novoValor = row.valor + 1;
    db.prepare('UPDATE contadores SET valor = ? WHERE chave = ?').run(novoValor, chave);
    return novoValor;
  });

  const numero = tx();
  return `OS-${ano}-${String(numero).padStart(6, '0')}`;
}

// ---------- Clientes ----------

// Procura clientes existentes por nome parcial ou telefone parcial.
// Usado tanto na tela de historico quanto no autocomplete de "Nova OS".
function buscarClientes(termo) {
  const db = getDb();
  const like = `%${termo || ''}%`;
  return db
    .prepare(
      `SELECT * FROM clientes
       WHERE nome LIKE ? OR telefone LIKE ? OR cpf LIKE ?
       ORDER BY nome COLLATE NOCASE ASC
       LIMIT 50`
    )
    .all(like, like, like);
}

// Sugere um cliente ja cadastrado a partir de um telefone (busca exata/normalizada).
function encontrarClientePorTelefone(telefone) {
  const db = getDb();
  const normalizado = normalizarTelefone(telefone);
  if (!normalizado) return null;
  const todos = db.prepare('SELECT * FROM clientes WHERE telefone IS NOT NULL').all();
  return todos.find((c) => normalizarTelefone(c.telefone) === normalizado) || null;
}

function normalizarTelefone(telefone) {
  if (!telefone) return '';
  return telefone.replace(/\D/g, '');
}

function encontrarClientePorCpf(cpf) {
  const digitos = soDigitos(cpf);
  if (digitos.length !== 11) return null;
  const todos = getDb().prepare('SELECT * FROM clientes WHERE cpf IS NOT NULL').all();
  return todos.find((c) => soDigitos(c.cpf) === digitos) || null;
}

// Reaproveita o cliente existente (por telefone ou CPF) em vez de duplicar.
function criarOuReaproveitarCliente({ nome, telefone, cpf }) {
  const db = getDb();
  const nomeLimpo = String(nome || '').trim();
  if (!nomeLimpo) throw new ErroValidacao('Informe o nome do cliente.');

  let cpfLimpo = null;
  if (cpf && String(cpf).trim()) {
    if (!validarCpf(cpf)) throw new ErroValidacao('CPF inválido.');
    cpfLimpo = soDigitos(cpf);
  }

  const existente =
    (telefone ? encontrarClientePorTelefone(telefone) : null) ||
    (cpfLimpo ? encontrarClientePorCpf(cpfLimpo) : null);

  if (existente) {
    if (nomeLimpo !== existente.nome) {
      db.prepare('UPDATE clientes SET nome = ? WHERE id = ?').run(nomeLimpo, existente.id);
      existente.nome = nomeLimpo;
    }
    if (cpfLimpo && !existente.cpf) {
      db.prepare('UPDATE clientes SET cpf = ? WHERE id = ?').run(cpfLimpo, existente.id);
      existente.cpf = cpfLimpo;
    }
    return { cliente: existente, reaproveitado: true };
  }
  const info = db
    .prepare('INSERT INTO clientes (nome, telefone, cpf) VALUES (?, ?, ?)')
    .run(nomeLimpo, telefone ? String(telefone).trim() : null, cpfLimpo);
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ?').get(info.lastInsertRowid);
  return { cliente, reaproveitado: false };
}

function obterClienteComHistorico(clienteId) {
  const db = getDb();
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ?').get(clienteId);
  if (!cliente) return null;

  const aparelhos = db
    .prepare('SELECT * FROM aparelhos WHERE cliente_id = ? ORDER BY criado_em DESC')
    .all(clienteId);

  const ordens = db
    .prepare(
      `SELECT os.*, a.modelo AS aparelho_modelo, a.imei AS aparelho_imei
       FROM ordens_servico os
       JOIN aparelhos a ON a.id = os.aparelho_id
       WHERE os.cliente_id = ?
       ORDER BY os.data DESC, os.hora DESC`
    )
    .all(clienteId);

  return { cliente, aparelhos, ordens };
}

// ---------- Aparelhos ----------

function criarOuReaproveitarAparelho({ clienteId, modelo, imei }) {
  const db = getDb();
  if (imei && imei.trim()) {
    const existente = db
      .prepare('SELECT * FROM aparelhos WHERE cliente_id = ? AND imei = ?')
      .get(clienteId, imei.trim());
    if (existente) return { aparelho: existente, reaproveitado: true };
  }
  const info = db
    .prepare('INSERT INTO aparelhos (cliente_id, modelo, imei) VALUES (?, ?, ?)')
    .run(clienteId, modelo.trim(), imei ? imei.trim() : null);
  const aparelho = db.prepare('SELECT * FROM aparelhos WHERE id = ?').get(info.lastInsertRowid);
  return { aparelho, reaproveitado: false };
}

// ---------- Ordens de servico ----------

const FORMAS_PAGAMENTO = ['Dinheiro', 'PIX', 'Cartão de débito', 'Cartão de crédito', 'Outro'];
const STATUS_VALIDOS = ['Recebido', 'Em análise', 'Aguardando aprovação', 'Em manutenção', 'Pronto', 'Entregue', 'Cancelado'];

function validarPayloadOS(p) {
  if (!String(p.clienteNome || '').trim()) throw new ErroValidacao('Informe o nome do cliente.');
  if (!String(p.modelo || '').trim()) throw new ErroValidacao('Informe o modelo do aparelho.');
  if (!String(p.tipoServico || '').trim()) throw new ErroValidacao('Informe o tipo de serviço.');
  const valor = Number(p.valor);
  if (!Number.isFinite(valor) || valor < 0) throw new ErroValidacao('Informe um valor de serviço válido.');
  if (p.formaPagamento && !FORMAS_PAGAMENTO.includes(p.formaPagamento)) throw new ErroValidacao('Forma de pagamento inválida.');
  if (p.status && !STATUS_VALIDOS.includes(p.status)) throw new ErroValidacao('Status inválido.');
}

function criarOrdemServico(payload, usuarioId) {
  validarPayloadOS(payload);
  const db = getDb();

  const tx = db.transaction(() => {
    const { cliente } = criarOuReaproveitarCliente({
      nome: payload.clienteNome,
      telefone: payload.clienteTelefone,
      cpf: payload.clienteCpf
    });
    const { aparelho } = criarOuReaproveitarAparelho({
      clienteId: cliente.id,
      modelo: payload.modelo,
      imei: payload.imei
    });

    const numeroOS = gerarNumeroOS();
    const agora = new Date();
    const data = payload.data || dataLocal(agora);
    const hora = payload.hora || horaLocal(agora);

    const info = db
      .prepare(
        `INSERT INTO ordens_servico (
          numero_os, cliente_id, aparelho_id, data, hora,
          possui_chip, tela_trincada, traseira_trincada, camera_trincada, observacoes_aparelho, senha_aparelho,
          tipo_servico, descricao_servico, valor, forma_pagamento,
          status, observacoes, criado_por, atualizado_por
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        numeroOS,
        cliente.id,
        aparelho.id,
        data,
        hora,
        payload.possuiChip ? 1 : 0,
        payload.telaTrincada ? 1 : 0,
        payload.traseiraTrincada ? 1 : 0,
        payload.cameraTrincada ? 1 : 0,
        payload.observacoesAparelho || null,
        payload.senhaAparelho || null,
        payload.tipoServico,
        payload.descricaoServico || null,
        Number(payload.valor) || 0,
        payload.formaPagamento || 'Dinheiro',
        payload.status || 'Recebido',
        payload.observacoes || null,
        usuarioId || null,
        usuarioId || null
      );

    registrarLog(db, {
      ordemId: info.lastInsertRowid,
      usuarioId,
      acao: 'CRIACAO',
      detalhes: `OS ${numeroOS} criada`
    });

    return obterOrdemPorId(info.lastInsertRowid);
  });

  return tx();
}

function obterOrdemPorId(ordemId) {
  const db = getDb();
  return db
    .prepare(
      `SELECT os.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
              a.modelo AS aparelho_modelo, a.imei AS aparelho_imei,
              uc.nome AS criado_por_nome
       FROM ordens_servico os
       JOIN clientes c ON c.id = os.cliente_id
       JOIN aparelhos a ON a.id = os.aparelho_id
       LEFT JOIN usuarios uc ON uc.id = os.criado_por
       WHERE os.id = ?`
    )
    .get(ordemId);
}

function atualizarStatusOrdem(ordemId, novoStatus, usuarioId) {
  if (!STATUS_VALIDOS.includes(novoStatus)) throw new ErroValidacao('Status inválido.');
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM ordens_servico WHERE id = ?').get(ordemId)) {
    throw new ErroValidacao('Ordem de serviço não encontrada.');
  }
  db.prepare(
    `UPDATE ordens_servico
     SET status = ?, atualizado_por = ?, atualizado_em = datetime('now','localtime')
     WHERE id = ?`
  ).run(novoStatus, usuarioId || null, ordemId);

  registrarLog(db, {
    ordemId,
    usuarioId,
    acao: 'STATUS',
    detalhes: `Status alterado para ${novoStatus}`
  });

  return obterOrdemPorId(ordemId);
}

// Busca "global" usada na tela de Pesquisa/Historico: nome, telefone, IMEI, modelo ou numero da OS.
function pesquisarOrdens(termo) {
  const db = getDb();
  const like = `%${termo || ''}%`;
  return db
    .prepare(
      `SELECT os.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone,
              a.modelo AS aparelho_modelo, a.imei AS aparelho_imei
       FROM ordens_servico os
       JOIN clientes c ON c.id = os.cliente_id
       JOIN aparelhos a ON a.id = os.aparelho_id
       WHERE c.nome LIKE ?
          OR c.telefone LIKE ?
          OR c.cpf LIKE ?
          OR a.imei LIKE ?
          OR a.modelo LIKE ?
          OR os.numero_os LIKE ?
       ORDER BY os.data DESC, os.hora DESC
       LIMIT 200`
    )
    .all(like, like, like, like, like, like);
}

function registrarLog(db, { ordemId, usuarioId, acao, detalhes }) {
  db.prepare(
    'INSERT INTO log_alteracoes (ordem_id, usuario_id, acao, detalhes) VALUES (?, ?, ?, ?)'
  ).run(ordemId || null, usuarioId || null, acao, detalhes || null);
}

// ---------- Dashboard ----------

function obterIndicadores() {
  const db = getDb();
  const hoje = dataLocal();

  const abertas = db
    .prepare(
      `SELECT COUNT(*) AS n FROM ordens_servico WHERE status NOT IN ('Entregue', 'Cancelado')`
    )
    .get().n;
  const concluidas = db
    .prepare(`SELECT COUNT(*) AS n FROM ordens_servico WHERE status = 'Pronto'`)
    .get().n;
  const aguardandoPagamento = db
    .prepare(`SELECT COUNT(*) AS n FROM ordens_servico WHERE status = 'Aguardando aprovação'`)
    .get().n;
  const osDoDia = db
    .prepare(`SELECT COUNT(*) AS n FROM ordens_servico WHERE data = ?`)
    .get(hoje).n;

  const estoqueBaixo = db
    .prepare('SELECT COUNT(*) AS n FROM produtos WHERE ativo = 1 AND estoque_atual <= estoque_minimo')
    .get().n;

  return { abertas, concluidas, aguardandoPagamento, osDoDia, estoqueBaixo };
}

// ---------- Relatorio por funcionario (quem pegou cada OS, por mes) ----------

// mesAno no formato 'YYYY-MM'. Conta quantas OS cada usuario abriu naquele
// mes, com base na data da propria ordem de servico (nao na data de hoje),
// entao um mes ja fechado continua consultavel normalmente depois.
function obterResumoFuncionariosPorMes(mesAno) {
  const db = getDb();
  return db
    .prepare(
      `SELECT u.id, u.nome, u.papel, u.ativo,
              COUNT(os.id) AS quantidade
       FROM usuarios u
       LEFT JOIN ordens_servico os
         ON os.criado_por = u.id AND strftime('%Y-%m', os.data) = ?
       GROUP BY u.id
       HAVING u.ativo = 1 OR COUNT(os.id) > 0
       ORDER BY quantidade DESC, u.nome COLLATE NOCASE ASC`
    )
    .all(mesAno);
}

function obterOrdensDoFuncionarioNoMes(usuarioId, mesAno) {
  const db = getDb();
  return db
    .prepare(
      `SELECT os.*, c.nome AS cliente_nome, a.modelo AS aparelho_modelo
       FROM ordens_servico os
       JOIN clientes c ON c.id = os.cliente_id
       JOIN aparelhos a ON a.id = os.aparelho_id
       WHERE os.criado_por = ? AND strftime('%Y-%m', os.data) = ?
       ORDER BY os.data DESC, os.hora DESC`
    )
    .all(usuarioId, mesAno);
}

module.exports = {
  ErroValidacao,
  encontrarClientePorCpf,
  gerarNumeroOS,
  buscarClientes,
  encontrarClientePorTelefone,
  criarOuReaproveitarCliente,
  obterClienteComHistorico,
  criarOuReaproveitarAparelho,
  criarOrdemServico,
  obterOrdemPorId,
  atualizarStatusOrdem,
  pesquisarOrdens,
  obterIndicadores,
  obterResumoFuncionariosPorMes,
  obterOrdensDoFuncionarioNoMes
};
