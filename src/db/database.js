// src/db/database.js
// Abre o SQLite, importa o banco da versao anterior (se existir), roda as
// migracoes versionadas e expoe a conexao para o restante do app.
//
// O arquivo fica em app.getPath('userData')/tech-store-manager.db (pasta de
// dados do usuario do Windows: persiste entre atualizacoes e reinstalacoes).

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { rodarMigracoes } = require('./migrations');
const { criarLogger, migrarBancoLegado } = require('./legado');
const auditoria = require('./auditoria');

const NOME_BANCO = 'tech-store-manager.db';

let db = null;
let dbFilePath = null;
let opcoesAtuais = null;
let infoInicializacao = {};

const DEFAULTS_CONFIG = {
  nome_loja: 'Minha Loja',
  cnpj: '',
  telefone_loja: '',
  endereco_loja: '',
  email_loja: '',
  logo: '',
  ultimo_backup: '',
  permitir_estoque_negativo: '0'
};

function initDatabase(userDataPath, { appDataPath } = {}) {
  opcoesAtuais = { userDataPath, appDataPath };
  const raizDados = appDataPath || path.dirname(userDataPath);
  const log = criarLogger(userDataPath);

  fs.mkdirSync(userDataPath, { recursive: true });
  const destino = path.join(userDataPath, NOME_BANCO);
  dbFilePath = destino;
  infoInicializacao = { migradoDe: null, aviso: null, usandoBancoLegado: false, migracoes: null };

  // 1) Primeira execucao desta versao: importar o banco antigo, se houver.
  if (!fs.existsSync(destino)) {
    const r = migrarBancoLegado({ appDataPath: raizDados, userDataPath, destino, log });
    if (r.encontrado && r.ok) {
      infoInicializacao.migradoDe = r.origem;
    } else if (r.encontrado && r.motivo === 'integridade') {
      // Nao mexer: dados possivelmente corrompidos. O original segue intacto.
      throw new Error(
        `Foi encontrado um banco de dados antigo em "${r.origem}", mas ele nao passou na verificacao de integridade ` +
        `(${r.erro}). Nada foi alterado. Restaure um backup ou entre em contato com o suporte.`
      );
    } else if (r.encontrado) {
      // Nao foi possivel copiar (permissao/disco): usa o antigo no proprio lugar.
      dbFilePath = r.origem;
      infoInicializacao.usandoBancoLegado = true;
      infoInicializacao.aviso =
        `Nao foi possivel copiar o banco antigo (${r.erro}). O sistema esta usando o arquivo original em "${r.origem}".`;
    }
  }

  // 2) Abrir e migrar.
  db = new Database(dbFilePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  try {
    const resultado = rodarMigracoes(db, {
      dbFilePath,
      pastaBackups: path.join(userDataPath, 'backups-automaticos')
    });
    infoInicializacao.migracoes = resultado;
    seedConfigDefaults(db);

    if (resultado.aplicadas.length > 0 && !resultado.bancoNovo) {
      log(`Migracoes aplicadas: v${resultado.de} -> v${resultado.para}. Backup previo: ${resultado.backup}`);
      auditoria.registrar(db, {
        usuario: null,
        acao: 'sistema.migracao',
        entidade: 'schema',
        detalhes: { de: resultado.de, para: resultado.para, backup: resultado.backup }
      });
    }
    if (infoInicializacao.migradoDe) {
      db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('importado_de_versao_anterior', ?)")
        .run(infoInicializacao.migradoDe);
      auditoria.registrar(db, {
        usuario: null,
        acao: 'sistema.importacao_banco_anterior',
        entidade: 'banco',
        detalhes: { origem: infoInicializacao.migradoDe }
      });
    }
  } catch (e) {
    try { db.close(); } catch (_) {}
    db = null;
    log(`ERRO ao preparar o banco: ${e.message}`);
    throw e;
  }

  return db;
}

function seedConfigDefaults(conn) {
  const insert = conn.prepare('INSERT OR IGNORE INTO config (chave, valor) VALUES (?, ?)');
  const tx = conn.transaction(() => {
    for (const [chave, valor] of Object.entries(DEFAULTS_CONFIG)) insert.run(chave, valor);
  });
  tx();
}

function reabrirDatabase() {
  if (!opcoesAtuais) throw new Error('Banco ainda nao foi inicializado.');
  return initDatabase(opcoesAtuais.userDataPath, { appDataPath: opcoesAtuais.appDataPath });
}

function getDb() {
  if (!db) throw new Error('Banco de dados ainda nao foi inicializado.');
  return db;
}

function getDbFilePath() { return dbFilePath; }
function getUserDataPath() { return opcoesAtuais ? opcoesAtuais.userDataPath : null; }
function getInfoInicializacao() { return infoInicializacao; }

function closeDatabase() {
  if (db) {
    try { db.close(); } finally { db = null; }
  }
}

module.exports = {
  initDatabase, reabrirDatabase, getDb, getDbFilePath, getUserDataPath,
  getInfoInicializacao, closeDatabase, NOME_BANCO, DEFAULTS_CONFIG
};
