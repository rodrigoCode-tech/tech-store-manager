// src/permissoes.js
// Matriz de permissoes por papel. Aplicada no processo principal (IPC), ou
// seja, nao depende da interface esconder botoes. A interface recebe a lista
// de permissoes apenas para decidir o que mostrar.

const PAPEIS = ['administrador', 'tecnico', 'atendente'];

const TODAS = [
  'dashboard.ver',
  'conta.gerenciar',
  'clientes.ver', 'clientes.cadastrar',
  'os.ver', 'os.criar', 'os.alterarStatus',
  'relatorios.funcionarios',
  'usuarios.ver', 'usuarios.gerenciar',
  'loja.ver', 'loja.configurar',
  'backup.fazer', 'backup.restaurar',
  'auditoria.ver',
  'produtos.ver', 'produtos.gerenciar',
  'categorias.gerenciar',
  'fornecedores.ver', 'fornecedores.gerenciar',
  'estoque.ver', 'estoque.entrada', 'estoque.ajustar', 'estoque.configurar'
];

// Administrador: acesso total. Os demais: operacao do dia a dia.
// (Os modulos de PDV/estoque/caixa acrescentam suas chaves nas proximas fases.)
const POR_PAPEL = {
  administrador: '*',
  tecnico: [
    'dashboard.ver', 'conta.gerenciar', 'clientes.ver', 'clientes.cadastrar',
    'os.ver', 'os.criar', 'os.alterarStatus',
    'loja.ver', 'backup.fazer',
    'produtos.ver', 'estoque.ver'
  ],
  // Atendente tambem registra ENTRADA de mercadoria; ajuste, perda, cadastro,
  // preco e custo ficam com o administrador.
  atendente: [
    'dashboard.ver', 'conta.gerenciar', 'clientes.ver', 'clientes.cadastrar',
    'os.ver', 'os.criar', 'os.alterarStatus',
    'loja.ver', 'backup.fazer',
    'produtos.ver', 'estoque.ver', 'estoque.entrada', 'fornecedores.ver'
  ]
};

function listar(papel) {
  const regra = POR_PAPEL[papel];
  if (!regra) return [];
  return regra === '*' ? [...TODAS] : [...regra];
}

function pode(papel, permissao) {
  return listar(papel).includes(permissao);
}

module.exports = { PAPEIS, TODAS, listar, pode };
