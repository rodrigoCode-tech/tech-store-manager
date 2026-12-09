# Segurança, permissões e senhas

## Papéis e permissões

| Papel | Pode |
|---|---|
| Administrador | Tudo: usuários, dados da loja, restaurar backup, relatório de funcionários, registro de atividades, cadastro de produtos/preços/custos, categorias, fornecedores, ajuste e perda de estoque |
| Atendente | Ordens de serviço, clientes, painel, fazer backup, consultar produtos e **registrar entrada de mercadoria** (sem ver custo) |
| Técnico | Ordens de serviço, clientes, painel, fazer backup, consultar produtos e estoque |

Todos os papéis podem trocar a própria senha (*Configurações → Minha conta*). As permissões são conferidas no processo principal do Electron, não apenas escondidas na interface.

Excluir um usuário é **lógico**: o histórico dele (OS, auditoria) é preservado, o login fica livre para reuso e o último administrador não pode ser excluído.

## Recuperação de senha

O sistema é offline (não há e-mail nem SMS), então são três caminhos:

1. **Técnico ou atendente esqueceu a senha:** um administrador abre *Configurações → Usuários* e clica em 🔑. É gerada uma **senha temporária** (exibida uma única vez); no primeiro acesso a pessoa é **obrigada a criar uma senha nova**.
2. **Administrador esqueceu a senha:** na tela de login, **"Esqueci minha senha"**: usuário, **código de recuperação** e nova senha. O código usado deixa de valer e um novo é exibido.
3. **Administrador esqueceu a senha e perdeu o código:** suporte técnico, com o programa **fechado**, na pasta do projeto:

   ```powershell
   node scripts/resetar-senha.js "$env:APPDATA\Tech Store Manager\tech-store-manager.db" admin
   ```

   Faz uma cópia `.bak` do banco, define uma senha temporária (troca obrigatória) e registra na auditoria. O script **não vai no instalador** e não há atalho para ele no aplicativo.

**Código de recuperação:** gerado na configuração inicial (ou em *Configurações → Minha conta*), com 20 caracteres (100 bits), mostrado **uma única vez** e guardado no banco somente como hash. Anote ou imprima e guarde **fora do computador**.

## Proteções aplicadas

- Senhas e códigos só existem como hash (bcrypt).
- Política de senha: mínimo de 8 caracteres, máximo de 72, sem senhas comuns e sem o nome de usuário.
- Mensagens de erro genéricas (não revelam se o usuário existe).
- Bloqueio temporário após 5 tentativas erradas: 5 minutos no login, 15 minutos na recuperação.
- Senha temporária e código nunca vão para o registro de atividades.
- Códigos e senhas temporárias gerados com `crypto.randomBytes`.
- Registro de atividades (auditoria) das ações sensíveis: usuários, senhas, dados da loja, backup, preço/custo e ajustes de estoque.
