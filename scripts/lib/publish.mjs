/**
 * Chaîne de publication, commune à la CI (Releases GitHub) et aux essais (dossier local) :
 *
 * 1. chaque paquet construit est publié s'il est nouveau ; une version déjà publiée doit avoir exactement le même
 *    contenu (sinon : changer la version) ;
 * 2. tous les paquets publiés, anciens compris, sont relus : manifeste validé, étiquette cohérente, empreinte
 *    calculée sur les octets téléchargés ;
 * 3. aucune version de l'index précédent n'a changé d'empreinte ;
 * 4. l'index est construit d'après ce qui a été relu, vérifié, signé, sa signature contrôlée, puis publié.
 *
 * La CI construit les paquets dans un job en lecture seule (`construire`), fait l'étape 1 dans un job sans clé qui
 * ne construit rien (`publishPackages`), et les étapes 2 à 4 dans le seul job qui a la clé, qui ne construit rien
 * non plus (`publishIndex`) : aucun job qui écrit n'exécute de code tiers.
 *
 * Rien n'est signé sans avoir été relu depuis l'endroit où les clients le téléchargeront.
 */
import { createPublicKey } from 'node:crypto';
import { buildIndex, checkIndexContent, readPackage, sha256, signIndex, verifyIndex, versionEntry } from './index-file.mjs';
import { packageFileName, parseReleaseTag, releaseTag } from './plugins.mjs';
import { INDEX_FILE, INDEX_TAG } from './store.mjs';
import { readTgz } from './tar.mjs';

/** Même contenu : mêmes chemins, mêmes octets. */
export function sameContent(a, b) {
  if (a.length !== b.length) return false;
  const byPath = new Map(b.map((f) => [f.path, f.data]));
  return a.every((f) => byPath.get(f.path)?.equals(f.data));
}

async function publishBuilt(store, releases, pkg, log) {
  const tag = releaseTag(pkg.id, pkg.version);
  const existing = releases.find((r) => r.tag === tag);
  if (existing) {
    if (!existing.assets.includes(pkg.file)) throw new Error(`La Release ${tag} existe sans le paquet ${pkg.file} : corrigez-la à la main.`);
    const published = readTgz(await store.download(tag, pkg.file));
    if (!sameContent(pkg.files, published)) {
      throw new Error(`${pkg.id} ${pkg.version} est déjà publié avec un autre contenu : augmentez « version » dans son mire-plugin.json.`);
    }
    log(`= ${tag} déjà publié, contenu identique.`);
    return;
  }
  const notes = `${pkg.id} ${pkg.version}\n\nsha256 : \`${pkg.sha256}\``;
  await store.createRelease(tag, pkg.file, pkg.tgz, notes);
  const back = await store.download(tag, pkg.file);
  if (sha256(back) !== pkg.sha256) throw new Error(`${tag} : le paquet relu après publication n'a pas l'empreinte attendue.`);
  log(`+ ${tag} publié (sha256 ${pkg.sha256}).`);
}

/** Relit un paquet publié et rend son entrée d'index. */
async function entryFor(store, tag, assets, official) {
  const { id, version } = parseReleaseTag(tag);
  const file = packageFileName(id, version);
  if (!assets.includes(file)) throw new Error(`La Release ${tag} n'a pas de paquet ${file}.`);
  const data = await store.download(tag, file);
  const { manifest, catalogs } = readPackage(readTgz(data), { id, version, official });
  return { id, entry: versionEntry({ manifest, catalogs, url: store.urls.asset(tag, file), sha: sha256(data), size: data.length }) };
}

/**
 * Étape « paquets » (job `publier` de la CI : aucune clé, aucune construction) : publie chaque paquet de `built`
 * (sortie de `packAll`, ou de `readPacked` pour les paquets reçus du job `construire`) qui est nouveau ; une version
 * déjà publiée doit avoir exactement le même contenu.
 */
export async function publishPackages({ store, built, log = () => {} }) {
  const before = await store.releases();
  for (const pkg of built) await publishBuilt(store, before, pkg, log);
}

/**
 * Une version publiée ne change jamais : chaque version de l'index précédent (vérifié avec la clé du dépôt) encore
 * publiée doit garder la même empreinte et la même taille. Une version absente a été retirée exprès (sa Release
 * supprimée) : on le signale seulement.
 */
export function checkAgainstPrevious(previous, versions, log = () => {}) {
  const now = new Map(versions.map(({ id, entry }) => [`${id}@${entry.version}`, entry.package]));
  const changed = [];
  for (const p of previous.plugins) {
    for (const v of p.versions) {
      const tag = `${p.id}@${v.version}`;
      const pkg = now.get(tag);
      if (!pkg) log(`- ${tag} n'est plus publié (Release supprimée) : retiré de l'index.`);
      else if (pkg.sha256 !== v.package.sha256 || pkg.size !== v.package.size) changed.push(tag);
    }
  }
  if (changed.length) {
    throw new Error(
      `Paquet(s) publié(s) modifié(s) depuis l'index précédent : ${changed.join(', ')}. Une version publiée ne change jamais : ` +
        'rétablissez le paquet d\'origine, ou supprimez sa Release et publiez une nouvelle version.',
    );
  }
}

/** Index actuellement publié, vérifié avec `publicKey` ; null s'il n'y en a pas encore. */
export async function previousIndex(store, publicKey) {
  const release = (await store.releases()).find((r) => r.tag === INDEX_TAG);
  if (!release?.assets.includes(INDEX_FILE)) return null;
  const data = await store.download(INDEX_TAG, INDEX_FILE);
  try {
    return verifyIndex(JSON.parse(data.toString('utf8')), publicKey);
  } catch (err) {
    throw new Error(
      `L'index publié ne se vérifie pas avec la clé du dépôt (${err.message}). Si la clé a été changée exprès, supprimez l'asset ` +
        `${INDEX_FILE} de la Release « ${INDEX_TAG} » puis relancez la publication.`,
    );
  }
}

/**
 * Étape « index » (job `signer` de la CI : la clé, aucune construction ni code tiers) : relit tous les paquets
 * publiés, vérifie qu'aucune version de l'index précédent n'a changé, construit, vérifie, signe et publie l'index.
 * Rend l'index signé.
 */
export async function publishIndex({ store, privateKey, official, repositoryName, now = new Date(), log = () => {} }) {
  const publicKey = createPublicKey(privateKey);
  const previous = await previousIndex(store, publicKey);
  if (!previous) log('Aucun index publié jusqu\'ici : première publication.');
  const releases = (await store.releases()).filter((r) => parseReleaseTag(r.tag));
  const versions = [];
  for (const r of releases) versions.push(await entryFor(store, r.tag, r.assets, official));
  if (previous) checkAgainstPrevious(previous, versions, log);
  const repository = { name: repositoryName, source: store.urls.source, index: store.urls.index };
  const index = buildIndex({ repository, generated: now.toISOString(), versions });
  const errors = checkIndexContent(index, { official });
  if (errors.length) throw new Error(`Index refusé :\n- ${errors.join('\n- ')}`);
  const signed = signIndex(index, privateKey);
  verifyIndex(signed, publicKey);
  await store.publishIndex(Buffer.from(`${JSON.stringify(signed, null, 2)}\n`));
  log(`Index signé publié : ${versions.length} version(s), clé ${signed.signature.keyId}.`);
  return signed;
}

/** Les deux étapes à la suite (essais locaux, `npm run index:test`). Rend l'index signé. */
export async function publish({ store, built, privateKey, official, repositoryName, now, log = () => {} }) {
  await publishPackages({ store, built, log });
  return publishIndex({ store, privateKey, official, repositoryName, now, log });
}
