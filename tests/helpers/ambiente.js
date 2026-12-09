// tests/helpers/ambiente.js
// Cria pastas temporarias que imitam %APPDATA% e a pasta de dados do app.
const fs = require('fs');
const os = require('os');
const path = require('path');

function criarAmbiente(nomePastaApp = 'Tech Store Manager') {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'tsm-test-'));
  const appData = path.join(raiz, 'AppData', 'Roaming');
  const userData = path.join(appData, nomePastaApp);
  fs.mkdirSync(appData, { recursive: true });
  return {
    raiz, appData, userData,
    limpar() { try { fs.rmSync(raiz, { recursive: true, force: true }); } catch (_) {} }
  };
}

module.exports = { criarAmbiente };
