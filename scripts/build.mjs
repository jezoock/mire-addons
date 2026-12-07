#!/usr/bin/env node
/**
 * Construit les plugins qui ont un script `build` dans leur `package.json` : ceux de `plugins/` et les plugins d'essai
 * de `test/fixtures/` (ou les dossiers donnés en argument), un par un, dans l'ordre. Ensuite, validation, tests,
 * empaquetage et publication portent sur la sortie construite (ce que liste `files`).
 *
 * Reproductibilité : `SOURCE_DATE_EPOCH` (date fixe, pour les outils qui écrivent une date) vaut 1980-01-01 sauf s'il
 * est déjà donné. L'archive fixe elle-même dates, ordre et droits (`scripts/lib/tar.mjs`).
 * Code de sortie : 0 si toutes les constructions réussissent, 1 sinon.
 */
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isMain, listFixtureDirs, listPluginDirs, ROOT } from './lib/plugins.mjs';

/** 1980-01-01T00:00:00Z : la première date que tous les formats d'archive savent écrire. */
export const SOURCE_DATE_EPOCH = '315532800';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

/** Vrai si le plugin de `dir` a un script `build`. */
export async function hasBuild(dir) {
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '{}'));
  return typeof pkg.scripts?.build === 'string';
}

/** Lance `npm run build` dans `dir` ; erreur si la construction échoue. */
export function buildPlugin(dir, { stdio = 'inherit' } = {}) {
  const env = { ...process.env, SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH ?? SOURCE_DATE_EPOCH };
  const r = spawnSync(NPM, ['run', 'build', '--silent'], { cwd: dir, env, stdio, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${path.basename(dir)} : la construction a échoué (code ${r.status ?? r.signal}).${r.stderr ? `\n${r.stderr}` : ''}`);
}

async function main(args) {
  const dirs = args.length ? args.map((a) => path.resolve(a)) : [...(await listPluginDirs()), ...(await listFixtureDirs())];
  let built = 0;
  for (const dir of dirs) {
    if (!(await hasBuild(dir))) continue;
    console.log(`→ ${path.relative(ROOT, dir)}`);
    buildPlugin(dir);
    built++;
  }
  console.log(`${built} plugin(s) construit(s).`);
}

if (isMain(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
