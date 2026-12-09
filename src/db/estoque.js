// src/db/estoque.js
// Controle de estoque. REGRA DE OURO: estoque_atual so muda por aqui, e toda
// mudanca gera uma linha em estoque_movimentacoes (anterior, posterior, quem,
// por que). Assim o historico sempre "fecha": a soma das movimentacoes de um
// produto e igual ao estoque atual.
//
// `movimentar` roda DENTRO da transacao de quem chama. A venda do PDV (fase 4)
// vai usa-la na mesma transacao da venda/pagamento/caixa: se algo falhar,
// o estoque volta junto.

const { getDb } = require('./database');
const auditoria = require('./auditoria');
const { ErroValidacao } = require('../erros');

const TIPOS = ['Entrada', 'Saída por venda', 'Ajuste', 'Devolução', 'Perda', 'Cancelamento'];
// Sinal obrigatorio de cada tipo (Ajuste pode ser + ou -).
const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Cancelamento': 1, 'Saída por venda': -1, 'Perda': -1 };
const LIMITE_QUANTIDADE = 1000000;
const LIMITE_CUSTO_CENTAVOS = 100000000; // R$ 1.000.000,00

function agoraSql() { return "datetime('now', 'localtime')"; }

function permitirNegativo(db) {
  const row = db.prepare("SELECT valor FROM config WHERE chave = 'permitir_estoque_negativo'").get();
  return !!row && row.valor === '1';
}

function inteiro(valor, campo, { min = 0, max = LIMITE_QUANTIDADE } = {}) {
  const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : valor;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ErroValidacao(`${campo} inválido(a). Informe um número inteiro${min > 0 ? ' maior que zero' : ''}.`);
  }
  return n;
}

function textoOpcional(v, max, campo) {
  const t = String(v == null ? '' : v).trim();
  if (t.length > max) throw new ErroValidacao(`${campo} deve ter no máximo ${max} caracteres.`);
  return t || null;
}

// Baixo nivel. `delta` tem sinal. Retorna a movimentacao registrada.
function movimentar(db, {
  produtoId, tipo, delta, custoUnitarioCentavos = null, fornecedorId = null,
  motivo = null, usuario = null, referenciaTipo = null, referenciaId = null
}) {
  if (!TIPOS.includes(tipo)) throw new ErroValidacao('Tipo de movimentação inválido.');
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > LIMITE_QUANTIDADE) {
    throw new ErroValidacao('Quantidade inválida.');
  }
  if (SINAL[tipo] && Math.sign(delta) !== SINAL[tipo]) {
    throw new Error(`Erro interno: movimentação "${tipo}" com sinal incorreto.`);
  }

  const produto = db.prepare('SELECT id, nome, estoque_atual FROM produtos WHERE id = ?').get(Number(produtoId));
  if (!produto) throw new ErroValidacao('Produto não encontrado.');

  const anterior = produto.estoque_atual;
  const posterior = anterior + delta;
  if (posterior < 0 && !permitirNegativo(db)) {
    throw new ErroValidacao(
      `Estoque insuficiente para "${produto.nome}": disponível ${anterior}, solicitado ${Math.abs(delta)}.`
    );
  }

  db.prepare(`UPDATE produtos SET estoque_atual = ?, atualizado_em = ${agoraSql()} WHERE id = ?`).run(posterior, produto.id);
  const info = db.prepare(
    `INSERT INTO estoque_movimentacoes
       (produto_id, tipo, quantidade, estoque_anterior, estoque_posterior, custo_unitario_centavos,
        fornecedor_id, usuario_id, usuario_nome, motivo, referencia_tipo, referencia_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    produto.id, tipo, delta, anterior, posterior, custoUnitarioCentavos, fornecedorId,
    usuario && usuario.id != null ? usuario.id : null, usuario && usuario.nome ? usuario.nome : null,
    motivo, referenciaTipo, referenciaId
  );

  return {
    id: Number(info.lastInsertRowid), produtoId: produto.id, produtoNome: produto.nome,
    tipo, quantidade: delta, estoqueAnterior: anterior, estoquePosterior: posterior
  };
}

// ---------------------------------------------------------------------------
// Operacoes de tela
// ---------------------------------------------------------------------------

// Entrada de mercadoria. Se o custo unitario for informado, ele vira o custo
// atual do produto (ultimo custo de compra); a movimentacao guarda o custo
// praticado nessa entrada para sempre.
function registrarEntrada(dados, usuario) {
  const db = getDb();
  const quantidade = inteiro(dados.quantidade, 'Quantidade', { min: 1 });
  const custo = dados.custoUnitarioCentavos == null || dados.custoUnitarioCentavos === ''
    ? null
    : inteiro(dados.custoUnitarioCentavos, 'Custo unitário', { min: 0, max: LIMITE_CUSTO_CENTAVOS });
  const motivo = textoOpcional(dados.motivo, 200, 'Observação') || 'Compra';

  let fornecedorId = null;
  if (dados.fornecedorId != null && dados.fornecedorId !== '') {
    fornecedorId = inteiro(dados.fornecedorId, 'Fornecedor', { min: 1, max: Number.MAX_SAFE_INTEGER });
    if (!db.prepare('SELECT 1 FROM fornecedores WHERE id = ? AND ativo = 1').get(fornecedorId)) {
      throw new ErroValidacao('Fornecedor não encontrado ou inativo.');
    }
  }

  return db.transaction(() => {
    const produto = db.prepare('SELECT * FROM produtos WHERE id = ?').get(Number(dados.produtoId));
    if (!produto) throw new ErroValidacao('Produto não encontrado.');
    if (!produto.ativo) throw new ErroValidacao('Este produto está inativo. Reative-o antes de dar entrada.');

    const mov = movimentar(db, {
      produtoId: produto.id, tipo: 'Entrada', delta: quantidade,
      custoUnitarioCentavos: custo, fornecedorId, motivo, usuario
    });

    if (custo !== null && custo !== produto.custo_centavos) {
      db.prepare(`UPDATE produtos SET custo_centavos = ?, atualizado_em = ${agoraSql()} WHERE id = ?`).run(custo, produto.id);
      auditoria.registrar(db, {
        usuario, acao: 'produto.alterar_preco', entidade: 'produtos', entidadeId: produto.id,
        detalhes: { nome: produto.nome, custo: { de: produto.custo_centavos, para: custo }, origem: 'entrada_de_estoque' }
      });
    }
    return mov;
  })();
}

// Ajuste de inventario: o operador informa a contagem real; o sistema calcula a diferenca.
function ajustarEstoque(dados, usuario) {
  const db = getDb();
  const novo = inteiro(dados.novoEstoque, 'Novo estoque', { min: 0 });
  const motivo = textoOpcional(dados.motivo, 200, 'Motivo');
  if (!motivo || motivo.length < 3) throw new ErroValidacao('Informe o motivo do ajuste.');

  return db.transaction(() => {
    const produto = db.prepare('SELECT id, nome, estoque_atual FROM produtos WHERE id = ?').get(Number(dados.produtoId));
    if (!produto) throw new ErroValidacao('Produto não encontrado.');
    const delta = novo - produto.estoque_atual;
    if (delta === 0) throw new ErroValidacao(`O estoque de "${produto.nome}" já é ${novo}. Nada a ajustar.`);

    const mov = movimentar(db, { produtoId: produto.id, tipo: 'Ajuste', delta, motivo, usuario });
    auditoria.registrar(db, {
      usuario, acao: 'estoque.ajustar', entidade: 'produtos', entidadeId: produto.id,
      detalhes: { nome: produto.nome, de: mov.estoqueAnterior, para: mov.estoquePosterior, motivo }
    });
    return mov;
  })();
}

// Perda (quebra, furto, vencimento...): baixa a quantidade informada.
function registrarPerda(dados, usuario) {
  const db = getDb();
  const quantidade = inteiro(dados.quantidade, 'Quantidade', { min: 1 });
  const motivo = textoOpcional(dados.motivo, 200, 'Motivo');
  if (!motivo || motivo.length < 3) throw new ErroValidacao('Informe o motivo da perda.');

  return db.transaction(() => {
    const mov = movimentar(db, { produtoId: dados.produtoId, tipo: 'Perda', delta: -quantidade, motivo, usuario });
    auditoria.registrar(db, {
      usuario, acao: 'estoque.perda', entidade: 'produtos', entidadeId: mov.produtoId,
      detalhes: { nome: mov.produtoNome, quantidade, de: mov.estoqueAnterior, para: mov.estoquePosterior, motivo }
    });
    return mov;
  })();
}

function listarMovimentacoes({ produtoId, tipo, de, ate, limite = 200, offset = 0 } = {}) {
  const filtros = [];
  const params = [];
  if (produtoId) { filtros.push('m.produto_id = ?'); params.push(Number(produtoId)); }
  if (tipo && TIPOS.includes(tipo)) { filtros.push('m.tipo = ?'); params.push(tipo); }
  if (de && /^\d{4}-\d{2}-\d{2}$/.test(de)) { filtros.push('date(m.criado_em) >= ?'); params.push(de); }
  if (ate && /^\d{4}-\d{2}-\d{2}$/.test(ate)) { filtros.push('date(m.criado_em) <= ?'); params.push(ate); }
  const where = filtros.length ? 'WHERE ' + filtros.join(' AND ') : '';
  params.push(Math.min(Math.max(Number(limite) || 200, 1), 500), Math.max(Number(offset) || 0, 0));
  return getDb()
    .prepare(
      `SELECT m.*, p.nome AS produto_nome, p.sku AS produto_sku, f.nome AS fornecedor_nome
       FROM estoque_movimentacoes m
       JOIN produtos p ON p.id = m.produto_id
       LEFT JOIN fornecedores f ON f.id = m.fornecedor_id
       ${where}
       ORDER BY m.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params);
}

// ---------------------------------------------------------------------------
// Configuracao administrativa
// ---------------------------------------------------------------------------

function obterConfig() {
  return { permitirNegativo: permitirNegativo(getDb()) };
}

function salvarConfig({ permitirNegativo: valor }, usuario) {
  const db = getDb();
  const novo = valor ? '1' : '0';
  return db.transaction(() => {
    const antes = permitirNegativo(db);
    db.prepare("INSERT INTO config (chave, valor) VALUES ('permitir_estoque_negativo', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(novo);
    if (antes !== (novo === '1')) {
      auditoria.registrar(db, {
        usuario, acao: 'estoque.configurar', entidade: 'config',
        detalhes: { permitirNegativo: { de: antes, para: novo === '1' } }
      });
    }
    return obterConfig();
  })();
}

module.exports = {
  TIPOS, movimentar, registrarEntrada, ajustarEstoque, registrarPerda,
  listarMovimentacoes, obterConfig, salvarConfig
};
