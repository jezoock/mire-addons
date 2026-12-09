/**
 * Construction du thème CRT 90 (sans dépendance npm externe) :
 * - nettoie et recrée `dist/` ;
 * - extrait le contrat et le client de `@mire/plugin-sdk` (`theme-api.ts` et `theme-client.ts`), retire les types
 *   TypeScript via `node:module#stripTypeScriptTypes` et réécrit l'import vers `./mire-theme-api.mjs` ;
 * - compile les textes `messages.ui` de `i18n/en.json` et `i18n/fr.json` dans `dist/catalogs.mjs` ;
 * - copie les fichiers `.html`, `.css` et `.mjs` de `src/` vers `dist/` dans un ordre trié et déterministe.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(HERE, 'src');
const I18N_DIR = path.join(HERE, 'i18n');
const outFlag = process.argv.indexOf('--out');
const DIST_DIR =
  outFlag !== -1 && process.argv[outFlag + 1] ? path.resolve(process.argv[outFlag + 1]) : path.join(HERE, 'dist');
const ALLOWED_EXT = new Set(['.html', '.css', '.mjs']);

/** Résout le dossier racine de `@mire/plugin-sdk`, avec repli relatif vers `../../sdk`. */
function resolveSdkDir() {
  try {
    const resolved = fileURLToPath(import.meta.resolve('@mire/plugin-sdk/package.json'));
    if (existsSync(resolved)) return path.dirname(resolved);
  } catch {
    // Repli si l'espace de travail n'est pas encore lié dans node_modules.
  }
  const fallback = path.resolve(HERE, '../../sdk');
  if (!existsSync(path.join(fallback, 'package.json'))) {
    throw new Error('Impossible de trouver @mire/plugin-sdk.');
  }
  return fallback;
}

/** Normalise les fins de ligne, supprime les blancs de fin de ligne et compacte les lignes vides multiples. */
function normalizeText(text) {
  return (
    text
      .replace(/\r\n/g, '\n')
      .replace(/[^\S\n]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n'
  );
}

/** Trie récursivement les clés d'un objet JSON pour garantir une sortie déterministe. */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeys(value[key]);
    }
    return sorted;
  }
  return value;
}

/** Transforme un module TypeScript du SDK en ESM lisible et autonome. */
async function buildSdkModules(sdkDir) {
  const apiTs = await readFile(path.join(sdkDir, 'src/theme-api.ts'), 'utf8');
  const clientTs = await readFile(path.join(sdkDir, 'src/theme-client.ts'), 'utf8');

  const apiJs = normalizeText(stripTypeScriptTypes(apiTs, { mode: 'strip' }));
  const clientRaw = stripTypeScriptTypes(clientTs, { mode: 'strip' }).replace(
    /(['"])\.\/theme-api\.ts\1/g,
    "'./mire-theme-api.mjs'",
  );
  const clientJs = normalizeText(clientRaw);

  await writeFile(path.join(DIST_DIR, 'mire-theme-api.mjs'), apiJs, 'utf8');
  await writeFile(path.join(DIST_DIR, 'mire-theme-client.mjs'), clientJs, 'utf8');
}

/** Compile les catalogues `messages.ui` de `i18n/*.json` en un module ESM statique (CSP connect-src 'none'). */
async function buildCatalogs() {
  const catalogs = {};
  for (const lang of ['en', 'fr']) {
    const raw = JSON.parse(await readFile(path.join(I18N_DIR, `${lang}.json`), 'utf8'));
    catalogs[lang] = sortKeys(raw?.messages?.ui ?? {});
  }
  const code =
    '// Généré par build.mjs à partir de i18n/en.json et i18n/fr.json.\n' +
    `export const CATALOGS = ${JSON.stringify(catalogs, null, 2)};\n`;
  await writeFile(path.join(DIST_DIR, 'catalogs.mjs'), code, 'utf8');
}

/** Copie récursivement les fichiers `.html`, `.css` et `.mjs` de `src/` vers `dist/` dans l'ordre trié. */
async function copySourceTree(srcDir, outDir) {
  const entries = (await readdir(srcDir, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      throw new Error(`Lien symbolique refusé dans src/ : ${entry.name}`);
    }
    const srcPath = path.join(srcDir, entry.name);
    const outPath = path.join(outDir, entry.name);
    if (entry.isDirectory()) {
      await mkdir(outPath, { recursive: true });
      await copySourceTree(srcPath, outPath);
    } else if (entry.isFile() && ALLOWED_EXT.has(path.extname(entry.name))) {
      const content = await readFile(srcPath, 'utf8');
      await writeFile(outPath, content.replace(/\r\n/g, '\n'), 'utf8');
    }
  }
}

async function main() {
  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });
  const sdkDir = resolveSdkDir();
  await buildSdkModules(sdkDir);
  await buildCatalogs();
  if (existsSync(SRC_DIR)) {
    await copySourceTree(SRC_DIR, DIST_DIR);
  }
}

await main();
