/**
 * Client de l'API Discogs (https://www.discogs.com/developers) par le client HTTP du contexte (seuls les hôtes déclarés
 * sont joignables). Il faut un jeton personnel, saisi dans les réglages du plugin (`token`, secret) ; Discogs le reçoit
 * dans l'en-tête `Authorization`, jamais dans l'adresse. Il n'apparaît dans aucun message ni aucun journal : les erreurs
 * rendues sont des textes du plugin (`DiscogsFailure`), jamais celles du client HTTP. Aucun en-tête `User-Agent` n'est
 * envoyé : Mire impose le sien, sans donnée personnelle. Discogs limite à 60 requêtes par minute avec un jeton : le
 * limiteur espace les requêtes de plus d'une seconde.
 */
import { translator } from './texts.mjs';

export const API = 'https://api.discogs.com';
/** Hôtes des pochettes : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['i.discogs.com'];

/** Intervalle minimal entre deux requêtes (60 par minute au plus, avec une marge). */
export const INTERVAL_MS = 1100;
const TIMEOUT = 12000;

/** Échec attendu (jeton refusé, Discogs injoignable…) : `message` est un texte pour l'utilisateur ; `key` : le jeton est en cause. */
export class DiscogsFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'DiscogsFailure';
    this.key = key;
  }
}

/** Adresse `https:` d'une pochette d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Adresse d'une route ; les paramètres vides ou absents sont omis. */
export function apiUrl(pathname, params) {
  const url = new URL(`${API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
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

/** Client Discogs d'un plugin : le jeton est relu à chaque requête (un réglage changé joue aussitôt). */
export function createClient(ctx, { intervalMs = INTERVAL_MS, now, sleep } = {}) {
  const t = translator(ctx.locale);
  const limit = createLimiter(intervalMs, { now, sleep });
  const token = () => {
    const v = ctx.settings.get('token');
    return typeof v === 'string' ? v.trim() : '';
  };

  async function request(url, value) {
    try {
      return await ctx.http.request(url, { method: 'GET', headers: { accept: 'application/json', authorization: `Discogs token=${value}` }, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique, en anglais.
      throw new DiscogsFailure(t('unreachable'));
    }
  }

  return {
    t,
    hasKey: () => token() !== '',
    /** JSON d'une adresse de l'API ; `null` pour 404. Lève `DiscogsFailure` (message pour l'utilisateur) sinon. */
    async getJson(url) {
      const value = token();
      if (!value) throw new DiscogsFailure(t('noKey'), { key: true });
      const res = await limit(() => request(url, value));
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw new DiscogsFailure(t('keyRefused'), { key: true });
      if (res.status === 429) throw new DiscogsFailure(t('busy'));
      if (res.status < 200 || res.status > 299) throw new DiscogsFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new DiscogsFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof DiscogsFailure) return { failure: err.message };
    throw err;
  }
}
