// renderer/app.js
// SPA sem framework: um roteador simples baseado em hash + funcoes de view
// que renderizam HTML dentro de #conteudo. Toda comunicacao com o banco
// passa por window.api (exposto pelo preload.js via IPC).

(function () {
  'use strict';

  const elConteudo = document.getElementById('conteudo');
  const elAppShell = document.getElementById('app-shell');
  const elTelaLogin = document.getElementById('tela-login');
  const elTelaCarregando = document.getElementById('tela-carregando');
  const elSidebarUsuario = document.getElementById('sidebar-usuario');

  // ---------------------------------------------------------------------
  // utilidades
  // ---------------------------------------------------------------------

  function escapeHtml(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatarMoeda(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatarDataBR(dataISO) {
    if (!dataISO) return '';
    const [ano, mes, dia] = dataISO.split('-');
    return `${dia}/${mes}/${ano}`;
  }

  function classeStatus(status) {
    return 'selo-status--' + String(status)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '-');
  }

  const STATUS_DISPONIVEIS = [
    'Recebido', 'Em análise', 'Aguardando aprovação', 'Em manutenção',
    'Pronto', 'Entregue', 'Cancelado'
  ];

  const FORMAS_PAGAMENTO = ['Dinheiro', 'PIX', 'Cartão de débito', 'Cartão de crédito', 'Outro'];

  function irPara(rota) { window.location.hash = rota; }

  // ---------------------------------------------------------------------
  // autenticacao / boot
  // ---------------------------------------------------------------------

  async function iniciar() {
    const lojaPublica = await window.api.loja.publica();
    aplicarMarca(lojaPublica);

    const existeUsuario = await window.api.auth.existeUsuario();
    elTelaCarregando.classList.add('oculto');

    if (!existeUsuario) {
      renderConfiguracaoInicial(lojaPublica);
    } else {
      const usuario = await window.api.auth.usuarioAtual();
      if (usuario) {
        await mostrarApp(usuario);
      } else {
        renderLogin(lojaPublica);
      }
    }
  }

  // ---------------------------------------------------------------------
  // sessao, permissoes e dados da loja
  // ---------------------------------------------------------------------

  let usuarioSessao = null;
  let lojaAtual = { nome: '', cnpj: '', telefone: '', endereco: '', email: '', logo: '' };

  // A lista de permissoes vem do processo principal; la ela e reaplicada em
  // cada chamada. Aqui serve so para decidir o que mostrar.
  function pode(permissao) {
    return !!(usuarioSessao && Array.isArray(usuarioSessao.permissoes) && usuarioSessao.permissoes.includes(permissao));
  }

  function aplicarMarca(loja) {
    const nome = (loja && loja.nome) || '';
    const logo = (loja && loja.logo) || '';
    const elNome = document.getElementById('marca-nome-loja');
    const elLogo = document.getElementById('marca-logo-loja');
    elNome.textContent = nome;
    elLogo.classList.toggle('oculto', !logo);
    if (logo) elLogo.src = logo; else elLogo.removeAttribute('src');
    document.title = nome ? `${nome} — Tech Store Manager` : 'Tech Store Manager';
  }

  function blocoMarcaLogin(loja) {
    const l = loja || {};
    return `
      <div class="painel-login__produto">
        <img src="assets/logo-produto.svg" alt="" />
        <h1>Tech Store Manager</h1>
      </div>
      ${l.logo ? `<img class="painel-login__logo-loja" src="${escapeHtml(l.logo)}" alt="" />` : ''}
      ${l.nome ? `<p class="painel-login__loja">${escapeHtml(l.nome)}</p>` : ''}
    `;
  }

  function renderConfiguracaoInicial(loja) {
    elTelaLogin.classList.remove('oculto');
    elTelaLogin.innerHTML = `
      <div class="painel-login">
        ${blocoMarcaLogin({ logo: loja && loja.logo })}
        <p>Configuração inicial: informe o nome da loja e crie o primeiro usuário administrador.</p>
        <form id="form-setup">
          <div class="campo">
            <label>Nome da loja</label>
            <input type="text" name="nomeLoja" required maxlength="80" />
          </div>
          <div class="campo">
            <label>Seu nome</label>
            <input type="text" name="nome" required />
          </div>
          <div class="campo">
            <label>Usuário (login)</label>
            <input type="text" name="usuario" required />
          </div>
          <div class="campo">
            <label>Senha</label>
            <input type="password" name="senha" required minlength="8" autocomplete="new-password" />
          </div>
          <div class="campo">
            <label>Confirmar senha</label>
            <input type="password" name="confirmar" required minlength="8" autocomplete="new-password" />
          </div>
          <span class="nota">Mínimo de 8 caracteres. Em seguida você receberá um código de recuperação para guardar.</span>
          <div id="erro-setup" class="aviso aviso--erro oculto"></div>
          <button type="submit" class="botao botao--primario">Criar administrador e entrar</button>
        </form>
      </div>
    `;
    document.getElementById('form-setup').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = Object.fromEntries(new FormData(ev.target).entries());
      const elErro = document.getElementById('erro-setup');
      elErro.classList.add('oculto');
      if (dados.senha !== dados.confirmar) {
        elErro.textContent = 'A confirmação não é igual à senha.';
        elErro.classList.remove('oculto');
        return;
      }

      const r = await window.api.auth.criarPrimeiroUsuario({ nome: dados.nome, usuario: dados.usuario, senha: dados.senha });
      if (!r.ok) {
        elErro.textContent = r.erro || 'Não foi possível criar o usuário.';
        elErro.classList.remove('oculto');
        return;
      }
      // Ja logado como administrador: grava o nome da loja.
      const atual = await window.api.loja.obter();
      await window.api.loja.salvar({ ...atual, nome: dados.nomeLoja });
      mostrarSegredoUmaVez({
        titulo: 'Guarde seu código de recuperação',
        texto: 'Este código é a única forma de redefinir a senha de administrador caso você a esqueça. Ele é exibido somente agora. Anote ou imprima e guarde em local seguro.',
        valor: r.codigoRecuperacao,
        rotuloConfirma: 'Anotei o código em local seguro',
        imprimivel: true,
        aoConcluir: async () => {
          elTelaLogin.classList.add('oculto');
          await mostrarApp(r.usuario);
        }
      });
    });
  }

  // ---------------------------------------------------------------------
  // Segredos exibidos uma unica vez (codigo de recuperacao, senha temporaria)
  // ---------------------------------------------------------------------

  function mostrarSegredoUmaVez({ titulo, texto, valor, rotuloConfirma, imprimivel, aoConcluir }) {
    elTelaLogin.classList.remove('oculto');
    elTelaLogin.innerHTML = `
      <div class="painel-login painel-login--largo">
        <h1>${escapeHtml(titulo)}</h1>
        <p>${escapeHtml(texto)}</p>
        <div class="segredo-caixa" id="segredo-valor">${escapeHtml(valor)}</div>
        <div class="segredo-acoes">
          <button type="button" class="botao botao--fantasma botao--pequeno" id="segredo-copiar">Copiar</button>
          ${imprimivel ? '<button type="button" class="botao botao--fantasma botao--pequeno" id="segredo-imprimir">Imprimir</button>' : ''}
        </div>
        <label class="segredo-confirma">
          <input type="checkbox" id="segredo-confirma" />
          <span>${escapeHtml(rotuloConfirma)}</span>
        </label>
        <button type="button" class="botao botao--primario" id="segredo-continuar" disabled>Continuar</button>
      </div>
    `;
    const chk = document.getElementById('segredo-confirma');
    const continuar = document.getElementById('segredo-continuar');
    chk.addEventListener('change', () => { continuar.disabled = !chk.checked; });
    continuar.addEventListener('click', () => { if (chk.checked) aoConcluir(); });

    document.getElementById('segredo-copiar').addEventListener('click', async (ev) => {
      try {
        await navigator.clipboard.writeText(valor);
        ev.target.textContent = 'Copiado ✓';
      } catch (_) {
        alert('Não foi possível copiar automaticamente. Anote o valor exibido na tela.');
      }
    });

    if (imprimivel) {
      document.getElementById('segredo-imprimir').addEventListener('click', async () => {
        const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>
          body{font-family:Consolas,"Courier New",monospace;padding:40px;color:#14181C}
          .sw{font-size:10px;letter-spacing:.18em;color:#5B6660}
          .cod{font-size:26px;letter-spacing:3px;border:2px dashed #14181C;padding:18px 22px;display:inline-block;margin:18px 0}
          p{font-size:13px;max-width:560px}</style></head><body>
          <div class="sw">TECH STORE MANAGER</div><h2>${escapeHtml(titulo)}</h2>
          <div class="cod">${escapeHtml(valor)}</div>
          <p>${escapeHtml(texto)}</p>
          <p>Guarde esta folha em local seguro. Quem tiver este código pode redefinir a senha de administrador.</p>
          </body></html>`;
        try { await window.api.impressao.imprimirHtml(html); } catch (_) { alert('Não foi possível imprimir. Anote o código à mão.'); }
      });
    }
  }

  // ---------------------------------------------------------------------
  // Troca obrigatoria de senha (apos redefinicao por um administrador)
  // ---------------------------------------------------------------------

  function renderTrocaObrigatoria(nome, loja) {
    elTelaLogin.classList.remove('oculto');
    elTelaLogin.innerHTML = `
      <div class="painel-login">
        ${blocoMarcaLogin(loja)}
        <p>Olá, ${escapeHtml(nome)}. Sua senha foi redefinida por um administrador. Crie uma senha nova para continuar.</p>
        <form id="form-troca">
          <div class="campo"><label>Nova senha</label><input type="password" name="nova" required minlength="8" autocomplete="new-password" /></div>
          <div class="campo"><label>Confirmar nova senha</label><input type="password" name="confirmar" required minlength="8" autocomplete="new-password" /></div>
          <span class="nota">Mínimo de 8 caracteres. Não use senhas óbvias nem o seu usuário.</span>
          <div id="erro-troca" class="aviso aviso--erro oculto"></div>
          <button type="submit" class="botao botao--primario">Salvar nova senha e entrar</button>
          <a href="#" class="link-sutil" id="troca-cancelar">Cancelar</a>
        </form>
      </div>
    `;
    document.getElementById('troca-cancelar').addEventListener('click', async (ev) => {
      ev.preventDefault();
      await window.api.auth.logout();
      renderLogin(loja);
    });
    document.getElementById('form-troca').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(ev.target).entries());
      const elErro = document.getElementById('erro-troca');
      elErro.classList.add('oculto');
      if (d.nova !== d.confirmar) {
        elErro.textContent = 'A confirmação não é igual à nova senha.';
        elErro.classList.remove('oculto');
        return;
      }
      const r = await window.api.auth.trocarSenhaObrigatoria(d.nova);
      if (r.ok) {
        elTelaLogin.classList.add('oculto');
        await mostrarApp(r.usuario);
      } else {
        elErro.textContent = r.erro || 'Não foi possível trocar a senha.';
        elErro.classList.remove('oculto');
      }
    });
  }

  // ---------------------------------------------------------------------
  // "Esqueci minha senha" (codigo de recuperacao de administrador)
  // ---------------------------------------------------------------------

  function renderRecuperarSenha(loja) {
    elTelaLogin.classList.remove('oculto');
    elTelaLogin.innerHTML = `
      <div class="painel-login">
        ${blocoMarcaLogin(loja)}
        <p>Recuperar acesso de administrador com o seu código de recuperação.</p>
        <form id="form-recuperar">
          <div class="campo"><label>Usuário</label><input type="text" name="usuario" required autocomplete="off" /></div>
          <div class="campo"><label>Código de recuperação</label><input type="text" name="codigo" required autocomplete="off" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" /></div>
          <div class="campo"><label>Nova senha</label><input type="password" name="nova" required minlength="8" autocomplete="new-password" /></div>
          <div class="campo"><label>Confirmar nova senha</label><input type="password" name="confirmar" required minlength="8" autocomplete="new-password" /></div>
          <div id="erro-recuperar" class="aviso aviso--erro oculto"></div>
          <button type="submit" class="botao botao--primario">Redefinir senha</button>
          <a href="#" class="link-sutil" id="recuperar-voltar">Voltar ao login</a>
          <span class="nota">Não é administrador? Peça a um administrador para redefinir sua senha em Configurações → Usuários. Perdeu o código? Procure o suporte técnico.</span>
        </form>
      </div>
    `;
    document.getElementById('recuperar-voltar').addEventListener('click', (ev) => { ev.preventDefault(); renderLogin(loja); });
    document.getElementById('form-recuperar').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(ev.target).entries());
      const elErro = document.getElementById('erro-recuperar');
      elErro.classList.add('oculto');
      if (d.nova !== d.confirmar) {
        elErro.textContent = 'A confirmação não é igual à nova senha.';
        elErro.classList.remove('oculto');
        return;
      }
      const r = await window.api.auth.recuperarSenha({ usuario: d.usuario, codigo: d.codigo, novaSenha: d.nova });
      if (r.ok) {
        mostrarSegredoUmaVez({
          titulo: 'Senha redefinida',
          texto: 'Sua senha foi alterada. O código de recuperação usado deixou de valer; este é o novo. Guarde-o em local seguro.',
          valor: r.novoCodigo,
          rotuloConfirma: 'Anotei o novo código em local seguro',
          imprimivel: false,
          aoConcluir: () => renderLogin(loja)
        });
      } else {
        elErro.textContent = r.erro || 'Não foi possível redefinir a senha.';
        elErro.classList.remove('oculto');
      }
    });
  }

  function renderLogin(loja) {
    elTelaLogin.classList.remove('oculto');
    elTelaLogin.innerHTML = `
      <div class="painel-login">
        ${blocoMarcaLogin(loja)}
        <p>Entre com seu usuário e senha para acessar o sistema.</p>
        <form id="form-login">
          <div class="campo">
            <label>Usuário</label>
            <input type="text" name="usuario" required autofocus />
          </div>
          <div class="campo">
            <label>Senha</label>
            <input type="password" name="senha" required />
          </div>
          <div id="erro-login" class="aviso aviso--erro oculto"></div>
          <button type="submit" class="botao botao--primario">Entrar</button>
          <a href="#" class="link-sutil" id="link-esqueci">Esqueci minha senha</a>
        </form>
      </div>
    `;
    document.getElementById('link-esqueci').addEventListener('click', (ev) => { ev.preventDefault(); renderRecuperarSenha(loja); });
    document.getElementById('form-login').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = Object.fromEntries(new FormData(ev.target).entries());
      const resultado = await window.api.auth.login(dados.usuario, dados.senha);
      if (resultado.ok && resultado.trocarSenha) {
        renderTrocaObrigatoria(resultado.usuario.nome, loja);
      } else if (resultado.ok) {
        elTelaLogin.classList.add('oculto');
        await mostrarApp(resultado.usuario);
      } else {
        const elErro = document.getElementById('erro-login');
        elErro.textContent = resultado.erro || 'Não foi possível entrar.';
        elErro.classList.remove('oculto');
      }
    });
  }

  async function mostrarApp(usuario) {
    usuarioSessao = usuario;
    try { lojaAtual = await window.api.loja.obter(); } catch (_) { /* mantém o padrão */ }
    aplicarMarca(lojaAtual);
    elAppShell.classList.remove('oculto');
    elSidebarUsuario.textContent = `${usuario.nome} · ${usuario.papel}`;
    document.getElementById('link-funcionarios').classList.toggle('oculto', !pode('relatorios.funcionarios'));
    document.querySelectorAll('[data-permissao]').forEach((a) => a.classList.toggle('oculto', !pode(a.dataset.permissao)));
    if (!window.location.hash) irPara('/dashboard');
    renderRota();
  }

  document.getElementById('botao-sair').addEventListener('click', async () => {
    await window.api.auth.logout();
    usuarioSessao = null;
    elAppShell.classList.add('oculto');
    window.location.hash = '';
    renderLogin(await window.api.loja.publica());
  });

  // ---------------------------------------------------------------------
  // roteador
  // ---------------------------------------------------------------------

  const rotas = {
    'dashboard': viewDashboard,
    'nova-os': viewNovaOS,
    'pesquisa': viewPesquisa,
    'clientes': viewClientes,
    'funcionarios': viewFuncionarios,
    'configuracoes': viewConfiguracoes
  };

  window.addEventListener('hashchange', renderRota);

  function renderRota() {
    const hash = window.location.hash.replace(/^#\//, '');
    const [base, param] = hash.split('/');

    document.querySelectorAll('.sidebar__link').forEach((a) => {
      a.classList.toggle('sidebar__link--ativo', a.dataset.rota === base);
    });

    if (base === 'os' && param) {
      viewOsDetalhe(param);
      return;
    }
    const view = rotas[base] || window.TSM.rotas[base] || viewDashboard;
    view(param);
  }

  // ---------------------------------------------------------------------
  // Dashboard
  // ---------------------------------------------------------------------

  async function viewDashboard() {
    elConteudo.innerHTML = `<p>Carregando indicadores…</p>`;
    const ind = await window.api.dashboard.indicadores();

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Início</h1>
          <p>Panorama do dia e atalhos rápidos.</p>
        </div>
      </div>

      ${(usuarioSessao && usuarioSessao.papel === 'administrador' && !usuarioSessao.temCodigoRecuperacao) ? `
      <div class="aviso aviso--atencao">
        ⚠ Você ainda não gerou o seu <strong>código de recuperação</strong>. Sem ele, se esquecer a senha, só o suporte técnico consegue ajudar.
        <a href="#/configuracoes" class="link-sutil" style="margin-left:6px;">Gerar agora</a>
      </div>` : ''}

      <div class="grade-acoes-rapidas">
        <button class="botao botao--primario" id="acao-nova-os">+ Nova Ordem de Serviço</button>
        <button class="botao botao--fantasma" id="acao-pesquisar">Pesquisar cliente / OS</button>
      </div>

      <div class="grade-indicadores">
        <div class="indicador">
          <div class="indicador__valor">${ind.abertas}</div>
          <div class="indicador__legenda">OS em aberto</div>
        </div>
        <div class="indicador indicador--teal">
          <div class="indicador__valor">${ind.concluidas}</div>
          <div class="indicador__legenda">OS prontas</div>
        </div>
        <div class="indicador indicador--risco">
          <div class="indicador__valor">${ind.aguardandoPagamento}</div>
          <div class="indicador__legenda">Aguardando aprovação</div>
        </div>
        ${pode('estoque.ver') ? `
        <div class="indicador indicador--risco indicador--clicavel" id="ind-estoque-baixo" role="button" tabindex="0" title="Ver produtos com estoque baixo">
          <div class="indicador__valor">${ind.estoqueBaixo || 0}</div>
          <div class="indicador__legenda">${ind.estoqueBaixo > 0 ? '⚠ ' : ''}produto(s) com estoque baixo</div>
        </div>` : ''}
        <div class="indicador">
          <div class="indicador__valor">${ind.osDoDia}</div>
          <div class="indicador__legenda">OS abertas hoje</div>
        </div>
      </div>
    `;

    document.getElementById('acao-nova-os').addEventListener('click', () => irPara('/nova-os'));
    document.getElementById('acao-pesquisar').addEventListener('click', () => irPara('/pesquisa'));
    const cartaoEstoque = document.getElementById('ind-estoque-baixo');
    if (cartaoEstoque) {
      cartaoEstoque.addEventListener('click', () => irPara('/estoque/baixo'));
      cartaoEstoque.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') irPara('/estoque/baixo'); });
    }
  }

  // ---------------------------------------------------------------------
  // Nova Ordem de Servico
  // ---------------------------------------------------------------------

  function toggleSimNao(container, nomeCampo, valorAtual) {
    return `
      <div class="opcoes-sim-nao" data-campo="${nomeCampo}">
        <div class="opcao-toggle ${valorAtual ? 'opcao-toggle--ativo-sim' : ''}" data-valor="1">Sim</div>
        <div class="opcao-toggle ${!valorAtual ? 'opcao-toggle--ativo-nao' : ''}" data-valor="0">Não</div>
      </div>
    `;
  }

  function viewNovaOS() {
    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Nova Ordem de Serviço</h1>
          <p>Preencha os dados do cliente, do aparelho e do serviço a ser realizado.</p>
        </div>
      </div>

      <div id="aviso-cliente-encontrado" class="aviso aviso--info oculto"></div>
      <div id="aviso-os-erro" class="aviso aviso--erro oculto"></div>

      <form id="form-nova-os" class="cartao">
        <div class="secao-form">
          <h3>Dados do cliente e aparelho</h3>
          <div class="form-grade form-grade--3">
            <div class="campo">
              <label>Nome do cliente</label>
              <input type="text" name="clienteNome" required />
            </div>
            <div class="campo">
              <label>Telefone</label>
              <input type="tel" name="clienteTelefone" placeholder="(00) 00000-0000" />
            </div>
            <div class="campo">
              <label>CPF (opcional)</label>
              <input type="text" name="clienteCpf" placeholder="000.000.000-00" />
            </div>
            <div class="campo">
              <label>Modelo do aparelho</label>
              <input type="text" name="modelo" required />
            </div>
            <div class="campo">
              <label>IMEI</label>
              <input type="text" name="imei" />
            </div>
          </div>
        </div>

        <div class="secao-form">
          <h3>Estado físico do aparelho</h3>
          <div class="form-grade form-grade--3">
            <div class="campo">
              <label>Possui chip?</label>
              ${toggleSimNao('possuiChip', 'possuiChip', false)}
            </div>
            <div class="campo">
              <label>Tela trincada?</label>
              ${toggleSimNao('telaTrincada', 'telaTrincada', false)}
            </div>
            <div class="campo">
              <label>Traseira trincada?</label>
              ${toggleSimNao('traseiraTrincada', 'traseiraTrincada', false)}
            </div>
            <div class="campo">
              <label>Câmera trincada?</label>
              ${toggleSimNao('cameraTrincada', 'cameraTrincada', false)}
            </div>
            <div class="campo">
              <label>Senha do aparelho</label>
              <input type="text" name="senhaAparelho" placeholder="PIN, padrão ou senha para testes" />
            </div>
            <div class="campo campo--largo">
              <label>Observações sobre o aparelho</label>
              <textarea name="observacoesAparelho" placeholder="Outros detalhes encontrados no aparelho..."></textarea>
            </div>
          </div>
        </div>

        <div class="secao-form">
          <h3>Serviço</h3>
          <div class="form-grade">
            <div class="campo">
              <label>Tipo de serviço</label>
              <input type="text" name="tipoServico" required placeholder="Ex: Troca de tela" />
            </div>
            <div class="campo">
              <label>Valor do serviço (R$)</label>
              <input type="number" name="valor" step="0.01" min="0" required />
            </div>
            <div class="campo campo--largo">
              <label>Descrição / observação do serviço</label>
              <textarea name="descricaoServico"></textarea>
            </div>
            <div class="campo">
              <label>Forma de pagamento</label>
              <select name="formaPagamento">
                ${FORMAS_PAGAMENTO.map((f) => `<option value="${f}">${f}</option>`).join('')}
              </select>
            </div>
            <div class="campo">
              <label>Status inicial</label>
              <select name="status">
                ${STATUS_DISPONIVEIS.map((s) => `<option value="${s}">${s}</option>`).join('')}
              </select>
            </div>
            <div class="campo campo--largo">
              <label>Observações gerais</label>
              <textarea name="observacoes"></textarea>
            </div>
          </div>
        </div>

        <div class="rodape-form">
          <button type="button" class="botao botao--fantasma" id="botao-cancelar-os">Cancelar</button>
          <button type="submit" class="botao botao--primario">Salvar Ordem de Serviço</button>
        </div>
      </form>
    `;

    // toggles sim/nao
    elConteudo.querySelectorAll('.opcoes-sim-nao').forEach((grupo) => {
      grupo.addEventListener('click', (ev) => {
        const opcao = ev.target.closest('.opcao-toggle');
        if (!opcao) return;
        grupo.querySelectorAll('.opcao-toggle').forEach((o) => {
          o.classList.remove('opcao-toggle--ativo-sim', 'opcao-toggle--ativo-nao');
        });
        opcao.classList.add(opcao.dataset.valor === '1' ? 'opcao-toggle--ativo-sim' : 'opcao-toggle--ativo-nao');
        grupo.dataset.valorAtual = opcao.dataset.valor;
      });
    });

    // sugestao de cliente existente por telefone
    const inputTelefone = elConteudo.querySelector('[name="clienteTelefone"]');
    const inputNome = elConteudo.querySelector('[name="clienteNome"]');
    let clienteSugerido = null;
    inputTelefone.addEventListener('blur', async () => {
      const telefone = inputTelefone.value.trim();
      if (!telefone) return;
      const cliente = await window.api.clientes.encontrarPorTelefone(telefone);
      const aviso = document.getElementById('aviso-cliente-encontrado');
      if (cliente) {
        clienteSugerido = cliente;
        aviso.classList.remove('oculto');
        aviso.innerHTML = `Cliente encontrado: <strong>${escapeHtml(cliente.nome)}</strong> — os dados serão vinculados ao histórico existente.`;
        if (!inputNome.value.trim()) inputNome.value = cliente.nome;
      } else {
        aviso.classList.add('oculto');
      }
    });

    document.getElementById('botao-cancelar-os').addEventListener('click', () => irPara('/dashboard'));

    document.getElementById('form-nova-os').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const elErro = document.getElementById('aviso-os-erro');
      elErro.classList.add('oculto');

      const dados = Object.fromEntries(new FormData(ev.target).entries());
      const grupos = {};
      elConteudo.querySelectorAll('.opcoes-sim-nao').forEach((g) => {
        grupos[g.dataset.campo] = g.dataset.valorAtual === '1';
      });

      const payload = {
        clienteNome: dados.clienteNome,
        clienteTelefone: dados.clienteTelefone,
        clienteCpf: dados.clienteCpf,
        modelo: dados.modelo,
        imei: dados.imei,
        possuiChip: !!grupos.possuiChip,
        telaTrincada: !!grupos.telaTrincada,
        traseiraTrincada: !!grupos.traseiraTrincada,
        cameraTrincada: !!grupos.cameraTrincada,
        observacoesAparelho: dados.observacoesAparelho,
        senhaAparelho: dados.senhaAparelho,
        tipoServico: dados.tipoServico,
        descricaoServico: dados.descricaoServico,
        valor: dados.valor,
        formaPagamento: dados.formaPagamento,
        status: dados.status,
        observacoes: dados.observacoes
      };

      try {
        const ordemCriada = await window.api.ordens.criar(payload);
        if (ordemCriada && ordemCriada.ok === false) {
          elErro.textContent = ordemCriada.erro || 'Não foi possível salvar a ordem de serviço.';
          elErro.classList.remove('oculto');
          return;
        }
        irPara('/os/' + ordemCriada.id);
      } catch (e) {
        elErro.textContent = 'Não foi possível salvar a ordem de serviço. Verifique os campos e tente novamente.';
        elErro.classList.remove('oculto');
      }
    });
  }

  // ---------------------------------------------------------------------
  // Detalhe da OS (comprovante, impressao, status)
  // ---------------------------------------------------------------------

  async function viewOsDetalhe(id) {
    elConteudo.innerHTML = `<p>Carregando ordem de serviço…</p>`;
    const ordem = await window.api.ordens.obter(id);
    if (!ordem) {
      elConteudo.innerHTML = `<div class="aviso aviso--erro">Ordem de serviço não encontrada.</div>`;
      return;
    }

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1><span class="stub-os">${ordem.numero_os}</span></h1>
          <p>${escapeHtml(ordem.cliente_nome)} — ${escapeHtml(ordem.aparelho_modelo)}${ordem.criado_por_nome ? ` · Aberta por ${escapeHtml(ordem.criado_por_nome)}` : ''}</p>
        </div>
        <div>
          <span class="selo-status ${classeStatus(ordem.status)}">${ordem.status}</span>
        </div>
      </div>

      <div class="duas-colunas">
        <div class="cartao">
          <div class="secao-form">
            <h3>Cliente</h3>
            <p><strong>${escapeHtml(ordem.cliente_nome)}</strong><br/>${escapeHtml(ordem.cliente_telefone || '—')}</p>
          </div>
          <div class="secao-form">
            <h3>Aparelho</h3>
            <p>${escapeHtml(ordem.aparelho_modelo)}<br/>IMEI: ${escapeHtml(ordem.aparelho_imei || '—')}</p>
          </div>
          <div class="secao-form">
            <h3>Alterar status</h3>
            <select id="select-status">
              ${STATUS_DISPONIVEIS.map((s) => `<option value="${s}" ${s === ordem.status ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="cartao">
          <div class="secao-form">
            <h3>Serviço</h3>
            <table class="tabela">
              <tr><td class="rotulo">Tipo</td><td>${escapeHtml(ordem.tipo_servico)}</td></tr>
              <tr><td class="rotulo">Descrição</td><td>${escapeHtml(ordem.descricao_servico || '—')}</td></tr>
              <tr><td class="rotulo">Valor</td><td>${formatarMoeda(ordem.valor)}</td></tr>
              <tr><td class="rotulo">Pagamento</td><td>${escapeHtml(ordem.forma_pagamento)}</td></tr>
              <tr><td class="rotulo">Data</td><td>${formatarDataBR(ordem.data)} ${ordem.hora}</td></tr>
            </table>
          </div>

          <div class="secao-form">
            <h3>Condições registradas na entrada</h3>
            <table class="tabela">
              <tr><td class="rotulo">Possui chip</td><td>${ordem.possui_chip ? 'Sim' : 'Não'}</td></tr>
              <tr><td class="rotulo">Tela trincada</td><td>${ordem.tela_trincada ? 'Sim' : 'Não'}</td></tr>
              <tr><td class="rotulo">Traseira trincada</td><td>${ordem.traseira_trincada ? 'Sim' : 'Não'}</td></tr>
              <tr><td class="rotulo">Câmera trincada</td><td>${ordem.camera_trincada ? 'Sim' : 'Não'}</td></tr>
              <tr><td class="rotulo">Senha do aparelho</td><td>${escapeHtml(ordem.senha_aparelho || '—')}</td></tr>
            </table>
            ${ordem.observacoes_aparelho ? `<p>${escapeHtml(ordem.observacoes_aparelho)}</p>` : ''}
          </div>

          <div class="rodape-form">
            <button class="botao botao--fantasma" id="botao-salvar-pdf">Salvar como PDF</button>
            <button class="botao botao--secundario" id="botao-imprimir">Imprimir comprovante</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('select-status').addEventListener('change', async (ev) => {
      const r = await window.api.ordens.atualizarStatus(ordem.id, ev.target.value);
      if (r && r.ok === false) alert(r.erro || 'Não foi possível alterar o status.');
      viewOsDetalhe(id);
    });

    document.getElementById('botao-imprimir').addEventListener('click', async () => {
      const html = window.receiptBuilder.montarHtmlComprovante(ordem, lojaAtual);
      await window.api.impressao.imprimirHtml(html);
    });

    document.getElementById('botao-salvar-pdf').addEventListener('click', async () => {
      const html = window.receiptBuilder.montarHtmlComprovante(ordem, lojaAtual);
      await window.api.impressao.salvarPdf(html, `${ordem.numero_os}.pdf`);
    });
  }

  // ---------------------------------------------------------------------
  // Pesquisa global (nome, telefone, IMEI, modelo, numero da OS)
  // ---------------------------------------------------------------------

  function linhaResultadoOS(o) {
    return `
      <tr data-id="${o.id}">
        <td><span class="stub-os">${o.numero_os}</span></td>
        <td>${escapeHtml(o.cliente_nome)}</td>
        <td>${escapeHtml(o.cliente_telefone || '—')}</td>
        <td>${escapeHtml(o.aparelho_modelo)}</td>
        <td>${escapeHtml(o.aparelho_imei || '—')}</td>
        <td>${formatarDataBR(o.data)}</td>
        <td><span class="selo-status ${classeStatus(o.status)}">${o.status}</span></td>
      </tr>
    `;
  }

  function viewPesquisa() {
    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Pesquisar / Histórico</h1>
          <p>Busque por nome, telefone, IMEI, modelo do aparelho ou número da OS — mesmo digitando só parte da informação.</p>
        </div>
      </div>

      <div class="barra-pesquisa">
        <input type="text" id="input-pesquisa" placeholder="Digite nome, telefone, CPF, IMEI, modelo ou número da OS..." autofocus />
      </div>

      <div class="cartao">
        <table class="tabela" id="tabela-resultados">
          <thead>
            <tr>
              <th>OS</th><th>Cliente</th><th>Telefone</th><th>Aparelho</th><th>IMEI</th><th>Data</th><th>Status</th>
            </tr>
          </thead>
          <tbody id="corpo-resultados">
            <tr><td colspan="7" style="color:var(--texto-fraco)">Digite algo para pesquisar…</td></tr>
          </tbody>
        </table>
      </div>
    `;

    const input = document.getElementById('input-pesquisa');
    const corpo = document.getElementById('corpo-resultados');

    let debounce = null;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(async () => {
        const termo = input.value.trim();
        if (!termo) {
          corpo.innerHTML = `<tr><td colspan="7" style="color:var(--texto-fraco)">Digite algo para pesquisar…</td></tr>`;
          return;
        }
        const resultados = await window.api.ordens.pesquisar(termo);
        corpo.innerHTML = resultados.length
          ? resultados.map(linhaResultadoOS).join('')
          : `<tr><td colspan="7" style="color:var(--texto-fraco)">Nenhum resultado encontrado.</td></tr>`;
      }, 220);
    });

    corpo.addEventListener('click', (ev) => {
      const linha = ev.target.closest('tr[data-id]');
      if (linha) irPara('/os/' + linha.dataset.id);
    });
  }

  // ---------------------------------------------------------------------
  // Clientes (busca + historico completo)
  // ---------------------------------------------------------------------

  function viewClientes() {
    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Clientes</h1>
          <p>Pesquise um cliente para ver todo o histórico de aparelhos e ordens de serviço.</p>
        </div>
      </div>

      <div class="duas-colunas">
        <div>
          <div class="barra-pesquisa">
            <input type="text" id="input-busca-cliente" placeholder="Nome, telefone ou CPF..." autofocus />
          </div>
          <div class="lista-simples" id="lista-clientes"></div>
        </div>
        <div class="cartao" id="painel-historico-cliente">
          <p style="color:var(--texto-fraco)">Selecione um cliente à esquerda para ver o histórico.</p>
        </div>
      </div>
    `;

    const input = document.getElementById('input-busca-cliente');
    const lista = document.getElementById('lista-clientes');
    const painel = document.getElementById('painel-historico-cliente');

    async function carregarLista(termo) {
      const clientes = await window.api.clientes.buscar(termo || '');
      lista.innerHTML = clientes.length
        ? clientes.map((c) => `
            <div class="item-lista-cliente" data-id="${c.id}">
              <div class="item-lista-cliente__nome">${escapeHtml(c.nome)}</div>
              <div class="item-lista-cliente__tel">${escapeHtml(c.telefone || 'sem telefone')}</div>
            </div>`).join('')
        : `<p style="color:var(--texto-fraco); font-size:13px;">Nenhum cliente encontrado.</p>`;
    }

    let debounce = null;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => carregarLista(input.value.trim()), 220);
    });

    lista.addEventListener('click', async (ev) => {
      const item = ev.target.closest('.item-lista-cliente');
      if (!item) return;
      const dadosHistorico = await window.api.clientes.historico(item.dataset.id);
      renderHistoricoCliente(painel, dadosHistorico);
    });

    carregarLista('');
  }

  function renderHistoricoCliente(painel, dados) {
    const { cliente, aparelhos, ordens } = dados;
    painel.innerHTML = `
      <div class="secao-form">
        <h3>Dados do cliente</h3>
        <p><strong>${escapeHtml(cliente.nome)}</strong><br/>${escapeHtml(cliente.telefone || 'sem telefone')}</p>
      </div>

      <div class="secao-form">
        <h3>Aparelhos já atendidos (${aparelhos.length})</h3>
        <p style="font-size:13px;">
          ${aparelhos.map((a) => `${escapeHtml(a.modelo)} ${a.imei ? '— IMEI ' + escapeHtml(a.imei) : ''}`).join('<br/>') || 'Nenhum aparelho cadastrado.'}
        </p>
      </div>

      <div class="secao-form">
        <h3>Ordens de serviço (${ordens.length})</h3>
        <table class="tabela">
          <thead><tr><th>OS</th><th>Aparelho</th><th>Data</th><th>Serviço</th><th>Valor</th><th>Status</th></tr></thead>
          <tbody id="corpo-ordens-cliente">
            ${ordens.map((o) => `
              <tr data-id="${o.id}">
                <td><span class="stub-os">${o.numero_os}</span></td>
                <td>${escapeHtml(o.aparelho_modelo)}</td>
                <td>${formatarDataBR(o.data)}</td>
                <td>${escapeHtml(o.tipo_servico)}</td>
                <td>${formatarMoeda(o.valor)}</td>
                <td><span class="selo-status ${classeStatus(o.status)}">${o.status}</span></td>
              </tr>`).join('') || `<tr><td colspan="6" style="color:var(--texto-fraco)">Nenhuma ordem registrada ainda.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    const corpo = document.getElementById('corpo-ordens-cliente');
    if (corpo) {
      corpo.addEventListener('click', (ev) => {
        const linha = ev.target.closest('tr[data-id]');
        if (linha) irPara('/os/' + linha.dataset.id);
      });
    }
  }

  // ---------------------------------------------------------------------
  // Funcionarios — quantas OS cada um pegou por mes (somente administrador)
  // ---------------------------------------------------------------------

  function mesAnoAtual() {
    const hoje = new Date();
    return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  }

  function nomeDoMes(mesAno) {
    const [ano, mes] = mesAno.split('-').map(Number);
    const data = new Date(ano, mes - 1, 1);
    const nome = data.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }

  async function viewFuncionarios() {
    if (!pode('relatorios.funcionarios')) {
      elConteudo.innerHTML = `
        <div class="cabecalho-view"><div><h1>Funcionários</h1></div></div>
        <div class="aviso aviso--erro">Essa área é restrita a administradores.</div>
      `;
      return;
    }

    const mesSelecionado = viewFuncionarios._mesSelecionado || mesAnoAtual();

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Funcionários</h1>
          <p>Quantas ordens de serviço cada funcionário abriu em cada mês. Clique num nome para ver a lista.</p>
        </div>
      </div>

      <div class="barra-pesquisa">
        <input type="month" id="input-mes-funcionarios" value="${mesSelecionado}" />
      </div>

      <div class="duas-colunas">
        <div class="cartao">
          <h3 style="margin-top:0;">${nomeDoMes(mesSelecionado)}</h3>
          <table class="tabela" id="tabela-resumo-funcionarios">
            <thead><tr><th>Funcionário</th><th>Papel</th><th>OS no mês</th></tr></thead>
            <tbody><tr><td colspan="3" style="color:var(--texto-fraco)">Carregando…</td></tr></tbody>
          </table>
        </div>
        <div class="cartao" id="painel-detalhe-funcionario">
          <p style="color:var(--texto-fraco)">Selecione um funcionário à esquerda para ver as OS dele no mês.</p>
        </div>
      </div>
    `;

    const inputMes = document.getElementById('input-mes-funcionarios');
    const corpoResumo = document.getElementById('tabela-resumo-funcionarios').querySelector('tbody');
    const painelDetalhe = document.getElementById('painel-detalhe-funcionario');

    async function carregarResumo(mesAno) {
      corpoResumo.innerHTML = `<tr><td colspan="3" style="color:var(--texto-fraco)">Carregando…</td></tr>`;
      const resultado = await window.api.relatorios.resumoFuncionarios(mesAno);
      if (!resultado.ok) {
        corpoResumo.innerHTML = `<tr><td colspan="3" class="aviso aviso--erro">${resultado.erro}</td></tr>`;
        return;
      }
      corpoResumo.innerHTML = resultado.dados.length
        ? resultado.dados.map((f) => `
            <tr data-id="${f.id}" data-nome="${escapeHtml(f.nome)}">
              <td>${escapeHtml(f.nome)}</td>
              <td>${escapeHtml(f.papel)}</td>
              <td><strong>${f.quantidade}</strong> OS</td>
            </tr>`).join('')
        : `<tr><td colspan="3" style="color:var(--texto-fraco)">Nenhum funcionário cadastrado.</td></tr>`;
    }

    corpoResumo.addEventListener('click', async (ev) => {
      const linha = ev.target.closest('tr[data-id]');
      if (!linha) return;
      const mesAno = inputMes.value || mesAnoAtual();
      const resultado = await window.api.relatorios.ordensFuncionario(Number(linha.dataset.id), mesAno);
      if (!resultado.ok) {
        painelDetalhe.innerHTML = `<div class="aviso aviso--erro">${resultado.erro}</div>`;
        return;
      }
      painelDetalhe.innerHTML = `
        <h3 style="margin-top:0;">${escapeHtml(linha.dataset.nome)} — ${nomeDoMes(mesAno)}</h3>
        <table class="tabela">
          <thead><tr><th>OS</th><th>Cliente</th><th>Aparelho</th><th>Data</th><th>Status</th></tr></thead>
          <tbody id="corpo-os-funcionario">
            ${resultado.dados.map((o) => `
              <tr data-id="${o.id}">
                <td><span class="stub-os">${o.numero_os}</span></td>
                <td>${escapeHtml(o.cliente_nome)}</td>
                <td>${escapeHtml(o.aparelho_modelo)}</td>
                <td>${formatarDataBR(o.data)}</td>
                <td><span class="selo-status ${classeStatus(o.status)}">${o.status}</span></td>
              </tr>`).join('') || `<tr><td colspan="5" style="color:var(--texto-fraco)">Nenhuma OS nesse mês.</td></tr>`}
          </tbody>
        </table>
      `;
      const corpoOs = document.getElementById('corpo-os-funcionario');
      if (corpoOs) {
        corpoOs.addEventListener('click', (e2) => {
          const l2 = e2.target.closest('tr[data-id]');
          if (l2) irPara('/os/' + l2.dataset.id);
        });
      }
    });

    inputMes.addEventListener('change', () => {
      viewFuncionarios._mesSelecionado = inputMes.value || mesAnoAtual();
      painelDetalhe.innerHTML = `<p style="color:var(--texto-fraco)">Selecione um funcionário à esquerda para ver as OS dele no mês.</p>`;
      carregarResumo(viewFuncionarios._mesSelecionado);
    });

    carregarResumo(mesSelecionado);
  }

  // ---------------------------------------------------------------------
  // Configuracoes (loja, backup/restauracao, usuarios, atividades)
  // Cada bloco aparece conforme as permissoes do papel logado.
  // ---------------------------------------------------------------------

  const ROTULOS_ACAO = {
    'usuario.criar': 'Usuário criado',
    'usuario.excluir': 'Usuário excluído',
    'loja.alterar': 'Dados da loja alterados',
    'backup.fazer': 'Backup realizado',
    'backup.restaurar': 'Backup restaurado',
    'sistema.migracao': 'Banco de dados atualizado',
    'sistema.importacao_banco_anterior': 'Dados importados da versão anterior'
  };

  function descreverEvento(e) {
    let d = {};
    try { d = e.detalhes ? JSON.parse(e.detalhes) : {}; } catch (_) { d = {}; }
    switch (e.acao) {
      case 'usuario.criar': return `${d.usuario || ''} (${d.papel || ''})`;
      case 'usuario.excluir': return `${d.nome || ''} (${d.usuario || ''})`;
      case 'loja.alterar': return (d.campos && d.campos.length) ? 'Campos: ' + d.campos.join(', ') : 'Sem alterações';
      case 'backup.fazer': return d.arquivo ? String(d.arquivo).split(/[\\/]/).pop() : '';
      case 'sistema.migracao': return `v${d.de} → v${d.para}`;
      default: return '';
    }
  }

  // Reduz a imagem escolhida (max 480x240) e devolve um data URL.
  function lerLogoComoDataUrl(arquivo) {
    return new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
      leitor.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
        img.onload = () => {
          const escala = Math.min(1, 480 / img.width, 240 / img.height);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * escala));
          canvas.height = Math.max(1, Math.round(img.height * escala));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          let url = canvas.toDataURL('image/png');
          if (url.length > 600 * 1024) url = canvas.toDataURL('image/jpeg', 0.85);
          resolve(url);
        };
        img.src = leitor.result;
      };
      leitor.readAsDataURL(arquivo);
    });
  }

  async function viewConfiguracoes() {
    const podeLoja = pode('loja.configurar');
    const podeUsuarios = pode('usuarios.ver');
    const podeGerenciar = pode('usuarios.gerenciar');
    const podeBackup = pode('backup.fazer');
    const podeRestaurar = pode('backup.restaurar');
    const podeAuditoria = pode('auditoria.ver');

    const [loja, ultimoBackup, usuarios, atividades] = await Promise.all([
      window.api.loja.obter(),
      podeBackup ? window.api.backup.ultimoBackup() : null,
      podeUsuarios ? window.api.auth.listarUsuarios() : [],
      podeAuditoria ? window.api.auditoria.listar({ limite: 30 }) : []
    ]);

    let logoAtual = loja.logo || '';

    elConteudo.innerHTML = `
      <div class="cabecalho-view">
        <div>
          <h1>Configurações</h1>
          <p>Dados da loja, backup, usuários e registro de atividades.</p>
        </div>
      </div>

      <div class="pilha">
        ${pode('conta.gerenciar') ? `
        <div class="cartao">
          <div class="secao-form">
            <h3>Minha conta</h3>
            <div id="aviso-conta" class="aviso oculto"></div>
            <form id="form-senha" class="form-grade form-grade--3">
              <div class="campo"><label>Senha atual</label><input type="password" name="atual" required autocomplete="current-password" /></div>
              <div class="campo"><label>Nova senha</label><input type="password" name="nova" required minlength="8" autocomplete="new-password" /></div>
              <div class="campo"><label>Confirmar nova senha</label><input type="password" name="confirmar" required minlength="8" autocomplete="new-password" /></div>
              <div class="campo campo--largo">
                <div class="logo-acoes">
                  <button type="submit" class="botao botao--secundario">Alterar senha</button>
                  <span class="nota">Mínimo de 8 caracteres.</span>
                </div>
              </div>
            </form>
          </div>
          ${usuarioSessao && usuarioSessao.papel === 'administrador' ? `
          <div class="secao-form">
            <h3>Código de recuperação</h3>
            <p class="nota" style="margin-top:0;">
              ${usuarioSessao.temCodigoRecuperacao
                ? 'Você já possui um código. Gerar um novo invalida o anterior.'
                : 'Você ainda não gerou o código. Ele permite redefinir a sua senha caso você a esqueça.'}
            </p>
            <div id="aviso-codigo" class="aviso oculto"></div>
            <form id="form-codigo" class="form-grade">
              <div class="campo"><label>Sua senha atual (para confirmar)</label><input type="password" name="atual" required autocomplete="current-password" /></div>
              <div class="campo" style="justify-content:flex-end;">
                <button type="submit" class="botao botao--primario">${usuarioSessao.temCodigoRecuperacao ? 'Gerar novo código' : 'Gerar código'}</button>
              </div>
            </form>
          </div>` : ''}
        </div>` : ''}

        ${podeLoja ? `
        <div class="cartao">
          <div class="secao-form">
            <h3>Dados da loja</h3>
            <p class="nota" style="margin-top:0;">Aparecem no login, no menu e nos comprovantes. "Tech Store Manager" é o nome do software; estes dados são da sua loja.</p>
            <div id="aviso-loja" class="aviso oculto"></div>
            <form id="form-loja" class="form-grade">
              <div class="campo"><label>Nome da loja</label><input type="text" name="nome" required maxlength="80" value="${escapeHtml(loja.nome)}" /></div>
              <div class="campo"><label>CNPJ (opcional)</label><input type="text" name="cnpj" placeholder="00.000.000/0000-00" value="${escapeHtml(loja.cnpj)}" /></div>
              <div class="campo"><label>Telefone</label><input type="tel" name="telefone" value="${escapeHtml(loja.telefone)}" /></div>
              <div class="campo"><label>E-mail</label><input type="text" name="email" value="${escapeHtml(loja.email)}" /></div>
              <div class="campo campo--largo"><label>Endereço</label><input type="text" name="endereco" maxlength="200" value="${escapeHtml(loja.endereco)}" /></div>
              <div class="campo campo--largo">
                <label>Logo da loja</label>
                <div class="logo-acoes">
                  <div class="logo-previa" id="logo-previa"></div>
                  <input type="file" id="input-logo" accept="image/png,image/jpeg,image/webp" />
                  <button type="button" class="botao botao--fantasma botao--pequeno" id="botao-remover-logo">Remover logo</button>
                </div>
                <span class="nota">PNG, JPEG ou WEBP. A imagem é reduzida automaticamente.</span>
              </div>
              <div class="campo campo--largo">
                <button type="submit" class="botao botao--primario">Salvar dados da loja</button>
              </div>
            </form>
          </div>
        </div>` : ''}

        ${podeBackup ? `
        <div class="cartao">
          <div class="secao-form">
            <h3>Backup e restauração</h3>
            <p style="font-size:13px; color:var(--texto-fraco);">
              Último backup: ${ultimoBackup ? new Date(ultimoBackup).toLocaleString('pt-BR') : 'nunca realizado'}
            </p>
            <div id="aviso-backup" class="aviso oculto"></div>
            <div style="display:flex; gap:10px; margin-top:10px;">
              <button class="botao botao--primario" id="botao-fazer-backup">Fazer backup agora</button>
              ${podeRestaurar ? '<button class="botao botao--fantasma" id="botao-restaurar-backup">Restaurar backup...</button>' : ''}
            </div>
          </div>
        </div>` : ''}

        ${podeUsuarios ? `
        <div class="cartao">
          <div class="secao-form">
            <h3>Usuários do sistema</h3>
            <div id="aviso-usuarios" class="aviso oculto"></div>
            <table class="tabela">
              <thead><tr><th>Nome</th><th>Usuário</th><th>Papel</th><th></th></tr></thead>
              <tbody id="corpo-usuarios">
                ${usuarios.map((u) => `
                  <tr>
                    <td>${escapeHtml(u.nome)}</td>
                    <td>${escapeHtml(u.usuario)}</td>
                    <td>${escapeHtml(u.papel)}</td>
                    <td style="text-align:right;">
                      ${(podeGerenciar && u.id !== (usuarioSessao ? usuarioSessao.id : null))
                        ? `<button class="botao-icone botao-redefinir-senha" data-id="${u.id}" data-nome="${escapeHtml(u.nome)}" title="Redefinir senha">🔑</button> <button class="botao-icone botao-excluir-usuario" data-id="${u.id}" data-nome="${escapeHtml(u.nome)}" title="Excluir usuário">🗑</button>`
                        : ''}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>

          ${podeGerenciar ? `
          <div class="secao-form">
            <h3>Adicionar usuário</h3>
            <form id="form-novo-usuario" class="form-grade">
              <div class="campo"><label>Nome</label><input type="text" name="nome" required /></div>
              <div class="campo"><label>Usuário (login)</label><input type="text" name="usuario" required /></div>
              <div class="campo"><label>Senha inicial</label><input type="password" name="senha" required minlength="8" autocomplete="new-password" /></div>
              <div class="campo">
                <label>Papel</label>
                <select name="papel">
                  <option value="administrador">Administrador</option>
                  <option value="tecnico">Técnico</option>
                  <option value="atendente">Atendente</option>
                </select>
              </div>
              <div class="campo campo--largo">
                <button type="submit" class="botao botao--secundario">Adicionar usuário</button>
                <span class="nota" style="margin-left:10px;">A pessoa criará a própria senha no primeiro acesso.</span>
              </div>
            </form>
          </div>` : ''}
        </div>` : ''}

        ${podeAuditoria ? `
        <div class="cartao">
          <div class="secao-form">
            <h3>Registro de atividades (últimas 30)</h3>
            <table class="tabela">
              <thead><tr><th>Data</th><th>Usuário</th><th>Ação</th><th>Detalhes</th></tr></thead>
              <tbody>
                ${atividades.map((e) => `
                  <tr style="cursor:default;">
                    <td>${escapeHtml(e.criado_em)}</td>
                    <td>${escapeHtml(e.usuario_nome || 'Sistema')}</td>
                    <td>${escapeHtml(ROTULOS_ACAO[e.acao] || e.acao)}</td>
                    <td>${escapeHtml(descreverEvento(e))}</td>
                  </tr>`).join('') || '<tr><td colspan="4" style="color:var(--texto-fraco)">Nenhuma atividade registrada.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>` : ''}
      </div>
    `;

    function mostrarAviso(id, tipo, texto) {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = `aviso aviso--${tipo}`;
      el.textContent = texto;
    }

    // ---- minha conta ----
    if (pode('conta.gerenciar')) {
      document.getElementById('form-senha').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const d = Object.fromEntries(new FormData(ev.target).entries());
        if (d.nova !== d.confirmar) { mostrarAviso('aviso-conta', 'erro', 'A confirmação não é igual à nova senha.'); return; }
        const r = await window.api.auth.trocarSenha(d.atual, d.nova);
        if (r.ok) {
          ev.target.reset();
          mostrarAviso('aviso-conta', 'sucesso', 'Senha alterada com sucesso.');
        } else {
          mostrarAviso('aviso-conta', 'erro', r.erro || 'Não foi possível alterar a senha.');
        }
      });

      const formCodigo = document.getElementById('form-codigo');
      if (formCodigo) {
        formCodigo.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const d = Object.fromEntries(new FormData(ev.target).entries());
          const r = await window.api.auth.gerarCodigoRecuperacao(d.atual);
          if (!r.ok) { mostrarAviso('aviso-codigo', 'erro', r.erro || 'Não foi possível gerar o código.'); return; }
          usuarioSessao.temCodigoRecuperacao = true;
          mostrarSegredoUmaVez({
            titulo: 'Seu código de recuperação',
            texto: 'Este código é exibido somente agora e substitui o anterior. Anote ou imprima e guarde em local seguro.',
            valor: r.codigo,
            rotuloConfirma: 'Anotei o código em local seguro',
            imprimivel: true,
            aoConcluir: () => { elTelaLogin.classList.add('oculto'); viewConfiguracoes(); }
          });
        });
      }
    }

    // ---- dados da loja ----
    if (podeLoja) {
      const previa = document.getElementById('logo-previa');
      const desenharPrevia = () => {
        previa.innerHTML = logoAtual
          ? `<img src="${escapeHtml(logoAtual)}" alt="" />`
          : '<span class="nota">sem logo</span>';
      };
      desenharPrevia();

      document.getElementById('input-logo').addEventListener('change', async (ev) => {
        const arquivo = ev.target.files && ev.target.files[0];
        if (!arquivo) return;
        try {
          logoAtual = await lerLogoComoDataUrl(arquivo);
          desenharPrevia();
        } catch (e) {
          mostrarAviso('aviso-loja', 'erro', e.message);
        }
      });
      document.getElementById('botao-remover-logo').addEventListener('click', () => {
        logoAtual = '';
        document.getElementById('input-logo').value = '';
        desenharPrevia();
      });

      document.getElementById('form-loja').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const d = Object.fromEntries(new FormData(ev.target).entries());
        const r = await window.api.loja.salvar({
          nome: d.nome, cnpj: d.cnpj, telefone: d.telefone, email: d.email, endereco: d.endereco, logo: logoAtual
        });
        if (r.ok) {
          lojaAtual = r.loja;
          aplicarMarca(lojaAtual);
          ev.target.elements.cnpj.value = r.loja.cnpj;
          mostrarAviso('aviso-loja', 'sucesso', 'Dados da loja salvos.');
        } else {
          mostrarAviso('aviso-loja', 'erro', r.erro || 'Não foi possível salvar.');
        }
      });
    }

    // ---- backup ----
    if (podeBackup) {
      document.getElementById('botao-fazer-backup').addEventListener('click', async () => {
        const r = await window.api.backup.escolherPastaEBackup();
        if (r.ok) {
          await viewConfiguracoes();
          mostrarAviso('aviso-backup', 'sucesso', `Backup salvo em: ${r.arquivo}`);
        } else if (!r.cancelado) {
          mostrarAviso('aviso-backup', 'erro', r.erro || 'Não foi possível fazer o backup.');
        }
      });
    }
    if (podeRestaurar) {
      document.getElementById('botao-restaurar-backup').addEventListener('click', async () => {
        const confirmar = confirm(
          'Restaurar um backup substitui TODOS os dados atuais pelos dados do arquivo escolhido (uma cópia do banco atual é guardada automaticamente). Deseja continuar?'
        );
        if (!confirmar) return;
        const r = await window.api.backup.escolherArquivoERestaurar();
        if (r.ok) {
          alert('Backup restaurado com sucesso. O sistema vai recarregar e pedir o login novamente.');
          window.location.hash = '';
          window.location.reload();
        } else if (!r.cancelado) {
          mostrarAviso('aviso-backup', 'erro', r.erro || 'Não foi possível restaurar o backup.');
        }
      });
    }

    // ---- usuarios ----
    if (podeGerenciar && document.getElementById('form-novo-usuario')) {
      document.getElementById('form-novo-usuario').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const dados = Object.fromEntries(new FormData(ev.target).entries());
        const r = await window.api.auth.criarUsuario(dados);
        if (r.ok) {
          await viewConfiguracoes();
        } else {
          mostrarAviso('aviso-usuarios', 'erro', r.erro || 'Não foi possível criar o usuário.');
        }
      });

      document.getElementById('corpo-usuarios').addEventListener('click', async (ev) => {
        const botaoSenha = ev.target.closest('.botao-redefinir-senha');
        if (botaoSenha) {
          const nome = botaoSenha.dataset.nome;
          if (!confirm(`Redefinir a senha de "${nome}"? Será gerada uma senha temporária e a pessoa precisará criar uma nova no próximo acesso.`)) return;
          const r = await window.api.auth.redefinirSenha(Number(botaoSenha.dataset.id));
          if (!r.ok) { mostrarAviso('aviso-usuarios', 'erro', r.erro || 'Não foi possível redefinir a senha.'); return; }
          mostrarSegredoUmaVez({
            titulo: 'Senha temporária gerada',
            texto: `Entregue esta senha a ${nome}. Ela é exibida somente agora e precisa ser trocada no primeiro acesso.`,
            valor: r.senhaTemporaria,
            rotuloConfirma: 'Já anotei e entreguei a senha',
            imprimivel: false,
            aoConcluir: () => { elTelaLogin.classList.add('oculto'); viewConfiguracoes(); }
          });
          return;
        }
        const botao = ev.target.closest('.botao-excluir-usuario');
        if (!botao) return;
        const confirmar = confirm(
          `Excluir o usuário "${botao.dataset.nome}"? Ele não conseguirá mais entrar, mas o histórico dele (ordens de serviço, etc.) é mantido.`
        );
        if (!confirmar) return;
        const r = await window.api.auth.excluirUsuario(Number(botao.dataset.id));
        if (r.ok) {
          await viewConfiguracoes();
        } else {
          mostrarAviso('aviso-usuarios', 'erro', r.erro || 'Não foi possível excluir esse usuário.');
        }
      });
    }
  }

  // Utilitarios compartilhados com os modulos de tela (renderer/modulos/*.js)
  window.TSM.ctx = () => ({ elConteudo, escapeHtml, irPara, pode, formatarDataBR, usuario: () => usuarioSessao });

  // ---------------------------------------------------------------------
  iniciar();
})();
