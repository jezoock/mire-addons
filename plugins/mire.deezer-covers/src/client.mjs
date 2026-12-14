/**
 * Accès à l'API publique de Deezer (https://developers.deezer.com/api, sans clé) par le client HTTP du contexte (seuls
 * les hôtes déclarés sont joignables). Deezer limite à 50 requêtes par 5 secondes : le limiteur espace les requêtes.
 * Deezer répond souvent `200` avec un objet `error` (quota dépassé, élément absent) : il est traité ici. Les erreurs
 * rendues sont des textes du plugin (`DeezerFailure`), jamais celles du client HTTP (techniques, en anglais).
 * Aucun en-tête `User-Agent` n'est envoyé : Mire impose le sien, sans donnée personnelle.
 */

export const API = 'https://api.deezer.com';
/** Hôtes des pochettes : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['cdn-images.dzcdn.net', 'e-cdns-images.dzcdn.net'];

/** Intervalle minimal entre deux requêtes (5 par seconde au plus, bien sous la limite de Deezer). */
export const INTERVAL_MS = 200;
const TIMEOUT = 12000;

/** Échec attendu (Deezer injoignable, trop de demandes…) : `message` est un texte pour l'utilisateur. */
export class DeezerFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'DeezerFailure';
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

/** Adresse d'une route de l'API ; les paramètres vides ou absents sont omis. */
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

/** Client d'un plugin : `getJson` (limité). */
export function createClient(ctx, t, { intervalMs = INTERVAL_MS, now, sleep } = {}) {
  const limit = createLimiter(intervalMs, { now, sleep });

  async function request(url) {
    try {
      return await ctx.http.request(url, { method: 'GET', headers: { accept: 'application/json' }, timeout: TIMEOUT });
    } catch {
      throw new DeezerFailure(t('unreachable'));
    }
  }

  return {
    /** JSON d'une adresse de l'API ; `null` pour un élément absent (404, ou erreur 800 de Deezer). */
    async getJson(url) {
      const res = await limit(() => request(url));
      if (res.status === 404) return null;
      if (res.status === 429) throw new DeezerFailure(t('busy'));
      if (res.status < 200 || res.status > 299) throw new DeezerFailure(t('status', { status: res.status }));
      let data;
      try {
        data = JSON.parse(res.text);
      } catch {
        throw new DeezerFailure(t('unreachable'));
      }
      const error = data?.error;
      if (error) {
        const code = Number(error.code);
        if (code === 800) return null;
        if (code === 4 || code === 100) throw new DeezerFailure(t('busy'));
        throw new DeezerFailure(t('status', { status: Number.isFinite(code) ? code : 0 }));
      }
      return data;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof DeezerFailure) return { failure: err.message };
    throw err;
  }
}
