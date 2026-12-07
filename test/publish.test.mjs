import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readPackage, sha256, verifyIndex } from '../scripts/lib/index-file.mjs';
import { publish, publishIndex } from '../scripts/lib/publish.mjs';
import { FolderStore } from '../scripts/lib/store.mjs';
import { createTgz, readTgz } from '../scripts/lib/tar.mjs';
import { packAll, readPacked } from '../scripts/pack.mjs';
import { tempDir, writePlugin } from './helpers.mjs';

const NAME = { en: 'Test repository' };

/** Dépôt d'essai : plugins écrits dans un dossier, publiés dans un autre. */
function setup() {
  const root = tempDir();
  const plugins = path.join(root, 'plugins');
  const store = new FolderStore({ dir: path.join(root, 'releases'), repo: 'exemple/depot' });
  return { root, plugins, store, out: path.join(root, 'dist') };
}

async function run(ctx, { dirs, privateKey, now }) {
  const built = await packAll(dirs, ctx.out, { official: false });
  return publish({ store: ctx.store, built, privateKey, official: false, repositoryName: NAME, now });
}

const readIndex = (ctx) => JSON.parse(readFileSync(path.join(ctx.store.dir, 'index', 'index.json'), 'utf8'));

describe('chaîne de publication', () => {
  it('publie les paquets et un index signé qui décrit exactement les octets publiés', async () => {
    const ctx = setup();
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const dirs = [writePlugin(ctx.plugins, { id: 'org.exemple.a' }), writePlugin(ctx.plugins, { id: 'org.exemple.b', version: '0.1.0' })];
    await run(ctx, { dirs, privateKey });
    const index = verifyIndex(readIndex(ctx), publicKey);
    assert.deepEqual(index.plugins.map((p) => p.id), ['org.exemple.a', 'org.exemple.b']);
    assert.equal(index.repository.index, 'https://github.com/exemple/depot/releases/download/index/index.json');
    const v = index.plugins[0].versions[0];
    assert.equal(v.package.url, 'https://github.com/exemple/depot/releases/download/org.exemple.a%401.0.0/org.exemple.a-1.0.0.tgz');
    const data = readFileSync(path.join(ctx.store.dir, 'org.exemple.a@1.0.0', 'org.exemple.a-1.0.0.tgz'));
    assert.equal(v.package.sha256, sha256(data));
    assert.equal(v.package.size, data.length);
    assert.equal(readPackage(readTgz(data), { id: 'org.exemple.a', version: '1.0.0', official: false }).manifest.level, 'data');
  });

  it('garde les anciennes versions et ajoute la nouvelle', async () => {
    const ctx = setup();
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    await run(ctx, { dirs: [writePlugin(ctx.plugins, { id: 'org.exemple.a' })], privateKey });
    const other = path.join(ctx.root, 'v2');
    await run(ctx, { dirs: [writePlugin(other, { id: 'org.exemple.a', version: '1.1.0' })], privateKey });
    const index = verifyIndex(readIndex(ctx), publicKey);
    assert.deepEqual(index.plugins[0].versions.map((v) => v.version), ['1.1.0', '1.0.0']);
  });

  it('republie sans rien changer quand le contenu est identique', async () => {
    const ctx = setup();
    const { privateKey } = generateKeyPairSync('ed25519');
    const dirs = [writePlugin(ctx.plugins, { id: 'org.exemple.a' })];
    await run(ctx, { dirs, privateKey });
    const first = readFileSync(path.join(ctx.store.dir, 'org.exemple.a@1.0.0', 'org.exemple.a-1.0.0.tgz'));
    await run(ctx, { dirs, privateKey });
    assert.ok(first.equals(readFileSync(path.join(ctx.store.dir, 'org.exemple.a@1.0.0', 'org.exemple.a-1.0.0.tgz'))));
  });

  it('refuse une version déjà publiée dont le contenu a changé', async () => {
    const ctx = setup();
    const { privateKey } = generateKeyPairSync('ed25519');
    const dir = writePlugin(ctx.plugins, { id: 'org.exemple.a' });
    await run(ctx, { dirs: [dir], privateKey });
    writeFileSync(path.join(dir, 'packs', 'p.json'), '{"channels":[1]}');
    await assert.rejects(run(ctx, { dirs: [dir], privateKey }), /déjà publié avec un autre contenu/);
  });

  it('ne signe pas un paquet publié altéré ou incohérent avec son étiquette', async () => {
    const ctx = setup();
    const { privateKey } = generateKeyPairSync('ed25519');
    // Un paquet publié à la main sous une étiquette qui ne correspond pas à son manifeste.
    const dir = writePlugin(ctx.plugins, { id: 'org.exemple.a' });
    const [built] = await packAll([dir], ctx.out, { official: false });
    mkdirSync(path.join(ctx.store.dir, 'org.exemple.a@2.0.0'), { recursive: true });
    writeFileSync(path.join(ctx.store.dir, 'org.exemple.a@2.0.0', 'org.exemple.a-2.0.0.tgz'), built.tgz);
    await assert.rejects(run(ctx, { dirs: [], privateKey }), /contient org.exemple.a 1.0.0/);
    // Un paquet dont le manifeste est invalide (niveau data avec du code).
    const bad = createTgz([{ path: 'mire-plugin.json', data: Buffer.from(JSON.stringify({ ...JSON.parse(built.files.find((f) => f.path === 'mire-plugin.json').data), version: '2.0.0', contributes: { taggers: [{ id: 't', main: 'x.js' }] } })) }]);
    writeFileSync(path.join(ctx.store.dir, 'org.exemple.a@2.0.0', 'org.exemple.a-2.0.0.tgz'), bad);
    await assert.rejects(run(ctx, { dirs: [], privateKey }), /manifeste du paquet invalide/);
  });

  it('refuse une Release sans paquet', async () => {
    const ctx = setup();
    const { privateKey } = generateKeyPairSync('ed25519');
    mkdirSync(path.join(ctx.store.dir, 'org.exemple.a@1.0.0'), { recursive: true });
    await assert.rejects(run(ctx, { dirs: [writePlugin(ctx.plugins, { id: 'org.exemple.a' })], privateKey }), /sans le paquet/);
  });

  it('l’étape qui signe vérifie l’index précédent avec la clé du dépôt', async () => {
    const ctx = setup();
    const a = generateKeyPairSync('ed25519');
    await run(ctx, { dirs: [writePlugin(ctx.plugins, { id: 'org.exemple.a' })], privateKey: a.privateKey });
    const b = generateKeyPairSync('ed25519');
    await assert.rejects(publishIndex({ store: ctx.store, privateKey: b.privateKey, official: false, repositoryName: NAME }), /ne se vérifie pas avec la clé du dépôt/);
  });

  it('une version dont la Release a été supprimée sort de l’index, sans erreur', async () => {
    const ctx = setup();
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    await run(ctx, { dirs: [writePlugin(ctx.plugins, { id: 'org.exemple.a' }), writePlugin(ctx.plugins, { id: 'org.exemple.b' })], privateKey });
    rmSync(path.join(ctx.store.dir, 'org.exemple.b@1.0.0'), { recursive: true });
    const logs = [];
    await publishIndex({ store: ctx.store, privateKey, official: false, repositoryName: NAME, log: (l) => logs.push(l) });
    assert.deepEqual(verifyIndex(readIndex(ctx), publicKey).plugins.map((p) => p.id), ['org.exemple.a']);
    assert.ok(logs.some((l) => l.includes('org.exemple.b@1.0.0 n\'est plus publié')));
  });

  it('n’empaquette pas un plugin invalide', async () => {
    const ctx = setup();
    const dir = writePlugin(ctx.plugins, { id: 'mire.exemple.a' });
    await assert.rejects(packAll([dir], ctx.out, { official: false }), /invalide/);
  });
});

describe('paquets reçus du job construire', () => {
  const setupPacked = async () => {
    const ctx = setup();
    const dirs = [writePlugin(ctx.plugins, { id: 'org.exemple.a' }), writePlugin(ctx.plugins, { id: 'org.exemple.b', version: '0.2.0' })];
    const built = await packAll(dirs, ctx.out, { official: false });
    return { ctx, dirs, built };
  };

  it('relit exactement ce que packAll a écrit, prêt à publier', async () => {
    const { ctx, dirs, built } = await setupPacked();
    const read = await readPacked(ctx.out, dirs, { official: false });
    assert.deepEqual(read.map((b) => [b.file, b.sha256]), built.map((b) => [b.file, b.sha256]));
    const { privateKey } = generateKeyPairSync('ed25519');
    await publish({ store: ctx.store, built: read, privateKey, official: false, repositoryName: NAME });
  });

  it('refuse un paquet altéré, en trop, manquant, ou dont le manifeste n’est pas celui des sources', async () => {
    const { ctx, dirs, built } = await setupPacked();
    const a = path.join(ctx.out, built[0].file);
    const original = readFileSync(a);
    writeFileSync(a, Buffer.concat([original, Buffer.from([0])]));
    await assert.rejects(readPacked(ctx.out, dirs, { official: false }), /empreinte différente de SHA256SUMS/);
    writeFileSync(a, original);

    writeFileSync(path.join(ctx.out, 'intrus.tgz'), original);
    await assert.rejects(readPacked(ctx.out, dirs, { official: false }), /différents de SHA256SUMS/);
    rmSync(path.join(ctx.out, 'intrus.tgz'));

    await assert.rejects(readPacked(ctx.out, [dirs[0]], { official: false }), /sans plugin correspondant : org\.exemple\.b-0\.2\.0\.tgz/);
    await assert.rejects(readPacked(ctx.out, [...dirs, writePlugin(ctx.plugins, { id: 'org.exemple.c' })], { official: false }), /org\.exemple\.c-1\.0\.0\.tgz manque/);

    // Même identifiant et version, manifeste réécrit (permission ajoutée, par exemple) : refusé.
    const files = built[0].files.map((f) => (f.path === 'mire-plugin.json' ? { ...f, data: Buffer.from(JSON.stringify({ ...JSON.parse(f.data), $schema: 'x' })) } : f));
    const tgz = createTgz(files);
    writeFileSync(a, tgz);
    writeFileSync(path.join(ctx.out, 'SHA256SUMS'), `${sha256(tgz)}  ${built[0].file}\n${built[1].sha256}  ${built[1].file}\n`);
    await assert.rejects(readPacked(ctx.out, dirs, { official: false }), /différent de celui des sources/);
  });
});
