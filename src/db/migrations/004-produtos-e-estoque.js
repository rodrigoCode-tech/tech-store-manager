// src/db/migrations/004-produtos-e-estoque.js
// Fase 2: produtos, categorias, fornecedores e movimentacoes de estoque.
// Somente CREATE: nenhum dado existente e alterado.
//
// Regras de modelagem:
//  - dinheiro em centavos inteiros (INTEGER), com CHECK >= 0
//  - SKU e codigo de barras unicos (quando preenchidos; vazio = NULL)
//  - nada e apagado fisicamente: produto/categoria/fornecedor usam "ativo"
//  - estoque_atual so muda via estoque_movimentacoes (cada mudanca fica com
//    estoque anterior, posterior, quem fez e por que)

const CATEGORIAS_INICIAIS = [
  'Capas', 'Películas', 'Cabos', 'Carregadores', 'Fones', 'Fontes',
  'Adaptadores', 'Suportes', 'Memória', 'Informática', 'Acessórios', 'Outros'
];

module.exports = {
  version: 4,
  nome: 'produtos_categorias_fornecedores_estoque',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS categorias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_categorias_nome ON categorias(nome COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS fornecedores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        telefone TEXT,
        email TEXT,
        observacoes TEXT,
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_fornecedores_nome ON fornecedores(nome COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS produtos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        sku TEXT,
        codigo_barras TEXT,
        categoria_id INTEGER REFERENCES categorias(id) ON DELETE RESTRICT,
        marca TEXT,
        modelo TEXT,
        descricao TEXT,
        custo_centavos INTEGER NOT NULL DEFAULT 0 CHECK (custo_centavos >= 0),
        preco_centavos INTEGER NOT NULL DEFAULT 0 CHECK (preco_centavos >= 0),
        estoque_atual INTEGER NOT NULL DEFAULT 0,
        estoque_minimo INTEGER NOT NULL DEFAULT 0 CHECK (estoque_minimo >= 0),
        unidade TEXT NOT NULL DEFAULT 'un',
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_produtos_sku ON produtos(sku COLLATE NOCASE) WHERE sku IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_produtos_codigo_barras ON produtos(codigo_barras) WHERE codigo_barras IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_produtos_nome ON produtos(nome COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_produtos_categoria ON produtos(categoria_id);
      CREATE INDEX IF NOT EXISTS idx_produtos_ativo_estoque ON produtos(ativo, estoque_atual, estoque_minimo);

      -- quantidade e o DELTA com sinal: estoque_posterior = estoque_anterior + quantidade
      CREATE TABLE IF NOT EXISTS estoque_movimentacoes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE RESTRICT,
        tipo TEXT NOT NULL CHECK (tipo IN ('Entrada', 'Saída por venda', 'Ajuste', 'Devolução', 'Perda', 'Cancelamento')),
        quantidade INTEGER NOT NULL CHECK (quantidade <> 0),
        estoque_anterior INTEGER NOT NULL,
        estoque_posterior INTEGER NOT NULL,
        custo_unitario_centavos INTEGER CHECK (custo_unitario_centavos IS NULL OR custo_unitario_centavos >= 0),
        fornecedor_id INTEGER REFERENCES fornecedores(id) ON DELETE RESTRICT,
        usuario_id INTEGER,
        usuario_nome TEXT,
        motivo TEXT,
        referencia_tipo TEXT,   -- ex.: venda (fases seguintes)
        referencia_id INTEGER,
        criado_em TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX IF NOT EXISTS idx_estmov_produto ON estoque_movimentacoes(produto_id, id);
      CREATE INDEX IF NOT EXISTS idx_estmov_criado_em ON estoque_movimentacoes(criado_em);
      CREATE INDEX IF NOT EXISTS idx_estmov_tipo ON estoque_movimentacoes(tipo);
    `);

    const ins = db.prepare('INSERT OR IGNORE INTO categorias (nome) VALUES (?)');
    for (const nome of CATEGORIAS_INICIAIS) ins.run(nome);
  }
};
