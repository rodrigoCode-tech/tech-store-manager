// src/erros.js
// Erro de regra de negocio: a camada IPC devolve a mensagem ao usuario em vez
// de deixar a excecao "vazar" como falha tecnica.
class ErroValidacao extends Error {}
module.exports = { ErroValidacao };
