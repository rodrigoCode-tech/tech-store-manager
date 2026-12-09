// renderer/modulos/estoque.js
// Tela de Estoque: posicao atual, entrada de mercadoria, ajuste/perda,
// historico de movimentacoes e fornecedores. Rota: #/estoque[/baixo].
// Todo calculo de estoque e feito no processo principal (a tela so envia
// a intencao e mostra "anterior -> atual").

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const TIPOS = ['Entrada', 'Saída por venda', 'Ajuste', 'Devolução', 'Perda', 'Cancelamento'];

  function dataHoraBR(sql) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(sql || '');
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : sql || '';
  }

  // -------------------------------------------------------------------
  // Seletor de produto (busca + leitor de codigo de barras)
  // -------------------------------------------------------------------
  function seletorProduto(prefixo, { aoSelecionar, aoLimpar, opcional = false } = {}) {
    const { escapeHtml: esc } = window.TSM.ctx();
    let resultados = [];
    let atual = null;
    let temporizador = null;
    const id = (s) => `${prefixo}-${s}`;

    const html = `
      <div class="picker">
        <div id="${id('busca-area')}">
          <input type="text" id="${id('busca')}" autocomplete="off"
                 placeholder="${opcional ? 'Todos os produtos — ou busque por ' : 'Busque por '}nome, SKU ou leia o código de barras" />
          <div class="picker__res oculto" id="${id('res')}"></div>
        </div>
        <div class="sel-card oculto" id="${id('card')}"></div>
      </div>`;

    function desenharSelecionado() {
      $(id('busca-area')).classList.toggle('oculto', !!atual);
      $(id('card')).classList.toggle('oculto', !atual);
      if (!atual) return;
      $(id('card')).innerHTML = `
        <div><strong>${esc(atual.nome)}</strong>
          <div class="nota">${[atual.sku, atual.codigo_barras].filter(Boolean).map(esc).join(' · ')}</div></div>
        <div>Estoque atual: <strong>${atual.estoque_atual}</strong> ${esc(atual.unidade)}</div>
        <button type="button" class="botao botao--fantasma botao--pequeno" id="${id('trocar')}">Trocar</button>`;
      $(id('trocar')).addEventListener('click', () => limpar());
    }

    function definir(produto) {
      atual = produto;
      $(id('res')).classList.add('oculto');
      desenharSelecionado();
      if (aoSelecionar) aoSelecionar(produto);
    }
    function limpar() {
      atual = null;
      $(id('busca')).value = '';
      desenharSelecionado();
      if (aoLimpar) aoLimpar();
    }

    async function buscar() {
      const termo = $(id('busca')).value.trim();
      if (!termo) { $(id('res')).classList.add('oculto'); return; }
      resultados = await window.api.produtos.buscar({ termo, status: 'ativos', limite: 8 });
      $(id('res')).innerHTML = resultados.length
        ? resultados.map((p) => `<button type="button" class="picker__item" data-id="${p.id}">
              <span>${esc(p.nome)} <span class="nota">${esc(p.sku || '')}</span></span>
              <span class="nota">estoque ${p.estoque_atual}</span></button>`).join('')
        : '<div class="picker__vazio nota">Nenhum produto ativo encontrado.</div>';
      $(id('res')).classList.remove('oculto');
    }

    function ligar() {
      $(id('busca')).addEventListener('input', () => { clearTimeout(temporizador); temporizador = setTimeout(buscar, 200); });
      $(id('busca')).addEventListener('keydown', async (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const exato = await window.api.produtos.porCodigo($(id('busca')).value);
        if (exato && exato.ativo) return definir(exato);
        if (exato && !exato.ativo) {
          $(id('res')).innerHTML = '<div class="picker__vazio nota">Este produto está inativo.</div>';
          $(id('res')).classList.remove('oculto');
          return;
        }
        await buscar();
        if (resultados.length === 1) definir(resultados[0]);
      });
      $(id('res')).addEventListener('click', (ev) => {
        const item = ev.target.closest('[data-id]');
        if (!item) return;
        const p = resultados.find((x) => String(x.id) === item.dataset.id);
        if (p) definir(p);
      });
    }

    return { html, ligar, definir, limpar, atual: () => atual };
  }

  // -------------------------------------------------------------------
  // Tela
  // -------------------------------------------------------------------
  async function viewEstoque(param) {
    const { elConteudo, escapeHtml: esc, pode } = window.TSM.ctx();
    const fmt = window.dinheiro.formatarCentavos;
    const abasDisponiveis = [
      ['posicao', 'Posição', pode('estoque.ver')],
      ['entrada', 'Entrada de produtos', pode('estoque.entrada')],
      ['ajuste', 'Ajuste / Perda', pode('estoque.ajustar')],
      ['movimentacoes', 'Movimentações', pode('estoque.ver')],
      ['fornecedores', 'Fornecedores', pode('fornecedores.gerenciar')]
    ].filter(([, , ok]) => ok);

    let aba = 'posicao';
    let filtroBaixoInicial = param === 'baixo';
    let produtoParaEntrada = null;

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div><h1>Estoque</h1><p>Posição, entradas, ajustes e histórico de movimentações.</p></div>
      </div>
      <div class="abas">
        ${abasDisponiveis.map(([k, r]) => `<button type="button" class="aba" data-aba="${k}" id="aba-${k}">${r}</button>`).join('')}
      </div>
      <div id="est-corpo"></div>
    `;

    function aviso(id, tipo, texto) {
      const el = $(id);
      if (!el) return;
      el.className = `aviso aviso--${tipo}`;
      el.textContent = texto;
    }
    const resumoMov = (m) => `${m.produtoNome}: estoque anterior ${m.estoqueAnterior} → atual ${m.estoquePosterior}`;

    // ---------------- Posicao ----------------
    async function abaPosicao() {
      const categorias = await window.api.categorias.listar({});
      const config = await window.api.estoque.obterConfig();
      $('est-corpo').innerHTML = `
        <div id="pos-aviso" class="aviso oculto"></div>
        <div class="filtros-linha">
          <input type="text" id="pos-busca" placeholder="Nome, SKU, código de barras, categoria..." autofocus />
          <select id="pos-categoria"><option value="">Todas as categorias</option>
            ${categorias.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}</select>
          <label class="filtro-check"><input type="checkbox" id="pos-baixo" ${filtroBaixoInicial ? 'checked' : ''} /> Só estoque baixo</label>
        </div>
        <div class="cartao">
          <p class="nota" id="pos-resumo"></p>
          <table class="tabela tabela--compacta">
            <thead><tr><th>Produto</th><th>Categoria</th><th>Estoque</th><th>Mínimo</th><th>Situação</th><th></th></tr></thead>
            <tbody id="pos-corpo"></tbody>
          </table>
        </div>
        ${pode('estoque.configurar') ? `
        <div class="cartao" style="margin-top:20px;">
          <div class="secao-form">
            <h3>Configuração</h3>
            <label class="filtro-check">
              <input type="checkbox" id="pos-negativo" ${config.permitirNegativo ? 'checked' : ''} />
              Permitir estoque negativo (vender/baixar mesmo sem saldo)
            </label>
            <p class="nota">Desligado por padrão: o sistema recusa qualquer baixa que deixaria o estoque abaixo de zero.</p>
          </div>
        </div>` : ''}
      `;
      let lista = [];
      async function carregar() {
        lista = await window.api.produtos.buscar({
          termo: $('pos-busca').value.trim(), categoriaId: $('pos-categoria').value || null,
          status: 'ativos', apenasEstoqueBaixo: $('pos-baixo').checked, limite: 300
        });
        const baixos = await window.api.produtos.estoqueBaixo();
        $('pos-resumo').textContent = baixos.length
          ? `⚠ ${baixos.length} produto(s) com estoque baixo (atual ≤ mínimo).`
          : 'Nenhum produto com estoque baixo.';
        $('pos-corpo').innerHTML = lista.length
          ? lista.map((p) => `
              <tr style="cursor:default;">
                <td><strong>${esc(p.nome)}</strong><div class="nota">${esc(p.sku || '')}</div></td>
                <td>${esc(p.categoria_nome || '—')}</td>
                <td><strong>${p.estoque_atual}</strong> ${esc(p.unidade)}</td>
                <td>${p.estoque_minimo}</td>
                <td>${p.estoque_atual <= 0 ? '<span class="selo-estoque selo-estoque--zerado">Zerado</span>'
                    : p.estoque_baixo ? '<span class="selo-estoque selo-estoque--baixo">Baixo</span>'
                    : '<span class="selo-estoque selo-estoque--ok">OK</span>'}</td>
                <td style="text-align:right;">${pode('estoque.entrada')
                  ? `<button class="botao botao--fantasma botao--pequeno" data-entrada="${p.id}">+ Entrada</button>` : ''}</td>
              </tr>`).join('')
          : '<tr><td colspan="6" style="color:var(--texto-fraco)">Nenhum produto encontrado.</td></tr>';
      }
      let t = null;
      $('pos-busca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(carregar, 220); });
      $('pos-categoria').addEventListener('change', carregar);
      $('pos-baixo').addEventListener('change', () => { filtroBaixoInicial = $('pos-baixo').checked; carregar(); });
      $('pos-corpo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-entrada]');
        if (!b) return;
        produtoParaEntrada = lista.find((p) => String(p.id) === b.dataset.entrada) || null;
        mostrarAba('entrada');
      });
      if (pode('estoque.configurar')) {
        $('pos-negativo').addEventListener('change', async () => {
          const ligar = $('pos-negativo').checked;
          if (ligar && !confirm('Permitir estoque negativo? O sistema deixará de bloquear baixas sem saldo.')) {
            $('pos-negativo').checked = false;
            return;
          }
          const r = await window.api.estoque.salvarConfig({ permitirNegativo: ligar });
          aviso('pos-aviso', r.ok ? 'sucesso' : 'erro', r.ok ? 'Configuração salva.' : (r.erro || 'Não foi possível salvar.'));
        });
      }
      await carregar();
    }

    // ---------------- Entrada ----------------
    async function abaEntrada() {
      const fornecedores = await window.api.fornecedores.listar({});
      const comCusto = pode('produtos.gerenciar');
      // Ao escolher o produto, sugere o ultimo custo (so quem gerencia produtos ve/informa custo).
      const sugerirCusto = (p) => {
        if (comCusto && p.custo_centavos != null) $('ent-custo').value = window.dinheiro.centavosParaCampo(p.custo_centavos);
      };
      const sel = seletorProduto('ent', { aoSelecionar: sugerirCusto });
      $('est-corpo').innerHTML = `
        <div class="cartao" style="max-width:720px;">
          <div class="secao-form">
            <h3>Entrada de produtos</h3>
            <div id="ent-aviso" class="aviso oculto"></div>
            <form id="ent-form" class="form-grade">
              <div class="campo campo--largo"><label>Produto</label>${sel.html}</div>
              <div class="campo"><label>Quantidade</label><input type="number" id="ent-qtd" min="1" step="1" required /></div>
              ${comCusto ? '<div class="campo"><label>Custo unitário (R$)</label><input type="text" id="ent-custo" inputmode="decimal" placeholder="0,00" /></div>' : ''}
              <div class="campo"><label>Fornecedor</label>
                <select id="ent-fornecedor"><option value="">— nenhum —</option>
                  ${fornecedores.map((f) => `<option value="${f.id}">${esc(f.nome)}</option>`).join('')}</select></div>
              <div class="campo"><label>Observação (ex.: nota fiscal)</label><input type="text" id="ent-motivo" maxlength="200" placeholder="Compra" /></div>
              <div class="campo campo--largo"><button type="submit" class="botao botao--primario">Confirmar entrada</button></div>
            </form>
          </div>
        </div>`;
      sel.ligar();
      if (produtoParaEntrada) { sel.definir(produtoParaEntrada); produtoParaEntrada = null; }

      $('ent-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const p = sel.atual();
        if (!p) return aviso('ent-aviso', 'erro', 'Selecione o produto.');
        let custo = null;
        if (comCusto && $('ent-custo').value.trim() !== '') {
          custo = window.dinheiro.reaisParaCentavos($('ent-custo').value);
          if (custo === null) return aviso('ent-aviso', 'erro', 'Custo inválido. Exemplo: 4,00');
        }
        const r = await window.api.estoque.entrada({
          produtoId: p.id, quantidade: Number($('ent-qtd').value),
          custoUnitarioCentavos: custo, fornecedorId: $('ent-fornecedor').value || null, motivo: $('ent-motivo').value
        });
        if (r.ok) {
          aviso('ent-aviso', 'sucesso', `Entrada registrada. ${resumoMov(r.movimentacao)}`);
          sel.limpar(); $('ent-qtd').value = ''; $('ent-motivo').value = ''; if (comCusto) $('ent-custo').value = '';
        } else aviso('ent-aviso', 'erro', r.erro || 'Não foi possível registrar a entrada.');
      });
    }

    // ---------------- Ajuste / Perda ----------------
    function abaAjuste() {
      const sel = seletorProduto('aj');
      $('est-corpo').innerHTML = `
        <div class="cartao" style="max-width:720px;">
          <div class="secao-form">
            <h3>Ajuste de inventário ou perda</h3>
            <div id="aj-aviso" class="aviso oculto"></div>
            <form id="aj-form" class="form-grade">
              <div class="campo campo--largo"><label>Produto</label>${sel.html}</div>
              <div class="campo"><label>Operação</label>
                <select id="aj-tipo">
                  <option value="ajuste">Ajuste — informar a contagem real</option>
                  <option value="perda">Perda — baixar quantidade (quebra, furto...)</option>
                </select></div>
              <div class="campo"><label id="aj-rotulo">Novo estoque (contagem real)</label><input type="number" id="aj-valor" min="0" step="1" required /></div>
              <div class="campo campo--largo"><label>Motivo (obrigatório)</label><input type="text" id="aj-motivo" maxlength="200" required /></div>
              <div class="campo campo--largo"><button type="submit" class="botao botao--primario">Confirmar</button></div>
            </form>
          </div>
        </div>`;
      sel.ligar();
      $('aj-tipo').addEventListener('change', () => {
        const perda = $('aj-tipo').value === 'perda';
        $('aj-rotulo').textContent = perda ? 'Quantidade perdida' : 'Novo estoque (contagem real)';
        $('aj-valor').min = perda ? '1' : '0';
      });
      $('aj-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const p = sel.atual();
        if (!p) return aviso('aj-aviso', 'erro', 'Selecione o produto.');
        const perda = $('aj-tipo').value === 'perda';
        const valor = Number($('aj-valor').value);
        const r = perda
          ? await window.api.estoque.perda({ produtoId: p.id, quantidade: valor, motivo: $('aj-motivo').value })
          : await window.api.estoque.ajustar({ produtoId: p.id, novoEstoque: valor, motivo: $('aj-motivo').value });
        if (r.ok) {
          aviso('aj-aviso', 'sucesso', `${perda ? 'Perda' : 'Ajuste'} registrado(a). ${resumoMov(r.movimentacao)}`);
          sel.limpar(); $('aj-valor').value = ''; $('aj-motivo').value = '';
        } else aviso('aj-aviso', 'erro', r.erro || 'Não foi possível registrar.');
      });
    }

    // ---------------- Movimentacoes ----------------
    function abaMovimentacoes() {
      const sel = seletorProduto('mv', { opcional: true });
      $('est-corpo').innerHTML = `
        <div class="cartao" style="margin-bottom:16px;">
          <div class="form-grade form-grade--3">
            <div class="campo campo--largo"><label>Produto (opcional)</label>${sel.html}</div>
            <div class="campo"><label>Tipo</label>
              <select id="mv-tipo"><option value="">Todos</option>${TIPOS.map((t) => `<option>${t}</option>`).join('')}</select></div>
            <div class="campo"><label>De</label><input type="date" id="mv-de" /></div>
            <div class="campo"><label>Até</label><input type="date" id="mv-ate" /></div>
          </div>
          <div class="rodape-form"><button class="botao botao--secundario" id="mv-filtrar">Filtrar</button></div>
        </div>
        <div class="cartao">
          <table class="tabela tabela--compacta">
            <thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th>Qtd.</th><th>Estoque</th><th>Usuário</th><th>Motivo</th></tr></thead>
            <tbody id="mv-corpo"></tbody>
          </table>
        </div>`;
      sel.ligar();
      async function carregar() {
        const p = sel.atual();
        const lista = await window.api.estoque.movimentacoes({
          produtoId: p ? p.id : null, tipo: $('mv-tipo').value || null,
          de: $('mv-de').value || null, ate: $('mv-ate').value || null, limite: 200
        });
        $('mv-corpo').innerHTML = lista.length
          ? lista.map((m) => `
              <tr style="cursor:default;">
                <td>${esc(dataHoraBR(m.criado_em))}</td>
                <td>${esc(m.produto_nome)}<div class="nota">${esc(m.produto_sku || '')}</div></td>
                <td>${esc(m.tipo)}</td>
                <td class="${m.quantidade > 0 ? 'delta-pos' : 'delta-neg'}">${m.quantidade > 0 ? '+' : ''}${m.quantidade}</td>
                <td>${m.estoque_anterior} → ${m.estoque_posterior}</td>
                <td>${esc(m.usuario_nome || '—')}</td>
                <td>${esc(m.motivo || '')}${m.fornecedor_nome ? `<div class="nota">${esc(m.fornecedor_nome)}</div>` : ''}${
                  m.custo_unitario_centavos != null ? `<div class="nota">custo ${fmt(m.custo_unitario_centavos)}</div>` : ''}</td>
              </tr>`).join('')
          : '<tr><td colspan="7" style="color:var(--texto-fraco)">Nenhuma movimentação encontrada.</td></tr>';
      }
      $('mv-filtrar').addEventListener('click', carregar);
      carregar();
    }

    // ---------------- Fornecedores ----------------
    async function abaFornecedores() {
      $('est-corpo').innerHTML = `
        <div class="cartao" style="max-width:820px;">
          <div class="secao-form">
            <h3>Fornecedores</h3>
            <div id="for-aviso" class="aviso oculto"></div>
            <form id="for-form" class="form-grade">
              <input type="hidden" id="for-id" />
              <div class="campo"><label>Nome</label><input type="text" id="for-nome" maxlength="80" required /></div>
              <div class="campo"><label>Telefone</label><input type="text" id="for-tel" maxlength="30" /></div>
              <div class="campo"><label>E-mail</label><input type="text" id="for-email" maxlength="120" /></div>
              <div class="campo"><label>Observações</label><input type="text" id="for-obs" maxlength="300" /></div>
              <div class="campo campo--largo logo-acoes">
                <button type="submit" class="botao botao--secundario" id="for-salvar">Adicionar fornecedor</button>
                <button type="button" class="botao botao--fantasma oculto" id="for-cancelar">Cancelar edição</button>
              </div>
            </form>
            <table class="tabela tabela--compacta"><tbody id="for-corpo"></tbody></table>
          </div>
        </div>`;
      let lista = [];
      async function carregar() {
        lista = await window.api.fornecedores.listar({ incluirInativos: true });
        $('for-corpo').innerHTML = lista.length
          ? lista.map((f) => `
              <tr style="cursor:default;" class="${f.ativo ? '' : 'linha-inativa'}">
                <td><strong>${esc(f.nome)}</strong><div class="nota">${[f.telefone, f.email].filter(Boolean).map(esc).join(' · ')}</div></td>
                <td class="nota">${esc(f.observacoes || '')}</td>
                <td style="text-align:right; white-space:nowrap;">
                  <button class="botao botao--fantasma botao--pequeno" data-editar="${f.id}">Editar</button>
                  <button class="botao botao--fantasma botao--pequeno" data-ativo="${f.id}" data-estado="${f.ativo ? 1 : 0}">${f.ativo ? 'Inativar' : 'Reativar'}</button>
                </td>
              </tr>`).join('')
          : '<tr><td style="color:var(--texto-fraco)">Nenhum fornecedor cadastrado.</td></tr>';
      }
      const limparForm = () => {
        for (const k of ['for-id', 'for-nome', 'for-tel', 'for-email', 'for-obs']) $(k).value = '';
        $('for-salvar').textContent = 'Adicionar fornecedor';
        $('for-cancelar').classList.add('oculto');
      };
      $('for-cancelar').addEventListener('click', limparForm);
      $('for-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const r = await window.api.fornecedores.salvar({
          id: $('for-id').value ? Number($('for-id').value) : undefined,
          nome: $('for-nome').value, telefone: $('for-tel').value, email: $('for-email').value, observacoes: $('for-obs').value
        });
        if (r.ok) { limparForm(); aviso('for-aviso', 'sucesso', 'Fornecedor salvo.'); await carregar(); }
        else aviso('for-aviso', 'erro', r.erro || 'Não foi possível salvar o fornecedor.');
      });
      $('for-corpo').addEventListener('click', async (ev) => {
        const editar = ev.target.closest('[data-editar]');
        const alternar = ev.target.closest('[data-ativo]');
        if (editar) {
          const f = lista.find((x) => String(x.id) === editar.dataset.editar);
          if (!f) return;
          $('for-id').value = f.id; $('for-nome').value = f.nome; $('for-tel').value = f.telefone || '';
          $('for-email').value = f.email || ''; $('for-obs').value = f.observacoes || '';
          $('for-salvar').textContent = 'Salvar alterações';
          $('for-cancelar').classList.remove('oculto');
        } else if (alternar) {
          const r = await window.api.fornecedores.alternarAtivo(Number(alternar.dataset.ativo), alternar.dataset.estado !== '1');
          if (r.ok) await carregar(); else aviso('for-aviso', 'erro', r.erro || 'Não foi possível alterar o fornecedor.');
        }
      });
      await carregar();
    }

    // ---------------- abas ----------------
    function mostrarAba(nome) {
      aba = nome;
      for (const [k] of abasDisponiveis) $(`aba-${k}`).classList.toggle('aba--ativa', k === nome);
      return ({ posicao: abaPosicao, entrada: abaEntrada, ajuste: abaAjuste, movimentacoes: abaMovimentacoes, fornecedores: abaFornecedores })[nome]();
    }
    for (const [k] of abasDisponiveis) $(`aba-${k}`).addEventListener('click', () => { filtroBaixoInicial = false; mostrarAba(k); });
    await mostrarAba(abasDisponiveis.some(([k]) => k === aba) ? aba : abasDisponiveis[0][0]);
  }

  window.TSM.registrar('estoque', viewEstoque);
})();
