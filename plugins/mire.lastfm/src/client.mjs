/**
 * Client de l'API Last.fm (https://www.last.fm/api, méthodes `album.search` et `album.getinfo`), par le client HTTP du
 * contexte (seuls les hôtes déclarés sont joignables). Il faut une clé d'API, saisie dans les réglages du plugin (`key`,
 * secret) ; Last.fm ne la reçoit que dans l'adresse (paramètre `api_key`, en `https:`). Elle n'apparaît dans aucun
 * message ni aucun journal : les erreurs rendues sont des textes du plugin (`LastfmFailure`), jamais celles du client
 * HTTP (qui citent l'adresse). Aucun en-tête `User-Agent` n'est envoyé : Mire impose le sien, sans donnée personnelle.
 */
import { translator } from './texts.mjs';

export const API = 'https://ws.audioscrobbler.com/2.0/';
/** Hôtes des pochettes : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['lastfm.freetls.fastly.net'];
/** Pochette « vide » de Last.fm (étoile grise), donnée quand l'album n'a pas d'image : elle n'est pas gardée. */
const PLACEHOLDER = '2a96cbd8b46e442fc41c2b86b821562f';

/** Intervalle minimal entre deux requêtes (4 par seconde au plus ; Last.fm tolère environ 5). */
export const INTERVAL_MS = 250;
const TIMEOUT = 12000;

/** Échec attendu (clé refusée, Last.fm injoignable…) : `message` est un texte pour l'utilisateur ; `key` : la clé est en cause. */
export class LastfmFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'LastfmFailure';
    this.key = key;
  }
}

/** Adresse `https:` d'une pochette d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.hostname) && !url.pathname.includes(PLACEHOLDER) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Adresse d'une méthode ; les paramètres vides ou absents sont omis. */
export function lastfmUrl(method, params, key) {
  const url = new URL(API);
  url.searchParams.set('method', method);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  url.searchParams.set('api_key', key);
  url.searchParams.set('format', 'json');
  return url.toString();
}

/** Langue des résumés (code à deux lettres) d'après celle de l'interface ; l'anglais par défaut. */
export function summaryLanguage(locale) {
  const code = String(locale || '').toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2}$/.test(code) ? code : 'en';
}

/**
 * Limiteur : les appels de `run` partent l'un après l'autre, espacés d'au moins `intervalMs`, même lancés ensemble.
 * `now` et `sleep` sont remplaçables (tests : une horloge simulée, sans minuterie réelle).
 */
export function createLimiter(intervalMs, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let next = -Infinity;
  let queue = Promise.resolve();
  return function run(fn) {
    const turn = queue.then(async () => {
      const wait = next - now();
      if (wait > 0) await sleep(wait);
      next = now() + intervalMs;
    });
    // Un appel en échec ne bloque pas les suivants.
    queue = turn.catch(() => {});
    return turn.then(fn);
  };
}

/** Client Last.fm d'un plugin : la clé est relue à chaque requête (un réglage changé joue aussitôt). */
export function createClient(ctx, { intervalMs = INTERVAL_MS, now, sleep } = {}) {
  const t = translator(ctx.locale);
  const limit = createLimiter(intervalMs, { now, sleep });
  const key = () => {
    const v = ctx.settings.get('key');
    return typeof v === 'string' ? v.trim() : '';
  };

  async function request(url) {
    try {
      return await ctx.http.request(url, { method: 'GET', headers: { accept: 'application/json' }, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique, en anglais, et cite l'adresse (donc la clé).
      throw new LastfmFailure(t('unreachable'));
    }
  }

  return {
    t,
    hasKey: () => key() !== '',
    /** Résumés et recherches dans la langue de l'interface. */
    language: () => summaryLanguage(ctx.locale),
    /** JSON d'une méthode ; `null` pour un élément absent (erreur 6 de Last.fm). Lève `LastfmFailure` sinon. */
    async get(method, params) {
      const k = key();
      if (!k) throw new LastfmFailure(t('noKey'), { key: true });
      const res = await limit(() => request(lastfmUrl(method, params, k)));
      let data = null;
      try {
        data = JSON.parse(res.text);
      } catch {
        // Corps illisible : le code HTTP dit déjà ce qu'il faut.
      }
      // Last.fm met son code d'erreur dans le corps (`{ error: 10, message }`), avec un code HTTP variable.
      const code = Number(data?.error);
      if (Number.isFinite(code) && code > 0) {
        if (code === 6) return null;
        if (code === 10 || code === 26 || code === 4) throw new LastfmFailure(t('keyRefused'), { key: true });
        if (code === 29) throw new LastfmFailure(t('busy'));
        if (code === 8 || code === 11 || code === 16) throw new LastfmFailure(t('unreachable'));
        throw new LastfmFailure(t('status', { status: code }));
      }
      if (res.status === 404) return null;
      if (res.status === 429) throw new LastfmFailure(t('busy'));
      if (res.status === 401 || res.status === 403) throw new LastfmFailure(t('keyRefused'), { key: true });
      if (res.status < 200 || res.status > 299) throw new LastfmFailure(t('status', { status: res.status }));
      if (!data || typeof data !== 'object') throw new LastfmFailure(t('unreachable'));
      return data;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof LastfmFailure) return { failure: err.message };
    throw err;
  }
}
