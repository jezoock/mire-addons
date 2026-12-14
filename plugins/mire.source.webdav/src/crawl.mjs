/**
 * Parcours d'un stockage WebDAV : chaque dossier est listé par une requête `PROPFIND` de profondeur 1 (lecture seule :
 * aucune autre requête n'est envoyée au serveur). La réponse (« multistatus », XML) donne, pour chaque entrée, son
 * adresse (`href`, relative ou absolue, encodée) et si c'est un dossier (`resourcetype/collection`).
 *
 * Mire n'accorde au plugin que l'adresse saisie par l'utilisateur (origine exacte, sous son chemin) et ajoute lui-même
 * l'identifiant et le mot de passe aux requêtes sous cette adresse : le plugin n'en voit jamais.
 */

/** Dossiers listés au plus par emplacement. */
export const MAX_PAGES = 400;
/** Délai d'une requête. */
export const PAGE_TIMEOUT = 15000;
/** Taille maximale d'une réponse (Mire permet 64 Mio au plus) : un dossier de plusieurs milliers de fichiers. */
export const MAX_BYTES = 32 * 1024 * 1024;

/** Ce qu'on demande : le type de chaque entrée, rien d'autre. */
export const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>';

/** Décodage d'un segment d'adresse, tel quel s'il est mal encodé. */
export function safeDecode(x) {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Texte XML : CDATA gardé tel quel, entités décodées. */
function xmlText(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, c) => c.replace(/&/g, '&#38;'))
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, dec, hex, name) => {
      if (name) return ENTITIES[name] ?? m;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .trim();
}

// Les préfixes d'espace de noms varient (`d:`, `D:`, aucun, `ns0:`…) : on ne s'attache qu'au nom local.
const RESPONSE = /<(?:[\w.-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?response\s*>/gi;
const HREF = /<(?:[\w.-]+:)?href(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?href\s*>/i;
const RESOURCETYPE = /<(?:[\w.-]+:)?resourcetype(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?resourcetype\s*>/i;
const COLLECTION = /<(?:[\w.-]+:)?collection\b/i;

/** Entrées d'une réponse « multistatus » : `{ href, collection }` (`href` décodé du XML, toujours encodé comme adresse). */
export function parseMultistatus(xml) {
  const out = [];
  for (const m of String(xml).matchAll(RESPONSE)) {
    const href = HREF.exec(m[1]);
    if (!href) continue;
    const type = RESOURCETYPE.exec(m[1]);
    out.push({ href: xmlText(href[1]), collection: !!type && COLLECTION.test(type[1]) });
  }
  return out;
}

/** Séparateurs encodés (`%2f`, `%5c`) : Mire n'accorde pas de telles adresses, on ne les propose donc pas. */
const ENCODED_SEPARATOR = /%2f|%5c/i;

const withSlash = (path) => (path.endsWith('/') ? path : `${path}/`);

/**
 * Sous-dossiers à lister et fichiers d'un dossier, d'après sa réponse. Une entrée hors du dossier de départ (autre
 * origine, chemin au-dessus ou à côté) est ignorée, comme le dossier lui-même.
 */
export function entriesOf(xml, dirUrl, base) {
  const dirPath = withSlash(new URL(dirUrl).pathname);
  const dirs = [];
  const files = [];
  for (const { href, collection } of parseMultistatus(xml)) {
    let u;
    try {
      u = new URL(href, dirUrl);
    } catch {
      continue;
    }
    u.hash = '';
    u.search = '';
    if (u.origin !== base.origin || ENCODED_SEPARATOR.test(u.pathname)) continue;
    const path = collection ? withSlash(u.pathname) : u.pathname;
    if (!path.startsWith(base.pathname)) continue;
    if (collection) {
      if (path !== dirPath && path.startsWith(dirPath)) {
        u.pathname = path;
        dirs.push(u.href);
      }
    } else if (path.startsWith(dirPath)) files.push(u);
  }
  return { dirs, files };
}

/** Raison d'un échec de la première requête (code de réponse, identifiants, renvoi ailleurs, serveur injoignable). */
function reasonOf(err, t) {
  if (err?.status === 401) return t('unauthorized');
  if (err?.status) return t('status', { status: String(err.status) });
  if (err?.code === 'refused') return t('elsewhere');
  if (err?.code === 'notWebdav') return t('notWebdav');
  return t('unreachable');
}

/**
 * Parcourt les dossiers sous `startUrl` ; `onDir(dirUrl, dirName, files)` reçoit les fichiers de chaque dossier. Le
 * premier dossier inaccessible lève une erreur au message affichable (Mire le montre dans l'état de la source, garde
 * l'analyse précédente et laisse le plugin actif) ; un sous-dossier inaccessible est passé.
 */
export async function crawl(http, startUrl, onDir, { t, maxPages = MAX_PAGES } = {}) {
  const base = new URL(withSlash(startUrl));
  const queue = [base.href];
  const seen = new Set();
  let first = true;
  while (queue.length && seen.size < maxPages) {
    const dirUrl = queue.shift();
    if (seen.has(dirUrl)) continue;
    seen.add(dirUrl);
    let xml;
    try {
      const res = await http.request(dirUrl, {
        method: 'PROPFIND',
        headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: PROPFIND_BODY,
        timeout: PAGE_TIMEOUT,
        maxBytes: MAX_BYTES,
      });
      if (res.status < 200 || res.status > 299) throw Object.assign(new Error(`status ${res.status}`), { status: res.status });
      xml = res.text;
      // Une page web ordinaire (200 sans « multistatus ») : l'adresse n'est pas un stockage WebDAV.
      if (first && !parseMultistatus(xml).length) throw Object.assign(new Error('not webdav'), { code: 'notWebdav' });
    } catch (err) {
      if (first) throw new Error(reasonOf(err, t));
      continue;
    }
    first = false;
    const { dirs, files } = entriesOf(xml, dirUrl, base);
    queue.push(...dirs);
    const parts = new URL(dirUrl).pathname.split('/').filter(Boolean);
    await onDir(dirUrl, safeDecode(parts[parts.length - 1] || base.hostname), files);
  }
}
