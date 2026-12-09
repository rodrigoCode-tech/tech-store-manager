// src/db/backup.js
// Backup e restauracao do banco (um unico arquivo .db contem TODO o sistema:
// clientes, OS, usuarios, configuracoes, auditoria e, nas proximas fases,
// produtos, estoque, vendas e caixa).

const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { getDb, getDbFilePath, getUserDataPath, closeDatabase, reabrirDatabase } = require('./database');
const { ultimaVersaoConhecida, carimbo } = require('./migrations');

function fazerBackup(destinoPasta) {
  const db = getDb();
  db.pragma('wal_checkpoint(TRUNCATE)');

  const origem = getDbFilePath();
  const nomeArquivo = `tech-store-manager-backup-${carimbo()}.db`;
  const destino = path.join(destinoPasta, nomeArquivo);
  fs.copyFileSync(origem, destino);

  db.prepare("INSERT INTO config (chave, valor) VALUES ('ultimo_backup', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
    .run(new Date().toISOString());

  return destino;
}

// Confere se o arquivo escolhido e mesmo um banco do sistema, integro e de
// uma versao que este programa entende. NAO altera o arquivo original.
function validarArquivoBackup(arquivo) {
  const tmp = path.join(os.tmpdir(), `tsm-validacao-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  try {
    fs.copyFileSync(arquivo, tmp);
    const db = new Database(tmp);
    try {
      const r = db.pragma('integrity_check');
      if (!(r.length === 1 && Object.values(r[0])[0] === 'ok')) {
        return { ok: false, erro: 'O arquivo esta corrompido (falhou na verificacao de integridade).' };
      }
      const tem = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
      if (!tem('usuarios') || !tem('clientes') || !tem('ordens_servico')) {
        return { ok: false, erro: 'Este arquivo nao parece ser um backup do Tech Store Manager.' };
      }
      if (tem('schema_version')) {
        const v = db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v || 0;
        if (v > ultimaVersaoConhecida()) {
          return { ok: false, erro: 'Este backup foi feito por uma versao mais nova do sistema. Atualize o programa antes de restaurar.' };
        }
      }
      return { ok: true };
    } finally {
      db.close();
    }
  } catch (e) {
    return { ok: false, erro: 'Nao foi possivel ler o arquivo: ' + e.message };
  } finally {
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmp + s); } catch (_) {} }
  }
}

// Restaura a partir de um .db escolhido. Valida ANTES de tocar em qualquer
// coisa; guarda uma copia do banco atual; se algo falhar depois, volta ao
// estado anterior automaticamente.
function restaurarBackup(arquivoBackup) {
  const validacao = validarArquivoBackup(arquivoBackup);
  if (!validacao.ok) return validacao;

  const destino = getDbFilePath();
  const userData = getUserDataPath();

  closeDatabase(); // fecha a conexao (e consolida o WAL no arquivo)

  const pasta = path.join(userData, 'backups-automaticos');
  fs.mkdirSync(pasta, { recursive: true });
  const salvaguarda = path.join(pasta, `pre-restauracao-${carimbo()}.db`);
  fs.copyFileSync(destino, salvaguarda);

  const limparWal = () => {
    for (const s of ['-wal', '-shm']) { try { fs.unlinkSync(destino + s); } catch (_) {} }
  };

  try {
    limparWal();
    fs.copyFileSync(arquivoBackup, destino);
    reabrirDatabase(); // roda migracoes se o backup for de uma versao anterior
    return { ok: true, salvaguarda };
  } catch (e) {
    // Reverte: devolve o banco que estava em uso antes.
    try { closeDatabase(); } catch (_) {}
    limparWal();
    fs.copyFileSync(salvaguarda, destino);
    reabrirDatabase();
    return { ok: false, erro: 'Falha ao restaurar (o banco anterior foi mantido): ' + e.message };
  }
}

function obterUltimoBackup() {
  const row = getDb().prepare('SELECT valor FROM config WHERE chave = ?').get('ultimo_backup');
  return row && row.valor ? row.valor : null;
}

module.exports = { fazerBackup, restaurarBackup, validarArquivoBackup, obterUltimoBackup };
