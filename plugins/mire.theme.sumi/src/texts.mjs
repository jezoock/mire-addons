/**
 * Gestion des langues et traductions de Sumi Pastel, sans requête réseau :
 * s’appuie sur `catalogs.mjs` généré à la construction.
 */
import { CATALOGS } from './catalogs.mjs';

const DEFAULT_LANG = 'en';

/** Lit une clé pointée (`nav.search`) dans un arbre de messages. */
function lookup(tree, key) {
  let node = tree;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return null;
    node = node[part];
  }
  return typeof node === 'string' ? node : null;
}

/** Normalise un code langue (`fr-FR` → `fr`) vers une langue disponible. */
export function normalizeLanguage(lang, available = Object.keys(CATALOGS)) {
  if (typeof lang !== 'string') return DEFAULT_LANG;
  const cleaned = lang.trim().replace(/_/g, '-').toLowerCase();
  if (!cleaned) return DEFAULT_LANG;
  const list = available.length ? available : [DEFAULT_LANG];
  if (list.includes(cleaned)) return cleaned;
  const base = cleaned.split('-')[0];
  if (base && list.includes(base)) return base;
  return list.includes(DEFAULT_LANG) ? DEFAULT_LANG : list[0];
}

/** Crée une fonction `t(key, vars)` avec repli sur l’anglais et remplacement des `{var}`. */
export function createTranslator(lang, catalogs = CATALOGS) {
  const safeCatalogs = catalogs && typeof catalogs === 'object' ? catalogs : {};
  const available = Object.keys(safeCatalogs);
  const code = normalizeLanguage(lang, available);
  const primary = safeCatalogs[code];
  const fallback = safeCatalogs[DEFAULT_LANG];

  function t(key, vars) {
    if (typeof key !== 'string' || !key) return '';
    const template = lookup(primary, key) ?? lookup(fallback, key) ?? key;
    if (!vars || typeof vars !== 'object') return template;
    return template.replace(/\{(\w+)\}/g, (full, name) => (
      Object.hasOwn(vars, name) && vars[name] !== undefined && vars[name] !== null
        ? String(vars[name])
        : full
    ));
  }

  t.lang = code;
  return t;
}

/** Retourne la forme singulière lorsque `count === 1`, sinon la forme plurielle `{count}`. */
export function formatCount(t, singularKey, pluralKey, count) {
  const n = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  if (typeof t !== 'function') return String(n);
  return n === 1 ? t(singularKey) : t(pluralKey, { count: n });
}

/** Applique les traductions aux éléments portant `data-i18n*` dans `root`. */
export function applyTranslations(root, t) {
  if (!root || typeof root.querySelectorAll !== 'function' || typeof t !== 'function') return;

  for (const el of root.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  }
  for (const el of root.querySelectorAll('[data-i18n-aria]')) {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  }
}
