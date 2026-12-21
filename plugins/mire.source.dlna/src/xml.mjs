/**
 * Lecture minimale et prudente du XML des serveurs (description de l'appareil, réponse SOAP, DIDL-Lite). Aucun
 * analyseur XML complet : on cherche des éléments par leur nom local, en une passe, avec des expressions bornées
 * (un document hostile ne doit pas faire tourner la lecture en temps quadratique).
 *
 * - Un document qui contient une déclaration (`<!DOCTYPE`, `<!ENTITY`, `<!ELEMENT`…) est refusé en entier : ni DTD,
 *   ni entité externe, ni entité définie par le document (« milliard de rires »).
 * - Seules les cinq entités prédéfinies et les références numériques sont décodées, une seule fois ; toute autre
 *   entité reste telle quelle (`&xxe;`). Le texte d'un `<Result>` SOAP (DIDL-Lite échappé) est décodé une fois, puis
 *   lu comme un document à part, avec les mêmes règles.
 * - Taille bornée par l'appelant, nombre d'éléments et longueur des balises bornés ici.
 */

/** Éléments lus au plus par appel (`elements`). */
export const MAX_ELEMENTS = 5000;
/** Longueur maximale d'une balise ouvrante (nom et attributs). */
const MAX_TAG = 8192;

export class XmlRefused extends Error {}

/** Retire les blocs `open … close` (commentaires, instructions) ; un bloc non fermé refuse le document. */
function strip(s, open, close) {
  let out = '';
  let at = 0;
  for (;;) {
    const i = s.indexOf(open, at);
    if (i < 0) return out + s.slice(at);
    const j = s.indexOf(close, i + open.length);
    if (j < 0) throw new XmlRefused('document mal formé');
    out += s.slice(at, i);
    at = j + close.length;
  }
}

/** Refuse un document trop gros ou avec une déclaration (DTD, entité) ; rend le texte sans commentaires ni instructions. */
export function plainXml(text, maxBytes) {
  const s = String(text ?? '');
  if (maxBytes && s.length > maxBytes) throw new XmlRefused('document trop gros');
  if (/<!(?!--|\[CDATA\[)/.test(s)) throw new XmlRefused('déclaration refusée (DTD ou entité)');
  return strip(strip(s, '<!--', '-->'), '<?', '?>');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Décode les entités prédéfinies et numériques, une fois ; le contenu des CDATA est gardé tel quel. */
export function decode(s) {
  return String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (m, cdata, dec, hex, name) => {
    if (cdata !== undefined) return cdata;
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : m;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    // Caractères de contrôle (sauf tabulation et fins de ligne), moitiés de paires et valeurs hors d'Unicode : gardés tels quels.
    if (!(code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0x10ffff)) || (code >= 0xd800 && code <= 0xdfff)) return m;
    return String.fromCodePoint(code);
  });
}

/** Texte d'un élément, décodé, sans balises ni espaces autour, borné. */
export const textOf = (inner, max = 1024) =>
  decode(String(inner ?? '').replace(/<(?!!\[CDATA\[)[^<>]{0,8192}>/g, ''))
    .trim()
    .slice(0, max);

/**
 * Éléments de nom local `name` (préfixe d'espace de noms quelconque) au premier niveau où ils apparaissent :
 * `[{ attrs, inner }]`, `max` au plus. Un élément imbriqué dans un autre du même nom reste dans le `inner` de celui-ci ;
 * un élément vide (`<x/>`) a `inner` vide ; un élément jamais fermé est ignoré.
 */
export function elements(xml, name, max = MAX_ELEMENTS) {
  const s = String(xml ?? '');
  const re = new RegExp(`<(/?)(?:[A-Za-z_][\\w.-]{0,63}:)?${name}(?=[\\s/>])([^<>]{0,${MAX_TAG}})>`, 'g');
  const out = [];
  let depth = 0;
  let start = 0;
  let attrs = '';
  for (const m of s.matchAll(re)) {
    const closing = m[1] === '/';
    const selfClosing = !closing && m[2].endsWith('/');
    if (closing) {
      if (depth === 0) continue;
      depth--;
      if (depth === 0) {
        out.push({ attrs: attributes(attrs), inner: s.slice(start, m.index) });
        if (out.length >= max) break;
      }
    } else if (selfClosing) {
      if (depth === 0) {
        out.push({ attrs: attributes(m[2].slice(0, -1)), inner: '' });
        if (out.length >= max) break;
      }
    } else {
      if (depth === 0) {
        start = m.index + m[0].length;
        attrs = m[2];
      }
      depth++;
    }
  }
  return out;
}

/** Premier élément `name`, ou `null`. */
export const first = (xml, name) => elements(xml, name, 1)[0] ?? null;

/** Texte du premier élément `name` (`''` s'il manque). */
export const firstText = (xml, name, max) => {
  const e = first(xml, name);
  return e ? textOf(e.inner, max) : '';
};

/** Attributs d'une balise, décodés, par nom local (sans préfixe) ; objet sans prototype. */
export function attributes(s) {
  const out = Object.create(null);
  for (const m of String(s).matchAll(/([A-Za-z_][\w.:-]{0,127})\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const local = m[1].includes(':') ? m[1].slice(m[1].lastIndexOf(':') + 1) : m[1];
    if (!(local in out)) out[local] = decode(m[2] ?? m[3]).slice(0, 2048);
  }
  return out;
}

/** Échappement d'un texte placé dans un document XML (corps de la requête SOAP). */
export const escapeXml = (s) =>
  String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
