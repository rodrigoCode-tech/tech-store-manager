# Funcionalidades

## Assistência técnica
- **Nova ordem de serviço:** cliente, telefone, CPF (opcional), aparelho, IMEI, condições físicas (chip, tela, traseira, câmera), senha do aparelho, serviço, valor, forma de pagamento e status.
- **Número da OS automático** no formato `OS-AAAA-000123`, sequencial por ano e nunca reaproveitado.
- **Reaproveitamento de cliente:** se o telefone ou o CPF já existir, a OS é vinculada ao cliente existente (sem duplicar). O mesmo vale para aparelhos com o mesmo IMEI.
- **Pesquisa e histórico:** por nome, telefone, CPF, IMEI, modelo ou número da OS, inclusive com parte da informação.
- **Comprovante em duas vias** (cliente e loja), com impressão ou PDF. A senha do aparelho aparece só na via da loja.
- **Relatório de funcionários** (administrador): quantas OS cada pessoa abriu em cada mês, inclusive de meses anteriores.

## Dados da loja
Nome, CNPJ, telefone, endereço, e-mail e logo são configuráveis (administrador) e aparecem no login, no menu e nos comprovantes. "Tech Store Manager" é o nome do software; nada da identidade de uma loja específica é fixo no código.

## Produtos e estoque
- **Produtos:** nome, SKU, código de barras, categoria, marca, modelo/referência, descrição, custo, preço, estoque atual e mínimo, unidade, ativo/inativo. SKU e código de barras são únicos. Nada é apagado: produtos são **inativados**.
- **Dinheiro em centavos inteiros** (nunca decimal), sem erro de arredondamento.
- **Estoque só muda por movimentação.** Cada mudança (Entrada, Saída por venda, Ajuste, Devolução, Perda, Cancelamento) grava estoque anterior e posterior, usuário e motivo. A soma das movimentações sempre é igual ao estoque atual.
- **Sem estoque negativo** por padrão; o administrador pode liberar em *Estoque → Posição → Configuração*.
- **Entrada de produtos:** quantidade, custo unitário (só administrador), fornecedor e observação. O custo informado passa a ser o custo atual do produto; a movimentação guarda o custo daquela entrada.
- **Ajuste e perda** (administrador) exigem motivo e ficam na auditoria, assim como mudanças de preço e custo.
- **Estoque baixo:** produto ativo com `estoque atual ≤ mínimo`, destacado no painel inicial.
- **Leitor de código de barras:** nos campos de busca, o leitor "digita" o código e aperta Enter, e o produto é localizado.
- **Custo e margem** só aparecem para o administrador.

## Backup e restauração
- Backup manual para uma pasta à escolha (`tech-store-manager-backup-AAAA-MM-DD_HH-MM-SS.db`); a data do último backup fica visível.
- Restaurar valida o arquivo antes de tocar no banco atual, guarda uma cópia do banco anterior e volta atrás sozinho se algo falhar.
- O backup é o arquivo `.db` inteiro: inclui clientes, OS, usuários, produtos, estoque e auditoria.
