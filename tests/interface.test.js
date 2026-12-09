const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), vm = require('vm'), path = require('path');
const RAIZ = path.join(__dirname, '..');
// Teste de fumaca da interface com um DOM falso: login, todas as rotas, bloqueios por papel e comprovante.
class El {
  constructor(id) { this.id = id; this.listeners = {}; this._html = ''; this.dataset = {}; this.style = {}; this.value = ''; this.elements = { cnpj: { value: '' } };
    const set = new Set(); this.classList = { add: (c) => set.add(c), remove: (c) => set.delete(c), toggle: (c, f) => (f === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : f ? set.add(c) : set.delete(c)), contains: (c) => set.has(c) }; this.files = []; }
  set innerHTML(v) { this._html = v; } get innerHTML() { return this._html; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  querySelector() { return new El('q'); } querySelectorAll() { return []; } closest() { return null; }
  removeAttribute() {} setAttribute() {} appendChild() {} focus() {}
}
function rodar(papel, opc = {}) {
  const form = {};
  // els cria o elemento sob demanda: o teste pode preencher um campo antes de o app consulta-lo
  const els = new Proxy({}, { get: (o, k) => (typeof k === 'string' ? (o[k] = o[k] || new El(k)) : undefined) });
  const getEl = (id) => els[id];
  const doc = { getElementById: getEl, createElement: () => new El('c'), querySelectorAll: () => [], title: '' };
  const hashListeners = [];
  const usuario = { id: 1, nome: 'Fulano', usuario: 'fulano', papel, temCodigoRecuperacao: opc.temCodigo !== false, permissoes: papel === 'administrador'
    ? ['produtos.ver','produtos.gerenciar','categorias.gerenciar','fornecedores.ver','fornecedores.gerenciar','estoque.ver','estoque.entrada','estoque.ajustar','estoque.configurar','dashboard.ver','conta.gerenciar','clientes.ver','clientes.cadastrar','os.ver','os.criar','os.alterarStatus','relatorios.funcionarios','usuarios.ver','usuarios.gerenciar','loja.ver','loja.configurar','backup.fazer','backup.restaurar','auditoria.ver']
    : ['produtos.ver','fornecedores.ver','estoque.ver','estoque.entrada','dashboard.ver','conta.gerenciar','clientes.ver','os.ver','os.criar','os.alterarStatus','loja.ver','backup.fazer'] };
  const loja = { nome: 'Loja Teste', cnpj: '', telefone: '', endereco: '', email: '', logo: '' };
  const prod = { id: 1, nome: 'Capa iPhone 15', sku: 'CAP-IP15-001', codigo_barras: '7891234567895', categoria_id: 1, categoria_nome: 'Capas',
    marca: 'Acme', modelo: '', descricao: '', preco_centavos: 3990, estoque_atual: 10, estoque_minimo: 3, unidade: 'un', ativo: 1, estoque_baixo: 0,
    ...(papel === 'administrador' ? { custo_centavos: 1500 } : {}) };
  const ordem = { id: 7, numero_os: 'OS-2026-000007', cliente_nome: 'Ana', cliente_telefone: '1', aparelho_modelo: 'M', aparelho_imei: '1', data: '2026-10-01', hora: '10:00', status: 'Recebido', valor: 10, forma_pagamento: 'PIX', tipo_servico: 'T', possui_chip: 1, tela_trincada: 0, traseira_trincada: 0, camera_trincada: 0, criado_por_nome: 'Fulano' };
  const api = {
    _chamadas: [],
    categorias: { listar: async () => [{ id: 1, nome: 'Capas', ativo: 1, total_produtos: 1 }, { id: 2, nome: 'Outros', ativo: 1, total_produtos: 0 }],
      criar: async () => ({ ok: true }), renomear: async () => ({ ok: true }), alternarAtivo: async () => ({ ok: true }) },
    produtos: {
      buscar: async (f) => { api._chamadas.push(['produtos.buscar', f]); return [prod]; },
      porCodigo: async (c) => (c === '7891234567895' ? prod : null),
      estoqueBaixo: async () => [{ ...prod, estoque_atual: 2, estoque_baixo: 1 }],
      criar: async (d) => { api._chamadas.push(['produtos.criar', d]); return { ok: true, id: 9 }; },
      atualizar: async (id, d) => { api._chamadas.push(['produtos.atualizar', id, d]); return { ok: true }; },
      alternarAtivo: async () => ({ ok: true }) },
    fornecedores: { listar: async () => [{ id: 1, nome: 'Atacado XYZ', ativo: 1 }], salvar: async () => ({ ok: true }), alternarAtivo: async () => ({ ok: true }) },
    estoque: {
      entrada: async (d) => { api._chamadas.push(['estoque.entrada', d]); return { ok: true, movimentacao: { produtoNome: 'Capa iPhone 15', estoqueAnterior: 10, estoquePosterior: 60 } }; },
      ajustar: async (d) => { api._chamadas.push(['estoque.ajustar', d]); return { ok: true, movimentacao: { produtoNome: 'Capa iPhone 15', estoqueAnterior: 10, estoquePosterior: 7 } }; },
      perda: async () => ({ ok: true, movimentacao: { produtoNome: 'x', estoqueAnterior: 1, estoquePosterior: 0 } }),
      movimentacoes: async () => [{ criado_em: '2026-11-24 10:30:00', produto_nome: 'Capa iPhone 15', produto_sku: 'CAP', tipo: 'Entrada', quantidade: 50, estoque_anterior: 10, estoque_posterior: 60, usuario_nome: 'Dono', motivo: 'NF 1' }],
      obterConfig: async () => ({ permitirNegativo: false }), salvarConfig: async (d) => ({ ok: true, config: d }) },
    loja: { publica: async () => ({ nome: loja.nome, logo: '' }), obter: async () => loja, salvar: async (d) => ({ ok: true, loja: { ...loja, ...d } }) },
    auth: { existeUsuario: async () => opc.existeUsuario !== false, usuarioAtual: async () => null, login: async () => opc.loginResultado || ({ ok: true, usuario }), logout: async () => ({ ok: true }),
      criarUsuario: async () => ({ ok: true }), listarUsuarios: async () => [usuario, { id: 2, nome: 'Outro', usuario: 'outro', papel: 'tecnico' }], excluirUsuario: async () => ({ ok: true }),
      criarPrimeiroUsuario: async () => ({ ok: true, usuario, codigoRecuperacao: 'ABCDE-FGHJK-MNPQR-STVWX' }),
      trocarSenhaObrigatoria: async (n) => { api._chamadas.push(['trocarObrigatoria', n]); return { ok: true, usuario }; },
      trocarSenha: async () => ({ ok: true }), gerarCodigoRecuperacao: async () => ({ ok: true, codigo: 'AAAAA-BBBBB-CCCCC-DDDDD' }),
      recuperarSenha: async () => ({ ok: true, novoCodigo: 'NOVO11-22222-33333-44444' }),
      redefinirSenha: async () => ({ ok: true, senhaTemporaria: 'TEMP12345678' }) },
    dashboard: { indicadores: async () => ({ abertas: 1, concluidas: 2, aguardandoPagamento: 3, osDoDia: 4, estoqueBaixo: 2 }) },
    clientes: { buscar: async () => [], historico: async () => null, encontrarPorTelefone: async () => null },
    ordens: { criar: async () => ordem, obter: async () => ordem, atualizarStatus: async () => ordem, pesquisar: async () => [] },
    relatorios: { resumoFuncionarios: async () => ({ ok: true, dados: [] }), ordensFuncionario: async () => ({ ok: true, dados: [] }) },
    auditoria: { listar: async () => [{ criado_em: '2026-10-01 10:00:00', usuario_nome: null, acao: 'sistema.migracao', detalhes: '{"de":0,"para":2}' }] },
    backup: { ultimoBackup: async () => null, escolherPastaEBackup: async () => ({ ok: false, cancelado: true }), escolherArquivoERestaurar: async () => ({ ok: false, cancelado: true }) },
    impressao: { imprimirHtml: async () => ({ ok: true }), salvarPdf: async () => ({ ok: true }) }
  };
  const win = { api, location: { hash: '' }, addEventListener: (t, f) => { if (t === 'hashchange') hashListeners.push(f); }, receiptBuilder: null };
  const ctx = { window: win, document: doc, FormData: class { entries() { return Object.entries(Object.keys(form).length ? form : { usuario: 'a', senha: 'b' })[Symbol.iterator](); } }, confirm: () => true, alert: () => {}, console, Image: class {}, FileReader: class {}, setTimeout, clearTimeout, Promise };
  ctx.window.document = doc; vm.createContext(ctx);
  const carregar = (...partes) => vm.runInContext(fs.readFileSync(path.join(RAIZ, ...partes), 'utf8'), ctx);
  carregar('src', 'utils', 'dinheiro.js'); carregar('renderer', 'nucleo.js'); carregar('renderer', 'receipt.js');
  carregar('renderer', 'modulos', 'produtos.js'); carregar('renderer', 'modulos', 'estoque.js');
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'renderer', 'app.js'), 'utf8'), ctx);
  return { els, win, hashListeners, ctx, ordem, loja, form, api };
}
test('interface: login, rotas, permissoes por papel e comprovante (DOM simulado)', async () => {
  const tick = () => new Promise((r) => setTimeout(r, 20));
  for (const papel of ['administrador', 'atendente']) {
    const t = rodar(papel); await tick();
    const login = t.els['tela-login'];
    if (!/Tech Store Manager/.test(login.innerHTML) || !/Loja Teste/.test(login.innerHTML)) throw new Error('login sem marca');
    if (/Diego/.test(login.innerHTML)) throw new Error('login com nome antigo');
    // submit do login
    await t.els['form-login'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick();
    const rotas = ['dashboard', 'nova-os', 'pesquisa', 'clientes', 'funcionarios', 'configuracoes', 'os/7', 'produtos', 'estoque', 'estoque/baixo'];
    for (const r of rotas) {
      t.win.location.hash = '#/' + r; for (const f of t.hashListeners) f(); await tick();
      const html = t.els['conteudo'].innerHTML;
      if (!html || /ReferenceError/.test(html)) throw new Error(`rota ${r} vazia (${papel})`);
      if (r === 'configuracoes') {
        const tem = (x) => html.includes(x);
        const esperado = papel === 'administrador';
        for (const [rot, marca] of [['loja', 'id="form-loja"'], ['usuarios', 'Usuários do sistema'], ['atividades', 'Registro de atividades'], ['restaurar', 'Restaurar backup'], ['lixeira', 'botao-excluir-usuario']])
          if (tem(marca) !== esperado) throw new Error(`${papel}: bloco ${rot} deveria ${esperado ? '' : 'nao '}aparecer`);
        if (!tem('Fazer backup agora')) throw new Error('todos fazem backup');
        if (!tem('Minha conta') || !tem('id="form-senha"')) throw new Error(`${papel}: todos podem trocar a propria senha`);
        if (tem('Código de recuperação') !== esperado) throw new Error(`${papel}: codigo de recuperacao so para administrador`);
        if (tem('botao-redefinir-senha') !== esperado) throw new Error(`${papel}: redefinir senha de outros so para administrador`);
      }
      if (r === 'produtos') {
        const adm = papel === 'administrador';
        if (html.includes('prod-novo') !== adm) throw new Error(`${papel}: botao Novo produto so para administrador`);
        if (html.includes('<th>Custo</th>') !== adm || html.includes('<th>Margem</th>') !== adm) throw new Error(`${papel}: custo/margem so para administrador`);
        if (html.includes('id="cat-form"') !== adm) throw new Error(`${papel}: categorias so para administrador`);
        if (!html.includes('Capa iPhone 15') && !/Carregando|prod-corpo/.test(html)) throw new Error('lista de produtos');
        if (adm === false && /R\$ 15,00/.test(html)) throw new Error('custo vazou para quem nao e administrador');
      }
      if (r === 'estoque') {
        const adm = papel === 'administrador';
        for (const [aba, esperado] of [['aba-posicao', true], ['aba-entrada', true], ['aba-movimentacoes', true], ['aba-ajuste', adm], ['aba-fornecedores', adm]])
          if (html.includes(`id="${aba}"`) !== esperado) throw new Error(`${papel}: aba ${aba} deveria ${esperado ? '' : 'nao '}aparecer`);
      }
      if (r === 'funcionarios' && papel !== 'administrador' && !/restrita a administradores/.test(html)) throw new Error('funcionarios deveria ser bloqueado');
    }
    // comprovante
    const h = t.win.receiptBuilder.montarHtmlComprovante(t.ordem, { nome: 'Loja <b>X</b>', cnpj: '11.222.333/0001-81', logo: 'data:image/png;base64,AAAA' });
    if (!/TECH STORE MANAGER/.test(h) || !/Loja &lt;b&gt;X&lt;\/b&gt;/.test(h) || /Diego/.test(h)) throw new Error('comprovante incorreto');
  }
});

const tick2 = () => new Promise((r) => setTimeout(r, 20));
const clique = (el) => el.listeners.click[0]({ preventDefault() {}, target: el });

test('interface: "Esqueci minha senha" leva ao codigo de recuperacao, exibe o novo codigo uma vez e volta ao login', async () => {
  const t = rodar('administrador'); await tick2();
  const login = t.els['tela-login'];
  assert.match(login.innerHTML, /Esqueci minha senha/);

  await clique(t.els['link-esqueci']); await tick2();
  assert.match(login.innerHTML, /Código de recuperação/);
  assert.match(login.innerHTML, /Perdeu o código\? Procure o suporte técnico/);

  // confirmacao diferente: erro, sem chamar o backend
  Object.assign(t.form, { usuario: 'dono', codigo: 'X', nova: 'Nova#Senha11', confirmar: 'outra' });
  await t.els['form-recuperar'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.match(t.els['erro-recuperar'].textContent, /confirmação/);

  Object.assign(t.form, { confirmar: 'Nova#Senha11' });
  await t.els['form-recuperar'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.match(login.innerHTML, /NOVO11-22222-33333-44444/);
  assert.match(login.innerHTML, /disabled/);                // so continua depois de confirmar que anotou
  assert.equal(/Imprimir/.test(login.innerHTML), false);    // sem sessao nao imprime
  const chk = t.els['segredo-confirma']; chk.checked = true; chk.listeners.change[0]();
  assert.equal(t.els['segredo-continuar'].disabled, false);
  await clique(t.els['segredo-continuar']); await tick2();
  assert.match(login.innerHTML, /id="form-login"|Entre com seu usuário/);
});

test('interface: senha temporaria obriga a trocar antes de entrar', async () => {
  const t = rodar('tecnico', { loginResultado: { ok: true, trocarSenha: true, usuario: { nome: 'Fulano' } } }); await tick2();
  await t.els['form-login'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  const login = t.els['tela-login'];
  assert.match(login.innerHTML, /Crie uma senha nova/);
  assert.equal(t.els['conteudo'].innerHTML, '', 'o app nao abre antes da troca');

  Object.assign(t.form, { nova: 'Nova#Senha11', confirmar: 'diferente' });
  await t.els['form-troca'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.match(t.els['erro-troca'].textContent, /confirmação/);
  assert.equal(t.api._chamadas.length, 0);

  Object.assign(t.form, { confirmar: 'Nova#Senha11' });
  await t.els['form-troca'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.deepEqual(t.api._chamadas[0], ['trocarObrigatoria', 'Nova#Senha11']);
  assert.notEqual(t.els['conteudo'].innerHTML, '');
});

test('interface: configuracao inicial mostra o codigo de recuperacao antes de abrir o sistema', async () => {
  const t = rodar('administrador', { existeUsuario: false }); await tick2();
  const login = t.els['tela-login'];
  assert.match(login.innerHTML, /Confirmar senha/);

  Object.assign(t.form, { nomeLoja: 'Loja', nome: 'Dono', usuario: 'dono', senha: 'Forte#2026x', confirmar: 'x' });
  await t.els['form-setup'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.match(t.els['erro-setup'].textContent, /confirmação/);

  t.form.confirmar = 'Forte#2026x';
  await t.els['form-setup'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  assert.match(login.innerHTML, /ABCDE-FGHJK-MNPQR-STVWX/);
  assert.match(login.innerHTML, /Imprimir/);
  assert.equal(t.els['conteudo'].innerHTML, '');
  const chk = t.els['segredo-confirma']; chk.checked = true; chk.listeners.change[0]();
  await clique(t.els['segredo-continuar']); await tick2();
  assert.notEqual(t.els['conteudo'].innerHTML, '');
});

test('interface: administrador sem codigo de recuperacao ve o aviso no inicio; com codigo, nao', async () => {
  for (const [temCodigo, esperado] of [[false, true], [true, false]]) {
    const t = rodar('administrador', { temCodigo }); await tick2();
    await t.els['form-login'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
    t.win.location.hash = '#/dashboard'; for (const f of t.hashListeners) f(); await tick2();
    assert.equal(/código de recuperação/.test(t.els['conteudo'].innerHTML), esperado);
  }
});

async function entrar(papel, opc) {
  const t = rodar(papel, opc); await tick2();
  await t.els['form-login'].listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2();
  const ir = async (rota) => { t.win.location.hash = '#/' + rota; for (const f of t.hashListeners) f(); await tick2(); };
  return { t, ir, html: () => t.els['conteudo'].innerHTML };
}
const enviar = async (el) => { await el.listeners.submit[0]({ preventDefault() {}, target: {} }); await tick2(); };

test('painel: card de estoque baixo aparece e leva para a lista filtrada', async () => {
  const { t, ir, html } = await entrar('administrador');
  await ir('dashboard');
  assert.match(html(), /produto\(s\) com estoque baixo/);
  assert.match(html(), /id="ind-estoque-baixo"/);
  await t.els['ind-estoque-baixo'].listeners.click[0]();
  assert.match(t.win.location.hash, /\/estoque\/baixo$/);
});

test('produtos: cadastro envia valores em CENTAVOS inteiros e valida dinheiro', async () => {
  const { t, ir } = await entrar('administrador');
  await ir('produtos');
  await t.els['prod-novo'].listeners.click[0](); await tick2();
  assert.match(t.els['prod-modal'].innerHTML, /Novo produto/);
  assert.match(t.els['prod-modal'].innerHTML, /Estoque inicial/);

  Object.assign(t.els['pm-nome'], { value: 'Película 3D' });
  Object.assign(t.els['pm-sku'], { value: 'PEL-3D' });
  Object.assign(t.els['pm-barras'], { value: '7890000000017' });
  Object.assign(t.els['pm-categoria'], { value: '1' });
  Object.assign(t.els['pm-unidade'], { value: 'un' });
  Object.assign(t.els['pm-minimo'], { value: '3' });
  Object.assign(t.els['pm-inicial'], { value: '12' });
  Object.assign(t.els['pm-custo'], { value: '4,00' });
  Object.assign(t.els['pm-preco'], { value: 'abc' });
  await enviar(t.els['pm-form']);
  assert.match(t.els['pm-aviso'].textContent, /Preço de venda inválido/);
  assert.equal(t.api._chamadas.filter((c) => c[0] === 'produtos.criar').length, 0);

  t.els['pm-preco'].value = '1.234,56';
  await enviar(t.els['pm-form']);
  const [, dados] = t.api._chamadas.find((c) => c[0] === 'produtos.criar');
  assert.equal(dados.precoCentavos, 123456);
  assert.equal(dados.custoCentavos, 400);
  assert.equal(dados.estoqueMinimo, 3);
  assert.equal(dados.estoqueInicial, 12);
  assert.equal(dados.categoriaId, 1);
  assert.ok(Number.isInteger(dados.precoCentavos) && Number.isInteger(dados.custoCentavos));
  assert.match(t.els['prod-aviso'].textContent, /cadastrado/);

  // o leitor de codigo de barras (Enter) nao envia o formulario
  let impedido = false;
  t.els['pm-barras'].listeners.keydown[0]({ key: 'Enter', preventDefault() { impedido = true; } });
  assert.equal(impedido, true);
});

test('estoque: entrada via leitor de codigo de barras mostra "anterior -> atual" e envia custo em centavos', async () => {
  const { t, ir } = await entrar('administrador');
  await ir('estoque');
  await t.els['aba-entrada'].listeners.click[0](); await tick2();
  assert.match(t.els['est-corpo'].innerHTML, /Entrada de produtos/);

  // sem produto selecionado: erro
  Object.assign(t.els['ent-qtd'], { value: '50' });
  await enviar(t.els['ent-form']);
  assert.match(t.els['ent-aviso'].textContent, /Selecione o produto/);

  // leitor: digita o codigo e Enter
  t.els['ent-busca'].value = '7891234567895';
  await t.els['ent-busca'].listeners.keydown[0]({ key: 'Enter', preventDefault() {} }); await tick2();
  assert.match(t.els['ent-card'].innerHTML, /Capa iPhone 15/);
  assert.equal(t.els['ent-custo'].value, '15,00', 'sugere o ultimo custo');

  t.els['ent-custo'].value = '4,00';
  Object.assign(t.els['ent-fornecedor'], { value: '1' });
  Object.assign(t.els['ent-motivo'], { value: 'NF 123' });
  await enviar(t.els['ent-form']);
  const [, d] = t.api._chamadas.find((c) => c[0] === 'estoque.entrada');
  assert.deepEqual([d.produtoId, d.quantidade, d.custoUnitarioCentavos, d.fornecedorId, d.motivo], [1, 50, 400, '1', 'NF 123']);
  assert.match(t.els['ent-aviso'].textContent, /estoque anterior 10 → atual 60/);
});

test('estoque: atendente da entrada sem campo de custo; ajuste/perda so aparece para administrador', async () => {
  const { t, ir, html } = await entrar('atendente');
  await ir('estoque');
  await t.els['aba-entrada'].listeners.click[0](); await tick2();
  assert.equal(/id="ent-custo"/.test(t.els['est-corpo'].innerHTML), false);
  assert.equal(/aba-ajuste/.test(html()), false);
});

test('estoque: ajuste exige selecionar produto e mostra o resultado', async () => {
  const { t, ir } = await entrar('administrador');
  await ir('estoque');
  await t.els['aba-ajuste'].listeners.click[0](); await tick2();
  Object.assign(t.els['aj-valor'], { value: '7' }); Object.assign(t.els['aj-motivo'], { value: 'Contagem' }); Object.assign(t.els['aj-tipo'], { value: 'ajuste' });
  await enviar(t.els['aj-form']);
  assert.match(t.els['aj-aviso'].textContent, /Selecione o produto/);

  t.els['aj-busca'].value = '7891234567895';
  await t.els['aj-busca'].listeners.keydown[0]({ key: 'Enter', preventDefault() {} }); await tick2();
  await enviar(t.els['aj-form']);
  const [, d] = t.api._chamadas.find((c) => c[0] === 'estoque.ajustar');
  assert.deepEqual([d.produtoId, d.novoEstoque, d.motivo], [1, 7, 'Contagem']);
  assert.match(t.els['aj-aviso'].textContent, /anterior 10 → atual 7/);
});

test('estoque: rota /estoque/baixo abre a posicao ja filtrada; movimentacoes mostram sinal e saldo', async () => {
  const { t, ir } = await entrar('administrador');
  await ir('estoque/baixo');
  assert.match(t.els['est-corpo'].innerHTML, /checked/);
  assert.match(t.els['pos-resumo'].textContent, /1 produto\(s\) com estoque baixo/);

  await t.els['aba-movimentacoes'].listeners.click[0](); await tick2();
  assert.match(t.els['mv-corpo'].innerHTML, /\+50/);
  assert.match(t.els['mv-corpo'].innerHTML, /10 → 60/);
  assert.match(t.els['mv-corpo'].innerHTML, /24\/11\/2026 10:30/);
});
