// INTEGRACAO: a interface REAL (renderer/*.js) usada como uma pessoa usaria,
// ligada a ponte REAL (preload) -> main.js REAL -> banco em arquivo.
// Nada de api falsa: se a tela montar um argumento errado, ou o main.js
// responder diferente do que a tela espera, estes testes falham.
// (O DOM e simulado: validamos o fluxo e o que seria exibido, nao o visual.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const { iniciarApp, SENHA_PADRAO: SENHA } = require('../helpers/app');
const { abrirInterface } = require('../helpers/dom-falso');
const seg = require('../../src/utils/seguranca');
const auth = require('../../src/db/auth');

let app; let db;
const S = {};
const ANO = new Date().getFullYear();
const um = (sql, ...p) => db.prepare(sql).get(...p);

async function entrarNaTela(pagina, usuario, senha) {
  pagina.limparForm();
  pagina.preencher({ usuario, senha });
  await pagina.els['form-login'].disparar('submit');
}
// Reabre a janela (como fechar e abrir o app): a sessao do main.js define se pede login.
async function novaJanela({ sair = false } = {}) {
  if (sair) await app.invoke('auth:logout');
  const p = abrirInterface(app.api);
  await p.esperar(80);
  return p;
}

test.before(async () => { app = await iniciarApp(); db = app.database.getDb(); });
test.after(() => app.encerrar());

test('configuracao inicial pela tela: cria o administrador, mostra o codigo de recuperacao e abre o sistema', async () => {
  const p = await novaJanela();
  assert.match(p.login, /Configuração inicial/);
  assert.match(p.login, /Confirmar senha/);

  p.preencher({ nomeLoja: 'Smart Tech', nome: 'Dono da Loja', usuario: 'dono', senha: SENHA, confirmar: 'diferente' });
  await p.els['form-setup'].disparar('submit');
  assert.match(p.els['erro-setup'].textContent, /confirmação/);
  assert.equal(um('SELECT COUNT(*) AS n FROM usuarios').n, 0, 'nada foi criado');

  p.preencher({ confirmar: SENHA });
  await p.els['form-setup'].disparar('submit');
  await p.esperar(40);

  // a tela mostra o codigo UMA vez, e ele e o que esta guardado (como hash) no banco
  const codigo = /([0-9A-Z]{5}(?:-[0-9A-Z]{5}){3})/.exec(p.login)[1];
  const hash = um("SELECT codigo_recuperacao_hash AS h FROM usuarios WHERE usuario = 'dono'").h;
  assert.equal(bcrypt.compareSync(seg.normalizarCodigo(codigo), hash), true, 'o codigo exibido e o que vale no banco');
  assert.equal(p.conteudo, '', 'o sistema so abre depois de confirmar que anotou o codigo');
  assert.match(p.login, /id="segredo-continuar" disabled/, 'o botao Continuar nasce desabilitado');

  p.els['segredo-confirma'].checked = true;
  await p.els['segredo-confirma'].disparar('change');
  await p.els['segredo-continuar'].disparar('click');
  await p.esperar(60);

  assert.match(p.conteudo, /Início/);
  assert.equal(p.els['marca-nome-loja'].textContent, 'Smart Tech');
  assert.equal((await app.api.loja.obter()).nome, 'Smart Tech');
});

test('OS pela tela: abrir, ver o numero, mudar o status, achar na pesquisa, abrir pelo cliente', async () => {
  const p = await novaJanela();            // o main.js ainda tem a sessao do administrador: abre direto
  assert.match(p.conteudo, /Início/);

  await p.ir('nova-os');
  p.limparForm();
  p.preencher({
    clienteNome: 'Maria Silva', clienteTelefone: '(85) 98888-1111', clienteCpf: '529.982.247-25',
    modelo: 'iPhone 12', imei: '350000000000001', observacoesAparelho: 'Risco na lateral', senhaAparelho: '1234',
    tipoServico: 'Troca de tela', valor: '250', descricaoServico: 'Display original', formaPagamento: 'PIX', status: 'Recebido', observacoes: ''
  });
  await p.els['form-nova-os'].disparar('submit');
  await p.esperar(100);

  const o = um("SELECT * FROM ordens_servico WHERE numero_os = ?", `OS-${ANO}-000001`);
  assert.ok(o, 'a OS foi gravada');
  assert.deepEqual([o.valor, o.forma_pagamento, o.senha_aparelho, o.status, o.tipo_servico], [250, 'PIX', '1234', 'Recebido', 'Troca de tela']);
  assert.equal(um('SELECT cpf FROM clientes WHERE id = ?', o.cliente_id).cpf, '52998224725', 'CPF guardado so com digitos');
  S.os = o.id; S.cliente = o.cliente_id;

  // a tela foi para a OS recem criada
  assert.equal(p.win.location.hash, `#/os/${o.id}`);
  assert.match(p.conteudo, new RegExp(`OS-${ANO}-000001`));
  assert.match(p.conteudo, /Maria Silva/);
  assert.match(p.conteudo, /Aberta por Dono da Loja/);
  assert.match(p.conteudo, /1234/);

  // validacao do backend aparece na tela (e nada e gravado)
  await p.ir('nova-os');
  p.limparForm();
  p.preencher({ clienteNome: 'Joao', modelo: 'Moto', tipoServico: 'Bateria', valor: '-5', formaPagamento: 'PIX', status: 'Recebido', clienteCpf: '' });
  await p.els['form-nova-os'].disparar('submit');
  await p.esperar(60);
  assert.match(p.els['aviso-os-erro'].textContent, /valor de serviço válido/);
  assert.equal(um('SELECT COUNT(*) AS n FROM ordens_servico').n, 1);

  // mudar o status
  await p.ir(`os/${S.os}`);
  await p.els['select-status'].disparar('change', { target: { value: 'Pronto' } });
  await p.esperar(60);
  assert.equal(um('SELECT status FROM ordens_servico WHERE id = ?', S.os).status, 'Pronto');
  assert.match(p.conteudo, /Pronto/);

  // pesquisa (com o atraso de digitacao da tela)
  await p.ir('pesquisa');
  p.els['input-pesquisa'].value = 'maria';
  await p.els['input-pesquisa'].disparar('input');
  await p.esperar(350);
  assert.match(p.els['corpo-resultados'].innerHTML, new RegExp(`OS-${ANO}-000001`));
  p.els['input-pesquisa'].value = 'zzzz';
  await p.els['input-pesquisa'].disparar('input');
  await p.esperar(350);
  assert.match(p.els['corpo-resultados'].innerHTML, /Nenhum resultado/);

  // historico pelo cadastro de clientes
  await p.ir('clientes');
  assert.match(p.els['lista-clientes'].innerHTML, /Maria Silva/);
  await p.els['lista-clientes'].disparar('click', { target: { closest: () => ({ dataset: { id: String(S.cliente) } }) } });
  assert.match(p.els['painel-historico-cliente'].innerHTML, new RegExp(`OS-${ANO}-000001`));
  assert.match(p.els['painel-historico-cliente'].innerHTML, /iPhone 12/);
});

test('comprovante pela tela: o HTML que chega a impressao e o PDF salvo tem as duas vias e os dados da loja', async () => {
  const p = await novaJanela();
  await p.ir(`os/${S.os}`);
  await p.els['botao-imprimir'].disparar('click');
  await p.esperar(40);

  assert.equal(app.janelas.impressoes, 1);
  const html = decodeURIComponent(app.janelas.ultimaUrl.split(',').slice(1).join(','));
  assert.match(html, /VIA DO CLIENTE/);
  assert.match(html, /VIA DA LOJA/);
  assert.match(html, /TECH STORE MANAGER/);
  assert.match(html, /Smart Tech/, 'nome da loja vindo das configuracoes');
  assert.match(html, new RegExp(`OS-${ANO}-000001`));
  assert.equal((html.match(/1234/g) || []).length, 1, 'senha do aparelho so na via da loja');
  assert.equal(/diego/i.test(html), false);

  const pdf = path.join(app.amb.raiz, 'comprovante.pdf');
  app.dialogo.save = { canceled: false, filePath: pdf };
  await p.els['botao-salvar-pdf'].disparar('click');
  await p.esperar(40);
  assert.equal(fs.readFileSync(pdf, 'utf8'), '%PDF-fake');
});

test('produto e estoque pela tela: cadastro em centavos, entrada pelo leitor de codigo de barras e painel de estoque baixo', async () => {
  const p = await novaJanela();
  await p.ir('produtos');
  await p.els['prod-novo'].disparar('click');
  const campos = { 'pm-nome': 'Película 3D', 'pm-sku': 'PEL-3D', 'pm-barras': '7890000000017', 'pm-minimo': '5', 'pm-inicial': '12', 'pm-custo': '4,00', 'pm-preco': '1.234,56' };
  for (const [id, valor] of Object.entries(campos)) p.els[id].value = valor;
  p.els['pm-categoria'].value = String(um("SELECT id FROM categorias WHERE nome = 'Películas'").id);
  p.els['pm-unidade'].value = 'un';
  await p.els['pm-form'].disparar('submit');
  await p.esperar(60);

  const prod = um("SELECT * FROM produtos WHERE sku = 'PEL-3D'");
  assert.deepEqual([prod.custo_centavos, prod.preco_centavos, prod.estoque_minimo, prod.estoque_atual], [400, 123456, 5, 12], 'a tela converte para centavos inteiros');
  assert.match(p.els['prod-aviso'].textContent, /cadastrado/);
  assert.match(p.els['prod-corpo'].innerHTML, /Película 3D/);
  assert.match(p.els['prod-corpo'].innerHTML, /R\$ 1\.234,56/);
  S.produto = prod.id;

  // duplicidade (SKU) volta como erro na propria tela
  await p.els['prod-novo'].disparar('click');
  p.els['pm-nome'].value = 'Outro'; p.els['pm-sku'].value = 'pel-3d'; p.els['pm-barras'].value = ''; p.els['pm-preco'].value = '1,00'; p.els['pm-custo'].value = '0';
  p.els['pm-minimo'].value = '0'; p.els['pm-inicial'].value = '0';
  await p.els['pm-form'].disparar('submit');
  await p.esperar(60);
  assert.match(p.els['pm-aviso'].textContent, /Já existe um produto com o SKU/);
  assert.equal(um('SELECT COUNT(*) AS n FROM produtos').n, 1);

  // entrada: o leitor "digita" o codigo e aperta Enter
  await p.ir('estoque');
  await p.els['aba-entrada'].disparar('click');
  p.els['ent-busca'].value = '7890000000017';
  await p.els['ent-busca'].disparar('keydown', { key: 'Enter' });
  assert.match(p.els['ent-card'].innerHTML, /Película 3D/);
  assert.equal(p.els['ent-custo'].value, '4,00', 'sugere o ultimo custo');
  p.els['ent-qtd'].value = '50'; p.els['ent-custo'].value = '5,00'; p.els['ent-fornecedor'].value = ''; p.els['ent-motivo'].value = 'NF 777';
  await p.els['ent-form'].disparar('submit');
  await p.esperar(60);
  assert.match(p.els['ent-aviso'].textContent, /estoque anterior 12 → atual 62/);
  assert.deepEqual([um('SELECT estoque_atual AS e, custo_centavos AS c FROM produtos WHERE id = ?', S.produto).e, um('SELECT custo_centavos AS c FROM produtos WHERE id = ?', S.produto).c], [62, 500]);
  const mov = um('SELECT * FROM estoque_movimentacoes WHERE produto_id = ? ORDER BY id DESC', S.produto);
  assert.deepEqual([mov.tipo, mov.quantidade, mov.estoque_anterior, mov.estoque_posterior, mov.custo_unitario_centavos, mov.motivo], ['Entrada', 50, 12, 62, 500, 'NF 777']);

  // painel: produto com estoque baixo aparece e leva a lista filtrada
  await app.api.produtos.criar({ nome: 'Cabo USB', sku: 'CAB-1', precoCentavos: 2500, estoqueMinimo: 5, estoqueInicial: 1 });
  await p.ir('dashboard');
  assert.match(p.conteudo, /id="ind-estoque-baixo"[\s\S]*?indicador__valor">1</);
  await p.els['ind-estoque-baixo'].disparar('click');
  await p.esperar(80);
  assert.match(p.win.location.hash, /\/estoque\/baixo$/);
  assert.match(p.els['pos-corpo'].innerHTML, /Cabo USB/);
  assert.equal(/Película 3D/.test(p.els['pos-corpo'].innerHTML), false, 'so os de estoque baixo');
});

test('atendente na tela: nao ve o custo, nao ve o que e do administrador, e o servidor tambem recusa', async () => {
  auth.criarUsuario({ nome: 'Luana', usuario: 'luana', senha: SENHA, papel: 'atendente' });
  const p = await novaJanela({ sair: true });
  assert.match(p.login, /Entre com seu usuário e senha/);
  await entrarNaTela(p, 'luana', 'errada');
  assert.match(p.els['erro-login'].textContent, /Usuário ou senha incorretos/);
  await entrarNaTela(p, 'luana', SENHA);
  await p.esperar(60);
  assert.match(p.conteudo, /Início/);

  await p.ir('produtos');
  assert.equal(p.conteudo.includes('prod-novo'), false);
  assert.equal(p.conteudo.includes('<th>Custo</th>'), false);
  assert.equal(p.conteudo.includes('id="cat-form"'), false);
  assert.match(p.els['prod-corpo'].innerHTML, /Película 3D/, 've o produto e o preco');
  assert.match(p.els['prod-corpo'].innerHTML, /R\$ 1\.234,56/);
  assert.equal(/R\$\s5,00/.test(p.els['prod-corpo'].innerHTML), false, 'o custo (R$ 5,00) nao chega a tela');

  await p.ir('estoque');
  assert.equal(p.conteudo.includes('id="aba-ajuste"'), false);
  assert.equal(p.conteudo.includes('id="aba-fornecedores"'), false);
  await p.els['aba-entrada'].disparar('click');
  assert.equal(p.els['est-corpo'].innerHTML.includes('id="ent-custo"'), false, 'sem campo de custo na entrada');

  await p.ir('configuracoes');
  assert.equal(p.conteudo.includes('id="form-loja"'), false);
  assert.equal(p.conteudo.includes('id="form-novo-usuario"'), false);
  assert.equal(p.conteudo.includes('Restaurar backup'), false);
  assert.match(p.conteudo, /id="form-senha"/, 'mas pode trocar a propria senha');

  // mesmo "forjando" a chamada, o main.js recusa
  await assert.rejects(() => app.api.produtos.criar({ nome: 'Invasor' }), /permissão/);
  await assert.rejects(() => app.api.estoque.ajustar({ produtoId: S.produto, novoEstoque: 0, motivo: 'x' }), /permissão/);
});

test('senha temporaria pela tela: administrador redefine, a pessoa entra e e obrigada a criar a propria senha', async () => {
  const luana = um("SELECT id FROM usuarios WHERE usuario = 'luana'").id;
  const adm = await novaJanela({ sair: true });
  await entrarNaTela(adm, 'dono', SENHA);
  await adm.esperar(60);
  await adm.ir('configuracoes');
  assert.match(adm.conteudo, /luana/);

  // clique no botao de chave da linha da Luana
  await adm.els['corpo-usuarios'].disparar('click', {
    target: { closest: (sel) => (sel === '.botao-redefinir-senha' ? { dataset: { id: String(luana), nome: 'Luana' } } : null) }
  });
  await adm.esperar(60);
  const temporaria = /segredo-caixa" id="segredo-valor">([0-9A-Z]{12})</.exec(adm.login)[1];
  assert.match(adm.login, /Senha temporária gerada/);
  adm.els['segredo-confirma'].checked = true;
  await adm.els['segredo-confirma'].disparar('change');
  await adm.els['segredo-continuar'].disparar('click');

  const luanaTela = await novaJanela({ sair: true });
  await entrarNaTela(luanaTela, 'luana', SENHA);
  assert.match(luanaTela.els['erro-login'].textContent, /Usuário ou senha incorretos/, 'a senha antiga deixou de valer');
  await entrarNaTela(luanaTela, 'luana', temporaria);
  assert.match(luanaTela.login, /Crie uma senha nova/);
  assert.equal(luanaTela.conteudo, '', 'o sistema nao abre com a senha temporaria');

  luanaTela.preencher({ nova: 'Minha#Senha2026', confirmar: 'Minha#Senha2026' });
  await luanaTela.els['form-troca'].disparar('submit');
  await luanaTela.esperar(80);
  assert.match(luanaTela.conteudo, /Início/);
  assert.equal(um("SELECT deve_trocar_senha AS d FROM usuarios WHERE usuario = 'luana'").d, 0);
  assert.equal((await app.api.auth.login('luana', temporaria)).ok, false, 'a temporaria nao vale mais');
  assert.equal((await app.api.auth.login('luana', 'Minha#Senha2026')).ok, true);
});

test('esqueci minha senha pela tela: o codigo de recuperacao do administrador devolve o acesso', async () => {
  const codigo = (await (async () => { await app.api.auth.login('dono', SENHA); return app.api.auth.gerarCodigoRecuperacao(SENHA); })()).codigo;
  const p = await novaJanela({ sair: true });
  await p.els['link-esqueci'].disparar('click');
  assert.match(p.login, /Código de recuperação/);

  p.preencher({ usuario: 'dono', codigo: codigo.toLowerCase(), nova: 'Recuperada#2026', confirmar: 'Recuperada#2026' });
  await p.els['form-recuperar'].disparar('submit');
  await p.esperar(60);
  assert.match(p.login, /Senha redefinida/);
  assert.equal(/Imprimir/.test(p.login), false);
  assert.equal(um("SELECT COUNT(*) AS n FROM usuarios WHERE usuario = 'dono'").n, 1);

  p.els['segredo-confirma'].checked = true;
  await p.els['segredo-confirma'].disparar('change');
  await p.els['segredo-continuar'].disparar('click');
  await entrarNaTela(p, 'dono', 'Recuperada#2026');
  await p.esperar(60);
  assert.match(p.conteudo, /Início/);
  assert.equal((await app.api.auth.login('dono', SENHA)).ok, false);
});
