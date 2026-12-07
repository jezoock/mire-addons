#!/usr/bin/env node
/**
 * Empaquette chaque plugin valide en `dist/packages/<id>-<version>.tgz` et écrit les empreintes sha256 dans
 * `dist/packages/SHA256SUMS` (format de `sha256sum`). Refuse d'empaqueter si un plugin est invalide.
 *
 * `readPacked` relit un tel dossier venu d'ailleurs (artefact du job `construire` de la CI) sans rien construire :
 * c'est ce que publie le job `publier`.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readPackage, sha256 } from './lib/index-file.mjs';
import { checkModules } from './lib/modules.mjs';
import { isMain, listPluginDirs, loadPlugin, packageFileName, readRepositoryConfig, ROOT } from './lib/plugins.mjs';
import { createTgz, readTgz } from './lib/tar.mjs';

export const PACKAGES_DIR = path.join(ROOT, 'dist', 'packages');

/** Empaquette les plugins de `dirs` dans `out` ; rend [{ id, version, file, sha256, size, tgz, files }]. */
export async function packAll(dirs, out, { official }) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const built = [];
  for (const dir of dirs) {
    const r = await loadPlugin(dir, { official });
    if (!r.ok) throw new Error(`${path.basename(dir)} est invalide : lancez npm run validate.`);
    const tgz = createTgz(r.files);
    const file = packageFileName(r.manifest.id, r.manifest.version);
    await writeFile(path.join(out, file), tgz);
    built.push({ id: r.manifest.id, version: r.manifest.version, file, sha256: sha256(tgz), size: tgz.length, tgz, files: r.files });
  }
  await writeFile(path.join(out, 'SHA256SUMS'), built.map((b) => `${b.sha256}  ${b.file}\n`).join(''));
  return built;
}

/**
 * Relit les paquets de `dir` (sortie de `packAll`, reçue d'un autre job) pour les plugins de `pluginDirs`, sans
 * construire ni exécuter quoi que ce soit : `SHA256SUMS` doit citer exactement les `.tgz` présents, avec leur
 * empreinte ; il faut un paquet par plugin (identifiant et version de son manifeste source), et rien d'autre ; chaque
 * archive est lue avec les règles des clients, son manifeste validé par le SDK et identique, octet pour octet, au
 * `mire-plugin.json` des sources, ses textes présents et les imports de son code permis. Rend la même forme que
 * `packAll`.
 */
export async function readPacked(dir, pluginDirs, { official }) {
  const sums = new Map();
  const text = await readFile(path.join(dir, 'SHA256SUMS'), 'utf8').catch(() => null);
  if (text === null) throw new Error(`${dir} : SHA256SUMS absent.`);
  for (const line of text.split('\n').filter(Boolean)) {
    const m = /^([0-9a-f]{64}) {2}([^/\\]+\.tgz)$/.exec(line);
    if (!m || sums.has(m[2])) throw new Error(`SHA256SUMS : ligne refusée : ${line}`);
    sums.set(m[2], m[1]);
  }
  const present = (await readdir(dir)).filter((f) => f !== 'SHA256SUMS').sort();
  const expected = [...sums.keys()].sort();
  if (present.join('\n') !== expected.join('\n')) throw new Error(`Paquets reçus (${present.join(', ')}) différents de SHA256SUMS (${expected.join(', ')}).`);
  const out = [];
  for (const pluginDir of pluginDirs) {
    const source = await readFile(path.join(pluginDir, 'mire-plugin.json'));
    const { id, version } = JSON.parse(source.toString('utf8'));
    const file = packageFileName(id, version);
    if (!sums.has(file)) throw new Error(`${file} manque aux paquets reçus.`);
    const tgz = await readFile(path.join(dir, file));
    if (sha256(tgz) !== sums.get(file)) throw new Error(`${file} : empreinte différente de SHA256SUMS.`);
    const files = readTgz(tgz);
    const { manifest } = readPackage(files, { id, version, official });
    if (!files.find((f) => f.path === 'mire-plugin.json').data.equals(source)) throw new Error(`${file} : mire-plugin.json différent de celui des sources.`);
    const i18n = manifest.i18n.replace(/\/+$/, '');
    for (const lang of official ? ['en', 'fr'] : ['en']) {
      if (!files.some((f) => f.path === `${i18n}/${lang}.json`)) throw new Error(`${file} : ${i18n}/${lang}.json absent.`);
    }
    const modules = checkModules(files, manifest);
    if (modules.issues.length) throw new Error(`${file} : ${modules.issues.map((i) => i.message).join(' ; ')}`);
    sums.delete(file);
    out.push({ id, version, file, sha256: sha256(tgz), size: tgz.length, tgz, files });
  }
  if (sums.size) throw new Error(`Paquets reçus sans plugin correspondant : ${[...sums.keys()].join(', ')}.`);
  return out;
}

async function main() {
  const { official } = await readRepositoryConfig();
  const built = await packAll(await listPluginDirs(), PACKAGES_DIR, { official });
  for (const b of built) console.log(`${b.sha256}  ${b.file} (${b.size} octets)`);
  console.log(`${built.length} paquet(s) dans ${path.relative(ROOT, PACKAGES_DIR)}/.`);
}

if (isMain(import.meta.url)) {
  try {
    await main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
