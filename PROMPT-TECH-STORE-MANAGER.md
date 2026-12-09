# TECH STORE MANAGER — Renomeação + PDV completo

Você está trabalhando num sistema desktop **offline** (Electron + SQLite + better-sqlite3 + JavaScript/HTML/CSS) para lojas de tecnologia. Hoje ele se chama "Diego Cell" e só tem o módulo de Assistência Técnica (ordens de serviço, clientes, aparelhos, usuários, backup). O usuário **já tem dados reais** no banco.

## COMO TRABALHAR (leia antes de tudo)

1. Trabalhe em **fases**. Ao terminar cada fase: rode o que for possível, mostre o que foi feito e **PARE esperando minha aprovação** antes da próxima.
2. **Antes de codificar qualquer coisa**, analise o projeto real e me apresente: estrutura de pastas, arquitetura, tabelas existentes, sistema de usuários, de clientes, de OS, de backup, onde o SQLite é inicializado, e quais arquivos serão modificados. Confirme ou corrija as observações da seção "Observações já levantadas".
3. Faça **commit separado por fase** (crie uma branch `pdv` se ainda não existir). Se não houver git, rode `git init` e faça um commit do estado atual antes de começar.
4. **NUNCA** apague, recrie ou sobrescreva o banco existente. **NUNCA** crie um segundo banco, outro cadastro de clientes ou outro sistema de usuários. Teste toda migração em uma **CÓPIA** do banco real.
5. Não remova funcionalidades existentes. Não migre para outra tecnologia. Não coloque SQL espalhado nas telas: use camadas (repositories/queries, services, IPC, renderer).
6. Valide dados no renderer **e** no processo principal (a validação do main é a que vale).
7. Tudo deve funcionar 100% offline.

## OBSERVAÇÕES JÁ LEVANTADAS (confirme no código real)

- `renderer/app.js` concentra todas as telas num arquivo só (~930 linhas). Separar em um arquivo por módulo, sem mudar o visual nem o roteador por hash.
- `excluirUsuario` faz `DELETE` físico e falha com `foreign_keys` ligadas quando o usuário criou OS. Deve virar **exclusão lógica** (`ativo = 0`), preservando o histórico.
- `clientes` não tem CPF. Adicionar coluna opcional.
- O pagamento da OS é só um campo na própria OS (`valor`, `forma_pagamento`). Para entrar no caixa precisa gerar registro em uma tabela `pagamentos`.
- Não há controle de versão do schema (a migração atual só checa se uma coluna existe) nem permissões por papel (só o relatório de funcionários é restrito ao admin).
- Valores monetários atuais são `REAL`. O PDV usa **centavos inteiros**. As OS antigas permanecem como estão; converta na hora de gerar o pagamento.
- O backup atual copia o arquivo `.db` inteiro. Tabelas novas entram automaticamente no backup.
- O comprovante da OS recebe o nome da loja fixo no código (`'Diego Cell'`).

---

# FASE 0 — Renomeação para "Tech Store Manager" (commit isolado, antes do PDV)

O sistema deixa de ser específico da loja Diego Cell e passa a ser um produto comercial genérico.

- Nome do projeto/pasta: `tech-store-manager` (renomear a pasta `diego-cell-sistema`).
- `productName`: `Tech Store Manager`. `appId`: `com.techstore.manager`.
- Banco: `diego-cell.db` → `tech-store-manager.db`.
- Backups: `tech-store-manager-backup-AAAA-MM-DD.db`; textos como "Backup Tech Store Manager"; o filtro de arquivo continua `.db`.

## ⚠️ Risco crítico: a pasta dos dados muda junto com o nome

O banco fica em `app.getPath('userData')`, que o Electron deriva do nome do app. Ao mudar `name`/`productName`, o app passa a procurar numa pasta **nova e vazia** e parece que os dados sumiram (e pede para criar o primeiro administrador).

Portanto a migração deve:

1. Na inicialização, se `tech-store-manager.db` **não** existir no novo userData, procurar o banco antigo nas pastas antigas: `%APPDATA%/diego-cell-os/` **e** `%APPDATA%/Diego Cell - Assistencia Tecnica/` (e qualquer outra pasta de userData antiga que você encontrar no projeto). O modo dev (`npm start`) e o app instalado podem usar pastas diferentes.
2. **COPIAR** (não mover, não apagar) o banco antigo para o novo local. Copiar junto `-wal` e `-shm` se existirem, ou executar `wal_checkpoint(TRUNCATE)` antes.
3. Rodar `PRAGMA integrity_check` no banco novo. Só usá-lo se passar; senão manter o antigo e mostrar aviso.
4. Deixar o banco antigo **intacto** como segurança e registrar a migração em log.
5. Se `tech-store-manager.db` já existir, usá-lo normalmente (nunca sobrescrever).
6. Backups antigos (`diego-cell-backup-*.db`) devem continuar restauráveis.
7. Testar com uma **cópia do meu banco real**, simulando a pasta antiga, e me mostrar que clientes, OS e usuários continuam aparecendo.

## Busca global e substituição

Pesquise e elimine referências a: `Diego Cell`, `diego-cell`, `diego_cell`, `DiegoCell`, `diegoCell`, `diego-cell-sistema`, `diego-cell-os` em: package.json (name, productName, description, appId, build, scripts), main/preload, database/backup, interface (login, sidebar, dashboard, menu, mensagens, modais, loading), comprovantes/recibos/PDF, README, .gitignore, scripts, comentários, logs, constantes, variáveis, nomes de arquivos. Nenhuma tabela tem o nome antigo, então não há migração de tabelas por esse motivo.

## Configuração da loja (o nome do software ≠ nome da loja)

A tabela `config` já tem `nome_loja`, `endereco_loja`, `telefone_loja`. Acrescentar: `cnpj`, `email` e `logo` (arquivo copiado para o userData, ou base64). Criar tela em Configurações para editar tudo isso (apenas administrador). Sidebar, login, comprovantes e PDFs leem esses valores. Comprovantes mostram "TECH STORE MANAGER" como software e, abaixo, os dados da loja (nome, CNPJ, telefone, endereço).

## Branding

- A logo atual (monograma DC) e o ícone do instalador são da Diego Cell. Para o produto, usar uma **marca neutra** do Tech Store Manager (gerar um placeholder simples; o ícone `.ico` com vários tamanhos).
- Para a loja atual: preservar nos valores de `config` o nome "Diego Cell" **como dado cadastrado**, e importar a logo atual como **a logo da loja** dela. "Diego Cell" só pode permanecer como dado cadastrado pelo usuário, nunca no código.

## README

Reescrever como: **Tech Store Manager** — Sistema de gestão para lojas de tecnologia, com PDV, vendas, estoque, clientes e assistência técnica. Sem menção a Diego Cell. Incluir como rodar (`npm install`, `npm start`) e como gerar o instalador (`npm run dist`).

**Critério da fase 0:** buscar `-i "diego"` no projeto e só encontrar o que for dado migrado/migração; app abre com meus dados reais intactos; backup/restauração funcionam; comprovante exibe os dados configuráveis da loja. **Pare e aguarde aprovação.**

---

# FASE 1 — Fundação (sem telas novas)

1. **Backup automático** do `.db` antes de qualquer migração.
2. Tabela `schema_version` e **runner de migrações** idempotente, cada migração dentro de transação, com `PRAGMA integrity_check` ao final. Não recriar o banco.
3. **Exclusão lógica de usuário** (`ativo = 0`); listagens e login ignoram inativos; histórico (OS, vendas) preservado.
4. **Módulo de permissões por papel** (`administrador`, `tecnico`, `atendente`) aplicado no **processo principal** (IPC), não só na tela.
5. Tabela `auditoria`: usuário, data/hora, ação, tabela/registro afetado, detalhes. Registrar: cancelamento, alteração de preço, alteração de estoque, desconto elevado, fechamento de caixa, alteração/exclusão lógica de usuário.
6. Adicionar `clientes.cpf` (opcional) e `ordens_servico.valor_pago_centavos` (apenas `ADD COLUMN`).

Testar a migração numa cópia do meu banco e mostrar o resultado. **Pare e aguarde aprovação.**

---

# FASE 2 — Produtos, categorias, fornecedores e estoque

**Produtos:** id, nome, sku, codigo_barras, categoria, marca, modelo/referência, descrição, custo, preço de venda (centavos), estoque_atual, estoque_minimo, unidade, ativo, data de cadastro, data de atualização. Exemplo: Capa iPhone 15, SKU CAP-IP15-001, custo R$ 15,00, venda R$ 39,90, estoque 12, mínimo 3.

**Categorias** (iniciais): Capas, Películas, Cabos, Carregadores, Fones, Fontes, Adaptadores, Suportes, Memória, Informática, Acessórios, Outros. O administrador cria novas.

**Fornecedores:** cadastro simples.

**Estoque:** toda alteração gera registro em `estoque_movimentacoes` (data, produto, tipo, quantidade, estoque anterior, estoque posterior, usuário, motivo). Tipos: Entrada, Saída por venda, Ajuste, Devolução, Perda, Cancelamento.

**Tela de entrada de produtos:** produto, quantidade, custo unitário, fornecedor. Ex.: estoque 10 + entrada 50 = 60, com movimentação registrada.

**Estoque baixo:** `estoque_atual <= estoque_minimo`. Dashboard mostra "⚠ N produtos com estoque baixo", clicável, abrindo a lista.

Índices em: sku, codigo_barras, nome. Não permitir exclusão física de produto com histórico (usar ativo/inativo). **Pare e aguarde aprovação.**

---

# FASE 3 — Caixa

- **Abrir caixa** com valor inicial (ex.: R$ 200,00).
- **Movimentações:** vendas, entradas, sangrias, retiradas, suprimentos, estornos, outras.
- **Fechamento:** `valor inicial + vendas em dinheiro + suprimentos − sangrias − retiradas = valor esperado`. Operador informa o valor contado; sistema mostra a **diferença** (ex.: esperado R$ 850,00, informado R$ 845,00, diferença −R$ 5,00) e grava o fechamento no banco.
- Status do caixa visível no cabeçalho do PDV. Não vender com caixa fechado.
- Atendente pode abrir/fechar caixa. Fechamento é auditado.

Tabelas: `caixas`, `caixa_movimentacoes`. **Pare e aguarde aprovação.**

---

# FASE 4 — PDV e vendas

## Tela do PDV (venda rápida)
- Cabeçalho: número da venda, data/hora, atendente logado, status do caixa, botão consultar cliente.
- **Busca** por nome, código interno, código de barras, SKU, referência e categoria, com busca parcial e rápida. **Leitor USB de código de barras** (digita e envia Enter): o produto é localizado e adicionado automaticamente.
- **Carrinho:** produto, código, quantidade, valor unitário, desconto, subtotal. Aumentar/diminuir/alterar quantidade, remover item, desconto por item, desconto na venda, cancelar item, cancelar venda. Calcular subtotal, desconto, acréscimos e total.
- **Dinheiro sempre em centavos inteiros**, nunca float (sem erro de arredondamento).
- **Atalhos de teclado** onde fizer sentido (foco na busca, finalizar, cancelar etc.). Fluxo curto: código de barras → produto no carrinho → finalizar → pagamento → confirmar → comprovante, sem confirmações desnecessárias.

## Cliente
- Opcional na venda rápida. Usa o **mesmo cadastro de clientes** da assistência (nunca duplicar). Pesquisar por nome, telefone, CPF; cadastrar novo cliente na hora; reaproveitar automaticamente cliente existente.

## Pagamento
- Dinheiro, PIX, cartão de débito, cartão de crédito e outras formas configuráveis. **Pagamento dividido** (ex.: R$ 50 dinheiro + R$ 100 PIX).
- **Troco** automático só quando houver dinheiro (total R$ 80, entregue R$ 100, troco R$ 20).
- PIX: confirmação manual, arquitetura preparada para integração futura. Cartão: só registrar a forma (sem TEF agora).
- Não permitir pagamento inferior ao total.

## Descontos e permissões
- Limite por perfil: atendente e técnico até **5%**, administrador sem limite. Ao ultrapassar, pedir **autorização de administrador** (login/senha de um admin), validada no main e auditada.

## Regras de negócio (validar no main)
- Não vender produto inativo. Não permitir estoque negativo (exceto se houver configuração administrativa explícita). Não permitir quantidade zero ou negativa. Não finalizar venda sem itens.
- O preço do PDV é o preço atual; ao concluir, gravar em `venda_itens` o **preço praticado** (e custo) daquele momento. Mudar o preço depois não altera vendas antigas.

## Integridade (transação única)
Finalizar venda = criar venda → criar itens → registrar pagamentos → baixar estoque (com movimentação) → registrar no caixa → concluir. **Se qualquer etapa falhar, rollback total.** Nunca pode existir venda sem pagamento, pagamento sem venda, estoque baixado sem venda, nem caixa alterado sem registro.

## Comprovante
DIEGO CELL → use os **dados da loja configurados** (nome, CNPJ etc.) abaixo de "TECH STORE MANAGER". Conteúdo: data/hora, nº da venda (formato `VENDA-000421`), cliente, itens (produto, quantidade, valor), subtotal, desconto, TOTAL, formas de pagamento, atendente, "Obrigado pela preferência!". Opções: **imprimir, visualizar antes, gerar PDF**. Deve funcionar sem impressora configurada.

Tabelas: `vendas`, `venda_itens`, `pagamentos`. Numeração sequencial de venda sem reaproveitar números. **Pare e aguarde aprovação.**

---

# FASE 5 — Histórico de vendas, cancelamento e devolução

- **Tela Vendas:** pesquisar por número, cliente, telefone, produto, código de barras, usuário, período e forma de pagamento. Mostra venda, data, cliente, total, pagamento, usuário, status.
- **Nunca apagar venda.** Status: CONCLUÍDA, CANCELADA, ESTORNADA.
- **Cancelar/estornar** (exige permissão adequada): devolve produtos ao estoque com movimentação, registra quem, quando e **motivo**, e ajusta o caixa quando necessário. Tudo em transação e auditado.
- **Devolução/troca:** estrutura no banco (`devolucoes`): venda original, produto, quantidade, motivo, usuário, data. Não precisa de fluxo complexo agora.

**Pare e aguarde aprovação.**

---

# FASE 6 — Integração com Assistência Técnica e Clientes

- Não alterar a lógica das OS sem necessidade. Integrar o **financeiro**: quando o cliente pagar uma OS, registrar em `pagamentos` (forma, valor, data, usuário), aparecendo no caixa e no histórico financeiro. OS e venda de produto são operações diferentes, mas usam o mesmo caixa.
- Preparar o vínculo de produtos a uma OS (`venda_itens.ordem_id` nulo por padrão) para saber quanto foi serviço, quanto foi produto, quanto foi pago e quais produtos saíram do estoque. Ex.: Troca de tela R$ 300 + Película R$ 30 + Capa R$ 40 = R$ 370.
- **Histórico do cliente** mostrando OS **e** compras do PDV, cronologicamente (ex.: `OS-2026-000125 Troca de tela R$ 350,00`; `VENDA-000421 Película + Capa R$ 79,90`), com total gasto.
- Garantir que uma venda no PDV **não quebre nem altere indevidamente** o módulo de assistência.

**Pare e aguarde aprovação.**

---

# FASE 7 — Relatórios, dashboard e menu

- **Relatórios:** vendas do dia, quantidade de vendas, faturamento, ticket médio, produtos mais vendidos (produto, quantidade, faturamento), formas de pagamento (dinheiro, PIX, débito, crédito), vendas por período (hoje, ontem, semana, mês, personalizado), e **lucro** quando houver custo (receita − custo = margem bruta).
- **Dashboard:** vendas hoje, faturamento hoje, OS hoje, serviços recebidos, produtos vendidos, produtos com estoque baixo, caixa atual; gráficos simples quando fizer sentido.
- **Menu:** manter o atual e acrescentar PDV, Produtos, Estoque, Caixa, Vendas e Relatórios; Usuários e Backup ficam em Configurações. Respeitar a identidade visual existente (não criar interface genérica).
- **Permissões finais:** Administrador = tudo. Atendente = vender, consultar produtos, cadastrar clientes, abrir/fechar caixa, consultar vendas; sem configurações críticas. Técnico = assistência, consultar clientes e produtos, funções de venda permitidas; sem configurações administrativas.

---

# CRITÉRIOS DE ACEITAÇÃO FINAIS

Só considere concluído quando for possível: cadastrar produto e estoque; pesquisar produto; adicionar ao carrinho; alterar quantidade; aplicar desconto; selecionar cliente; finalizar venda; registrar pagamento; calcular troco; baixar estoque; registrar movimentação de caixa; gerar comprovante; consultar a venda depois; cancelar venda com controle de permissão; devolver estoque no cancelamento; ver histórico do cliente (OS + compras); ver produtos com estoque baixo; abrir e fechar caixa; fazer backup e restauração de **todo** o sistema; e a assistência técnica continuar intacta.

Crie **testes automatizados** (scripts Node sobre um banco SQLite em memória ou temporário) pelo menos para: aritmética em centavos, troco, pagamento dividido, baixa de estoque, rollback de venda com falha, cancelamento devolvendo estoque e migração preservando dados.

**Comece agora pela análise do projeto (item "COMO TRABALHAR" nº 2) e pela FASE 0. Não avance de fase sem minha aprovação.**
