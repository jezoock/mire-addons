#!/usr/bin/env node
/**
 * Essai complet de la chaîne, sans réseau ni secret : les plugins sont empaquetés et « publiés » dans un dossier
 * local qui a la forme des Releases (`dist/test-repo/<étiquette>/<fichier>`), puis l'index est signé par une paire
 * de clés générée pour l'occasion, vérifié et écrit avec la clé publique de test (`dist/test-repo/test.pub.pem`).
 * La clé privée n'est jamais écrite. Ce dossier peut servir de dépôt de test à Mire (P3-07, P3-08).
 *
 * Usage : node scripts/index-test.mjs [--repo propriétaire/dépôt] [--out dossier] [dossier de plugin…]
 * - `--repo` : dépôt des adresses écrites dans l'index (défaut : GITHUB_REPOSITORY, ou jezoock/mire-addons) ;
 * - `--out` : dossier du dépôt de test (défaut : dist/test-repo) ;
 * - dossiers : plugins à publier (défaut : tous ceux de plugins/). Les plugins construits doivent l'être déjà
 *   (`npm run build`), comme dans la CI ; le plugin construit d'essai :
 *   `npm run index:test -- --out dist/test-repo-construit test/fixtures/org.exemple.construit`.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { keyId, verifyIndex } from './lib/index-file.mjs';
import { isMain, listPluginDirs, readRepositoryConfig, ROOT } from './lib/plugins.mjs';
import { publish } from './lib/publish.mjs';
import { FolderStore, INDEX_FILE, INDEX_TAG } from './lib/store.mjs';
import { packAll } from './pack.mjs';

export const TEST_REPO_DIR = path.join(ROOT, 'dist', 'test-repo');

/** Lit `--repo`, `--out` et les dossiers de plugins. */
export function parseArgs(args) {
  const opts = { repo: process.env.GITHUB_REPOSITORY || 'jezoock/mire-addons', out: TEST_REPO_DIR, dirs: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--repo' || args[i] === '--out') {
      if (!args[i + 1]) throw new Error(`${args[i]} attend une valeur.`);
      opts[args[i].slice(2)] = args[++i];
    } else if (args[i].startsWith('--')) throw new Error(`Option inconnue : ${args[i]}`);
    else opts.dirs.push(path.resolve(args[i]));
  }
  opts.out = path.resolve(opts.out);
  return opts;
}

async function main(args) {
  const { repo, out, dirs } = parseArgs(args);
  const { official, name } = await readRepositoryConfig();
  const built = await packAll(dirs.length ? dirs : await listPluginDirs(), path.join(out, 'packages'), { official });
  await rm(path.join(out, 'releases'), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const store = new FolderStore({ dir: path.join(out, 'releases'), repo });
  const signed = await publish({ store, built, privateKey, official, repositoryName: name, log: console.log });
  verifyIndex(signed, publicKey);
  await writeFile(path.join(out, 'test.pub.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`Index de test signé et vérifié (clé de test ${keyId(publicKey)}) : ${path.relative(ROOT, path.join(store.dir, INDEX_TAG, INDEX_FILE))}`);
}

if (isMain(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
