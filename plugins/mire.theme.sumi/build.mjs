/**
 * Construction déterministe du thème Sumi Pastel :
 * - nettoie et recrée le dossier de sortie (`dist/` par défaut, ou `--out <dossier>`) ;
 * - extrait les types TypeScript du client SDK (`theme-api.ts`, `theme-client.ts`) vers `mire-theme-api.mjs` et
 *   `mire-theme-client.mjs` ;
 * - compile `messages.ui` de `i18n/en.json` et `i18n/fr.json` dans `catalogs.mjs` avec clés triées récursivement ;
 * - copie `src/` dans un ordre trié déterministe en refusant liens symboliques et extensions inconnues.
 */
import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEXT_EXTENSIONS = new Set(['.html', '.css', '.mjs', '.svg']);
const BINARY_EXTENSIONS = new Set(['.webp', '.png', '.jpg', '.jpeg', '.woff2']);

const compareAscii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Trie récursivement les clés d’un objet JSON pour garantir une sortie déterministe. */
export function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort(compareAscii)) {
      sorted[key] = sortKeysDeep(value[key]);
    }
    return sorted;
  }
  return value;
}

/** Normalise les fins de ligne CRLF vers LF pour obtenir un contenu identique entre plateformes. */
function normalizeText(text) {
  return text.replace(/\r\n/g, '\n');
}

/** Résout le dossier du paquet `@mire/plugin-sdk`, avec repli relatif vers `../../sdk`. */
function resolveSdkDir() {
  try {
    const pkgPath = fileURLToPath(import.meta.resolve('@mire/plugin-sdk/package.json'));
    return path.dirname(pkgPath);
  } catch {
    return path.resolve(HERE, '../../sdk');
  }
}

/** Génère `mire-theme-api.mjs` et `mire-theme-client.mjs` sans types TypeScript. */
async function buildSdkBridge(outDir) {
  const sdkSrcDir = path.join(resolveSdkDir(), 'src');
  const targets = [
    { src: 'theme-api.ts', dest: 'mire-theme-api.mjs' },
    { src: 'theme-client.ts', dest: 'mire-theme-client.mjs' },
  ];

  for (const { src, dest } of targets) {
    const raw = await readFile(path.join(sdkSrcDir, src), 'utf8');
    const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
    const normalized = normalizeText(stripped).replace(/\.\/theme-api\.ts/g, './mire-theme-api.mjs');
    await writeFile(path.join(outDir, dest), normalized, 'utf8');
  }
}

/** Compile les catalogues `messages.ui` anglais et français dans `catalogs.mjs`. */
async function buildCatalogs(i18nDir, outDir) {
  const catalogs = {};
  for (const lang of ['en', 'fr']) {
    const raw = JSON.parse(await readFile(path.join(i18nDir, `${lang}.json`), 'utf8'));
    const ui = raw?.messages?.ui;
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) {
      throw new Error(`Catalogue invalide (${lang}.json) : messages.ui absent.`);
    }
    catalogs[lang] = sortKeysDeep(ui);
  }
  const code = [
    '// Généré automatiquement par build.mjs depuis i18n/en.json et i18n/fr.json.',
    `export const CATALOGS = Object.freeze(${JSON.stringify(sortKeysDeep(catalogs), null, 2)});`,
    '',
  ].join('\n');
  await writeFile(path.join(outDir, 'catalogs.mjs'), code, 'utf8');
}

/** Copie récursivement `src/` vers `outDir` dans un ordre déterministe et sans lien symbolique. */
async function copySourceTree(srcDir, outDir, relBase = '') {
  const entries = (await readdir(srcDir)).sort(compareAscii);
  for (const name of entries) {
    const srcPath = path.join(srcDir, name);
    const relPath = relBase ? `${relBase}/${name}` : name;
    const st = await lstat(srcPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Lien symbolique refusé dans src/ : ${relPath}`);
    }
    const destPath = path.join(outDir, name);
    if (st.isDirectory()) {
      await mkdir(destPath, { recursive: true });
      await copySourceTree(srcPath, destPath, relPath);
      continue;
    }
    if (!st.isFile()) {
      throw new Error(`Entrée non prise en charge dans src/ : ${relPath}`);
    }
    const ext = path.extname(name).toLowerCase();
    if (TEXT_EXTENSIONS.has(ext)) {
      const content = normalizeText(await readFile(srcPath, 'utf8'));
      await writeFile(destPath, content, 'utf8');
    } else if (BINARY_EXTENSIONS.has(ext)) {
      // Copie binaire brute pour préserver octet pour octet images et polices.
      await copyFile(srcPath, destPath);
    } else {
      throw new Error(`Extension non autorisée dans src/ : ${relPath}`);
    }
  }
}

/** Construit le thème vers `outDir`. */
export async function buildTheme({
  outDir = path.join(HERE, 'dist'),
  srcDir = path.join(HERE, 'src'),
  i18nDir = path.join(HERE, 'i18n'),
} = {}) {
  const resolvedOut = path.resolve(outDir);
  await rm(resolvedOut, { recursive: true, force: true });
  await mkdir(resolvedOut, { recursive: true });
  await buildSdkBridge(resolvedOut);
  await buildCatalogs(path.resolve(i18nDir), resolvedOut);
  await copySourceTree(path.resolve(srcDir), resolvedOut);
  return resolvedOut;
}

function parseArgs(argv) {
  let outDir = path.join(HERE, 'dist');
  let srcDir = path.join(HERE, 'src');
  let i18nDir = path.join(HERE, 'i18n');
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      const val = argv[++i];
      if (!val) throw new Error('Option --out sans valeur.');
      outDir = path.resolve(val);
    } else if (arg === '--src') {
      const val = argv[++i];
      if (!val) throw new Error('Option --src sans valeur.');
      srcDir = path.resolve(val);
    } else if (arg === '--i18n') {
      const val = argv[++i];
      if (!val) throw new Error('Option --i18n sans valeur.');
      i18nDir = path.resolve(val);
    } else {
      throw new Error(`Argument inconnu : ${arg}`);
    }
  }
  return { outDir, srcDir, i18nDir };
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    await buildTheme(opts);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
