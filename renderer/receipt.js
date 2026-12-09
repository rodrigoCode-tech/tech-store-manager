// renderer/receipt.js
// Monta o HTML das duas vias do comprovante (cliente e loja) a partir de uma
// ordem de servico e dos dados da loja (configuraveis em Configuracoes).
// "TECH STORE MANAGER" e o nome do software; o nome, CNPJ, telefone,
// endereco e logo exibidos sao os da loja. O HTML e enviado ao processo
// principal para imprimir ou exportar em PDF.

function esc(texto) {
  if (texto === null || texto === undefined) return '';
  return String(texto)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarDataBR(dataISO) {
  if (!dataISO) return '';
  const [ano, mes, dia] = dataISO.split('-');
  return `${dia}/${mes}/${ano}`;
}

function simNao(v) { return v ? 'Sim' : 'Não'; }

// Bloco de identificacao: software + dados da loja.
function cabecalhoLoja(loja, tituloDoc, via) {
  const l = loja || {};
  const linhas = [];
  if (l.cnpj) linhas.push('CNPJ: ' + esc(l.cnpj));
  if (l.telefone) linhas.push('Tel.: ' + esc(l.telefone));
  if (l.endereco) linhas.push(esc(l.endereco));
  if (l.email) linhas.push(esc(l.email));
  return `
    <div class="software">TECH STORE MANAGER</div>
    <div class="cabecalho">
      <div class="loja">
        ${l.logo ? `<img class="logo" src="${esc(l.logo)}" alt="" />` : ''}
        <div>
          <h1>${esc(l.nome || '')}</h1>
          ${linhas.map((t) => `<div class="loja-linha">${t}</div>`).join('')}
          <div class="titulo-doc">${esc(tituloDoc)}</div>
        </div>
      </div>
      <span class="selo">${esc(via)}</span>
    </div>
  `;
}

function montarHtmlComprovante(ordem, loja) {
  const estilo = `
    <style>
      * { box-sizing: border-box; }
      body { font-family: Consolas, "Courier New", monospace; color: #14181C; margin: 0; padding: 0; }
      .via { width: 100%; padding: 26px 30px; page-break-after: always; }
      .via:last-child { page-break-after: auto; }
      .software { font-size: 10px; letter-spacing: 0.18em; color: #5B6660; margin-bottom: 8px; }
      .cabecalho { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
        border-bottom: 2px dashed #14181C; padding-bottom: 12px; margin-bottom: 16px; }
      .loja { display: flex; gap: 12px; align-items: flex-start; }
      .logo { max-width: 90px; max-height: 60px; object-fit: contain; }
      .cabecalho h1 { font-size: 16px; margin: 0 0 2px; }
      .loja-linha { font-size: 11px; color: #3b4148; }
      .titulo-doc { font-size: 12px; margin-top: 6px; font-weight: bold; }
      .cabecalho .selo { font-size: 11px; font-weight: bold; border: 1px solid #14181C; padding: 3px 8px;
        border-radius: 999px; letter-spacing: 0.04em; white-space: nowrap; }
      .numero-os { font-size: 20px; font-weight: bold; letter-spacing: 2px; margin: 10px 0 16px; }
      table.dados { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 14px; }
      table.dados td { padding: 4px 0; vertical-align: top; }
      table.dados td.rotulo { color: #5B6660; width: 42%; }
      .bloco-titulo { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5B6660;
        margin: 14px 0 6px; border-bottom: 1px solid #E4DFD3; padding-bottom: 4px; }
      .assinatura { margin-top: 46px; border-top: 1px solid #14181C; width: 60%; padding-top: 6px;
        font-size: 11px; color: #5B6660; }
      .observacoes { font-size: 12px; white-space: pre-wrap; }
    </style>
  `;

  const condicoes = [
    ['Possui chip', simNao(ordem.possui_chip)],
    ['Tela trincada', simNao(ordem.tela_trincada)],
    ['Traseira trincada', simNao(ordem.traseira_trincada)],
    ['Câmera trincada', simNao(ordem.camera_trincada)]
  ].map(([r, v]) => `<tr><td class="rotulo">${r}</td><td>${v}</td></tr>`).join('');

  const viaCliente = `
    <div class="via">
      ${cabecalhoLoja(loja, 'Comprovante de Serviço', 'VIA DO CLIENTE')}
      <div class="numero-os">${esc(ordem.numero_os)}</div>
      <table class="dados">
        <tr><td class="rotulo">Data</td><td>${formatarDataBR(ordem.data)} ${esc(ordem.hora)}</td></tr>
        <tr><td class="rotulo">Aparelho</td><td>${esc(ordem.aparelho_modelo)}</td></tr>
        <tr><td class="rotulo">Serviço</td><td>${esc(ordem.tipo_servico)}</td></tr>
        <tr><td class="rotulo">Valor</td><td>${formatarMoeda(ordem.valor)}</td></tr>
        <tr><td class="rotulo">Forma de pagamento</td><td>${esc(ordem.forma_pagamento)}</td></tr>
      </table>
      <div class="assinatura">Assinatura do técnico responsável</div>
    </div>
  `;

  const viaLoja = `
    <div class="via">
      ${cabecalhoLoja(loja, 'Controle Interno de Serviço', 'VIA DA LOJA')}
      <div class="numero-os">${esc(ordem.numero_os)}</div>
      <table class="dados">
        <tr><td class="rotulo">Data</td><td>${formatarDataBR(ordem.data)} ${esc(ordem.hora)}</td></tr>
        <tr><td class="rotulo">Cliente</td><td>${esc(ordem.cliente_nome)}</td></tr>
        <tr><td class="rotulo">Telefone</td><td>${esc(ordem.cliente_telefone || '—')}</td></tr>
        <tr><td class="rotulo">IMEI</td><td>${esc(ordem.aparelho_imei || '—')}</td></tr>
        <tr><td class="rotulo">Modelo</td><td>${esc(ordem.aparelho_modelo)}</td></tr>
      </table>

      <div class="bloco-titulo">Condições do aparelho na entrada</div>
      <table class="dados">${condicoes}</table>
      ${ordem.senha_aparelho ? `<table class="dados"><tr><td class="rotulo">Senha do aparelho</td><td>${esc(ordem.senha_aparelho)}</td></tr></table>` : ''}
      ${ordem.observacoes_aparelho ? `<div class="observacoes">${esc(ordem.observacoes_aparelho)}</div>` : ''}

      <div class="bloco-titulo">Serviço realizado</div>
      <table class="dados">
        <tr><td class="rotulo">Tipo</td><td>${esc(ordem.tipo_servico)}</td></tr>
        <tr><td class="rotulo">Valor</td><td>${formatarMoeda(ordem.valor)}</td></tr>
        <tr><td class="rotulo">Pagamento</td><td>${esc(ordem.forma_pagamento)}</td></tr>
      </table>
      ${ordem.descricao_servico ? `<div class="observacoes">${esc(ordem.descricao_servico)}</div>` : ''}
      ${ordem.observacoes ? `<div class="bloco-titulo">Observações</div><div class="observacoes">${esc(ordem.observacoes)}</div>` : ''}

      <div class="assinatura">Assinatura do técnico responsável</div>
    </div>
  `;

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">${estilo}</head><body>${viaCliente}${viaLoja}</body></html>`;
}

window.receiptBuilder = { montarHtmlComprovante };
