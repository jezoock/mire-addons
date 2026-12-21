/**
 * Lecture d'un serveur Plex : seulement des requêtes `GET`, réponses demandées en JSON. Mire n'accorde au plugin que
 * l'adresse saisie par l'utilisateur (origine exacte, sous son chemin) et ajoute lui-même l'en-tête `X-Plex-Token` aux
 * requêtes sous cette adresse : le plugin ne voit jamais le jeton et n'en met jamais dans une adresse.
 */

/** Fiches demandées par requête : une réponse reste petite et rapide. */
export const PAGE_SIZE = 500;
/** Requêtes au plus pour une même liste (150 000 fiches). */
export const MAX_PAGES = 300;
/** Délai d'une requête. */
export const PAGE_TIMEOUT = 30000;
/** Taille maximale d'une réponse (Mire permet 64 Mio au plus). */
export const MAX_BYTES = 32 * 1024 * 1024;

/** Adresse du serveur, sans paramètres ni fragment, avec sa barre finale (un serveur derrière un relais a un chemin). */
export function baseOf(url) {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u;
}

/** Séparateurs encodés (`%2f`, `%5c`) : Mire n'accorde pas de telles adresses. */
const ENCODED_SEPARATOR = /%2f|%5c/i;

/**
 * Adresse d'un chemin donné par le serveur (`/library/parts/…`), sous celle du serveur ; `null` sinon. Les paramètres
 * sont retirés : aucune adresse ne peut porter de jeton.
 */
export function addressOf(base, key) {
  if (typeof key !== 'string' || !key.startsWith('/')) return null;
  let u;
  try {
    u = new URL(key.replace(/^\/+/, ''), base);
  } catch {
    return null;
  }
  u.search = '';
  u.hash = '';
  if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname) || ENCODED_SEPARATOR.test(u.pathname)) return null;
  return u.href;
}

const failure = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

/** Contenu (`MediaContainer`) d'une réponse, en JSON ; lève une erreur qui porte sa raison. */
export async function container(http, url, headers = {}) {
  const res = await http.request(url, { headers: { Accept: 'application/json', ...headers }, timeout: PAGE_TIMEOUT, maxBytes: MAX_BYTES });
  if (res.status < 200 || res.status > 299) throw failure('status', { status: res.status });
  let found;
  try {
    found = JSON.parse(res.text)?.MediaContainer;
  } catch {
    found = null;
  }
  if (!found || typeof found !== 'object') throw failure('notPlex');
  return found;
}

/** Toutes les fiches d'une liste, demandée page par page (en-têtes de pagination de Plex). */
export async function listAll(http, url, onItems, { pageSize = PAGE_SIZE, maxPages = MAX_PAGES } = {}) {
  let start = 0;
  for (let page = 0; page < maxPages; page++) {
    const found = await container(http, url, { 'X-Plex-Container-Start': String(start), 'X-Plex-Container-Size': String(pageSize) });
    const items = Array.isArray(found.Metadata) ? found.Metadata : [];
    onItems(items);
    start += items.length;
    const total = Number(found.totalSize);
    if (!items.length || (Number.isFinite(total) ? start >= total : items.length !== pageSize)) return;
  }
}

/** Message affichable d'un échec : jeton, code de réponse, pas un serveur Plex, renvoi ailleurs, serveur injoignable. */
export function reasonOf(err, t, { first }) {
  if (err?.status === 401) return t('unauthorized');
  // La première adresse (la liste des bibliothèques) n'existe que sur un serveur Plex.
  if (err?.code === 'notPlex' || (first && err?.status === 404)) return t('notPlex');
  if (err?.status) return t('status', { status: String(err.status) });
  if (err?.code === 'refused') return t('elsewhere');
  return t('unreachable');
}
