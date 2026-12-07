#!/usr/bin/env node
/**
 * Publication réelle (CI, branche main), en deux étapes lancées par deux jobs qui n'exécutent aucun code tiers (ni
 * construction, ni script d'installation : le job `construire`, en lecture seule, s'en charge et leur passe les
 * paquets en artefact) :
 *
 * - `node scripts/publish.mjs packages <dossier>` (`npm run publish:packages -- <dossier>`, job `publier`) : relit
 *   les paquets reçus du job `construire` (`readPacked` : empreintes, manifestes, contenu) et publie les nouvelles
 *   versions en Releases GitHub. Pas de clé ;
 * - `node scripts/publish.mjs index` (`npm run publish:index`, job `signer`) : relit tous les paquets publiés, vérifie
 *   qu'aucune version de l'index précédent n'a changé, puis signe et publie l'index. Seul job qui a la clé.
 *
 * Variables d'environnement :
 * - MIRE_ADDONS_SIGNING_KEY (étape index seulement) : clé privée ed25519 (PKCS#8 PEM), secret du dépôt. Jamais affichée.
 * - GITHUB_REPOSITORY (`propriétaire/dépôt`), GITHUB_SHA (commit publié), GH_TOKEN (pour `gh`) : fournis par la CI.
 *
 * Avant de signer, la clé du secret doit correspondre à `keys/mire-addons-signing.pub.pem`. Écrit aussi `dist/index.json`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createPublicKey } from 'node:crypto';
import { keyId, loadPrivateKey, loadPublicKey } from './lib/index-file.mjs';
import { isMain, listPluginDirs, readRepositoryConfig, ROOT } from './lib/plugins.mjs';
import { publishIndex, publishPackages } from './lib/publish.mjs';
import { GitHubStore } from './lib/store.mjs';
import { readPacked } from './pack.mjs';

const KEY_VAR = 'MIRE_ADDONS_SIGNING_KEY';
/** Clé publique officielle versionnée ; la CI relit l'index publié avec elle. */
export const COMMITTED_KEY = path.join(ROOT, 'keys', 'mire-addons-signing.pub.pem');

/** Clé privée lue dans l'environnement ; erreur explicite si le secret manque. */
export function signingKeyFromEnv(env = process.env) {
  const pem = env[KEY_VAR];
  if (!pem || !pem.trim()) {
    throw new Error(
      `Le secret ${KEY_VAR} est absent : la publication est impossible. Créez la paire de clés (README, « Clé de signature »), ` +
        'puis rangez la clé privée dans Settings → Secrets and variables → Actions du dépôt. Validation, build et tests ne sont pas concernés.',
    );
  }
  return loadPrivateKey(pem);
}

/**
 * La clé publique tirée du secret doit être identique à la clé officielle versionnée (`keys/`). Sinon on s'arrête
 * avant de signer : un index signé par une autre clé serait rejeté par Mire. Seules les empreintes (publiques) sont
 * citées, jamais la clé privée.
 */
export async function checkCommittedKey(privateKey, file = COMMITTED_KEY) {
  const name = path.relative(ROOT, file) || file;
  let committed;
  try {
    committed = loadPublicKey(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`La clé publique versionnée ${name} est illisible : ${err.message}`);
    throw new Error(`La clé publique officielle ${name} est absente du dépôt : index non signé, rien n'est publié.`);
  }
  const fromSecret = keyId(createPublicKey(privateKey));
  if (fromSecret !== keyId(committed)) {
    throw new Error(
      `La clé du secret ${KEY_VAR} (empreinte ${fromSecret}) n'est pas la clé publique versionnée ${name} (empreinte ${keyId(committed)}) : ` +
        'index non signé, rien n\'est publié. Rangez dans le secret la clé privée qui correspond à la clé versionnée, ou changez la clé versionnée par une PR si la clé a été remplacée.',
    );
  }
  return fromSecret;
}

function storeFromEnv() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('GITHUB_REPOSITORY est absent (propriétaire/dépôt).');
  return new GitHubStore({ repo, target: process.env.GITHUB_SHA });
}

const USAGE = 'Usage : node scripts/publish.mjs packages <dossier des paquets construits> | index';

async function main([step, from]) {
  const { official, name } = await readRepositoryConfig();
  if (step === 'packages') {
    if (!from) throw new Error(USAGE);
    const built = await readPacked(path.resolve(from), await listPluginDirs(), { official });
    const store = storeFromEnv();
    await publishPackages({ store, built, log: console.log });
    return;
  }
  if (step !== 'index') throw new Error(USAGE);
  const privateKey = signingKeyFromEnv();
  await checkCommittedKey(privateKey);
  const store = storeFromEnv();
  const signed = await publishIndex({ store, privateKey, official, repositoryName: name, log: console.log });
  await mkdir(path.join(ROOT, 'dist'), { recursive: true });
  await writeFile(path.join(ROOT, 'dist', 'index.json'), `${JSON.stringify(signed, null, 2)}\n`);
  console.log(`Index : ${store.urls.index}`);
}

if (isMain(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    // Annotation GitHub Actions : le message apparaît en tête du résumé du job.
    console.error(`::error::${err.message.replace(/\n/g, '%0A')}`);
    process.exitCode = 1;
  }
}
