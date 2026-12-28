// tests/helpers/dom-falso.js
// Executa a interface REAL (renderer/*.js) num DOM minimo simulado, ligada a
// uma ponte `window.api` qualquer (nos testes de integracao, a ponte real).
// O DOM simulado nao desenha nada: serve para disparar eventos e ler o HTML
// que a interface montaria.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..', '..');
const esperar = (ms = 20) => new Promise((r) => setTimeout(r, ms));

class El {
  constructor(id, aoDefinirHtml) {
    this.aoDefinirHtml = aoDefinirHtml;
    this.id = id; this.listeners = {}; this._html = ''; this.dataset = {}; this.style = {};
    this.value = ''; this.checked = false; this.textContent = ''; this.disabled = false;
    this.elements = new Proxy({}, { get: (o, k) => (typeof k === 'string' ? (o[k] = o[k] || { value: '' }) : undefined) });
    const set = new Set();
    this.classList = {
      add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c),
      toggle: (c, f) => (f === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : f ? set.add(c) : set.delete(c))
    };
    this.files = [];
  }
  set innerHTML(v) { this._html = v; if (this.aoDefinirHtml) this.aoDefinirHtml(String(v)); } get innerHTML() { return this._html; }
  addEventListener(tipo, fn) { (this.listeners[tipo] = this.listeners[tipo] || []).push(fn); }
  // dispara o ultimo handler registrado (a tela pode registrar de novo ao redesenhar)
  async disparar(tipo, evento = {}) {
    const lista = this.listeners[tipo];
    if (!lista || !lista.length) throw new Error(`#${this.id} nao tem evento "${tipo}"`);
    await lista[lista.length - 1]({ preventDefault() {}, target: this, key: undefined, ...evento });
    await esperar();
  }
  querySelector() { return new El('q'); } querySelectorAll() { return []; } closest() { return null; }
  removeAttribute() {} setAttribute() {} appendChild() {} focus() {}
}

// Abre a interface. `api` = a ponte (window.api).
function abrirInterface(api) {
  const form = {};
  // Como o navegador: ao montar HTML, os atributos checked/disabled/value dos campos viram propriedades.
  const desescapar = (t) => t.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const aplicarAtributos = (html) => {
    for (const m of html.matchAll(/<(input|button|textarea)\b[^>]*?\bid="([^"]+)"[^>]*>/g)) {
      const [tag, , id] = m;
      const el = els[id];
      el.checked = /\schecked(\s|=|>|\/)/.test(tag);
      el.disabled = /\sdisabled(\s|=|>|\/)/.test(tag);
      const v = /\svalue="([^"]*)"/.exec(tag);
      if (v) el.value = desescapar(v[1]);
    }
  };
  const els = new Proxy({}, { get: (o, k) => (typeof k === 'string' ? (o[k] = o[k] || new El(k, aplicarAtributos)) : undefined) });
  const alertas = [];
  const hashListeners = [];
  // Como no navegador: trocar o hash dispara "hashchange" (de forma assincrona).
  let hashAtual = '';
  const location = {
    get hash() { return hashAtual; },
    set hash(v) {
      const novo = !v ? '' : (String(v).startsWith('#') ? String(v) : '#' + v);
      if (novo !== hashAtual) { hashAtual = novo; setTimeout(() => hashListeners.forEach((f) => f()), 0); }
    },
    reload() { win._recarregou = true; }
  };
  const win = {
    api, location,
    addEventListener: (tipo, fn) => { if (tipo === 'hashchange') hashListeners.push(fn); }
  };
  const doc = { getElementById: (id) => els[id], createElement: () => new El('c'), querySelectorAll: () => [], title: '' };
  const ctx = {
    window: win, document: doc, console, setTimeout, clearTimeout, Promise, Image: class {}, FileReader: class {},
    FormData: class { entries() { return Object.entries(form)[Symbol.iterator](); } },
    confirm: () => true, alert: (m) => alertas.push(String(m)),
    navigator: { clipboard: { writeText: async () => {} } }
  };
  win.document = doc;
  vm.createContext(ctx);
  for (const parte of [['src', 'utils', 'dinheiro.js'], ['renderer', 'nucleo.js'], ['renderer', 'receipt.js'],
    ['renderer', 'modulos', 'produtos.js'], ['renderer', 'modulos', 'estoque.js'], ['renderer', 'app.js']]) {
    vm.runInContext(fs.readFileSync(path.join(RAIZ, ...parte), 'utf8'), ctx);
  }
  const pagina = {
    els, form, alertas, win,
    get conteudo() { return els['conteudo'].innerHTML; },
    get login() { return els['tela-login'].innerHTML; },
    preencher(obj) { Object.assign(form, obj); },
    limparForm() { for (const k of Object.keys(form)) delete form[k]; },
    async ir(rota) { win.location.hash = '#/' + rota; await esperar(60); },
    esperar
  };
  return pagina;
}

module.exports = { abrirInterface, El, esperar };
