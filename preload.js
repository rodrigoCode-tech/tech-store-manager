// preload.js
// Ponte segura entre o processo principal (Node/SQLite) e a interface
// (renderer, sem acesso direto ao Node). O renderer so pode chamar o que
// esta listado aqui - e o processo principal ainda confere as permissoes.

const { contextBridge, ipcRenderer } = require('electron');
const inv = (canal, arg) => ipcRenderer.invoke(canal, arg);

contextBridge.exposeInMainWorld('api', {
  loja: {
    publica: () => inv('loja:publica'),
    obter: () => inv('loja:obter'),
    salvar: (dados) => inv('loja:salvar', dados)
  },
  auth: {
    existeUsuario: () => inv('auth:existeUsuario'),
    criarPrimeiroUsuario: (dados) => inv('auth:criarPrimeiroUsuario', dados),
    login: (usuario, senha) => inv('auth:login', { usuario, senha }),
    logout: () => inv('auth:logout'),
    usuarioAtual: () => inv('auth:usuarioAtual'),
    criarUsuario: (dados) => inv('auth:criarUsuario', dados),
    listarUsuarios: () => inv('auth:listarUsuarios'),
    excluirUsuario: (usuarioId) => inv('auth:excluirUsuario', usuarioId),
    trocarSenhaObrigatoria: (novaSenha) => inv('auth:trocarSenhaObrigatoria', { novaSenha }),
    trocarSenha: (senhaAtual, novaSenha) => inv('auth:trocarSenha', { senhaAtual, novaSenha }),
    gerarCodigoRecuperacao: (senhaAtual) => inv('auth:gerarCodigoRecuperacao', { senhaAtual }),
    recuperarSenha: (dados) => inv('auth:recuperarSenha', dados),
    redefinirSenha: (usuarioId) => inv('auth:redefinirSenha', usuarioId)
  },
  clientes: {
    buscar: (termo) => inv('clientes:buscar', termo),
    encontrarPorTelefone: (telefone) => inv('clientes:encontrarPorTelefone', telefone),
    historico: (clienteId) => inv('clientes:historico', clienteId)
  },
  ordens: {
    criar: (payload) => inv('ordens:criar', payload),
    obter: (ordemId) => inv('ordens:obter', ordemId),
    atualizarStatus: (ordemId, status) => inv('ordens:atualizarStatus', { ordemId, status }),
    pesquisar: (termo) => inv('ordens:pesquisar', termo)
  },
  produtos: {
    buscar: (filtros) => inv('produtos:buscar', filtros),
    obter: (id) => inv('produtos:obter', id),
    porCodigo: (codigo) => inv('produtos:porCodigo', codigo),
    criar: (dados) => inv('produtos:criar', dados),
    atualizar: (id, dados) => inv('produtos:atualizar', { id, dados }),
    alternarAtivo: (id, ativo) => inv('produtos:alternarAtivo', { id, ativo }),
    estoqueBaixo: () => inv('produtos:estoqueBaixo')
  },
  categorias: {
    listar: (filtros) => inv('categorias:listar', filtros),
    criar: (nome) => inv('categorias:criar', nome),
    renomear: (id, nome) => inv('categorias:renomear', { id, nome }),
    alternarAtivo: (id, ativo) => inv('categorias:alternarAtivo', { id, ativo })
  },
  fornecedores: {
    listar: (filtros) => inv('fornecedores:listar', filtros),
    salvar: (dados) => inv('fornecedores:salvar', dados),
    alternarAtivo: (id, ativo) => inv('fornecedores:alternarAtivo', { id, ativo })
  },
  estoque: {
    entrada: (dados) => inv('estoque:entrada', dados),
    ajustar: (dados) => inv('estoque:ajustar', dados),
    perda: (dados) => inv('estoque:perda', dados),
    movimentacoes: (filtros) => inv('estoque:movimentacoes', filtros),
    obterConfig: () => inv('estoque:obterConfig'),
    salvarConfig: (dados) => inv('estoque:salvarConfig', dados)
  },
  dashboard: {
    indicadores: () => inv('dashboard:indicadores')
  },
  relatorios: {
    resumoFuncionarios: (mesAno) => inv('relatorios:resumoFuncionarios', mesAno),
    ordensFuncionario: (usuarioId, mesAno) => inv('relatorios:ordensFuncionario', { usuarioId, mesAno })
  },
  auditoria: {
    listar: (filtros) => inv('auditoria:listar', filtros)
  },
  backup: {
    escolherPastaEBackup: () => inv('backup:escolherPastaEBackup'),
    escolherArquivoERestaurar: () => inv('backup:escolherArquivoERestaurar'),
    ultimoBackup: () => inv('backup:ultimoBackup')
  },
  impressao: {
    imprimirHtml: (html) => inv('impressao:imprimirHtml', html),
    salvarPdf: (html, sugestaoNomeArquivo) => inv('impressao:salvarPdf', { html, sugestaoNomeArquivo })
  }
});
