/**
 * Ce que le code d'un plugin peut importer, vérifié sur le contenu du paquet (la sortie construite pour un plugin qui
 * a une construction) en suivant les imports depuis chaque `main`, comme Mire les chargera :
 *
 * - niveau `code` : le module tourne dans un Worker de l'hôte isolé, sans Node ni `node_modules`, servi par
 *   `mire-plugin://<id>/` ; seuls les imports relatifs vers un fichier du paquet fonctionnent. Une dépendance npm
 *   doit donc être intégrée par la construction ; `require` n'existe pas ;
 * - niveau `privileged` : le module est importé par Node dans le processus principal ; s'ajoutent les modules de
 *   Node (`node:fs`…) et `electron`. Il n'y a pas de `node_modules` à côté du paquet : un autre nom de paquet échoue.
 *
 * Le SDK ne fait pas ce contrôle (il ne lit que le manifeste et la présence des fichiers). Ce n'est pas la barrière de
 * sécurité (c'est l'hôte isolé de Mire) : c'est l'assurance qu'un paquet publié pourra se charger.
 */
import { spawnSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredFiles } from '@mire/plugin-sdk';

const PARSER = fileURLToPath(new URL('./parse-modules.mjs', import.meta.url));
const JS = /\.(m?js)$/;
const NODE_BUILTINS = new Set(builtinModules);

const issue = (code, where, message) => ({ code, path: where, message });

/** Imports statiques des modules `sources` ({ chemin: texte }), lus par le moteur de Node dans un processus à part. */
export function parseModules(sources) {
  if (Object.keys(sources).length === 0) return {};
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', PARSER], {
    input: JSON.stringify(sources),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`Analyse des modules impossible : ${r.stderr.trim() || `code ${r.status}`}`);
  return JSON.parse(r.stdout);
}

/**
 * Appels `import(…)` et `require(…)` (`__require` : forme laissée par esbuild), cherchés dans le texte : le moteur ne
 * les liste pas. Approximatif (un commentaire qui en contient compte aussi), donc prudent.
 */
const DYNAMIC_IMPORT = /(?<![\w$.])import\s*\(\s*(?:(['"])([^'"\n]*)\1\s*\)|(?![\s'"]))/g;
const REQUIRE = /(?<![\w$.])(?:__)?require\s*\(\s*(?:(['"])([^'"\n]*)\1|(?![\s'"]))/g;

/** Spécificateur permis hors des imports relatifs, selon le niveau. */
function externalAllowed(spec, level) {
  if (level !== 'privileged') return false;
  if (spec === 'electron') return true;
  return spec.startsWith('node:') ? NODE_BUILTINS.has(spec.slice(5)) || NODE_BUILTINS.has(spec) : NODE_BUILTINS.has(spec);
}

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');

/**
 * Vérifie le graphe des modules des `main` du manifeste dans les fichiers du paquet ({ path, data }). Rend
 * { issues, warnings }.
 */
export function checkModules(files, manifest) {
  const level = manifest.level;
  const issues = [];
  const warnings = [];
  if (level !== 'code' && level !== 'privileged') return { issues, warnings };
  const byPath = new Map(files.map((f) => [f.path, f.data]));
  const sources = {};
  for (const f of files) if (JS.test(f.path)) sources[f.path] = f.data.toString('utf8');
  const parsed = parseModules(sources);

  const mains = declaredFiles(manifest).filter((d) => d.path.endsWith('.main'));
  const seen = new Set();
  const queue = [];
  const visit = (file, from) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!byPath.has(file)) {
      issues.push(issue('module-missing', from, `${file} est importé mais n'est pas dans le paquet (« files »).`));
      return;
    }
    if (!JS.test(file)) {
      issues.push(issue('module-type', from, `${file} : un module de plugin est un fichier .mjs ou .js (ESM).`));
      return;
    }
    queue.push(file);
  };
  for (const m of mains) visit(m.file, m.path);

  const refuse = (file, spec, kind) => {
    const why =
      level === 'code'
        ? 'un plugin « code » tourne sans Node ni node_modules : intégrez la dépendance par la construction (bundle), ou importez un fichier relatif du paquet'
        : 'pas de node_modules à côté du paquet : intégrez la dépendance par la construction (bundle) ; seuls les modules de Node et electron sont fournis';
    issues.push(issue(kind === 'require' ? 'module-require' : 'module-import', file, `${kind === 'require' ? 'require' : 'import'} « ${spec} » : ${why}.`));
  };
  const follow = (file, spec, kind) => {
    if (isRelative(spec)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec.replace(/[?#].*$/, '')));
      if (target.startsWith('../')) issues.push(issue('module-outside', file, `import « ${spec} » : hors du paquet.`));
      else visit(target, file);
    } else if (!externalAllowed(spec, level)) refuse(file, spec, kind);
  };

  while (queue.length) {
    const file = queue.shift();
    const p = parsed[file];
    if (p.error) {
      issues.push(issue('module-syntax', file, `Module ESM illisible : ${p.error}`));
      continue;
    }
    for (const spec of p.specifiers) follow(file, spec, 'import');
    const text = sources[file];
    for (const m of text.matchAll(DYNAMIC_IMPORT)) {
      if (m[2] !== undefined) follow(file, m[2], 'import');
      else warnings.push(`${file} : import() d'une adresse calculée, non vérifiable ; elle doit rester relative au paquet.`);
    }
    if (level === 'privileged' && /(?<![\w$.])__require\s*\(/.test(text) && !/\bcreateRequire\b/.test(text)) {
      warnings.push(`${file} : __require() sans createRequire : un module ESM n'a pas de require, l'appel échouera. Bannière esbuild : import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);`);
    }
    for (const m of text.matchAll(REQUIRE)) {
      if (level === 'code') issues.push(issue('module-require', file, 'require() n\'existe pas dans l\'hôte isolé d\'un plugin « code » : construisez un module ESM.'));
      else if (m[2] !== undefined) follow(file, m[2], 'require');
      if (level === 'code') break;
    }
  }
  return { issues, warnings };
}
