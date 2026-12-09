#!/usr/bin/env node
// scripts/resetar-senha.js
// Ultimo recurso (suporte tecnico): define uma senha temporaria para um
// usuario quando nao ha mais como entrar no sistema.
//
// Uso (com o Tech Store Manager FECHADO):
//   node scripts/resetar-senha.js "<caminho do tech-store-manager.db>" <usuario>
//
// Exemplo no Windows:
//   node scripts/resetar-senha.js "%APPDATA%\Tech Store Manager\tech-store-manager.db" admin
//
// O banco e copiado antes (arquivo .bak ao lado), a senha temporaria e exibida
// UMA vez e o usuario sera obrigado a trocar no proximo acesso.

const path = require('path');
const { redefinirSenhaPorSuporte } = require(path.join(__dirname, '..', 'src', 'db', 'suporte'));

const [arquivo, usuario] = process.argv.slice(2);
if (!arquivo || !usuario) {
  console.error('Uso: node scripts/resetar-senha.js "<caminho do tech-store-manager.db>" <usuario>');
  process.exit(2);
}

const r = redefinirSenhaPorSuporte(path.resolve(arquivo), usuario);
if (!r.ok) {
  console.error('ERRO: ' + r.erro);
  if (r.usuarios) {
    console.error('Usuários ativos neste banco:');
    r.usuarios.forEach((u) => console.error(`  - ${u.usuario} (${u.papel})`));
  }
  process.exit(1);
}
console.log('');
console.log(`Senha temporária para "${r.usuario}":  ${r.senhaTemporaria}`);
console.log('Entregue ao usuário e peça para trocar no primeiro acesso (o sistema exige a troca).');
console.log(`Cópia de segurança do banco antes da alteração: ${r.copiaDeSeguranca}`);
console.log('');
