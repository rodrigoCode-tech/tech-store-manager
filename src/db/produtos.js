// src/db/produtos.js
// Produtos, categorias e fornecedores.
// - dinheiro em centavos inteiros
// - nada e apagado: produto/categoria/fornecedor sao ativados/inativados
// - estoque_atual NAO e editavel aqui (so via src/db/estoque.js)
// - SKU e codigo de barras unicos (vazio vira NULL)

const { getDb } = require('./database');
const auditoria = require('./auditoria');
const estoque = require('./estoque');
const { ErroValidacao } = require('../erros');

const UNIDADES = ['un', 'par', 'cx', 'kit', 'm'];
const LIMITE_PRECO_CENTAVOS = 100000000; // R$ 1.000.000,00
const LIMITE_ESTOQUE = 1000000;
const REGEX_SKU = /^[A-Za-z0-9._\-\/#+]{1,40}$/;
const REGEX_BARRAS = /^[A-Za-z0-9-]{3,40}$/;

const agora = "datetime('now', 'localtime')";

function opcional(v, max, campo) {
  const t = String(v == null ? '' : v).trim();
  if (t.length > max) throw new ErroValidacao(`${campo} deve ter no máximo ${max} caracteres.`);
  return t || null;
}

function centavos(v, campo) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < 0 || n > LIMITE_PRECO_CENTAVOS) {
    throw new ErroValidacao(`${campo} inválido. Informe um valor entre R$ 0,00 e R$ 1.000.000,00.`);
  }
  return n;
}

function inteiroNaoNegativo(v, campo, max = LIMITE_ESTOQUE) {
  const n = v === undefined || v === null || v === '' ? 0 : (typeof v === 'string' ? Number(v) : v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new ErroValidacao(`${campo} inválido. Informe um número inteiro maior ou igual a zero.`);
  return n;
}

// ---------------------------------------------------------------------------
// Categorias
// ---------------------------------------------------------------------------

function listarCategorias({ incluirInativas = false } = {}) {
  return getDb()
    .prepare(
      `SELECT c.id, c.nome, c.ativo, COUNT(p.id) AS total_produtos
       FROM categorias c LEFT JOIN produtos p ON p.categoria_id = c.id
       ${incluirInativas ? '' : 'WHERE c.ativo = 1'}
       GROUP BY c.id
       ORDER BY c.nome COLLATE NOCASE`
    )
    .all();
}

function validarNomeCategoria(nome) {
  const n = String(nome || '').trim();
  if (n.length < 2 || n.length > 40) throw new ErroValidacao('O nome da categoria deve ter de 2 a 40 caracteres.');
  return n;
}

function criarCategoria(nome, usuario) {
  const db = getDb();
  const n = validarNomeCategoria(nome);
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM categorias WHERE nome = ? COLLATE NOCASE').get(n)) {
      throw new ErroValidacao('Já existe uma categoria com esse nome.');
    }
    const info = db.prepare('INSERT INTO categorias (nome) VALUES (?)').run(n);
    auditoria.registrar(db, { usuario, acao: 'categoria.criar', entidade: 'categorias', entidadeId: info.lastInsertRowid, detalhes: { nome: n } });
    return { ok: true, id: Number(info.lastInsertRowid) };
  })();
}

function renomearCategoria(id, nome, usuario) {
  const db = getDb();
  const n = validarNomeCategoria(nome);
  return db.transaction(() => {
    const atual = db.prepare('SELECT * FROM categorias WHERE id = ?').get(Number(id));
    if (!atual) throw new ErroValidacao('Categoria não encontrada.');
    if (db.prepare('SELECT 1 FROM categorias WHERE nome = ? COLLATE NOCASE AND id <> ?').get(n, atual.id)) {
      throw new ErroValidacao('Já existe uma categoria com esse nome.');
    }
    db.prepare('UPDATE categorias SET nome = ? WHERE id = ?').run(n, atual.id);
    auditoria.registrar(db, { usuario, acao: 'categoria.renomear', entidade: 'categorias', entidadeId: atual.id, detalhes: { de: atual.nome, para: n } });
    return { ok: true };
  })();
}

function alternarAtivoCategoria(id, ativo, usuario) {
  const db = getDb();
  return db.transaction(() => {
    const atual = db.prepare('SELECT * FROM categorias WHERE id = ?').get(Number(id));
    if (!atual) throw new ErroValidacao('Categoria não encontrada.');
    db.prepare('UPDATE categorias SET ativo = ? WHERE id = ?').run(ativo ? 1 : 0, atual.id);
    auditoria.registrar(db, { usuario, acao: ativo ? 'categoria.ativar' : 'categoria.inativar', entidade: 'categorias', entidadeId: atual.id, detalhes: { nome: atual.nome } });
    return { ok: true };
  })();
}

// ---------------------------------------------------------------------------
// Fornecedores
// ---------------------------------------------------------------------------

function listarFornecedores({ incluirInativos = false } = {}) {
  return getDb()
    .prepare(`SELECT * FROM fornecedores ${incluirInativos ? '' : 'WHERE ativo = 1'} ORDER BY nome COLLATE NOCASE`)
    .all();
}

function salvarFornecedor(dados, usuario) {
  const db = getDb();
  const nome = String(dados.nome || '').trim();
  if (nome.length < 2 || nome.length > 80) throw new ErroValidacao('O nome do fornecedor deve ter de 2 a 80 caracteres.');
  const email = opcional(dados.email, 120, 'E-mail');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroValidacao('E-mail do fornecedor inválido.');
  const valores = [nome, opcional(dados.telefone, 30, 'Telefone'), email, opcional(dados.observacoes, 300, 'Observações')];

  return db.transaction(() => {
    if (dados.id) {
      const atual = db.prepare('SELECT * FROM fornecedores WHERE id = ?').get(Number(dados.id));
      if (!atual) throw new ErroValidacao('Fornecedor não encontrado.');
      db.prepare('UPDATE fornecedores SET nome = ?, telefone = ?, email = ?, observacoes = ? WHERE id = ?').run(...valores, atual.id);
      auditoria.registrar(db, { usuario, acao: 'fornecedor.alterar', entidade: 'fornecedores', entidadeId: atual.id, detalhes: { nome } });
      return { ok: true, id: atual.id };
    }
    const info = db.prepare('INSERT INTO fornecedores (nome, telefone, email, observacoes) VALUES (?, ?, ?, ?)').run(...valores);
    auditoria.registrar(db, { usuario, acao: 'fornecedor.criar', entidade: 'fornecedores', entidadeId: info.lastInsertRowid, detalhes: { nome } });
    return { ok: true, id: Number(info.lastInsertRowid) };
  })();
}

function alternarAtivoFornecedor(id, ativo, usuario) {
  const db = getDb();
  return db.transaction(() => {
    const atual = db.prepare('SELECT * FROM fornecedores WHERE id = ?').get(Number(id));
    if (!atual) throw new ErroValidacao('Fornecedor não encontrado.');
    db.prepare('UPDATE fornecedores SET ativo = ? WHERE id = ?').run(ativo ? 1 : 0, atual.id);
    auditoria.registrar(db, { usuario, acao: ativo ? 'fornecedor.ativar' : 'fornecedor.inativar', entidade: 'fornecedores', entidadeId: atual.id, detalhes: { nome: atual.nome } });
    return { ok: true };
  })();
}

// ---------------------------------------------------------------------------
// Produtos
// ---------------------------------------------------------------------------

// Valida e normaliza. `idAtual` = produto em edicao (para a checagem de duplicidade).
function validarProduto(d, idAtual = null) {
  const db = getDb();
  const nome = String(d.nome || '').trim();
  if (nome.length < 2 || nome.length > 120) throw new ErroValidacao('O nome do produto deve ter de 2 a 120 caracteres.');

  const skuTxt = String(d.sku == null ? '' : d.sku).trim();
  if (skuTxt && !REGEX_SKU.test(skuTxt)) throw new ErroValidacao('SKU inválido. Use letras, números e . _ - / # + (até 40 caracteres, sem espaços).');
  const sku = skuTxt || null;

  const barrasTxt = String(d.codigoBarras == null ? '' : d.codigoBarras).trim();
  if (barrasTxt && !REGEX_BARRAS.test(barrasTxt)) throw new ErroValidacao('Código de barras inválido. Use de 3 a 40 letras, números ou hífen.');
  const codigoBarras = barrasTxt || null;

  const duplicado = (coluna, valor, extra = '') =>
    db.prepare(`SELECT id, nome FROM produtos WHERE ${coluna} = ? ${extra} AND id <> ?`).get(valor, idAtual || 0);
  if (sku) {
    const outro = duplicado('sku', sku, 'COLLATE NOCASE');
    if (outro) throw new ErroValidacao(`Já existe um produto com o SKU "${sku}" (${outro.nome}).`);
  }
  if (codigoBarras) {
    const outro = duplicado('codigo_barras', codigoBarras);
    if (outro) throw new ErroValidacao(`Já existe um produto com esse código de barras (${outro.nome}).`);
  }

  let categoriaId = d.categoriaId == null || d.categoriaId === '' ? null : Number(d.categoriaId);
  if (categoriaId === null) {
    const outros = db.prepare("SELECT id FROM categorias WHERE nome = 'Outros' COLLATE NOCASE AND ativo = 1").get();
    if (!outros) throw new ErroValidacao('Selecione a categoria do produto.');
    categoriaId = outros.id;
  }
  const cat = db.prepare('SELECT id, ativo FROM categorias WHERE id = ?').get(categoriaId);
  if (!cat) throw new ErroValidacao('Categoria não encontrada.');
  if (!cat.ativo && !(idAtual && db.prepare('SELECT 1 FROM produtos WHERE id = ? AND categoria_id = ?').get(idAtual, categoriaId))) {
    throw new ErroValidacao('Esta categoria está inativa.');
  }

  const unidade = d.unidade ? String(d.unidade) : 'un';
  if (!UNIDADES.includes(unidade)) throw new ErroValidacao('Unidade inválida.');

  return {
    nome, sku, codigo_barras: codigoBarras, categoria_id: categoriaId,
    marca: opcional(d.marca, 60, 'Marca'),
    modelo: opcional(d.modelo, 80, 'Modelo/Referência'),
    descricao: opcional(d.descricao, 500, 'Descrição'),
    custo_centavos: centavos(d.custoCentavos == null ? 0 : d.custoCentavos, 'Custo'),
    preco_centavos: centavos(d.precoCentavos == null ? 0 : d.precoCentavos, 'Preço de venda'),
    estoque_minimo: inteiroNaoNegativo(d.estoqueMinimo, 'Estoque mínimo'),
    unidade
  };
}

function criarProduto(dados, usuario) {
  const db = getDb();
  const estoqueInicial = inteiroNaoNegativo(dados.estoqueInicial, 'Estoque inicial');
  return db.transaction(() => {
    const v = validarProduto(dados);
    const info = db.prepare(
      `INSERT INTO produtos (nome, sku, codigo_barras, categoria_id, marca, modelo, descricao,
                             custo_centavos, preco_centavos, estoque_minimo, unidade)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(v.nome, v.sku, v.codigo_barras, v.categoria_id, v.marca, v.modelo, v.descricao,
      v.custo_centavos, v.preco_centavos, v.estoque_minimo, v.unidade);
    const id = Number(info.lastInsertRowid);

    if (estoqueInicial > 0) {
      estoque.movimentar(db, { produtoId: id, tipo: 'Entrada', delta: estoqueInicial, custoUnitarioCentavos: v.custo_centavos || null, motivo: 'Estoque inicial', usuario });
    }
    auditoria.registrar(db, {
      usuario, acao: 'produto.criar', entidade: 'produtos', entidadeId: id,
      detalhes: { nome: v.nome, sku: v.sku, preco: v.preco_centavos, custo: v.custo_centavos, estoqueInicial }
    });
    return { ok: true, id };
  })();
}

const CAMPOS_COMPARAVEIS = ['nome', 'sku', 'codigo_barras', 'categoria_id', 'marca', 'modelo', 'descricao', 'estoque_minimo', 'unidade'];

function atualizarProduto(id, dados, usuario) {
  const db = getDb();
  return db.transaction(() => {
    const atual = db.prepare('SELECT * FROM produtos WHERE id = ?').get(Number(id));
    if (!atual) throw new ErroValidacao('Produto não encontrado.');
    const v = validarProduto(dados, atual.id);

    db.prepare(
      `UPDATE produtos
       SET nome = ?, sku = ?, codigo_barras = ?, categoria_id = ?, marca = ?, modelo = ?, descricao = ?,
           custo_centavos = ?, preco_centavos = ?, estoque_minimo = ?, unidade = ?, atualizado_em = ${agora}
       WHERE id = ?`
    ).run(v.nome, v.sku, v.codigo_barras, v.categoria_id, v.marca, v.modelo, v.descricao,
      v.custo_centavos, v.preco_centavos, v.estoque_minimo, v.unidade, atual.id);

    const mudouPreco = v.preco_centavos !== atual.preco_centavos;
    const mudouCusto = v.custo_centavos !== atual.custo_centavos;
    if (mudouPreco || mudouCusto) {
      auditoria.registrar(db, {
        usuario, acao: 'produto.alterar_preco', entidade: 'produtos', entidadeId: atual.id,
        detalhes: {
          nome: v.nome,
          ...(mudouPreco ? { preco: { de: atual.preco_centavos, para: v.preco_centavos } } : {}),
          ...(mudouCusto ? { custo: { de: atual.custo_centavos, para: v.custo_centavos } } : {})
        }
      });
    }
    const campos = CAMPOS_COMPARAVEIS.filter((c) => (v[c] ?? null) !== (atual[c] ?? null));
    if (campos.length) {
      auditoria.registrar(db, { usuario, acao: 'produto.alterar', entidade: 'produtos', entidadeId: atual.id, detalhes: { nome: v.nome, campos } });
    }
    return { ok: true };
  })();
}

function alternarAtivoProduto(id, ativo, usuario) {
  const db = getDb();
  return db.transaction(() => {
    const atual = db.prepare('SELECT * FROM produtos WHERE id = ?').get(Number(id));
    if (!atual) throw new ErroValidacao('Produto não encontrado.');
    db.prepare(`UPDATE produtos SET ativo = ?, atualizado_em = ${agora} WHERE id = ?`).run(ativo ? 1 : 0, atual.id);
    auditoria.registrar(db, { usuario, acao: ativo ? 'produto.ativar' : 'produto.inativar', entidade: 'produtos', entidadeId: atual.id, detalhes: { nome: atual.nome } });
    return { ok: true };
  })();
}

const SELECT_PRODUTO = `
  SELECT p.*, c.nome AS categoria_nome,
         CASE WHEN p.estoque_atual <= p.estoque_minimo THEN 1 ELSE 0 END AS estoque_baixo
  FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id`;

function obterProduto(id) {
  return getDb().prepare(`${SELECT_PRODUTO} WHERE p.id = ?`).get(Number(id)) || null;
}

// Para leitor de codigo de barras: correspondencia EXATA por codigo de barras
// ou SKU. Quem chama decide o que fazer com produto inativo.
function obterPorCodigo(codigo) {
  const c = String(codigo || '').trim();
  if (!c) return null;
  const db = getDb();
  return (
    db.prepare(`${SELECT_PRODUTO} WHERE p.codigo_barras = ?`).get(c) ||
    db.prepare(`${SELECT_PRODUTO} WHERE p.sku = ? COLLATE NOCASE`).get(c) ||
    null
  );
}

const escaparLike = (t) => t.replace(/[\\%_]/g, (m) => '\\' + m);

// Busca parcial por varias palavras: cada palavra precisa aparecer em algum
// dos campos (nome, SKU, codigo de barras, marca, modelo, categoria).
function buscarProdutos({ termo = '', categoriaId, status = 'ativos', apenasEstoqueBaixo = false, limite = 100, offset = 0 } = {}) {
  const filtros = [];
  const params = [];
  if (status === 'ativos') filtros.push('p.ativo = 1');
  else if (status === 'inativos') filtros.push('p.ativo = 0');
  if (categoriaId) { filtros.push('p.categoria_id = ?'); params.push(Number(categoriaId)); }
  if (apenasEstoqueBaixo) filtros.push('p.estoque_atual <= p.estoque_minimo');

  for (const palavra of String(termo || '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
    const like = `%${escaparLike(palavra)}%`;
    filtros.push(`(p.nome LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.codigo_barras LIKE ? ESCAPE '\\'
                   OR p.marca LIKE ? ESCAPE '\\' OR p.modelo LIKE ? ESCAPE '\\' OR c.nome LIKE ? ESCAPE '\\')`);
    params.push(like, like, like, like, like, like);
  }
  const where = filtros.length ? 'WHERE ' + filtros.join(' AND ') : '';
  params.push(Math.min(Math.max(Number(limite) || 100, 1), 500), Math.max(Number(offset) || 0, 0));
  return getDb()
    .prepare(`${SELECT_PRODUTO} ${where} ORDER BY p.nome COLLATE NOCASE LIMIT ? OFFSET ?`)
    .all(...params);
}

function contarEstoqueBaixo() {
  return getDb().prepare('SELECT COUNT(*) AS n FROM produtos WHERE ativo = 1 AND estoque_atual <= estoque_minimo').get().n;
}

// Custo e margem so para quem pode gerenciar produtos.
function ocultarCusto(valor) {
  const limpar = (p) => {
    if (!p) return p;
    const { custo_centavos, ...resto } = p; // eslint-disable-line no-unused-vars
    return resto;
  };
  return Array.isArray(valor) ? valor.map(limpar) : limpar(valor);
}

module.exports = {
  UNIDADES,
  listarCategorias, criarCategoria, renomearCategoria, alternarAtivoCategoria,
  listarFornecedores, salvarFornecedor, alternarAtivoFornecedor,
  criarProduto, atualizarProduto, alternarAtivoProduto,
  obterProduto, obterPorCodigo, buscarProdutos, contarEstoqueBaixo, ocultarCusto
};
