// main.js
// Processo principal do Electron: janela, banco SQLite e handlers de IPC.
// Toda acao que exige permissao e conferida AQUI (nao so na interface).

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const { initDatabase, getDb, getInfoInicializacao } = require('./src/db/database');
const queries = require('./src/db/queries');
const auth = require('./src/db/auth');
const backup = require('./src/db/backup');
const config = require('./src/db/config');
const auditoria = require('./src/db/auditoria');
const permissoes = require('./src/permissoes');
const produtos = require('./src/db/produtos');
const estoque = require('./src/db/estoque');

let mainWindow = null;
let usuarioLogado = null; // { id, nome, usuario, papel } - sessao simples em memoria
let usuarioPendenteTroca = null; // autenticou com senha temporaria: so pode trocar a senha, nada mais

function criarJanela() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#07080C',
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    },
    show: false
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    const info = getInfoInicializacao();
    if (info && info.aviso) {
      dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Tech Store Manager', message: info.aviso });
    }
  });
  mainWindow.setMenuBarVisibility(false);
}

app.whenReady().then(() => {
  try {
    initDatabase(app.getPath('userData'), { appDataPath: app.getPath('appData') });
  } catch (e) {
    dialog.showErrorBox('Tech Store Manager - não foi possível abrir o banco de dados', e.message);
    app.quit();
    return;
  }
  criarJanela();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) criarJanela();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------------------------------------------------------------------------
// Helper de IPC com checagem de permissao
//   handle(canal, permissao, fn)  -> permissao = null: canal publico
// Ao negar, lanca erro (a interface ja esconde o que o papel nao pode usar;
// isso aqui protege contra qualquer chamada indevida).
// ---------------------------------------------------------------------------

function handle(canal, permissao, fn, { comoResultado = false } = {}) {
  ipcMain.handle(canal, async (evt, ...args) => {
    if (permissao) {
      if (!usuarioLogado) {
        if (comoResultado) return { ok: false, erro: 'Sessão não iniciada.' };
        throw new Error('Sessão não iniciada.');
      }
      if (!permissoes.pode(usuarioLogado.papel, permissao)) {
        if (comoResultado) return { ok: false, erro: 'Você não tem permissão para esta ação.' };
        throw new Error('Você não tem permissão para esta ação.');
      }
    }
    try {
      return await fn(...args);
    } catch (e) {
      // Erros de regra de negocio viram resultado amigavel; o resto sobe.
      if (e instanceof queries.ErroValidacao) return { ok: false, erro: e.message };
      throw e;
    }
  });
}

const idUsuario = () => (usuarioLogado ? usuarioLogado.id : null);

function usuarioComPermissoes(u) {
  return u ? { ...u, permissoes: permissoes.listar(u.papel) } : null;
}

// ---------------------------------------------------------------------------
// Loja (dados configuraveis do estabelecimento)
// ---------------------------------------------------------------------------

handle('loja:publica', null, () => config.obterLojaPublica());
handle('loja:obter', 'loja.ver', () => config.obterLoja());
handle('loja:salvar', 'loja.configurar', (dados) => config.salvarLoja(dados, usuarioLogado));

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

handle('auth:existeUsuario', null, () => auth.existeAlgumUsuario());

handle('auth:criarPrimeiroUsuario', null, (dados) => {
  // So vale para a configuracao inicial: com usuarios cadastrados, e negado.
  if (auth.existeAlgumUsuario()) return { ok: false, erro: 'O sistema já foi configurado.' };
  const r = auth.criarUsuario({ ...dados, papel: 'administrador' });
  if (!r.ok) return r;
  // Ja nasce com codigo de recuperacao (exibido uma unica vez na tela).
  const codigoRecuperacao = auth.gerarCodigoRecuperacaoInicial(r.usuario.id);
  usuarioLogado = auth.obterDadosDeSessao(r.usuario.id);
  return { ok: true, usuario: usuarioComPermissoes(usuarioLogado), codigoRecuperacao };
});

handle('auth:login', null, ({ usuario, senha }) => {
  usuarioLogado = null;
  usuarioPendenteTroca = null;
  const r = auth.login(usuario, senha);
  if (!r.ok) return r;
  if (r.deveTrocarSenha) {
    // Senha temporaria: sem sessao completa ate definir a senha propria.
    usuarioPendenteTroca = r.usuario;
    return { ok: true, trocarSenha: true, usuario: { nome: r.usuario.nome } };
  }
  usuarioLogado = r.usuario;
  return { ok: true, usuario: usuarioComPermissoes(r.usuario) };
});

handle('auth:trocarSenhaObrigatoria', null, ({ novaSenha }) => {
  if (!usuarioPendenteTroca) return { ok: false, erro: 'Nenhuma troca de senha pendente.' };
  const r = auth.trocarSenhaObrigatoria(usuarioPendenteTroca.id, novaSenha);
  if (!r.ok) return r;
  usuarioLogado = auth.obterDadosDeSessao(usuarioPendenteTroca.id);
  usuarioPendenteTroca = null;
  return { ok: true, usuario: usuarioComPermissoes(usuarioLogado) };
});

handle('auth:logout', null, () => {
  usuarioLogado = null;
  usuarioPendenteTroca = null;
  return { ok: true };
});

handle('auth:usuarioAtual', null, () => usuarioComPermissoes(usuarioLogado));

// "Esqueci minha senha" (sem sessao): codigo de recuperacao de administrador.
handle('auth:recuperarSenha', null, (dados) => auth.recuperarSenhaComCodigo(dados || {}));

// Conta do proprio usuario logado.
handle('auth:trocarSenha', 'conta.gerenciar', ({ senhaAtual, novaSenha }) =>
  auth.trocarSenha(usuarioLogado.id, senhaAtual, novaSenha)
);
handle('auth:gerarCodigoRecuperacao', 'conta.gerenciar', ({ senhaAtual }) => {
  const r = auth.gerarCodigoRecuperacao(usuarioLogado.id, senhaAtual);
  if (r.ok) usuarioLogado = auth.obterDadosDeSessao(usuarioLogado.id);
  return r;
});

// Administrador: redefine a senha de outro usuario (senha temporaria, uso unico).
handle('auth:redefinirSenha', 'usuarios.gerenciar', (usuarioId) =>
  auth.redefinirSenhaDeOutro(usuarioId, usuarioLogado)
);

// Senha inicial definida pelo administrador: a pessoa troca no primeiro acesso.
handle('auth:criarUsuario', 'usuarios.gerenciar', (dados) => auth.criarUsuario(dados, usuarioLogado, { forcarTroca: true }));
handle('auth:listarUsuarios', 'usuarios.ver', () => auth.listarUsuarios());
handle('auth:excluirUsuario', 'usuarios.gerenciar', (usuarioId) => auth.excluirUsuario(usuarioId, usuarioLogado));

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

handle('clientes:buscar', 'clientes.ver', (termo) => queries.buscarClientes(termo));
handle('clientes:encontrarPorTelefone', 'clientes.ver', (tel) => queries.encontrarClientePorTelefone(tel));
handle('clientes:historico', 'clientes.ver', (id) => queries.obterClienteComHistorico(id));

// ---------------------------------------------------------------------------
// Ordens de servico
// ---------------------------------------------------------------------------

handle('ordens:criar', 'os.criar', (payload) => queries.criarOrdemServico(payload, idUsuario()));
handle('ordens:obter', 'os.ver', (id) => queries.obterOrdemPorId(id));
handle('ordens:atualizarStatus', 'os.alterarStatus', ({ ordemId, status }) =>
  queries.atualizarStatusOrdem(ordemId, status, idUsuario())
);
handle('ordens:pesquisar', 'os.ver', (termo) => queries.pesquisarOrdens(termo));

// ---------------------------------------------------------------------------
// Produtos, categorias, fornecedores e estoque
// Custo e margem so aparecem para quem gerencia produtos (administrador).
// ---------------------------------------------------------------------------

const podeVerCusto = () => !!usuarioLogado && permissoes.pode(usuarioLogado.papel, 'produtos.gerenciar');
const filtrarCusto = (x) => (podeVerCusto() ? x : produtos.ocultarCusto(x));

handle('produtos:buscar', 'produtos.ver', (f) => filtrarCusto(produtos.buscarProdutos(f || {})));
handle('produtos:obter', 'produtos.ver', (id) => filtrarCusto(produtos.obterProduto(id)));
handle('produtos:porCodigo', 'produtos.ver', (codigo) => filtrarCusto(produtos.obterPorCodigo(codigo)));
handle('produtos:criar', 'produtos.gerenciar', (d) => produtos.criarProduto(d, usuarioLogado));
handle('produtos:atualizar', 'produtos.gerenciar', ({ id, dados }) => produtos.atualizarProduto(id, dados, usuarioLogado));
handle('produtos:alternarAtivo', 'produtos.gerenciar', ({ id, ativo }) => produtos.alternarAtivoProduto(id, ativo, usuarioLogado));
handle('produtos:estoqueBaixo', 'estoque.ver', () =>
  filtrarCusto(produtos.buscarProdutos({ apenasEstoqueBaixo: true, status: 'ativos', limite: 500 }))
);

handle('categorias:listar', 'produtos.ver', (f) =>
  produtos.listarCategorias({ incluirInativas: !!(f && f.incluirInativas) && permissoes.pode(usuarioLogado.papel, 'categorias.gerenciar') })
);
handle('categorias:criar', 'categorias.gerenciar', (nome) => produtos.criarCategoria(nome, usuarioLogado));
handle('categorias:renomear', 'categorias.gerenciar', ({ id, nome }) => produtos.renomearCategoria(id, nome, usuarioLogado));
handle('categorias:alternarAtivo', 'categorias.gerenciar', ({ id, ativo }) => produtos.alternarAtivoCategoria(id, ativo, usuarioLogado));

handle('fornecedores:listar', 'fornecedores.ver', (f) =>
  produtos.listarFornecedores({ incluirInativos: !!(f && f.incluirInativos) && permissoes.pode(usuarioLogado.papel, 'fornecedores.gerenciar') })
);
handle('fornecedores:salvar', 'fornecedores.gerenciar', (d) => produtos.salvarFornecedor(d, usuarioLogado));
handle('fornecedores:alternarAtivo', 'fornecedores.gerenciar', ({ id, ativo }) => produtos.alternarAtivoFornecedor(id, ativo, usuarioLogado));

handle('estoque:entrada', 'estoque.entrada', (d) => {
  // Quem nao gerencia produtos registra a entrada sem informar custo.
  const dados = podeVerCusto() ? d : { ...d, custoUnitarioCentavos: null };
  return { ok: true, movimentacao: estoque.registrarEntrada(dados, usuarioLogado) };
});
handle('estoque:ajustar', 'estoque.ajustar', (d) => ({ ok: true, movimentacao: estoque.ajustarEstoque(d, usuarioLogado) }));
handle('estoque:perda', 'estoque.ajustar', (d) => ({ ok: true, movimentacao: estoque.registrarPerda(d, usuarioLogado) }));
handle('estoque:movimentacoes', 'estoque.ver', (f) => {
  const lista = estoque.listarMovimentacoes(f || {});
  return podeVerCusto() ? lista : lista.map(({ custo_unitario_centavos, ...resto }) => resto); // eslint-disable-line no-unused-vars
});
handle('estoque:obterConfig', 'estoque.ver', () => estoque.obterConfig());
handle('estoque:salvarConfig', 'estoque.configurar', (d) => ({ ok: true, config: estoque.salvarConfig(d || {}, usuarioLogado) }));

// ---------------------------------------------------------------------------
// Dashboard e relatorios
// ---------------------------------------------------------------------------

handle('dashboard:indicadores', 'dashboard.ver', () => queries.obterIndicadores());

handle('relatorios:resumoFuncionarios', 'relatorios.funcionarios',
  (mesAno) => ({ ok: true, dados: queries.obterResumoFuncionariosPorMes(mesAno) }), { comoResultado: true });
handle('relatorios:ordensFuncionario', 'relatorios.funcionarios',
  ({ usuarioId, mesAno }) => ({ ok: true, dados: queries.obterOrdensDoFuncionarioNoMes(usuarioId, mesAno) }),
  { comoResultado: true });

// ---------------------------------------------------------------------------
// Auditoria (somente administrador)
// ---------------------------------------------------------------------------

handle('auditoria:listar', 'auditoria.ver', (filtros) => auditoria.listar(getDb(), filtros || {}));

// ---------------------------------------------------------------------------
// Backup / restauracao
// ---------------------------------------------------------------------------

handle('backup:escolherPastaEBackup', 'backup.fazer', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Backup Tech Store Manager - escolha onde salvar',
    properties: ['openDirectory', 'createDirectory']
  });
  if (r.canceled || r.filePaths.length === 0) return { ok: false, cancelado: true };
  const arquivo = backup.fazerBackup(r.filePaths[0]);
  auditoria.registrar(getDb(), { usuario: usuarioLogado, acao: 'backup.fazer', entidade: 'banco', detalhes: { arquivo } });
  return { ok: true, arquivo };
});

handle('backup:escolherArquivoERestaurar', 'backup.restaurar', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Restaurar Backup Tech Store Manager - escolha o arquivo',
    properties: ['openFile'],
    filters: [{ name: 'Banco de dados (*.db)', extensions: ['db'] }]
  });
  if (r.canceled || r.filePaths.length === 0) return { ok: false, cancelado: true };

  const resultado = backup.restaurarBackup(r.filePaths[0]);
  if (!resultado.ok) return resultado;

  // O banco restaurado pode ter outros usuarios: encerra a sessao atual.
  const quem = usuarioLogado;
  usuarioLogado = null;
  try {
    auditoria.registrar(getDb(), {
      usuario: quem, acao: 'backup.restaurar', entidade: 'banco',
      detalhes: { arquivo: r.filePaths[0], copiaDoBancoAnterior: resultado.salvaguarda }
    });
  } catch (_) { /* melhor esforco */ }
  return { ok: true, reiniciar: true, salvaguarda: resultado.salvaguarda };
});

handle('backup:ultimoBackup', 'backup.fazer', () => backup.obterUltimoBackup());

// ---------------------------------------------------------------------------
// Impressao / PDF
// ---------------------------------------------------------------------------

handle('impressao:imprimirHtml', 'os.ver', async (html) => {
  const janela = new BrowserWindow({ show: false, webPreferences: { sandbox: false } });
  await janela.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return new Promise((resolve) => {
    janela.webContents.print({ silent: false, printBackground: true }, () => {
      janela.close();
      resolve({ ok: true });
    });
  });
});

handle('impressao:salvarPdf', 'os.ver', async ({ html, sugestaoNomeArquivo }) => {
  const dlg = await dialog.showSaveDialog(mainWindow, {
    title: 'Salvar comprovante em PDF',
    defaultPath: sugestaoNomeArquivo || 'comprovante.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (dlg.canceled || !dlg.filePath) return { ok: false, cancelado: true };

  const janela = new BrowserWindow({ show: false, webPreferences: { sandbox: false } });
  await janela.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  const buffer = await janela.webContents.printToPDF({
    printBackground: true,
    pageSize: 'A4',
    margins: { marginType: 'none' }
  });
  fs.writeFileSync(dlg.filePath, buffer);
  janela.close();

  shell.showItemInFolder(dlg.filePath);
  return { ok: true, arquivo: dlg.filePath };
});
