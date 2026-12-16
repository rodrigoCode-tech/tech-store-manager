# Tech Store Manager

Sistema de gestão para lojas de tecnologia, com PDV, vendas, estoque, clientes e assistência técnica.

Aplicativo desktop para **Windows**, **100% offline**: todos os dados ficam em um único arquivo no computador da loja, sem servidor, sem nuvem e sem internet.

**Tecnologias:** Electron · SQLite (`better-sqlite3`) · JavaScript, HTML e CSS (sem framework) · `bcryptjs` · `electron-builder`

## Situação do projeto

- [x] Assistência técnica (ordens de serviço, clientes, aparelhos, comprovantes em PDF)
- [x] Usuários, permissões por papel, auditoria e recuperação de senha
- [x] Dados da loja configuráveis (nome, CNPJ, logo...), backup e restauração
- [x] Produtos, categorias, fornecedores e controle de estoque
- [ ] Caixa
- [ ] PDV e vendas
- [ ] Devoluções, relatórios e painel completo

## Ambiente necessário

| Item | Versão | Observação |
|---|---|---|
| Sistema operacional | Windows 10 ou 11 (64 bits) | É o alvo do programa e do instalador |
| Node.js | **22 ou mais novo** | Baixe o LTS em [nodejs.org](https://nodejs.org). O npm já vem junto |
| Git | qualquer versão recente | Para clonar o projeto |

Não é preciso instalar compilador (Visual Studio, Python etc.): o `better-sqlite3` já traz o binário pronto.
Para conferir: `node -v` (deve mostrar v22 ou maior) e `npm -v`.

> **Dica:** mantenha a pasta do projeto **fora do OneDrive/Dropbox** (por exemplo `C:\dev\tech-store-manager`). O `node_modules` tem milhares de arquivos e a sincronização costuma travar ou corromper a instalação.

## Instalação

```bash
git clone https://github.com/<seu-usuario>/tech-store-manager.git
cd tech-store-manager
npm install
npm start
```

Na primeira abertura o sistema pede o **nome da loja** e o **primeiro usuário administrador**, e mostra um **código de recuperação de senha** (anote e guarde em local seguro).

## Comandos

| Comando | O que faz |
|---|---|
| `npm start` | Abre o aplicativo em modo de desenvolvimento |
| `npm test` | Roda os testes automatizados (119) |
| `npm run test:coverage` | Roda os testes e mostra a cobertura |
| `npm run dist` | Gera o instalador do Windows em `dist_installer/` |

O instalador deve ser gerado **dentro do Windows**. Nele, quem vai usar o sistema só executa o `.exe`: não precisa de Node, Git nem internet.

## Onde ficam os dados

```
%APPDATA%\Tech Store Manager\
├── tech-store-manager.db     banco de dados (clientes, OS, produtos, usuários...)
├── backups-automaticos\      cópias feitas antes de migrar o banco ou restaurar um backup
└── migracao.log              registro das atualizações do banco
```

O banco **não faz parte do repositório** e nunca deve ser enviado ao GitHub (o `.gitignore` já bloqueia `*.db`). Para backup, use *Configurações → Backup* dentro do sistema.

### Atualizando de uma versão anterior

Se existir um banco da versão anterior do sistema, ele é **copiado e validado automaticamente** na primeira abertura (o original nunca é alterado). Feche o programa antigo antes de abrir a nova versão.

## Problemas comuns

| Problema | Solução |
|---|---|
| `npm install` falha compilando o `better-sqlite3` (erros de `v8::` ou MSBuild) | Versão antiga do `better-sqlite3`. Use `^13` no `package.json`, sem script `postinstall` de rebuild; apague `node_modules` e `package-lock.json` e rode `npm install` de novo |
| `was compiled against a different Node.js version` | Apague `node_modules` e rode `npm install` novamente, com Node 22+ |
| `npm install` trava ou dá erro de arquivo em uso | Mova o projeto para fora do OneDrive |
| Esqueci a senha | Veja [docs/SEGURANCA.md](docs/SEGURANCA.md) |
| O app não abre / erro no banco | Veja o arquivo `migracao.log` na pasta de dados |

## Estrutura do projeto

```
main.js · preload.js        processo principal do Electron e ponte segura com a interface
src/
  db/                       banco: migrações, usuários, produtos, estoque, backup, auditoria
  utils/                    dinheiro (centavos), CPF/CNPJ, geração de senhas/códigos
  permissoes.js             permissões por papel
renderer/                   interface (index.html, app.js, modulos/, estilos)
scripts/                    ferramentas de suporte (não vão no instalador)
tests/                      testes automatizados
docs/                       documentação detalhada
```

## Documentação

- [Funcionalidades](docs/FUNCIONALIDADES.md): o que cada módulo faz e as regras de negócio
- [Segurança e senhas](docs/SEGURANCA.md): papéis, permissões e recuperação de acesso
- [Banco de dados](docs/BANCO-DE-DADOS.md): tabelas, migrações, backup e importação
- [Testes](docs/TESTES.md): o que cada teste cobre e como acrescentar novos

## Licença

Software proprietário, todos os direitos reservados (`"license": "UNLICENSED"` no `package.json`). Defina a licença antes de tornar o repositório público.
