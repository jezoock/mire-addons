/**
 * Dépendances npm : règles du `package.json` d'un plugin, et contrôle du verrou (`package-lock.json` de la racine,
 * commun à tous les espaces de travail) et des scripts d'installation permis (`install-scripts.json`).
 *
 * - `dependencies` : ce que la construction intègre au paquet (le code livré, à auditer) ; `devDependencies` : les
 *   outils (construction, tests), jamais livrés. Le paquet ne contient jamais `node_modules` : une dépendance n'est
 *   utilisable que si la construction l'intègre (bundle) ;
 * - versions exactes, prises sur le registre npm (pas de plage, d'adresse git, de fichier ni de lien) ;
 * - un plugin `data` n'a aucune dépendance (rien ne s'y exécute) ; un plugin qui a des `dependencies` a un script
 *   `build`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Le SDK, relié depuis `sdk/` : seule dépendance de tout plugin, et seule à ne pas venir du registre. */
export const SDK_NAME = '@mire/plugin-sdk';
const REGISTRY = 'https://registry.npmjs.org/';
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const REFUSED_FIELDS = ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'];

const issue = (code, where, message) => ({ code, path: where, message });
const entries = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o) : []);

/** Règles de dépendances du `package.json` d'un plugin de niveau `level`. */
export function checkPluginDependencies(pkg, level) {
  const issues = [];
  for (const field of REFUSED_FIELDS) {
    if (pkg[field] !== undefined) issues.push(issue('dependency-field', `package.json#${field}`, `« ${field} » n'est pas permis : « dependencies » (intégré par la construction) ou « devDependencies » (outils).`));
  }
  for (const field of ['dependencies', 'devDependencies']) {
    if (pkg[field] !== undefined && (typeof pkg[field] !== 'object' || pkg[field] === null || Array.isArray(pkg[field]))) {
      issues.push(issue('dependency-field', `package.json#${field}`, `« ${field} » est un objet { nom: version }.`));
    }
    for (const [name, spec] of entries(pkg[field])) {
      if (name === SDK_NAME) continue;
      if (typeof spec !== 'string' || !EXACT.test(spec)) {
        issues.push(issue('dependency-version', `package.json#${field}.${name}`, `Version exacte du registre npm attendue (1.2.3), pas « ${spec} » : le verrou et l'audit portent sur une version précise.`));
      }
    }
  }
  const runtime = entries(pkg.dependencies).filter(([n]) => n !== SDK_NAME);
  const tools = entries(pkg.devDependencies).filter(([n]) => n !== SDK_NAME);
  if (level === 'data' && runtime.length + tools.length > 0) {
    issues.push(issue('dependency-in-data', 'package.json#dependencies', 'Un plugin de niveau « data » ne contient que des fichiers de données : aucune dépendance npm.'));
  }
  if (runtime.length > 0 && typeof pkg.scripts?.build !== 'string') {
    issues.push(issue('build-missing', 'package.json#scripts.build', 'Des « dependencies » sans script « build » : le paquet ne contient pas node_modules, la construction doit les intégrer.'));
  }
  if (Array.isArray(pkg.files) && pkg.files.some((f) => typeof f === 'string' && f.split('/').includes('node_modules'))) {
    issues.push(issue('packaged-node-modules', 'package.json#files', 'node_modules ne part jamais dans un paquet : la construction intègre ce qui sert.'));
  }
  return issues;
}

/** Le paquet ne contient aucun fichier sous un dossier `node_modules`. */
export function checkPackagedFiles(files) {
  return files
    .filter((f) => f.path.split('/').includes('node_modules'))
    .slice(0, 1)
    .map((f) => issue('packaged-node-modules', 'package.json#files', `${f.path} : node_modules ne part jamais dans un paquet.`));
}

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

/**
 * Verrou de la racine et scripts d'installation : chaque paquet téléchargé vient du registre npm avec son empreinte
 * sha512 ; chaque paquet qui a un script d'installation figure dans `install-scripts.json`, avec la décision
 * (`run`) et sa raison ; cette liste ne cite que des paquets du verrou. Rend une liste de messages d'erreur.
 */
export async function checkLockfile(root) {
  const errors = [];
  const lock = await readJson(path.join(root, 'package-lock.json')).catch((err) => ({ __error: err.message }));
  if (lock.__error) return [`package-lock.json illisible (${lock.__error}) : lancez npm install.`];
  if (lock.lockfileVersion !== 3) errors.push('package-lock.json : lockfileVersion 3 attendu (npm 9 ou plus).');
  const policy = await readJson(path.join(root, 'install-scripts.json')).catch((err) => ({ __error: err.message }));
  if (policy.__error) return [...errors, `install-scripts.json illisible (${policy.__error}).`];
  const withScripts = new Set();
  const names = new Set();
  for (const [where, p] of Object.entries(lock.packages ?? {})) {
    if (!where.includes('node_modules/') || p.link) continue;
    const name = p.name ?? where.slice(where.lastIndexOf('node_modules/') + 'node_modules/'.length);
    names.add(name);
    if (typeof p.resolved !== 'string' || !p.resolved.startsWith(REGISTRY)) errors.push(`${where} : doit venir du registre npm (${REGISTRY}), pas de « ${p.resolved} ».`);
    if (typeof p.integrity !== 'string' || !p.integrity.startsWith('sha512-')) errors.push(`${where} : empreinte sha512 absente du verrou.`);
    if (p.hasInstallScript) withScripts.add(name);
  }
  for (const name of [...withScripts].sort()) {
    if (!Object.hasOwn(policy, name)) {
      errors.push(`${name} a un script d'installation : décidez dans install-scripts.json s'il doit tourner (« run ») et pourquoi (« reason »).`);
    }
  }
  for (const [name, d] of Object.entries(policy)) {
    if (!names.has(name)) errors.push(`install-scripts.json cite ${name}, absent du verrou : retirez-le.`);
    else if (!withScripts.has(name)) errors.push(`install-scripts.json cite ${name}, qui n'a pas de script d'installation : retirez-le.`);
    if (typeof d?.run !== 'boolean' || typeof d.reason !== 'string' || !d.reason.trim()) errors.push(`install-scripts.json, ${name} : « run » (oui/non) et « reason » (texte) sont obligatoires.`);
  }
  return errors;
}

/** Paquets dont le script d'installation doit tourner (`run: true` dans `install-scripts.json`). */
export async function allowedInstallScripts(root) {
  const policy = await readJson(path.join(root, 'install-scripts.json'));
  return Object.entries(policy)
    .filter(([, d]) => d.run === true)
    .map(([name]) => name)
    .sort();
}
