// INTEGRACAO: bancos em cada versao HISTORICA do esquema sao atualizados ate a
// versao atual com os dados preservados; e os casos em que o programa deve se
// recusar a mexer (banco de versao mais nova, arquivo corrompido).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const { criarAmbiente } = require('../helpers/ambiente');
const database = require('../../src/db/database');
const { rodarMigracoes, MIGRACOES } = require('../../src/db/migrations');

const ULTIMA = Math.max(...MIGRACOES.map((m) => m.version));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const linhas = (db, sql) => JSON.stringify(db.prepare(sql).all().map((r) => ({ ...r })));

// Cria o banco do usuario exatamente como a versao `n` do programa o deixaria, com dados.
function bancoNaVersao(amb, n) {
  fs.mkdirSync(amb.userData, { recursive: true });
  const arquivo = path.join(amb.userData, 'tech-store-manager.db');
  const db = new Database(arquivo);
  db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
  rodarMigracoes(db, { dbFilePath: arquivo, pastaBackups: path.join(amb.raiz, 'x'), migracoes: MIGRACOES.filter((m) => m.version <= n) });

  db.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Dono', 'dono', 'hash-dono', 'administrador')").run();
  db.prepare("INSERT INTO usuarios (nome, usuario, senha_hash, papel) VALUES ('Tec', 'tec', 'hash-tec', 'tecnico')").run();
  for (let i = 1; i <= 6; i++) {
    db.prepare('INSERT INTO clientes (nome, telefone) VALUES (?, ?)').run(`Cliente ${i}`, `8590000000${i}`);
    db.prepare('INSERT INTO aparelhos (cliente_id, modelo, imei) VALUES (?, ?, ?)').run(i, `Modelo ${i}`, `35${i}`);
    db.prepare(`INSERT INTO ordens_servico (numero_os, cliente_id, aparelho_id, data, hora, tipo_servico, valor, criado_por)
                VALUES (?, ?, ?, '2026-05-1' || ?, '09:30', 'Servico', ?, ?)`).run(`OS-2026-00000${i}`, i, i, i, 50.5 * i, (i % 2) + 1);
  }
  db.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('nome_loja', 'Minha Loja Real')").run();
  if (n >= 2) {
    db.prepare("UPDATE clientes SET cpf = '52998224725' WHERE id = 1").run();
    db.prepare("INSERT INTO auditoria (usuario_id, usuario_nome, acao, entidade) VALUES (1, 'Dono', 'usuario.criar', 'usuarios')").run();
  }
  if (n >= 3) {
    db.prepare("UPDATE usuarios SET codigo_recuperacao_hash = 'hash-do-codigo', deve_trocar_senha = 1 WHERE id = 2").run();
  }
  db.pragma('wal_checkpoint(TRUNCATE)');
  const instantaneo = {
    usuarios: linhas(db, 'SELECT id, nome, usuario, senha_hash, papel, ativo FROM usuarios ORDER BY id'),
    clientes: linhas(db, 'SELECT id, nome, telefone FROM clientes ORDER BY id'),
    aparelhos: linhas(db, 'SELECT * FROM aparelhos ORDER BY id'),
    ordens: linhas(db, 'SELECT id, numero_os, cliente_id, aparelho_id, data, hora, valor, criado_por FROM ordens_servico ORDER BY id'),
    nomeLoja: db.prepare("SELECT valor FROM config WHERE chave = 'nome_loja'").get().valor
  };
  db.close();
  return { arquivo, instantaneo };
}

for (let versao = 1; versao < ULTIMA; versao++) {
  test(`banco da versao ${versao} do esquema: atualiza ate a v${ULTIMA} preservando TODOS os dados`, () => {
    const amb = criarAmbiente();
    const { arquivo, instantaneo } = bancoNaVersao(amb, versao);
    database.initDatabase(amb.userData, { appDataPath: amb.appData });
    const db = database.getDb();
    const info = database.getInfoInicializacao().migracoes;

    assert.equal(info.de, versao);
    assert.deepEqual(info.aplicadas.map((a) => a.version), MIGRACOES.map((m) => m.version).filter((v) => v > versao));
    assert.ok(info.backup && fs.existsSync(info.backup), 'copia de seguranca antes de migrar');
    assert.match(path.basename(info.backup), new RegExp(`^pre-migracao-v${versao}-para-v${ULTIMA}`));
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v, ULTIMA);

    // dados identicos aos de antes
    assert.equal(linhas(db, 'SELECT id, nome, usuario, senha_hash, papel, ativo FROM usuarios ORDER BY id'), instantaneo.usuarios);
    assert.equal(linhas(db, 'SELECT id, nome, telefone FROM clientes ORDER BY id'), instantaneo.clientes);
    assert.equal(linhas(db, 'SELECT * FROM aparelhos ORDER BY id'), instantaneo.aparelhos);
    assert.equal(linhas(db, 'SELECT id, numero_os, cliente_id, aparelho_id, data, hora, valor, criado_por FROM ordens_servico ORDER BY id'), instantaneo.ordens);
    assert.equal(db.prepare("SELECT valor FROM config WHERE chave = 'nome_loja'").get().valor, instantaneo.nomeLoja);

    // dados que so existem em versoes mais novas continuam la
    if (versao >= 2) {
      assert.equal(db.prepare('SELECT cpf FROM clientes WHERE id = 1').get().cpf, '52998224725');
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE acao = 'usuario.criar'").get().n, 1);
    }
    if (versao >= 3) {
      const u = db.prepare('SELECT codigo_recuperacao_hash AS c, deve_trocar_senha AS d FROM usuarios WHERE id = 2').get();
      assert.deepEqual([u.c, u.d], ['hash-do-codigo', 1]);
    }

    // colunas/tabelas novas existem com valores padrao seguros
    const u1 = db.prepare('SELECT falhas_login, bloqueado_ate, deve_trocar_senha FROM usuarios WHERE id = 1').get();
    assert.deepEqual([u1.falhas_login, u1.bloqueado_ate], [0, null]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM categorias').get().n, 12);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM produtos').get().n, 0);
    assert.equal(db.pragma('integrity_check')[0].integrity_check, 'ok');
    assert.equal(db.pragma('foreign_key_check').length, 0);

    // a copia previa tem o esquema antigo e os dados antigos
    const copia = new Database(info.backup);
    assert.equal(copia.prepare('SELECT COUNT(*) AS n FROM ordens_servico').get().n, 6);
    assert.equal(copia.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'produtos'").get().n, 0, 'a copia previa e do esquema antigo');
    copia.close();
    assert.ok(fs.existsSync(arquivo));
    database.closeDatabase(); amb.limpar();
  });
}

test('banco criado por uma versao MAIS NOVA do programa: recusa abrir e nao altera nada', () => {
  const amb = criarAmbiente();
  const { arquivo } = bancoNaVersao(amb, ULTIMA);
  const d = new Database(arquivo);
  d.prepare("INSERT INTO schema_version (version, nome) VALUES (999, 'do-futuro')").run();
  d.pragma('wal_checkpoint(TRUNCATE)'); d.close();
  const antes = sha(arquivo);

  assert.throws(() => database.initDatabase(amb.userData, { appDataPath: amb.appData }), /versao mais nova|versão mais nova|mais nova/);
  assert.throws(() => database.getDb(), /nao foi inicializado/, 'o banco nao ficou aberto');
  assert.equal(sha(arquivo), antes, 'nenhum byte foi alterado');
  assert.equal(fs.existsSync(path.join(amb.userData, 'backups-automaticos')), false, 'nem backup foi criado');
  amb.limpar();
});

test('arquivo do banco corrompido: o programa nao abre, avisa e nao mexe no arquivo', () => {
  const amb = criarAmbiente();
  fs.mkdirSync(amb.userData, { recursive: true });
  const arquivo = path.join(amb.userData, 'tech-store-manager.db');
  fs.writeFileSync(arquivo, Buffer.from('isto nao e um banco de dados sqlite '.repeat(400)));
  const antes = sha(arquivo);
  assert.throws(() => database.initDatabase(amb.userData, { appDataPath: amb.appData }));
  assert.equal(sha(arquivo), antes);
  amb.limpar();
});

test('uma migracao futura que falha no meio: o banco com dados fica exatamente como estava', () => {
  const amb = criarAmbiente();
  const { arquivo } = bancoNaVersao(amb, ULTIMA);
  const db = new Database(arquivo);
  db.pragma('foreign_keys = ON');
  const antes = linhas(db, 'SELECT * FROM clientes ORDER BY id') + linhas(db, 'SELECT * FROM ordens_servico ORDER BY id');
  const futura = {
    version: ULTIMA + 1, nome: 'quebra_no_meio',
    up(d) {
      d.exec('ALTER TABLE clientes ADD COLUMN apelido TEXT');
      d.exec("UPDATE clientes SET nome = 'APAGADO'");
      d.exec('DROP TABLE ordens_servico');
      throw new Error('falha no meio da migracao');
    }
  };
  assert.throws(() => rodarMigracoes(db, { dbFilePath: arquivo, pastaBackups: path.join(amb.raiz, 'bk'), migracoes: [...MIGRACOES, futura] }), /falha no meio/);
  assert.equal(linhas(db, 'SELECT * FROM clientes ORDER BY id') + linhas(db, 'SELECT * FROM ordens_servico ORDER BY id'), antes, 'nada foi alterado, nem a coluna nem os nomes nem a tabela');
  assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v, ULTIMA);
  assert.ok(fs.readdirSync(path.join(amb.raiz, 'bk')).length === 1, 'e a copia previa existe');
  db.close(); amb.limpar();
});
