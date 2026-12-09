/**
 * Gestion des textes localisés du thème, compilés dans `./catalogs.mjs` lors de la construction.
 */
import { CATALOGS } from './catalogs.mjs';

let currentLanguage = 'en';

/** Normalise un code langue (`fr-FR` -> `fr`) et sélectionne le catalogue disponible. */
export function useLanguage(code) {
  const base = String(code || 'en')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  currentLanguage = Object.hasOwn(CATALOGS, base) ? base : 'en';
  return currentLanguage;
}

/** Retourne le code langue actif. */
export function currentLang() {
  return currentLanguage;
}

/** Lit un chemin pointé (`osd.channel`) dans un arbre de messages. */
function lookup(tree, key) {
  let node = tree;
  for (const part of String(key).split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Traduit `key` avec repli sur l'anglais et remplacement des variables `{nom}`. */
export function t(key, vars = {}) {
  const template = lookup(CATALOGS[currentLanguage], key) ?? lookup(CATALOGS.en, key) ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name) =>
    Object.hasOwn(vars, name) && vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : `{${name}}`,
  );
}
