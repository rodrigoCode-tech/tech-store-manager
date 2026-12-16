// main.js: a camada de seguranca do aplicativo. As permissoes sao conferidas
// AQUI (processo principal), nao na interface. O modulo 'electron' e
// substituido por um duplo de teste que apenas captura os handlers de IPC;
// o main.js real roda exatamente como esta.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const path = require('path');

const { criarAmbiente } = require('./helpers/ambiente');

const amb = criarAmbiente();
const handlers = {};
const dialogo = { open: { canceled: true, filePaths: [] }, save: { canceled: true } };
const fakeElectron = {
  app: {
    whenReady: () => Promise.resolve(),
    getPath: (nome) => (nome === 'userData' ? amb.userData : amb.appData),
    on() {}, quit() {}
  },
  BrowserWindow: class {
    loadFile() {} loadURL() { return Promise.resolve(); } once() {} setMenuBarVisibility() {} close() {}
    get webContents() { return { print: (_o, cb) => cb(), printToPDF: async () => Buffer.from('%PDF-fake') }; }
    static getAllWindows() { return [1]; }
  },
  ipcMain: { handle: (canal, fn) => { handlers[canal] = fn; } },
  dialog: { showOpenDialog: async () => dialogo.open, showSaveDialog: async () => dialogo.save, showMessageBox: async () => ({}), showErrorBox() {} },
  shell: { showItemInFolder() {} }
};
const carregarOriginal = Module._load;
Module._load = function (pedido, ...resto) { return pedido === 'electron' ? fakeElectron : carregarOriginal.call(this, pedido, ...resto); };
require('../main.js');

const auth = require('../src/db/auth');
const database = require('../src/db/database');
const permissoes = require('../src/permissoes');

const SENHA = 'Forte#2026x';
const invoke = (canal, arg) => handlers[canal]({}, arg);
const tick = () => new Promise((r) => setImmediate(r));

// canal -> permissao exigida (null = publico). TODO canal novo precisa entrar aqui.
const TABELA = {
  'loja:publica': null, 'loja:obter': 'loja.ver', 'loja:salvar': 'loja.configurar',
  'auth:existeUsuario': null, 'auth:criarPrimeiroUsuario': null, 'auth:login': null,
  'auth:trocarSenhaObrigatoria': null, 'auth:logout': null, 'auth:usuarioAtual': null, 'auth:recuperarSenha': null,
  'auth:trocarSenha': 'conta.gerenciar', 'auth:gerarCodigoRecuperacao': 'conta.gerenciar',
  'auth:redefinirSenha': 'usuarios.gerenciar', 'auth:criarUsuario': 'usuarios.gerenciar',
  'auth:listarUsuarios': 'usuarios.ver', 'auth:excluirUsuario': 'usuarios.gerenciar',
  'clientes:buscar': 'clientes.ver', 'clientes:encontrarPorTelefone': 'clientes.ver', 'clientes:historico': 'clientes.ver',
  'ordens:criar': 'os.criar', 'ordens:obter': 'os.ver', 'ordens:atualizarStatus': 'os.alterarStatus', 'ordens:pesquisar': 'os.ver',
  'produtos:buscar': 'produtos.ver', 'produtos:obter': 'produtos.ver', 'produtos:porCodigo': 'produtos.ver',
  'produtos:criar': 'produtos.gerenciar', 'produtos:atualizar': 'produtos.gerenciar', 'produtos:alternarAtivo': 'produtos.gerenciar',
  'produtos:estoqueBaixo': 'estoque.ver',
  'categorias:listar': 'produtos.ver', 'categorias:criar': 'categorias.gerenciar', 'categorias:renomear': 'categorias.gerenciar', 'categorias:alternarAtivo': 'categorias.gerenciar',
  'fornecedores:listar': 'fornecedores.ver', 'fornecedores:salvar': 'fornecedores.gerenciar', 'fornecedores:alternarAtivo': 'fornecedores.gerenciar',
  'estoque:entrada': 'estoque.entrada', 'estoque:ajustar': 'estoque.ajustar', 'estoque:perda': 'estoque.ajustar',
  'estoque:movimentacoes': 'estoque.ver', 'estoque:obterConfig': 'estoque.ver', 'estoque:salvarConfig': 'estoque.configurar',
  'dashboard:indicadores': 'dashboard.ver',
  'relatorios:resumoFuncionarios': 'relatorios.funcionarios', 'relatorios:ordensFuncionario': 'relatorios.funcionarios',
  'auditoria:listar': 'auditoria.ver',
  'backup:escolherPastaEBackup': 'backup.fazer', 'backup:escolherArquivoERestaurar': 'backup.restaurar', 'backup:ultimoBackup': 'backup.fazer',
  'impressao:imprimirHtml': 'os.ver', 'impressao:salvarPdf': 'os.ver'
};
const PROTEGIDOS = Object.entries(TABELA).filter(([, p]) => p);

// Resultado de uma chamada: { negado, erro, valor }
async function chamar(canal, arg) {
  try {
    const valor = await invoke(canal, arg);
    if (valor && valor.ok === false && /permiss|Sess/i.test(valor.erro || '')) return { negado: true, erro: valor.erro };
    return { negado: false, valor };
  } catch (e) {
    return { negado: /permiss|Sess/i.test(e.message), erro: e.message };
  }
}

let ids = {};
test.before(async () => {
  await tick(); await tick(); // whenReady().then(...) -> initDatabase
  const mk = (usuario, papel) => auth.criarUsuario({ nome: usuario, usuario, senha: SENHA, papel }).usuario.id;
  ids = { admin: mk('admin', 'administrador'), atendente: mk('atendente', 'atendente'), tecnico: mk('tecnico', 'tecnico') };
});
test.after(() => { database.closeDatabase(); amb.limpar(); });

const entrar = async (usuario) => {
  await invoke('auth:logout');
  const r = await invoke('auth:login', { usuario, senha: SENHA });
  assert.equal(r.ok, true, `login de ${usuario}`);
  return r;
};

test('todo canal IPC esta classificado na tabela de permissoes (canal novo sem classificacao quebra o teste)', () => {
  assert.deepEqual(Object.keys(handlers).filter((c) => !(c in TABELA)).sort(), [], 'canal sem classificacao');
  assert.deepEqual(Object.keys(TABELA).filter((c) => !(c in handlers)).sort(), [], 'tabela com canal que nao existe');
  assert.ok(Object.keys(handlers).length >= 50);
});

test('sem login: TODO canal protegido recusa', async () => {
  await invoke('auth:logout');
  for (const [canal] of PROTEGIDOS) {
    const r = await chamar(canal, {});
    assert.equal(r.negado, true, `${canal} deveria recusar sem login (${r.erro})`);
  }
});

for (const [usuario, papel] of [['admin', 'administrador'], ['atendente', 'atendente'], ['tecnico', 'tecnico']]) {
  test(`matriz de permissoes: ${papel} acessa exatamente o que a matriz permite, em TODOS os canais`, async () => {
    await entrar(usuario);
    for (const [canal, permissao] of PROTEGIDOS) {
      const permitido = permissoes.pode(papel, permissao);
      const r = await chamar(canal, {});
      assert.equal(r.negado, !permitido, `${papel} em ${canal} (${permissao}): esperado ${permitido ? 'liberado' : 'negado'}; resposta: ${r.erro || 'ok'}`);
    }
    await invoke('auth:logout');
  });
}

test('logout encerra a sessao: canais protegidos voltam a recusar', async () => {
  await entrar('admin');
  assert.equal((await chamar('dashboard:indicadores')).negado, false);
  await invoke('auth:logout');
  assert.equal((await chamar('dashboard:indicadores')).negado, true);
  assert.equal(await invoke('auth:usuarioAtual'), null);
});

test('login: devolve usuario com permissoes, sem hash; erro generico; bloqueio apos 5 erros', async () => {
  const r = await entrar('atendente');
  assert.deepEqual(Object.keys(r.usuario).sort(), ['id', 'nome', 'papel', 'permissoes', 'temCodigoRecuperacao', 'usuario']);
  assert.deepEqual(r.usuario.permissoes, permissoes.listar('atendente'));
  assert.equal(JSON.stringify(r).includes('hash'), false);
  assert.equal((await invoke('auth:usuarioAtual')).papel, 'atendente');

  await invoke('auth:logout');
  const a = await invoke('auth:login', { usuario: 'fantasma', senha: 'x' });
  const b = await invoke('auth:login', { usuario: 'tecnico', senha: 'errada' });
  assert.equal(a.erro, b.erro);
  assert.equal(await invoke('auth:usuarioAtual'), null, 'login falho nao cria sessao');
  for (let i = 0; i < 4; i++) await invoke('auth:login', { usuario: 'tecnico', senha: 'errada' + i });
  const bloqueado = await invoke('auth:login', { usuario: 'tecnico', senha: SENHA });
  assert.equal(bloqueado.ok, false);
  assert.equal(bloqueado.bloqueado, true);
  database.getDb().prepare('UPDATE usuarios SET bloqueado_ate = NULL, falhas_login = 0 WHERE id = ?').run(ids.tecnico); // destrava p/ os proximos testes
});

test('configuracao inicial so vale com o sistema vazio', async () => {
  const r = await invoke('auth:criarPrimeiroUsuario', { nome: 'Intruso', usuario: 'intruso', senha: SENHA });
  assert.equal(r.ok, false);
  assert.match(r.erro, /já foi configurado/);
  assert.equal(database.getDb().prepare("SELECT COUNT(*) AS n FROM usuarios WHERE usuario = 'intruso'").get().n, 0);
});

test('senha temporaria: sessao limitada ate trocar a senha, e so entao libera os canais', async () => {
  await entrar('admin');
  const reset = await invoke('auth:redefinirSenha', ids.tecnico);
  assert.equal(reset.ok, true);
  await invoke('auth:logout');

  const login = await invoke('auth:login', { usuario: 'tecnico', senha: reset.senhaTemporaria });
  assert.equal(login.ok, true);
  assert.equal(login.trocarSenha, true);
  assert.deepEqual(Object.keys(login.usuario), ['nome'], 'nada alem do nome ate trocar');
  assert.equal(await invoke('auth:usuarioAtual'), null);
  assert.equal((await chamar('produtos:buscar', {})).negado, true, 'sem acesso ao sistema com a senha temporaria');
  assert.equal((await chamar('dashboard:indicadores')).negado, true);

  assert.equal((await invoke('auth:trocarSenhaObrigatoria', { novaSenha: '123' })).ok, false);
  assert.equal((await invoke('auth:trocarSenhaObrigatoria', { novaSenha: reset.senhaTemporaria })).ok, false);
  const ok = await invoke('auth:trocarSenhaObrigatoria', { novaSenha: SENHA });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.usuario.permissoes, permissoes.listar('tecnico'));
  assert.equal((await chamar('dashboard:indicadores')).negado, false);

  assert.equal((await invoke('auth:trocarSenhaObrigatoria', { novaSenha: 'Mais#Uma#1x' })).ok, false, 'nao ha troca pendente');
  await invoke('auth:logout');
});

test('quem nao tem troca pendente nao consegue usar a rota de troca obrigatoria', async () => {
  await invoke('auth:logout');
  const r = await invoke('auth:trocarSenhaObrigatoria', { novaSenha: SENHA });
  assert.equal(r.ok, false);
});

test('recuperacao de senha por codigo (sem sessao): funciona, nao inicia sessao e gira o codigo', async () => {
  const codigo = auth.gerarCodigoRecuperacaoInicial(ids.admin);
  await invoke('auth:logout');
  const r = await invoke('auth:recuperarSenha', { usuario: 'admin', codigo, novaSenha: 'Senha#Nova2026' });
  assert.equal(r.ok, true);
  assert.notEqual(r.novoCodigo, codigo);
  assert.equal(await invoke('auth:usuarioAtual'), null, 'recuperar nao loga automaticamente');
  assert.equal((await invoke('auth:recuperarSenha', { usuario: 'admin', codigo, novaSenha: 'Outra#Senha77' })).ok, false, 'codigo usado nao vale mais');
  assert.equal((await invoke('auth:login', { usuario: 'admin', senha: 'Senha#Nova2026' })).ok, true);
  await invoke('auth:trocarSenha', { senhaAtual: 'Senha#Nova2026', novaSenha: SENHA });
  await invoke('auth:logout');
});

test('loja:publica funciona sem login e expoe so nome e logo', async () => {
  await invoke('auth:logout');
  const r = await invoke('loja:publica');
  assert.deepEqual(Object.keys(r).sort(), ['logo', 'nome']);
});

test('custo e margem: o administrador ve; atendente e tecnico NUNCA recebem o custo', async () => {
  await entrar('admin');
  const cat = (await invoke('categorias:listar', {}))[0].id;
  const criado = await invoke('produtos:criar', { nome: 'Capa Teste', sku: 'CAPA-T', codigoBarras: '7890001112223', categoriaId: cat, custoCentavos: 1500, precoCentavos: 3990, estoqueMinimo: 3, estoqueInicial: 10 });
  assert.equal(criado.ok, true);
  const id = criado.id;

  const comCusto = async () => [
    (await invoke('produtos:buscar', { termo: 'capa' }))[0],
    await invoke('produtos:obter', id),
    await invoke('produtos:porCodigo', '7890001112223'),
    (await invoke('produtos:estoqueBaixo'))[0] || { custo_centavos: 'n/a' }
  ];
  for (const p of (await comCusto()).slice(0, 3)) assert.equal(p.custo_centavos, 1500);

  for (const quem of ['atendente', 'tecnico']) {
    await entrar(quem);
    for (const p of await comCusto()) {
      assert.equal('custo_centavos' in p && p.custo_centavos !== 'n/a', false, `${quem} nao pode ver o custo`);
    }
    const lista = await invoke('produtos:buscar', { termo: 'capa' });
    assert.equal(lista[0].preco_centavos, 3990, 'o preco continua visivel');
    assert.equal(JSON.stringify(lista).includes('1500'), false);
  }
  await invoke('auth:logout');
});

test('entrada de estoque: atendente registra a quantidade mas nao consegue alterar o custo', async () => {
  await entrar('atendente');
  const prod = (await invoke('produtos:buscar', { termo: 'capa' }))[0];
  const r = await invoke('estoque:entrada', { produtoId: prod.id, quantidade: 5, custoUnitarioCentavos: 1, motivo: 'NF 9' });
  assert.equal(r.ok, true);
  assert.deepEqual([r.movimentacao.estoqueAnterior, r.movimentacao.estoquePosterior], [10, 15]);
  const mov = (await invoke('estoque:movimentacoes', {}))[0];
  assert.equal('custo_unitario_centavos' in mov, false, 'atendente nao ve custo no historico');
  await invoke('auth:logout');

  await entrar('admin');
  assert.equal((await invoke('produtos:obter', prod.id)).custo_centavos, 1500, 'o custo continua o de antes');
  const adm = await invoke('estoque:entrada', { produtoId: prod.id, quantidade: 1, custoUnitarioCentavos: 1700 });
  assert.equal(adm.ok, true);
  assert.equal((await invoke('produtos:obter', prod.id)).custo_centavos, 1700, 'administrador altera o custo');
  assert.equal((await invoke('estoque:movimentacoes', {}))[0].custo_unitario_centavos, 1700);
  await invoke('auth:logout');
});

test('erros de regra de negocio chegam a interface como {ok:false, erro}, sem quebrar', async () => {
  await entrar('admin');
  const os = await invoke('ordens:criar', { clienteNome: '', modelo: 'X', tipoServico: 'Y', valor: 1 });
  assert.deepEqual([os.ok, /nome do cliente/.test(os.erro)], [false, true]);
  const st = await invoke('ordens:atualizarStatus', { ordemId: 9999, status: 'Pronto' });
  assert.deepEqual([st.ok, /não encontrada/.test(st.erro)], [false, true]);
  const pr = await invoke('produtos:criar', { nome: 'x' });
  assert.equal(pr.ok, false);
  const ent = await invoke('estoque:entrada', { produtoId: 1, quantidade: 0 });
  assert.equal(ent.ok, false);
  const cat = await invoke('categorias:criar', 'Capas');
  assert.match(cat.erro, /Já existe/);
  await invoke('auth:logout');
});

test('fluxo de OS pelo IPC grava o usuario logado como autor', async () => {
  await entrar('tecnico');
  const o = await invoke('ordens:criar', { clienteNome: 'Cliente IPC', clienteTelefone: '85911112222', modelo: 'Moto G', tipoServico: 'Bateria', valor: 120 });
  assert.equal(o.criado_por, ids.tecnico);
  assert.equal(o.criado_por_nome, 'tecnico');
  const st = await invoke('ordens:atualizarStatus', { ordemId: o.id, status: 'Pronto' });
  assert.equal(st.atualizado_por, ids.tecnico);
  await invoke('auth:logout');
});

test('relatorio de funcionarios: administrador recebe os dados; os demais recebem {ok:false} (sem excecao)', async () => {
  await entrar('admin');
  const mes = new Date().toISOString().slice(0, 7);
  const r = await invoke('relatorios:resumoFuncionarios', mes);
  assert.equal(r.ok, true);
  assert.ok(Array.isArray(r.dados));
  await entrar('atendente');
  const negado = await invoke('relatorios:resumoFuncionarios', mes);
  assert.equal(negado.ok, false);
  assert.match(negado.erro, /permiss/);
  await invoke('auth:logout');
});

test('auditoria: so o administrador le, e as acoes anteriores estao registradas', async () => {
  await entrar('admin');
  const eventos = await invoke('auditoria:listar', { limite: 200 });
  const acoes = new Set(eventos.map((e) => e.acao));
  for (const esperada of ['usuario.redefinir_senha', 'usuario.trocar_senha', 'usuario.recuperar_senha', 'produto.criar', 'produto.alterar_preco']) {
    assert.ok(acoes.has(esperada), `auditoria sem ${esperada}`);
  }
  assert.equal(JSON.stringify(eventos).includes(SENHA), false, 'nenhuma senha nos logs');
  await invoke('auth:logout');
});

test('backup e restauracao pelo IPC: restaura os dados, encerra a sessao e audita', async () => {
  await entrar('admin');
  const pasta = path.join(amb.raiz, 'backups'); fs.mkdirSync(pasta);
  const contar = () => database.getDb().prepare('SELECT COUNT(*) AS n FROM clientes').get().n;
  const antes = contar();

  dialogo.open = { canceled: true, filePaths: [] };
  assert.equal((await invoke('backup:escolherPastaEBackup')).cancelado, true, 'cancelar nao faz nada');
  assert.equal(await invoke('backup:ultimoBackup'), null);

  dialogo.open = { canceled: false, filePaths: [pasta] };
  const bk = await invoke('backup:escolherPastaEBackup');
  assert.equal(bk.ok, true);
  assert.ok(fs.existsSync(bk.arquivo));
  assert.match(path.basename(bk.arquivo), /^tech-store-manager-backup-/);
  assert.ok(await invoke('backup:ultimoBackup'));

  await invoke('ordens:criar', { clienteNome: 'Depois do backup', clienteTelefone: '85900009999', modelo: 'Z', tipoServico: 'T', valor: 1 });
  assert.equal(contar(), antes + 1);

  dialogo.open = { canceled: false, filePaths: [bk.arquivo] };
  const rest = await invoke('backup:escolherArquivoERestaurar');
  assert.equal(rest.ok, true);
  assert.equal(rest.reiniciar, true);
  assert.equal(contar(), antes, 'dados voltaram ao momento do backup');
  assert.equal(await invoke('auth:usuarioAtual'), null, 'a sessao e encerrada apos restaurar');
  assert.equal((await chamar('dashboard:indicadores')).negado, true);

  await entrar('admin');
  const ev = await invoke('auditoria:listar', { limite: 50 });
  assert.ok(ev.some((e) => e.acao === 'backup.restaurar'));
  dialogo.open = { canceled: true, filePaths: [] };
  await invoke('auth:logout');
});

test('restaurar um arquivo que nao e backup devolve erro e mantem o banco', async () => {
  await entrar('admin');
  const lixo = path.join(amb.raiz, 'lixo.db'); fs.writeFileSync(lixo, 'nao sou um banco '.repeat(300));
  dialogo.open = { canceled: false, filePaths: [lixo] };
  const antes = database.getDb().prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
  const r = await invoke('backup:escolherArquivoERestaurar');
  assert.equal(r.ok, false);
  assert.ok(r.erro);
  assert.equal(database.getDb().prepare('SELECT COUNT(*) AS n FROM usuarios').get().n, antes);
  assert.equal((await invoke('auth:usuarioAtual')).papel, 'administrador', 'sessao mantida');
  dialogo.open = { canceled: true, filePaths: [] };
  await invoke('auth:logout');
});

test('PDF do comprovante: grava o arquivo escolhido; cancelar nao grava', async () => {
  await entrar('atendente');
  const destino = path.join(amb.raiz, 'os.pdf');
  dialogo.save = { canceled: true };
  assert.equal((await invoke('impressao:salvarPdf', { html: '<p>x</p>', sugestaoNomeArquivo: 'os.pdf' })).cancelado, true);
  assert.equal(fs.existsSync(destino), false);
  dialogo.save = { canceled: false, filePath: destino };
  const r = await invoke('impressao:salvarPdf', { html: '<p>x</p>', sugestaoNomeArquivo: 'os.pdf' });
  assert.deepEqual([r.ok, r.arquivo], [true, destino]);
  assert.equal(fs.readFileSync(destino, 'utf8'), '%PDF-fake');
  assert.equal((await invoke('impressao:imprimirHtml', '<p>x</p>')).ok, true);
  await invoke('auth:logout');
});

test('exclusao de usuario pelo IPC: protege o proprio usuario e o ultimo administrador', async () => {
  await entrar('admin');
  assert.equal((await invoke('auth:excluirUsuario', ids.admin)).ok, false, 'nao exclui a si mesmo');
  const lista = await invoke('auth:listarUsuarios');
  assert.ok(lista.every((u) => !('senha_hash' in u)), 'a listagem nunca traz o hash');
  assert.equal((await invoke('auth:excluirUsuario', ids.tecnico)).ok, true);
  assert.equal((await invoke('auth:listarUsuarios')).some((u) => u.id === ids.tecnico), false);
  assert.equal((await invoke('auth:login', { usuario: 'tecnico', senha: SENHA })).ok, false);
  await invoke('auth:logout');
});
