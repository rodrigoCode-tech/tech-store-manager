// tests/helpers/app.js
// Sobe o aplicativo COMO ELE E, sem abrir janela:
//   main.js real  <->  preload.js real  <->  banco SQLite em arquivo
// Somente o modulo 'electron' e substituido por um duplo de teste. O IPC
// reproduz a serializacao do Electron (structuredClone nos dois sentidos),
// entao valores que nao atravessariam o IPC de verdade tambem falham aqui.
//
// LIMITE: o main.js guarda estado em variaveis de modulo (sessao, banco).
// Use UM aplicativo por arquivo de teste (cada arquivo roda em seu processo).

const Module = require('module');
const path = require('path');
const { criarAmbiente } = require('./ambiente');

const tick = () => new Promise((r) => setImmediate(r));
const SENHA_PADRAO = 'Forte#2026x';

async function iniciarApp({ preparar } = {}) {
  const amb = criarAmbiente();
  if (preparar) await preparar(amb); // ex.: colocar um banco da versao anterior em %APPDATA%

  const handlers = {};
  const exposto = {};
  const dialogo = { open: { canceled: true, filePaths: [] }, save: { canceled: true } };
  const janelas = { ultimaUrl: null, impressoes: 0 };
  const clonar = (v) => (v === undefined ? undefined : structuredClone(v));

  const fakeElectron = {
    app: {
      whenReady: () => Promise.resolve(),
      getPath: (nome) => (nome === 'userData' ? amb.userData : amb.appData),
      on() {}, quit() {}
    },
    BrowserWindow: class {
      loadFile() {}
      loadURL(url) { janelas.ultimaUrl = url; return Promise.resolve(); }
      once() {} setMenuBarVisibility() {} close() {}
      get webContents() {
        return { print: (_o, cb) => { janelas.impressoes += 1; cb(); }, printToPDF: async () => Buffer.from('%PDF-fake') };
      }
      static getAllWindows() { return [1]; }
    },
    ipcMain: { handle: (canal, fn) => { handlers[canal] = fn; } },
    dialog: {
      showOpenDialog: async () => dialogo.open, showSaveDialog: async () => dialogo.save,
      showMessageBox: async () => ({}), showErrorBox() {}
    },
    shell: { showItemInFolder() {} },
    contextBridge: { exposeInMainWorld: (nome, obj) => { exposto[nome] = obj; } },
    ipcRenderer: {
      invoke: async (canal, arg) => {
        if (!handlers[canal]) throw new Error(`Sem handler para o canal "${canal}"`);
        return clonar(await handlers[canal]({}, clonar(arg)));
      }
    }
  };

  const carregarOriginal = Module._load;
  Module._load = function (pedido, ...resto) {
    return pedido === 'electron' ? fakeElectron : carregarOriginal.call(this, pedido, ...resto);
  };
  require(path.join(__dirname, '..', '..', 'main.js'));
  require(path.join(__dirname, '..', '..', 'preload.js'));
  await tick(); await tick(); // whenReady().then(...) -> initDatabase

  const database = require('../../src/db/database');
  const invoke = (canal, arg) => fakeElectron.ipcRenderer.invoke(canal, arg);

  return {
    amb, api: exposto.api, handlers, dialogo, janelas, invoke, database, SENHA: SENHA_PADRAO,
    // Simula fechar o programa e abrir de novo (a sessao e perdida; os dados ficam no arquivo).
    async reiniciar() {
      await invoke('auth:logout');
      database.closeDatabase();
      database.reabrirDatabase();
    },
    encerrar() { try { database.closeDatabase(); } catch (_) {} amb.limpar(); }
  };
}

module.exports = { iniciarApp, SENHA_PADRAO };
