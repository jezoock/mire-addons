#!/usr/bin/env node
/**
 * Lance les scripts d'installation permis, et eux seuls. `npm ci` ne lance aucun script d'installation des
 * dépendances (`ignore-scripts=true` dans `.npmrc`, `--ignore-scripts` dans la CI) ; un paquet qui en a besoin (module
 * natif à compiler, par exemple) est cité dans `install-scripts.json` avec `"run": true` et la raison, relue en PR.
 * Le contrôle du verrou (`npm run validate`) exige que chaque paquet qui a un tel script y soit cité.
 */
import { spawnSync } from 'node:child_process';
import { allowedInstallScripts } from './lib/dependencies.mjs';
import { isMain, ROOT } from './lib/plugins.mjs';

async function main() {
  const names = await allowedInstallScripts(ROOT);
  if (names.length === 0) {
    console.log("Aucun script d'installation permis (install-scripts.json) : rien à lancer.");
    return;
  }
  console.log(`Scripts d'installation permis : ${names.join(', ')}`);
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(npm, ['rebuild', ...names, '--ignore-scripts=false', '--foreground-scripts'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm rebuild a échoué (code ${r.status ?? r.signal}).`);
}

if (isMain(import.meta.url)) {
  try {
    await main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
