// renderer/modulos/produtos.js
// Tela de Produtos: busca, cadastro/edicao, ativar/inativar e categorias.
// Dinheiro sempre em centavos inteiros (dinheiro.js); o custo so chega do
// processo principal para quem gerencia produtos (administrador).

(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const UNIDADES = [['un', 'Unidade'], ['par', 'Par'], ['cx', 'Caixa'], ['kit', 'Kit'], ['m', 'Metro']];

  function selo(p) {
    if (p.estoque_atual <= 0) return '<span class="selo-estoque selo-estoque--zerado">Zerado</span>';
    if (p.estoque_baixo) return '<span class="selo-estoque selo-estoque--baixo">Baixo</span>';
    return '<span class="selo-estoque selo-estoque--ok">OK</span>';
  }

  function margemTexto(preco, custo) {
    if (!(preco > 0)) return '—';
    const dezenas = Math.round(((preco - custo) * 1000) / preco); // inteiro em 0,1%
    return `${(dezenas / 10).toFixed(1).replace('.', ',')}%`;
  }

  async function viewProdutos() {
    const { elConteudo, escapeHtml: esc, pode } = window.TSM.ctx();
    const gerencia = pode('produtos.gerenciar');
    const gerenciaCategorias = pode('categorias.gerenciar');
    const categorias = await window.api.categorias.listar({});
    const fmt = window.dinheiro.formatarCentavos;

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Produtos</h1>
          <p>Cadastro, preços e situação de estoque. ${gerencia ? '' : 'Consulta (somente leitura).'}</p>
        </div>
        ${gerencia ? '<button class="botao botao--primario" id="prod-novo">+ Novo produto</button>' : ''}
      </div>

      <div id="prod-aviso" class="aviso oculto"></div>

      <div class="filtros-linha">
        <input type="text" id="prod-busca" placeholder="Nome, SKU, código de barras, marca, categoria..." autofocus />
        <select id="prod-categoria">
          <option value="">Todas as categorias</option>
          ${categorias.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('')}
        </select>
        <select id="prod-status">
          <option value="ativos">Ativos</option>
          <option value="inativos">Inativos</option>
          <option value="todos">Todos</option>
        </select>
        <label class="filtro-check"><input type="checkbox" id="prod-baixo" /> Só estoque baixo</label>
      </div>

      <div class="cartao">
        <table class="tabela tabela--compacta">
          <thead>
            <tr>
              <th>Produto</th><th>Categoria</th><th>Estoque</th>
              ${gerencia ? '<th>Custo</th>' : ''}<th>Preço</th>${gerencia ? '<th>Margem</th>' : ''}
            </tr>
          </thead>
          <tbody id="prod-corpo"><tr><td colspan="6" style="color:var(--texto-fraco)">Carregando…</td></tr></tbody>
        </table>
        <p class="nota" id="prod-contagem"></p>
      </div>

      ${gerenciaCategorias ? `
      <div class="cartao" style="margin-top:20px;">
        <div class="secao-form">
          <h3>Categorias</h3>
          <div id="cat-aviso" class="aviso oculto"></div>
          <form id="cat-form" class="logo-acoes" style="margin-bottom:12px;">
            <input type="text" id="cat-nome" placeholder="Nova categoria" maxlength="40" required />
            <button type="submit" class="botao botao--secundario botao--pequeno">Adicionar</button>
          </form>
          <table class="tabela tabela--compacta"><tbody id="cat-corpo"></tbody></table>
        </div>
      </div>` : ''}

      <div class="modal-fundo oculto" id="prod-modal"></div>
    `;

    let lista = [];
    let categoriasAtuais = categorias;

    function aviso(id, tipo, texto) {
      const el = $(id);
      if (!el) return;
      el.className = `aviso aviso--${tipo}`;
      el.textContent = texto;
    }

    async function carregar() {
      lista = await window.api.produtos.buscar({
        termo: $('prod-busca').value.trim(),
        categoriaId: $('prod-categoria').value || null,
        status: $('prod-status').value,
        apenasEstoqueBaixo: $('prod-baixo').checked,
        limite: 300
      });
      $('prod-corpo').innerHTML = lista.length
        ? lista.map((p) => `
            <tr data-id="${p.id}" class="${p.ativo ? '' : 'linha-inativa'}">
              <td>
                <strong>${esc(p.nome)}</strong>${p.ativo ? '' : ' <span class="selo-status">inativo</span>'}
                <div class="nota">${[p.sku, p.codigo_barras, [p.marca, p.modelo].filter(Boolean).join(' ')].filter(Boolean).map(esc).join(' · ')}</div>
              </td>
              <td>${esc(p.categoria_nome || '—')}</td>
              <td>${selo(p)} <span class="nota">${p.estoque_atual} ${esc(p.unidade)} (mín. ${p.estoque_minimo})</span></td>
              ${gerencia ? `<td>${fmt(p.custo_centavos)}</td>` : ''}
              <td>${fmt(p.preco_centavos)}</td>
              ${gerencia ? `<td>${margemTexto(p.preco_centavos, p.custo_centavos)}</td>` : ''}
            </tr>`).join('')
        : '<tr><td colspan="6" style="color:var(--texto-fraco)">Nenhum produto encontrado.</td></tr>';
      $('prod-contagem').textContent = lista.length >= 300 ? 'Mostrando os 300 primeiros. Refine a busca.' : `${lista.length} produto(s).`;
    }

    // ---- modal de cadastro / edicao / consulta ----
    function abrirModal(produto) {
      const novo = !produto;
      const somenteLeitura = !gerencia;
      const p = produto || { unidade: 'un', estoque_minimo: 0, custo_centavos: 0, preco_centavos: 0 };
      const dis = somenteLeitura ? 'disabled' : '';
      // Se a categoria do produto foi inativada, ela continua aparecendo nele (senao a edicao trocaria a categoria sem avisar).
      const opcoesCategoria = categoriasAtuais.some((c) => c.id === p.categoria_id) || !p.categoria_id
        ? categoriasAtuais
        : [...categoriasAtuais, { id: p.categoria_id, nome: `${p.categoria_nome} (inativa)` }];
      const campoMoeda = (id, rotulo, valor) => `
        <div class="campo"><label>${rotulo}</label>
          <input type="text" id="${id}" inputmode="decimal" placeholder="0,00" value="${window.dinheiro.centavosParaCampo(valor || 0)}" ${dis} />
        </div>`;

      $('prod-modal').innerHTML = `
        <div class="modal">
          <h2>${novo ? 'Novo produto' : esc(p.nome)}</h2>
          <div id="pm-aviso" class="aviso oculto"></div>
          <form id="pm-form" class="form-grade">
            <div class="campo campo--largo"><label>Nome</label><input type="text" id="pm-nome" maxlength="120" value="${esc(p.nome || '')}" ${dis} required /></div>
            <div class="campo"><label>SKU</label><input type="text" id="pm-sku" maxlength="40" placeholder="CAP-IP15-001" value="${esc(p.sku || '')}" ${dis} /></div>
            <div class="campo"><label>Código de barras</label><input type="text" id="pm-barras" maxlength="40" placeholder="Leia com o leitor" value="${esc(p.codigo_barras || '')}" ${dis} /></div>
            <div class="campo"><label>Categoria</label>
              <select id="pm-categoria" ${dis}>
                ${opcoesCategoria.map((c) => `<option value="${c.id}" ${c.id === p.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}
              </select>
            </div>
            <div class="campo"><label>Unidade</label>
              <select id="pm-unidade" ${dis}>${UNIDADES.map(([v, r]) => `<option value="${v}" ${v === p.unidade ? 'selected' : ''}>${r}</option>`).join('')}</select>
            </div>
            <div class="campo"><label>Marca</label><input type="text" id="pm-marca" maxlength="60" value="${esc(p.marca || '')}" ${dis} /></div>
            <div class="campo"><label>Modelo / Referência</label><input type="text" id="pm-modelo" maxlength="80" value="${esc(p.modelo || '')}" ${dis} /></div>
            <div class="campo campo--largo"><label>Descrição</label><textarea id="pm-descricao" maxlength="500" ${dis}>${esc(p.descricao || '')}</textarea></div>
            ${gerencia ? campoMoeda('pm-custo', 'Custo (R$)', p.custo_centavos) : ''}
            ${campoMoeda('pm-preco', 'Preço de venda (R$)', p.preco_centavos)}
            ${gerencia ? '<div class="campo"><label>Margem bruta</label><div class="margem-previa" id="pm-margem">—</div></div>' : ''}
            <div class="campo"><label>Estoque mínimo</label><input type="number" id="pm-minimo" min="0" step="1" value="${p.estoque_minimo || 0}" ${dis} /></div>
            ${novo
              ? '<div class="campo"><label>Estoque inicial</label><input type="number" id="pm-inicial" min="0" step="1" value="0" /></div>'
              : `<div class="campo"><label>Estoque atual</label><div class="margem-previa">${p.estoque_atual} ${esc(p.unidade)}</div><span class="nota">Para alterar, use Estoque → Entrada ou Ajuste.</span></div>`}
            <div class="rodape-form campo--largo">
              <button type="button" class="botao botao--fantasma" id="pm-cancelar">${somenteLeitura ? 'Fechar' : 'Cancelar'}</button>
              ${!novo && gerencia ? `<button type="button" class="botao botao--fantasma" id="pm-ativo">${p.ativo ? 'Inativar produto' : 'Reativar produto'}</button>` : ''}
              ${gerencia ? '<button type="submit" class="botao botao--primario">Salvar</button>' : ''}
            </div>
          </form>
        </div>`;
      $('prod-modal').classList.remove('oculto');

      const fechar = () => $('prod-modal').classList.add('oculto');
      $('pm-cancelar').addEventListener('click', fechar);
      if (somenteLeitura) return;

      const atualizarMargem = () => {
        const el = $('pm-margem');
        if (!el) return;
        const preco = window.dinheiro.reaisParaCentavos($('pm-preco').value);
        const custo = window.dinheiro.reaisParaCentavos($('pm-custo').value);
        el.textContent = preco === null || custo === null ? '—' : `${margemTexto(preco, custo)} (${fmt(preco - custo)})`;
      };
      $('pm-preco').addEventListener('input', atualizarMargem);
      $('pm-custo').addEventListener('input', atualizarMargem);
      atualizarMargem();

      // O leitor de codigo de barras "digita" e aperta Enter: nao pode enviar o formulario.
      $('pm-barras').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); $('pm-marca').focus(); }
      });

      if (!novo) {
        $('pm-ativo').addEventListener('click', async () => {
          const acao = p.ativo ? 'inativar' : 'reativar';
          if (!confirm(`Deseja ${acao} "${p.nome}"? O histórico é mantido.`)) return;
          const r = await window.api.produtos.alternarAtivo(p.id, !p.ativo);
          if (r.ok) { fechar(); aviso('prod-aviso', 'sucesso', `Produto ${p.ativo ? 'inativado' : 'reativado'}.`); await carregar(); }
          else aviso('pm-aviso', 'erro', r.erro || 'Não foi possível alterar o produto.');
        });
      }

      $('pm-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const preco = window.dinheiro.reaisParaCentavos($('pm-preco').value);
        const custo = window.dinheiro.reaisParaCentavos($('pm-custo').value);
        if (preco === null) return aviso('pm-aviso', 'erro', 'Preço de venda inválido. Exemplo: 39,90');
        if (custo === null) return aviso('pm-aviso', 'erro', 'Custo inválido. Exemplo: 15,00');
        const dados = {
          nome: $('pm-nome').value, sku: $('pm-sku').value, codigoBarras: $('pm-barras').value,
          categoriaId: Number($('pm-categoria').value) || null, unidade: $('pm-unidade').value,
          marca: $('pm-marca').value, modelo: $('pm-modelo').value, descricao: $('pm-descricao').value,
          custoCentavos: custo, precoCentavos: preco, estoqueMinimo: Number($('pm-minimo').value || 0)
        };
        if (novo) dados.estoqueInicial = Number($('pm-inicial').value || 0);
        const r = novo ? await window.api.produtos.criar(dados) : await window.api.produtos.atualizar(p.id, dados);
        if (r.ok) { fechar(); aviso('prod-aviso', 'sucesso', novo ? 'Produto cadastrado.' : 'Produto atualizado.'); await carregar(); }
        else aviso('pm-aviso', 'erro', r.erro || 'Não foi possível salvar o produto.');
      });
    }

    // ---- categorias ----
    async function carregarCategorias() {
      if (!gerenciaCategorias) return;
      categoriasAtuais = await window.api.categorias.listar({ incluirInativas: true });
      $('cat-corpo').innerHTML = categoriasAtuais.map((c) => `
        <tr style="cursor:default;" class="${c.ativo ? '' : 'linha-inativa'}">
          <td><input type="text" value="${esc(c.nome)}" maxlength="40" data-cat-nome="${c.id}" /></td>
          <td class="nota">${c.total_produtos} produto(s)</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="botao botao--fantasma botao--pequeno" data-cat-salvar="${c.id}">Renomear</button>
            <button class="botao botao--fantasma botao--pequeno" data-cat-ativo="${c.id}" data-ativo="${c.ativo ? 1 : 0}">${c.ativo ? 'Inativar' : 'Reativar'}</button>
          </td>
        </tr>`).join('');
      categoriasAtuais = categoriasAtuais.filter((c) => c.ativo);
    }

    // ---- eventos ----
    let temporizador = null;
    const refiltrar = () => { clearTimeout(temporizador); temporizador = setTimeout(carregar, 220); };
    $('prod-busca').addEventListener('input', refiltrar);
    $('prod-categoria').addEventListener('change', carregar);
    $('prod-status').addEventListener('change', carregar);
    $('prod-baixo').addEventListener('change', carregar);
    $('prod-busca').addEventListener('keydown', async (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const exato = await window.api.produtos.porCodigo($('prod-busca').value);
      if (exato) abrirModal(exato);
    });
    $('prod-corpo').addEventListener('click', (ev) => {
      const linha = ev.target.closest('tr[data-id]');
      if (!linha) return;
      const p = lista.find((x) => String(x.id) === linha.dataset.id);
      if (p) abrirModal(p);
    });
    if (gerencia) $('prod-novo').addEventListener('click', () => abrirModal(null));

    if (gerenciaCategorias) {
      $('cat-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const r = await window.api.categorias.criar($('cat-nome').value);
        if (r.ok) { $('cat-nome').value = ''; await carregarCategorias(); aviso('cat-aviso', 'sucesso', 'Categoria criada.'); }
        else aviso('cat-aviso', 'erro', r.erro || 'Não foi possível criar a categoria.');
      });
      $('cat-corpo').addEventListener('click', async (ev) => {
        const salvar = ev.target.closest('[data-cat-salvar]');
        const alternar = ev.target.closest('[data-cat-ativo]');
        let r;
        if (salvar) {
          const id = Number(salvar.dataset.catSalvar);
          r = await window.api.categorias.renomear(id, $(`cat-corpo`).querySelector(`[data-cat-nome="${id}"]`).value);
        } else if (alternar) {
          r = await window.api.categorias.alternarAtivo(Number(alternar.dataset.catAtivo), alternar.dataset.ativo !== '1');
        } else return;
        if (r.ok) { await carregarCategorias(); aviso('cat-aviso', 'sucesso', 'Categoria atualizada.'); }
        else aviso('cat-aviso', 'erro', r.erro || 'Não foi possível atualizar a categoria.');
      });
      await carregarCategorias();
    }
    await carregar();
  }

  window.TSM.registrar('produtos', viewProdutos);
})();
