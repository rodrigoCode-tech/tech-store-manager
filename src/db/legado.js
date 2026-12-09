// src/db/legado.js
// Importacao do banco da versao anterior do sistema.
//
// Este e o UNICO lugar do codigo que conhece os nomes antigos (arquivo e
// pastas de dados). Eles existem aqui porque, ao trocar o nome do programa, o
// Electron passa a usar uma pasta de dados NOVA e vazia; sem esta rotina o
// sistema pareceria ter perdido todos os dados.
//
// Regras: o banco antigo e apenas COPIADO (nunca movido, alterado ou
// apagado); a copia e validada com integrity_check antes de ser usada.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const NOME_ARQUIVO_LEGADO = 'diego-cell.db';
const PASTAS_LEGADAS = ['diego-cell-os', 'Diego Cell - Assistencia Tecnica', 'Diego Cell'];

function criarLogger(pasta) {
  const arquivo = path.join(pasta, 'migracao.log');
  return (mensagem) => {
    try {
      fs.mkdirSync(pasta, { recursive: true });
      fs.appendFileSync(arquivo, `${new Date().toISOString()} ${mensagem}\n`);
    } catch (_) { /* log nunca pode derrubar o sistema */ }
  };
}

function mtimeBanco(arquivo) {
  let t = fs.statSync(arquivo).mtimeMs;
  try { t = Math.max(t, fs.statSync(arquivo + '-wal').mtimeMs); } catch (_) {}
  return t;
}

function localizarBancosLegados({ appDataPath, userDataPath }) {
  const candidatos = new Set();
  for (const pasta of PASTAS_LEGADAS) candidatos.add(path.join(appDataPath, pasta, NOME_ARQUIVO_LEGADO));
  if (userDataPath) candidatos.add(path.join(userDataPath, NOME_ARQUIVO_LEGADO));
  // Varredura: o nome da pasta muda entre modo dev e app instalado.
  try {
    for (const e of fs.readdirSync(appDataPath, { withFileTypes: true })) {
      if (e.isDirectory()) candidatos.add(path.join(appDataPath, e.name, NOME_ARQUIVO_LEGADO));
    }
  } catch (_) {}

  const achados = [];
  for (const arquivo of candidatos) {
    try {
      if (fs.statSync(arquivo).isFile()) achados.push({ arquivo, mtime: mtimeBanco(arquivo) });
    } catch (_) {}
  }
  return achados.sort((a, b) => b.mtime - a.mtime); // mais recente primeiro
}

function remover(p) { try { fs.unlinkSync(p); } catch (_) {} }

// Copia origem -> destino (com o -wal, se existir), valida e so entao
// publica o arquivo no nome final. Retorna { ok, motivo, erro }.
function copiarEValidarBanco(origem, destino) {
  const tmp = destino + '.migrando';
  for (const s of ['', '-wal', '-shm']) remover(tmp + s);

  try {
    fs.copyFileSync(origem, tmp);
    if (fs.existsSync(origem + '-wal')) fs.copyFileSync(origem + '-wal', tmp + '-wal');
  } catch (e) {
    for (const s of ['', '-wal', '-shm']) remover(tmp + s);
    return { ok: false, motivo: 'copia', erro: e.message };
  }

  try {
    const db = new Database(tmp);
    let integro = false;
    let temTabelas = false;
    try {
      try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
      const r = db.pragma('integrity_check');
      integro = r.length === 1 && Object.values(r[0])[0] === 'ok';
      temTabelas = !!db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ordens_servico'")
        .get();
    } finally {
      db.close();
    }
    if (!integro || !temTabelas) {
      for (const s of ['', '-wal', '-shm']) remover(tmp + s);
      return { ok: false, motivo: 'integridade', erro: 'O banco antigo nao passou na verificacao de integridade.' };
    }
  } catch (e) {
    for (const s of ['', '-wal', '-shm']) remover(tmp + s);
    return { ok: false, motivo: 'integridade', erro: e.message };
  }

  for (const s of ['-wal', '-shm']) remover(tmp + s);
  fs.renameSync(tmp, destino);
  return { ok: true };
}

// Procura um banco antigo e, se achar, importa para "destino".
// Retorna { encontrado, ok, origem, motivo, erro, outros }.
function migrarBancoLegado({ appDataPath, userDataPath, destino, log = () => {} }) {
  const achados = localizarBancosLegados({ appDataPath, userDataPath });
  if (achados.length === 0) return { encontrado: false };

  const escolhido = achados[0];
  log(`Banco antigo encontrado: ${escolhido.arquivo}`);
  if (achados.length > 1) {
    log(`Outros bancos antigos encontrados (ignorados): ${achados.slice(1).map((a) => a.arquivo).join(' | ')}`);
  }

  const r = copiarEValidarBanco(escolhido.arquivo, destino);
  if (r.ok) {
    log(`Importacao concluida e validada: ${escolhido.arquivo} -> ${destino} (original mantido intacto)`);
  } else {
    log(`FALHA na importacao (${r.motivo}): ${r.erro}`);
  }
  return {
    encontrado: true,
    ok: r.ok,
    origem: escolhido.arquivo,
    motivo: r.motivo,
    erro: r.erro,
    outros: achados.slice(1).map((a) => a.arquivo)
  };
}

module.exports = { criarLogger, localizarBancosLegados, copiarEValidarBanco, migrarBancoLegado, NOME_ARQUIVO_LEGADO };
