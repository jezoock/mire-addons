// Un plugin construit avec une dépendance npm traverse toute la chaîne : construction, validation sur la sortie,
// paquet reproductible, publication, index signé, et « une version publiée ne change jamais ».
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadPublicKey, sha256, verifyIndex } from '../scripts/lib/index-file.mjs';
import { FIXTURES_DIR, loadPlugin, ROOT } from '../scripts/lib/plugins.mjs';
import { publish, publishIndex } from '../scripts/lib/publish.mjs';
import { FolderStore } from '../scripts/lib/store.mjs';
import { readTgz } from '../scripts/lib/tar.mjs';
import { buildPlugin } from '../scripts/build.mjs';
import { comparePublished } from '../scripts/check-published.mjs';
import { packAll } from '../scripts/pack.mjs';
import { tempDir } from './helpers.mjs';

const ID = 'org.exemple.construit';
const SOURCES = ['mire-plugin.json', 'package.json', 'build.mjs', 'src', 'i18n'];
const NAME = { en: 'Test repository' };

/**
 * Copie des sources du plugin d'essai (sans sa sortie) dans `dist/essai-*` du dépôt : même profondeur que
 * `test/fixtures/<id>`, donc les mêmes `node_modules` et la même sortie. Les autres tests gardent la leur intacte.
 */
function copyFixture(root) {
  const dir = path.join(root, ID);
  for (const s of SOURCES) cpSync(path.join(FIXTURES_DIR, ID, s), path.join(dir, s), { recursive: true });
  return dir;
}

describe('plugin construit avec une dépendance npm', () => {
  let root;
  let dir;
  before(() => {
    mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
    root = mkdtempSync(path.join(ROOT, 'dist', 'essai-'));
    dir = copyFixture(root);
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it('est validé sur sa sortie construite : rien avant la construction', async () => {
    const r = await loadPlugin(dir, { official: true });
    assert.equal(r.ok, false);
    assert.match(r.issues.map((i) => i.message).join('\n'), /npm run build/);
  });

  it('se construit en un module sans import, avec les licences des dépendances, sans node_modules ni sources', async () => {
    buildPlugin(dir, { stdio: 'pipe' });
    const r = await loadPlugin(dir, { official: true });
    assert.deepEqual(r.issues, []);
    assert.deepEqual(r.files.map((f) => f.path), ['dist/THIRD-PARTY-LICENSES.txt', 'dist/tagger.mjs', 'i18n/en.json', 'i18n/fr.json', 'mire-plugin.json']);
    const main = r.files.find((f) => f.path === 'dist/tagger.mjs').data.toString('utf8');
    assert.match(main, /function escapeStringRegexp/);
    assert.doesNotMatch(main, /^\s*import\s/m);
    assert.match(r.files[0].data.toString('utf8'), /^escape-string-regexp@5\.0\.0 \(MIT\)/);
    const { default: createTagger } = await import(path.join(dir, 'dist', 'tagger.mjs'));
    assert.deepEqual(createTagger().compute({ title: 'Le C++ moderne' }), { tags: ['cpp'] });
  });

  it('donne le même paquet, octet pour octet, à chaque construction', async () => {
    const [a] = await packAll([dir], path.join(root, 'paquets-a'), { official: true });
    buildPlugin(dir, { stdio: 'pipe' });
    const [b] = await packAll([dir], path.join(root, 'paquets-b'), { official: true });
    assert.equal(b.sha256, a.sha256);
    assert.ok(a.tgz.equals(b.tgz));
    // Et la même sortie depuis un autre emplacement des sources.
    const ailleurs = copyFixture(mkdtempSync(path.join(ROOT, 'dist', 'essai-')));
    after(() => rmSync(path.dirname(ailleurs), { recursive: true, force: true }));
    buildPlugin(ailleurs, { stdio: 'pipe' });
    const [c] = await packAll([ailleurs], path.join(root, 'paquets-c'), { official: true });
    assert.equal(c.sha256, a.sha256);
  });

  it('traverse npm run index:test : paquet publié, index signé et vérifié', () => {
    const out = tempDir();
    const run = (args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    const r = run(['scripts/index-test.mjs', '--repo', 'exemple/depot', '--out', out, dir]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\+ org\.exemple\.construit@1\.0\.0 publié/);
    const v = run(['scripts/verify-index.mjs', path.join(out, 'releases', 'index', 'index.json'), '--key', path.join(out, 'test.pub.pem'), '--official']);
    assert.equal(v.status, 0, v.stderr);
    const index = verifyIndex(JSON.parse(readFileSync(path.join(out, 'releases', 'index', 'index.json'), 'utf8')), loadPublicKey(readFileSync(path.join(out, 'test.pub.pem'), 'utf8')));
    const entry = index.plugins.find((p) => p.id === ID).versions[0];
    assert.equal(entry.level, 'code');
    const tgz = readFileSync(path.join(out, 'releases', `${ID}@1.0.0`, `${ID}-1.0.0.tgz`));
    assert.equal(entry.package.sha256, sha256(tgz));
    assert.ok(readTgz(tgz).every((f) => !f.path.startsWith('src/') && !f.path.includes('node_modules')));
  });

  it('une version publiée ne change jamais : sortie différente refusée à la PR et à la publication', async () => {
    const store = new FolderStore({ dir: path.join(tempDir(), 'releases'), repo: 'exemple/depot' });
    const { privateKey } = generateKeyPairSync('ed25519');
    const built = await packAll([dir], path.join(root, 'paquets-pub'), { official: true });
    const index = await publish({ store, built, privateKey, official: true, repositoryName: NAME });
    const download = (url) => readFileSync(path.join(store.dir, decodeURIComponent(url.split('/download/')[1])));
    assert.deepEqual(await comparePublished(built, index, download), { compared: 1, changed: [] });

    // Même version, sortie changée (une dépendance mise à jour, par exemple).
    const tagger = path.join(dir, 'src', 'tagger.mjs');
    writeFileSync(tagger, readFileSync(tagger, 'utf8').replace("'C++'", "'C#'"));
    buildPlugin(dir, { stdio: 'pipe' });
    const changed = await packAll([dir], path.join(root, 'paquets-pub2'), { official: true });
    assert.deepEqual(await comparePublished(changed, index, download), { compared: 1, changed: [`${ID} 1.0.0`] });
    await assert.rejects(publish({ store, built: changed, privateKey, official: true, repositoryName: NAME }), /déjà publié avec un autre contenu : augmentez « version »/);

    // Paquet remplacé à la main dans les Releases : l'étape qui signe le refuse d'après l'index précédent.
    writeFileSync(path.join(store.dir, `${ID}@1.0.0`, `${ID}-1.0.0.tgz`), changed[0].tgz);
    await assert.rejects(publishIndex({ store, privateKey, official: true, repositoryName: NAME }), /modifié\(s\) depuis l'index précédent : org\.exemple\.construit@1\.0\.0/);
  });
});
