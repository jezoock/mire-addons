import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkLockfile } from '../scripts/lib/dependencies.mjs';
import { loadPlugin, ROOT } from '../scripts/lib/plugins.mjs';
import { tempDir, writePlugin } from './helpers.mjs';

const codes = (r) => r.issues.map((i) => i.code);

/** Plugin de code d'essai : un tag automatique `src/main.mjs` (et d'autres modules) au niveau `level`. */
function writeCodePlugin(parent, id, modules, { level = 'code', pkg: editPkg = () => {} } = {}) {
  const dir = writePlugin(parent, {
    id,
    edit: (m, p) => {
      m.level = level;
      m.contributes = { taggers: [{ id: 't', main: 'src/main.mjs' }] };
      p.files = ['mire-plugin.json', 'i18n/', 'src/'];
      editPkg(p);
    },
  });
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  for (const [file, text] of Object.entries(modules)) writeFileSync(path.join(dir, 'src', file), text);
  return dir;
}

describe('dépendances npm d’un plugin', () => {
  const parent = tempDir();

  it('refuse toute dépendance à un plugin de niveau data', async () => {
    const dir = writePlugin(parent, { id: 'org.exemple.data', edit: (_m, p) => (p.devDependencies = { '@mire/plugin-sdk': '0.1.0', esbuild: '0.28.2' }) });
    assert.deepEqual(codes(await loadPlugin(dir, { official: false })), ['dependency-in-data']);
    const sdkOnly = writePlugin(parent, { id: 'org.exemple.sdk', edit: (_m, p) => (p.devDependencies = { '@mire/plugin-sdk': '0.1.0' }) });
    assert.equal((await loadPlugin(sdkOnly, { official: false })).ok, true);
  });

  it('exige des versions exactes du registre et refuse les autres champs de dépendances', async () => {
    const opts = { pkg: (p) => Object.assign(p, { scripts: { build: 'x' }, dependencies: { a: '^1.0.0', b: 'github:x/y', c: '1.2.3' }, optionalDependencies: { d: '1.0.0' } }) };
    const dir = writeCodePlugin(parent, 'org.exemple.versions', { 'main.mjs': 'export default () => ({});' }, opts);
    assert.deepEqual(codes(await loadPlugin(dir, { official: false })), ['dependency-field', 'dependency-version', 'dependency-version']);
  });

  it('exige une construction pour des dependencies, et jamais node_modules dans le paquet', async () => {
    const sansBuild = writeCodePlugin(parent, 'org.exemple.sansbuild', { 'main.mjs': 'export default () => ({});' }, { pkg: (p) => (p.dependencies = { a: '1.0.0' }) });
    assert.deepEqual(codes(await loadPlugin(sansBuild, { official: false })), ['build-missing']);
    const nm = writeCodePlugin(parent, 'org.exemple.nm', { 'main.mjs': 'export default () => ({});' }, { pkg: (p) => p.files.push('node_modules/') });
    assert.deepEqual(codes(await loadPlugin(nm, { official: false })), ['packaged-node-modules']);
    const cache = writeCodePlugin(parent, 'org.exemple.nm2', { 'main.mjs': 'export default () => ({});' });
    mkdirSync(path.join(cache, 'src', 'node_modules', 'a'), { recursive: true });
    writeFileSync(path.join(cache, 'src', 'node_modules', 'a', 'index.js'), '');
    assert.deepEqual(codes(await loadPlugin(cache, { official: false })), ['packaged-node-modules']);
  });

  it('signale une sortie de construction absente', async () => {
    const dir = writePlugin(parent, {
      id: 'org.exemple.nonconstruit',
      edit: (m, p) => {
        m.level = 'code';
        m.contributes = { taggers: [{ id: 't', main: 'dist/main.mjs' }] };
        p.scripts = { build: 'node build.mjs' };
      },
    });
    const r = await loadPlugin(dir, { official: false });
    assert.deepEqual(codes(r), ['missing-file']);
    assert.match(r.issues[0].message, /npm run build/);
  });
});

describe('modules du code (sortie empaquetée)', () => {
  const parent = tempDir();
  const check = async (id, modules, level) => loadPlugin(writeCodePlugin(parent, id, modules, { level }), { official: false });

  it('accepte les imports relatifs vers des fichiers du paquet, statiques ou dynamiques', async () => {
    const r = await check('org.exemple.relatifs', {
      'main.mjs': "import { a } from './a.mjs';\nexport { b } from './b.mjs';\nexport default async () => (await import('./c.mjs')).c;",
      'a.mjs': 'export const a = 1;',
      'b.mjs': "export const b = 'import x from \"y\"';",
      'c.mjs': 'export const c = 3;',
    }, 'privileged');
    assert.deepEqual(r.issues, []);
  });

  it('niveau code : refuse un module npm, un module de Node et require', async () => {
    assert.deepEqual(codes(await check('org.exemple.npm', { 'main.mjs': "import x from 'escape-string-regexp';\nexport default x;" })), ['module-import']);
    assert.deepEqual(codes(await check('org.exemple.node', { 'main.mjs': "import fs from 'node:fs';\nexport default fs;" })), ['module-import']);
    assert.deepEqual(codes(await check('org.exemple.dyn', { 'main.mjs': "export default () => import('node:fs');" })), ['module-import']);
    assert.deepEqual(codes(await check('org.exemple.req', { 'main.mjs': "const x = require('./a.mjs');\nexport default x;" })), ['module-require']);
    // Forme laissée par esbuild quand une dépendance CommonJS demande un module de Node.
    assert.deepEqual(codes(await check('org.exemple.esb', { 'main.mjs': "var fs = __require('fs');\nexport default fs;" })), ['module-require']);
  });

  it('niveau privileged : modules de Node et electron, pas de module npm', async () => {
    const ok = await check('org.exemple.priv', { 'main.mjs': "import fs from 'node:fs';\nimport path from 'path';\nimport { app } from 'electron';\nexport default () => [fs, path, app];" }, 'privileged');
    assert.deepEqual(ok.issues, []);
    assert.deepEqual(codes(await check('org.exemple.privnpm', { 'main.mjs': "import x from 'webtorrent';\nexport default x;" }, 'privileged')), ['module-import']);
    assert.deepEqual(codes(await check('org.exemple.privreq', { 'main.mjs': "const w = __require('webtorrent');\nexport default w;" }, 'privileged')), ['module-require']);
    // Dépendance CommonJS intégrée : `__require` d'un module de Node, qui demande la bannière createRequire.
    const sans = await check('org.exemple.privcjs', { 'main.mjs': "var fs = __require('fs');\nexport default fs;" }, 'privileged');
    assert.deepEqual(sans.issues, []);
    assert.match(sans.warnings.join('\n'), /createRequire/);
    const avec = await check('org.exemple.privcjs2', { 'main.mjs': "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nvar fs = __require('fs');\nexport default fs;" }, 'privileged');
    assert.deepEqual([avec.issues, avec.warnings], [[], []]);
  });

  it('suit le graphe : module absent du paquet, hors du paquet, ou illisible', async () => {
    assert.deepEqual(codes(await check('org.exemple.absent', { 'main.mjs': "import './absent.mjs';\nexport default 1;" })), ['module-missing']);
    assert.deepEqual(codes(await check('org.exemple.dehors', { 'main.mjs': "import '../../x.mjs';\nexport default 1;" })), ['module-outside']);
    assert.deepEqual(codes(await check('org.exemple.cjs', { 'main.mjs': 'return 1;' })), ['module-syntax']);
    // Un fichier hors du graphe (script injecté dans une page, par exemple) n'est pas analysé.
    const r = await check('org.exemple.horsgraphe', { 'main.mjs': 'export default 1;', 'page.js': "require('x'); return;" });
    assert.deepEqual(r.issues, []);
  });

  it('avertit pour un import() d’une adresse calculée', async () => {
    const r = await check('org.exemple.calc', { 'main.mjs': "const m = './a.mjs';\nexport default () => import(m);", 'a.mjs': '' });
    assert.deepEqual(r.issues, []);
    assert.match(r.warnings.join('\n'), /adresse calculée/);
  });
});

describe('verrou des dépendances', () => {
  const lock = (packages) => ({ name: 'x', lockfileVersion: 3, requires: true, packages: { '': {}, ...packages } });
  const write = (dir, l, policy) => {
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(l));
    writeFileSync(path.join(dir, 'install-scripts.json'), JSON.stringify(policy));
    return dir;
  };
  const registry = (name, extra = {}) => ({ version: '1.0.0', resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`, integrity: 'sha512-abc', ...extra });

  it('le verrou du dépôt est valide (registre npm, empreintes, scripts d’installation décidés)', async () => {
    assert.deepEqual(await checkLockfile(ROOT), []);
    const policy = JSON.parse(readFileSync(path.join(ROOT, 'install-scripts.json'), 'utf8'));
    assert.equal(policy.esbuild.run, false);
  });

  it('refuse une dépendance hors du registre ou sans empreinte', async () => {
    const dir = write(tempDir(), lock({ 'node_modules/a': { version: '1.0.0', resolved: 'git+ssh://git@github.com/x/a.git#abc' }, 'node_modules/b': registry('b', { integrity: 'sha1-x' }), 'plugins/p': { link: true } }), {});
    const errors = await checkLockfile(dir);
    assert.equal(errors.length, 3, errors.join('\n'));
    assert.match(errors.join('\n'), /registre npm[\s\S]*registre npm|sha512/);
  });

  it('exige une décision pour chaque script d’installation, et rien de plus', async () => {
    const dir = tempDir();
    write(dir, lock({ 'node_modules/a': registry('a', { hasInstallScript: true }), 'node_modules/b': registry('b') }), {});
    assert.match((await checkLockfile(dir)).join('\n'), /a a un script d'installation/);
    write(dir, lock({ 'node_modules/a': registry('a', { hasInstallScript: true }), 'node_modules/b': registry('b') }), { a: { run: false, reason: 'inutile' }, b: { run: true, reason: 'x' }, c: { run: true, reason: 'y' } });
    const errors = (await checkLockfile(dir)).join('\n');
    assert.match(errors, /cite b, qui n'a pas de script/);
    assert.match(errors, /cite c, absent du verrou/);
    write(dir, lock({ 'node_modules/a': registry('a', { hasInstallScript: true }) }), { a: { run: false } });
    assert.match((await checkLockfile(dir)).join('\n'), /« reason »/);
  });
});
