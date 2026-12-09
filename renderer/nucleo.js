// renderer/nucleo.js
// Ponto de encontro entre o app.js (sessao, roteador, utilitarios) e os
// modulos de tela (renderer/modulos/*.js). Cada modulo registra suas rotas
// aqui e recebe os utilitarios por TSM.ctx() no momento de renderizar.
window.TSM = {
  rotas: {},
  ctx: null, // definido pelo app.js
  registrar(nome, funcaoDaTela) { this.rotas[nome] = funcaoDaTela; }
};
