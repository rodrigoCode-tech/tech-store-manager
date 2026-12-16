// renderer/receipt.js: HTML das duas vias do comprovante.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'receipt.js'), 'utf8'), ctx);
const { montarHtmlComprovante } = ctx.window.receiptBuilder;

const ordem = (extra = {}) => ({
  numero_os: 'OS-2026-000125', data: '2026-10-01', hora: '14:35',
  cliente_nome: 'Maria Silva', cliente_telefone: '85988881111',
  aparelho_modelo: 'iPhone 12', aparelho_imei: '350000000000001',
  possui_chip: 1, tela_trincada: 1, traseira_trincada: 0, camera_trincada: 0,
  observacoes_aparelho: 'Risco na lateral', senha_aparelho: 'PIN-4321',
  tipo_servico: 'Troca de tela', descricao_servico: 'Display original', valor: 350,
  forma_pagamento: 'PIX', observacoes: 'Retira amanhã', ...extra
});
const loja = { nome: 'Tech Cell Fortaleza', cnpj: '11.222.333/0001-81', telefone: '(85) 99999-9999', endereco: 'Rua A, 10', email: 'contato@loja.com', logo: '' };

// divide o documento nas duas vias
function vias(html) {
  const i = html.indexOf('VIA DA LOJA');
  assert.ok(i > 0, 'existe a via da loja');
  const inicioLoja = html.lastIndexOf('<div class="via">', i);
  return { cliente: html.slice(0, inicioLoja), loja: html.slice(inicioLoja) };
}

test('gera as duas vias, identificadas, com o nome do software e o numero da OS em cada uma', () => {
  const html = montarHtmlComprovante(ordem(), loja);
  assert.match(html, /VIA DO CLIENTE/);
  assert.match(html, /VIA DA LOJA/);
  assert.equal((html.match(/TECH STORE MANAGER/g) || []).length, 2);
  assert.equal((html.match(/OS-2026-000125/g) || []).length, 2);
  assert.equal((html.match(/Assinatura do técnico responsável/g) || []).length, 2);
  assert.match(html, /Comprovante de Serviço/);
  assert.match(html, /Controle Interno de Serviço/);
});

test('via do cliente: o essencial, sem dados internos (telefone, IMEI, senha do aparelho, condicoes)', () => {
  const { cliente } = vias(montarHtmlComprovante(ordem(), loja));
  for (const esperado of ['iPhone 12', 'Troca de tela', 'PIX', '01/10/2026 14:35']) assert.ok(cliente.includes(esperado), esperado);
  assert.match(cliente, /R\$\s350,00/);
  for (const proibido of ['PIN-4321', '350000000000001', '85988881111', 'Maria Silva', 'Risco na lateral']) {
    assert.equal(cliente.includes(proibido), false, `a via do cliente nao deve mostrar ${proibido}`);
  }
});

test('via da loja: controle completo, com a senha do aparelho SOMENTE nela', () => {
  const { loja: viaLoja, cliente } = vias(montarHtmlComprovante(ordem(), loja));
  for (const esperado of ['Maria Silva', '85988881111', '350000000000001', 'iPhone 12', 'PIN-4321', 'Risco na lateral', 'Display original', 'Retira amanhã', 'Senha do aparelho']) {
    assert.ok(viaLoja.includes(esperado), esperado);
  }
  assert.equal(cliente.includes('Senha do aparelho'), false);
  // condicoes de entrada
  assert.match(viaLoja, /Possui chip<\/td><td>Sim/);
  assert.match(viaLoja, /Tela trincada<\/td><td>Sim/);
  assert.match(viaLoja, /Traseira trincada<\/td><td>Não/);
  assert.match(viaLoja, /Câmera trincada<\/td><td>Não/);
});

test('dados da loja configuraveis aparecem nas duas vias; "Diego Cell" nunca vem do codigo', () => {
  const html = montarHtmlComprovante(ordem(), loja);
  const v = vias(html);
  for (const parte of [v.cliente, v.loja]) {
    for (const dado of ['Tech Cell Fortaleza', 'CNPJ: 11.222.333/0001-81', 'Tel.: (85) 99999-9999', 'Rua A, 10', 'contato@loja.com']) {
      assert.ok(parte.includes(dado), dado);
    }
  }
  assert.equal(/diego/i.test(html), false);

  // outra loja, sem nenhuma alteracao de codigo
  const outra = montarHtmlComprovante(ordem(), { nome: 'Smart Tech' });
  assert.match(outra, /Smart Tech/);
  assert.equal(outra.includes('Tech Cell Fortaleza'), false);
  assert.equal(outra.includes('CNPJ:'), false, 'campos vazios nao geram linhas');
});

test('logo da loja: aparece como imagem quando configurada e some quando nao ha', () => {
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  const com = montarHtmlComprovante(ordem(), { ...loja, logo });
  assert.equal((com.match(/<img class="logo" src="data:image\/png;base64,iVBORw0KGgo=" alt="" \/>/g) || []).length, 2);
  assert.equal(montarHtmlComprovante(ordem(), loja).includes('<img'), false);
});

test('seguranca: todo texto digitado e escapado (nada vira HTML/script no comprovante)', () => {
  const ataque = '<script>alert(1)</script>';
  const html = montarHtmlComprovante(ordem({
    cliente_nome: ataque, aparelho_modelo: '<img src=x onerror=alert(2)>', observacoes: '"><b>x</b>',
    descricao_servico: ataque, senha_aparelho: ataque, tipo_servico: '&<>"'
  }), { ...loja, nome: ataque, endereco: ataque, logo: 'data:image/png;base64,AA"onerror="alert(3)' });
  assert.equal(html.includes('<script>alert'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('<b>x</b>'), false);
  assert.equal(html.includes('onerror="alert(3)'), false, 'aspas do logo nao quebram o atributo');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&amp;&lt;&gt;&quot;/);
});

test('campos opcionais ausentes nao geram blocos vazios nem quebram', () => {
  const minimo = ordem({ senha_aparelho: null, observacoes_aparelho: null, descricao_servico: null, observacoes: null, cliente_telefone: null, aparelho_imei: null });
  const html = montarHtmlComprovante(minimo, loja);
  assert.equal(html.includes('Senha do aparelho'), false);
  assert.equal(html.includes('>Observações<'), false);
  assert.match(vias(html).loja, /Telefone<\/td><td>—/);
  assert.match(vias(html).loja, /IMEI<\/td><td>—/);
  assert.doesNotThrow(() => montarHtmlComprovante(ordem(), null));
  assert.doesNotThrow(() => montarHtmlComprovante(ordem(), undefined));
  assert.match(montarHtmlComprovante(ordem({ valor: 0 }), loja), /R\$\s0,00/);
});

test('valor em reais: formatacao brasileira com milhar e centavos', () => {
  assert.match(montarHtmlComprovante(ordem({ valor: 1234.5 }), loja), /R\$\s1\.234,50/);
  assert.match(montarHtmlComprovante(ordem({ valor: 99.9 }), loja), /R\$\s99,90/);
});

test('documento completo e valido para impressao/PDF', () => {
  const html = montarHtmlComprovante(ordem(), loja);
  assert.match(html, /^<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">/);
  assert.match(html, /<\/body><\/html>$/);
  assert.match(html, /page-break-after: always/, 'cada via sai em uma pagina');
});
