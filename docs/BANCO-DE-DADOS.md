# Banco de dados

SQLite local (`better-sqlite3`), em um único arquivo: `%APPDATA%\Tech Store Manager\tech-store-manager.db`.

## Tabelas

| Tabela | Conteúdo |
|---|---|
| `usuarios` | Logins, papéis, hash de senha, exclusão lógica, controle de tentativas e código de recuperação (hash) |
| `clientes`, `aparelhos` | Cadastro de clientes (CPF opcional) e aparelhos atendidos |
| `ordens_servico`, `log_alteracoes` | Ordens de serviço e seu histórico |
| `categorias`, `fornecedores`, `produtos` | Cadastro de produtos |
| `estoque_movimentacoes` | Toda entrada/saída/ajuste de estoque (anterior, posterior, usuário, motivo) |
| `auditoria` | Registro de ações sensíveis |
| `config` | Dados da loja e configurações |
| `contadores` | Numeração das OS |
| `schema_version` | Versão do esquema do banco |

## Regras do modelo

- Dinheiro em **centavos inteiros** (`INTEGER`), nunca decimal.
- **Nada é apagado fisicamente** quando isso comprometeria o histórico: produtos, categorias, fornecedores e usuários são inativados.
- Chaves estrangeiras ligadas; SKU e código de barras únicos (vazio = `NULL`).

## Migrações

O esquema é versionado (`src/db/migrations/`). Cada migração roda em **transação** e, antes de migrar um banco que já tem dados, o sistema faz uma **cópia automática** em `backups-automaticos/`. No final roda `integrity_check`. Um banco criado por uma versão mais nova do sistema é recusado.

| Versão | O que faz |
|---|---|
| 1 | Esquema base da assistência técnica |
| 2 | Auditoria, exclusão lógica de usuário, CPF do cliente |
| 3 | Recuperação de senha e bloqueio de tentativas |
| 4 | Produtos, categorias, fornecedores e estoque |

Para criar uma migração nova: adicione `005-nome.js` em `src/db/migrations/` (somente `CREATE`/`ADD COLUMN`, de forma idempotente), registre em `index.js` e escreva o teste.

## Backup e importação

- O backup é a cópia do arquivo `.db` inteiro.
- **Importação da versão anterior:** na primeira abertura, se não existir `tech-store-manager.db`, o sistema procura o banco antigo, **copia** (incluindo o `-wal`), valida com `integrity_check` e só então usa a cópia. O original nunca é alterado. Se o banco antigo estiver corrompido, nada é alterado e o sistema avisa. Esta lógica fica isolada em `src/db/legado.js`.
