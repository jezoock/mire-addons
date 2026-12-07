/**
 * Construction du plugin d'essai, comme le feront les plugins officiels qui ont des dépendances : esbuild assemble
 * `src/tagger.mjs` et ses dépendances npm en un seul module ESM, `dist/tagger.mjs`, sans aucun `import` restant
 * (l'hôte isolé des plugins `code` n'a ni Node ni `node_modules`). `dist/THIRD-PARTY-LICENSES.txt` reprend la
 * licence de chaque dépendance intégrée (obligation des licences MIT, BSD…) et sert à l'audit.
 *
 * Sortie reproductible : esbuild ne met ni date ni chemin absolu ; les licences sont triées.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, 'dist');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const result = await build({
  absWorkingDir: here,
  entryPoints: ['src/tagger.mjs'],
  outfile: 'dist/tagger.mjs',
  bundle: true,
  format: 'esm',
  // `neutral` : aucun module de Node n'est supposé présent ; un `import 'node:…'` ferait échouer la construction.
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2022',
  charset: 'utf8',
  legalComments: 'eof',
  metafile: true,
  logLevel: 'warning',
});

/** Dossier du paquet npm qui contient `file` (chemin relatif à `here`, dans un `node_modules`). */
function packageDir(file) {
  const parts = file.split('/');
  const i = parts.lastIndexOf('node_modules');
  if (i < 0) return null;
  const n = parts[i + 1].startsWith('@') ? 3 : 2;
  return path.join(here, ...parts.slice(0, i + n));
}

const dirs = [...new Set(Object.keys(result.metafile.inputs).map(packageDir).filter(Boolean))];
const notices = [];
for (const dir of dirs) {
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const license = await readFile(path.join(dir, 'license'), 'utf8').catch(() => readFile(path.join(dir, 'LICENSE'), 'utf8'));
  notices.push(`${pkg.name}@${pkg.version} (${pkg.license})\n\n${license.trim()}\n`);
}
notices.sort();
await writeFile(path.join(out, 'THIRD-PARTY-LICENSES.txt'), notices.join('\n---\n\n'));
