#!/usr/bin/env node
/**
 * « Une version publiée ne change jamais », vérifié dès la PR : chaque plugin, empaqueté depuis sa sortie construite,
 * dont la version figure déjà dans l'index publié doit avoir exactement le contenu du paquet publié (mêmes fichiers,
 * mêmes octets). Utile surtout pour un plugin construit : une mise à jour du verrou (dépendance, outil de
 * construction) peut changer sa sortie sans toucher à ses sources ; il faut alors augmenter sa version.
 *
 * Lecture seule, sans jeton : l'index public est vérifié avec la clé versionnée (`keys/`), puis chaque paquet
 * concerné est téléchargé et son empreinte comparée à l'index. Aucun index publié : rien à comparer.
 *
 * Usage : node scripts/check-published.mjs [adresse de index.json] (défaut : l'index du dépôt GITHUB_REPOSITORY, ou
 * jezoock/mire-addons). Les plugins construits doivent l'être déjà (`npm run build`).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadPublicKey, sha256, verifyIndex } from './lib/index-file.mjs';
import { isMain, listPluginDirs, readRepositoryConfig } from './lib/plugins.mjs';
import { sameContent } from './lib/publish.mjs';
import { githubUrls } from './lib/store.mjs';
import { readTgz } from './lib/tar.mjs';
import { packAll } from './pack.mjs';
import { COMMITTED_KEY } from './publish.mjs';

/** Octets d'une adresse (redirections suivies) ; null pour un 404. */
async function fetchBytes(url) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, { redirect: 'follow', cache: 'no-store' }).catch((err) => ({ ok: false, status: 0, statusText: err.message }));
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status === 404) return null;
    if (i >= 2) throw new Error(`${url} : ${res.status || ''} ${res.statusText}`.trim());
    await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
}

/**
 * Compare `built` (sortie de `packAll`) à l'index publié `index` (déjà vérifié) ; `download(url)` rend les octets d'un
 * paquet. Rend { compared, changed: [« id version »] }.
 */
export async function comparePublished(built, index, download) {
  const published = new Map(index.plugins.flatMap((p) => p.versions.map((v) => [`${p.id}@${v.version}`, v.package])));
  const changed = [];
  let compared = 0;
  for (const b of built) {
    const pkg = published.get(`${b.id}@${b.version}`);
    if (!pkg) continue;
    const data = await download(pkg.url);
    if (!data || sha256(data) !== pkg.sha256) throw new Error(`${b.id} ${b.version} : paquet publié introuvable ou différent de l'index (${pkg.url}).`);
    compared++;
    if (!sameContent(b.files, readTgz(data))) changed.push(`${b.id} ${b.version}`);
  }
  return { compared, changed };
}

async function main(args) {
  const { official } = await readRepositoryConfig();
  const where = args[0] ?? githubUrls(process.env.GITHUB_REPOSITORY || 'jezoock/mire-addons').index;
  const raw = await fetchBytes(where);
  if (!raw) {
    console.log(`Aucun index publié (${where}) : rien à comparer.`);
    return;
  }
  const index = verifyIndex(JSON.parse(raw.toString('utf8')), loadPublicKey(await readFile(COMMITTED_KEY, 'utf8')));
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'mire-addons-check-'));
  let built, compared, changed;
  try {
    built = await packAll(await listPluginDirs(), tmp, { official });
    ({ compared, changed } = await comparePublished(built, index, fetchBytes));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  if (changed.length) {
    throw new Error(
      `Version(s) déjà publiée(s) dont le contenu a changé : ${changed.join(', ')}.\n` +
        'Augmentez « version » dans le mire-plugin.json de chacune (pour un plugin construit, une dépendance ou un outil de construction a pu changer sa sortie).',
    );
  }
  console.log(`${compared} version(s) déjà publiée(s) : contenu identique. ${built.length - compared} nouvelle(s) version(s).`);
}

if (isMain(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
