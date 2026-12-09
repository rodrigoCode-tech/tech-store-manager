// Recuperacao de acesso: codigo de recuperacao, redefinicao por administrador,
// troca de senha, bloqueio por tentativas, politica de senha e script de suporte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { criarAmbiente } = require('./helpers/ambiente');
const database = require('../src/db/database');
const auth = require('../src/db/auth');
const auditoria = require('../src/db/auditoria');
const seg = require('../src/utils/seguranca');
const { redefinirSenhaPorSuporte } = require('../src/db/suporte');

const SENHA = 'Forte#2026x';
const NOVA = 'Outra#Senha77';

function iniciar() {
  const amb = criarAmbiente();
  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  const admin = auth.criarUsuario({ nome: 'Dono', usuario: 'dono', senha: SENHA, papel: 'administrador' }).usuario;
  const tec = auth.criarUsuario({ nome: 'Tecnico', usuario: 'tecnico1', senha: SENHA, papel: 'tecnico' }).usuario;
  return { amb, admin, tec };
}
const linha = (id) => database.getDb().prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
const todoOLog = () => JSON.stringify(auditoria.listar(database.getDb(), { limite: 500 }));
const expirar = (id, coluna) => database.getDb().prepare(`UPDATE usuarios SET ${coluna} = ? WHERE id = ?`).run(Date.now() - 1000, id);

test('segredos: codigo tem formato/entropia esperados, e unico, e aceita digitacao tolerante', () => {
  const vistos = new Set();
  for (let i = 0; i < 2000; i++) {
    const c = seg.gerarCodigoRecuperacao();
    assert.match(c, /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    vistos.add(c);
  }
  assert.equal(vistos.size, 2000);
  const c = 'AB12C-DEFGH-JKMNP-QRSTV';
  assert.equal(seg.normalizarCodigo(c.toLowerCase().replace(/-/g, ' ')), seg.normalizarCodigo(c));
  assert.equal(seg.normalizarCodigo('o1l-I'), '0111'); // confusoes O/0 e I/L/1
  assert.match(seg.gerarSenhaTemporaria(), /^[0-9A-HJKMNP-TV-Z]{12}$/);
});

test('politica de senha', () => {
  assert.ok(seg.validarSenha('curta'));
  assert.ok(seg.validarSenha('aaaaaaaaaa'));
  assert.ok(seg.validarSenha('12345678'));
  assert.ok(seg.validarSenha('minhasenhajoao1', { login: 'joao' }));
  assert.ok(seg.validarSenha('x'.repeat(80)));
  assert.equal(seg.validarSenha('Forte#2026x', { login: 'joao' }), null);
});

test('login: erro generico (nao revela se o usuario existe) e bloqueio apos 5 tentativas', () => {
  const { amb, admin } = iniciar();
  const inexistente = auth.login('fantasma', 'qualquer');
  const errada = auth.login('dono', 'senha-errada');
  assert.equal(inexistente.erro, errada.erro);
  assert.equal(inexistente.ok, false);

  for (let i = 0; i < auth.MAX_FALHAS_LOGIN - 2; i++) assert.equal(auth.login('dono', 'x' + i).bloqueado, undefined);
  const quinta = auth.login('dono', 'x-final');
  assert.equal(quinta.bloqueado, true);
  assert.match(quinta.erro, /minuto/);

  // bloqueado: ate a senha CERTA e recusada
  const certaBloqueada = auth.login('dono', SENHA);
  assert.equal(certaBloqueada.ok, false);
  assert.equal(certaBloqueada.bloqueado, true);

  // passado o tempo, volta a funcionar e zera os contadores
  expirar(admin.id, 'bloqueado_ate');
  const ok = auth.login('dono', SENHA);
  assert.equal(ok.ok, true);
  assert.equal(linha(admin.id).falhas_login, 0);
  assert.equal(linha(admin.id).bloqueado_ate, null);
  assert.ok(auditoria.listar(database.getDb(), { entidade: 'usuarios' }).some((e) => e.acao === 'usuario.bloqueio_login'));
  database.closeDatabase(); amb.limpar();
});

test('trocar a propria senha: exige a atual, aplica a politica e invalida a antiga', () => {
  const { amb, admin } = iniciar();
  assert.equal(auth.trocarSenha(admin.id, 'errada', NOVA).ok, false);
  assert.equal(auth.trocarSenha(admin.id, SENHA, '123').ok, false);
  assert.equal(auth.trocarSenha(admin.id, SENHA, SENHA).ok, false);
  assert.equal(auth.trocarSenha(admin.id, SENHA, 'dono12345').ok, false); // contem o login

  assert.equal(auth.trocarSenha(admin.id, SENHA, NOVA).ok, true);
  assert.equal(auth.login('dono', SENHA).ok, false);
  assert.equal(auth.login('dono', NOVA).ok, true);

  const log = todoOLog();
  assert.ok(log.includes('usuario.trocar_senha'));
  assert.ok(!log.includes(NOVA) && !log.includes(SENHA), 'senhas nunca vao para o log');
  database.closeDatabase(); amb.limpar();
});

test('administrador redefine a senha de outro: senha temporaria + troca obrigatoria no 1o acesso', () => {
  const { amb, admin, tec } = iniciar();
  assert.equal(auth.redefinirSenhaDeOutro(admin.id, admin).ok, false);   // nao a si mesmo
  assert.equal(auth.redefinirSenhaDeOutro(9999, admin).ok, false);       // inexistente

  const r = auth.redefinirSenhaDeOutro(tec.id, admin);
  assert.equal(r.ok, true);
  assert.match(r.senhaTemporaria, /^[0-9A-HJKMNP-TV-Z]{12}$/);
  assert.equal(auth.login('tecnico1', SENHA).ok, false, 'senha antiga deixa de valer');

  const entrada = auth.login('tecnico1', r.senhaTemporaria);
  assert.equal(entrada.ok, true);
  assert.equal(entrada.deveTrocarSenha, true);

  assert.equal(auth.trocarSenhaObrigatoria(tec.id, r.senhaTemporaria).ok, false); // igual a temporaria
  assert.equal(auth.trocarSenhaObrigatoria(tec.id, '123').ok, false);
  assert.equal(auth.trocarSenhaObrigatoria(tec.id, NOVA).ok, true);
  assert.equal(auth.login('tecnico1', NOVA).deveTrocarSenha, false);
  assert.equal(auth.login('tecnico1', r.senhaTemporaria).ok, false);
  assert.equal(auth.trocarSenhaObrigatoria(tec.id, 'Mais#Uma#Senha1').ok, false, 'sem troca pendente nao ha o que trocar');

  assert.ok(!todoOLog().includes(r.senhaTemporaria), 'senha temporaria nunca vai para o log');
  assert.ok(auditoria.listar(database.getDb(), { entidade: 'usuarios' }).some((e) => e.acao === 'usuario.redefinir_senha'));
  database.closeDatabase(); amb.limpar();
});

test('usuario criado com senha inicial do administrador precisa trocar no primeiro acesso', () => {
  const { amb, admin } = iniciar();
  const r = auth.criarUsuario({ nome: 'Novo', usuario: 'novo', senha: 'Inicial#2026', papel: 'atendente' }, admin, { forcarTroca: true });
  assert.equal(r.ok, true);
  assert.equal(auth.login('novo', 'Inicial#2026').deveTrocarSenha, true);
  database.closeDatabase(); amb.limpar();
});

test('codigo de recuperacao: guardado so como hash, usa em minusculas, uso unico e gira a cada uso', () => {
  const { amb, admin } = iniciar();
  const codigo = auth.gerarCodigoRecuperacaoInicial(admin.id);
  assert.match(codigo, /^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);

  const hash = linha(admin.id).codigo_recuperacao_hash;
  assert.ok(hash && !hash.includes(codigo.replace(/-/g, '')));
  assert.ok(!todoOLog().includes(codigo));

  // codigo errado: mensagem generica
  const errado = auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo: 'AAAAA-AAAAA-AAAAA-AAAAA', novaSenha: NOVA });
  assert.equal(errado.ok, false);
  // mesmo erro para usuario inexistente
  const fantasma = auth.recuperarSenhaComCodigo({ usuario: 'fantasma', codigo, novaSenha: NOVA });
  assert.equal(fantasma.erro, errado.erro);

  // nova senha invalida NAO gasta o codigo
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo, novaSenha: '123' }).ok, false);

  // digitado em minusculas, com espacos
  const r = auth.recuperarSenhaComCodigo({ usuario: 'DONO', codigo: codigo.toLowerCase().replace(/-/g, ' '), novaSenha: NOVA });
  assert.equal(r.ok, true);
  assert.equal(auth.login('dono', SENHA).ok, false);
  assert.equal(auth.login('dono', NOVA).ok, true);

  // o codigo usado morreu; o novo funciona
  assert.notEqual(r.novoCodigo, codigo);
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo, novaSenha: 'Mais#Uma#Senha1' }).ok, false);
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo: r.novoCodigo, novaSenha: 'Mais#Uma#Senha1' }).ok, true);

  assert.ok(auditoria.listar(database.getDb(), { entidade: 'usuarios' }).some((e) => e.acao === 'usuario.recuperar_senha'));
  database.closeDatabase(); amb.limpar();
});

test('recuperacao: bloqueio apos 5 codigos errados (mesmo com o codigo certo depois)', () => {
  const { amb, admin } = iniciar();
  const codigo = auth.gerarCodigoRecuperacaoInicial(admin.id);
  let ultimo;
  for (let i = 0; i < auth.MAX_FALHAS_RECUPERACAO; i++) {
    ultimo = auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo: 'ZZZZZ-ZZZZZ-ZZZZZ-ZZZZ' + i, novaSenha: NOVA });
  }
  assert.equal(ultimo.bloqueado, true);
  const certo = auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo, novaSenha: NOVA });
  assert.equal(certo.ok, false);
  assert.equal(certo.bloqueado, true);

  expirar(admin.id, 'recuperacao_bloqueada_ate');
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo, novaSenha: NOVA }).ok, true);
  database.closeDatabase(); amb.limpar();
});

test('somente administradores tem codigo; regenerar exige a senha atual e invalida o anterior', () => {
  const { amb, admin, tec } = iniciar();
  assert.equal(auth.gerarCodigoRecuperacaoInicial(tec.id), null);
  assert.equal(auth.gerarCodigoRecuperacao(tec.id, SENHA).ok, false);

  // tecnico nao consegue recuperar por codigo
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'tecnico1', codigo: 'AAAAA-AAAAA-AAAAA-AAAAA', novaSenha: NOVA }).ok, false);

  const primeiro = auth.gerarCodigoRecuperacao(admin.id, SENHA);
  assert.equal(primeiro.ok, true);
  assert.equal(auth.gerarCodigoRecuperacao(admin.id, 'errada').ok, false);
  const segundo = auth.gerarCodigoRecuperacao(admin.id, SENHA);
  assert.notEqual(segundo.codigo, primeiro.codigo);
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'dono', codigo: primeiro.codigo, novaSenha: NOVA }).ok, false);
  assert.equal(auth.obterDadosDeSessao(admin.id).temCodigoRecuperacao, true);
  database.closeDatabase(); amb.limpar();
});

test('administrador excluido perde o codigo de recuperacao', () => {
  const { amb, admin } = iniciar();
  const outro = auth.criarUsuario({ nome: 'Adm2', usuario: 'adm2', senha: SENHA, papel: 'administrador' }).usuario;
  const codigo = auth.gerarCodigoRecuperacaoInicial(outro.id);
  assert.equal(auth.excluirUsuario(outro.id, admin).ok, true);
  assert.equal(auth.recuperarSenhaComCodigo({ usuario: 'adm2', codigo, novaSenha: NOVA }).ok, false);
  database.closeDatabase(); amb.limpar();
});

test('suporte (ultimo recurso): cria copia, define senha temporaria com troca obrigatoria e audita', () => {
  const { amb } = iniciar();
  const arquivo = database.getDbFilePath();
  database.closeDatabase();

  const naoExiste = redefinirSenhaPorSuporte(arquivo + '.nao-existe', 'dono');
  assert.equal(naoExiste.ok, false);
  const semUsuario = redefinirSenhaPorSuporte(arquivo, 'ninguem');
  assert.equal(semUsuario.ok, false);
  assert.ok(semUsuario.usuarios.some((u) => u.usuario === 'dono'));

  const r = redefinirSenhaPorSuporte(arquivo, 'DONO');
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(r.copiaDeSeguranca));

  database.initDatabase(amb.userData, { appDataPath: amb.appData });
  assert.equal(auth.login('dono', SENHA).ok, false);
  const entrada = auth.login('dono', r.senhaTemporaria);
  assert.equal(entrada.ok, true);
  assert.equal(entrada.deveTrocarSenha, true);
  assert.ok(auditoria.listar(database.getDb(), { entidade: 'usuarios' }).some((e) => e.acao === 'suporte.redefinir_senha'));
  assert.ok(!todoOLog().includes(r.senhaTemporaria));
  database.closeDatabase(); amb.limpar();
});
