// src/db/migrations/003-recuperacao-de-senha.js
// Recuperacao de senha e protecao contra tentativas repetidas:
//  - codigo de recuperacao (guardado SO como hash, uso unico) para administradores
//  - troca de senha obrigatoria apos redefinicao por um administrador
//  - contadores de tentativas e bloqueio temporario (login e recuperacao)
// Somente ADD COLUMN: nenhum dado existente e alterado.

const { adicionarColuna } = require('./util');

module.exports = {
  version: 3,
  nome: 'recuperacao_de_senha_e_bloqueio_de_tentativas',
  up(db) {
    adicionarColuna(db, 'usuarios', 'deve_trocar_senha', 'INTEGER NOT NULL DEFAULT 0');
    adicionarColuna(db, 'usuarios', 'senha_alterada_em', 'TEXT');
    adicionarColuna(db, 'usuarios', 'codigo_recuperacao_hash', 'TEXT');
    adicionarColuna(db, 'usuarios', 'codigo_recuperacao_gerado_em', 'TEXT');
    adicionarColuna(db, 'usuarios', 'falhas_login', 'INTEGER NOT NULL DEFAULT 0');
    adicionarColuna(db, 'usuarios', 'bloqueado_ate', 'INTEGER');            // epoch em ms
    adicionarColuna(db, 'usuarios', 'falhas_recuperacao', 'INTEGER NOT NULL DEFAULT 0');
    adicionarColuna(db, 'usuarios', 'recuperacao_bloqueada_ate', 'INTEGER'); // epoch em ms
  }
};
