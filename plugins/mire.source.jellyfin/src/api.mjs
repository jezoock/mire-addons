/**
 * Lecture de la bibliothèque d'un serveur Jellyfin ou Emby : des requêtes `GET /Items` (liste paginée, lecture seule ;
 * aucune autre requête n'est envoyée au serveur).
 *
 * Mire n'accorde au plugin que l'adresse saisie par l'utilisateur (origine exacte, sous son chemin) et ajoute lui-même
 * la clé d'API du serveur (`X-Emby-Token`) aux requêtes `GET` sous cette adresse : le plugin ne la voit jamais et ne
 * la met dans aucune adresse.
 */

/** Éléments demandés par page. */
export const PAGE_SIZE = 200;
/** Pages demandées au plus par analyse (borne du cœur : 150 000 éléments). */
export const MAX_PAGES = 800;
/** Délai d'une requête (un serveur qui fait ses calculs peut être lent). */
export const PAGE_TIMEOUT = 30000;
/** Taille maximale d'une réponse (Mire permet 64 Mio au plus). */
export const MAX_BYTES = 32 * 1024 * 1024;

/** Types d'éléments du serveur, par type de média de Mire. */
export const ITEM_TYPES = {
  video: ['Movie', 'Episode', 'Video', 'MusicVideo'],
  audio: ['Audio'],
};

/** Ce qu'on demande de chaque élément : de quoi le nommer, le classer et le lire. */
export const FIELDS = ['MediaSources', 'ProductionYear'].join(',');

/** Préfixes possibles de l'API : Jellyfin répond à la racine ; Emby répond sous `/emby`, et souvent à la racine aussi. */
const PREFIXES = ['', '/emby'];

/** Adresse de base du serveur : origine et chemin saisis, sans barre finale, requête ni fragment. */
export function rootOf(url) {
  const u = new URL(url);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** Raison d'un échec de la première requête (code de réponse, clé, renvoi ailleurs, serveur injoignable). */
function reasonOf(err, t) {
  if (err?.status === 401) return t('unauthorized');
  if (err?.status) return t('status', { status: String(err.status) });
  if (err?.code === 'refused') return t('elsewhere');
  if (err?.code === 'notJellyfin') return t('notJellyfin');
  return t('unreachable');
}

/** Adresse d'une page de la liste. */
export function itemsUrl(root, prefix, types, start) {
  const q = new URLSearchParams({
    Recursive: 'true',
    IncludeItemTypes: types.join(','),
    Fields: FIELDS,
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    StartIndex: String(start),
    Limit: String(PAGE_SIZE),
    EnableTotalRecordCount: 'true',
  });
  return `${root}${prefix}/Items?${q}`;
}

async function getPage(http, url) {
  const res = await http.request(url, { method: 'GET', headers: { Accept: 'application/json' }, timeout: PAGE_TIMEOUT, maxBytes: MAX_BYTES });
  if (res.status < 200 || res.status > 299) throw Object.assign(new Error(`status ${res.status}`), { status: res.status });
  let body;
  try {
    body = JSON.parse(res.text);
  } catch {
    body = null;
  }
  // Une page web ordinaire (200 sans JSON) : l'adresse n'est pas un serveur Jellyfin ou Emby.
  if (!body || !Array.isArray(body.Items)) throw Object.assign(new Error('not jellyfin'), { code: 'notJellyfin' });
  return body;
}

/**
 * Parcourt tous les éléments des `types` du serveur ; `onItems(items, prefix)` reçoit chaque page. La première page
 * inaccessible lève une erreur au message affichable (Mire la montre dans l'état de la source, garde l'analyse
 * précédente et laisse le plugin actif) ; une page suivante inaccessible aussi, plutôt que de rendre une liste
 * tronquée que le catalogue prendrait pour complète.
 */
export async function listItems(http, root, types, onItems, { t, maxPages = MAX_PAGES } = {}) {
  let prefix = null;
  let start = 0;
  for (let page = 0; page < maxPages; page++) {
    let body;
    try {
      if (prefix === null) {
        // Première page : sans préfixe, puis sous `/emby` si le serveur répond « introuvable ».
        for (const p of PREFIXES) {
          try {
            body = await getPage(http, itemsUrl(root, p, types, start));
            prefix = p;
            break;
          } catch (err) {
            if (err?.status !== 404 || p === PREFIXES[PREFIXES.length - 1]) throw err;
          }
        }
      } else {
        body = await getPage(http, itemsUrl(root, prefix, types, start));
      }
    } catch (err) {
      throw new Error(reasonOf(err, t));
    }
    if (!body.Items.length) return;
    if (!onItems(body.Items, prefix)) return;
    start += body.Items.length;
    if (start >= (Number.isFinite(body.TotalRecordCount) ? body.TotalRecordCount : start)) return;
  }
}
