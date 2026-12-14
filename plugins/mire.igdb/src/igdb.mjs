/**
 * Client de l'API IGDB v4 (https://api-docs.igdb.com/), par le client HTTP du contexte (seuls les hôtes déclarés sont
 * joignables). IGDB appartient à Twitch : l'utilisateur crée une application sur dev.twitch.tv et saisit son
 * identifiant (`clientId`, texte) et son secret (`clientSecret`, secret) dans les réglages du plugin. Le secret ne
 * sert qu'à demander à id.twitch.tv un jeton d'accès (`client_credentials`) ; le jeton, lui, est gardé dans le
 * stockage du plugin avec sa date d'expiration et renouvelé quand il expire ou que IGDB le refuse. Le secret n'est
 * écrit nulle part ailleurs que dans le réglage ; ni lui, ni le jeton n'apparaissent dans un message ou un journal :
 * les erreurs rendues sont des textes du plugin (`IgdbFailure`), jamais celles du client HTTP.
 *
 * L'API attend une requête `POST` dont le corps est du texte (langage « Apicalypse »), sans bibliothèque.
 */
import { translator } from './texts.mjs';

export const IGDB_API = 'https://api.igdb.com/v4';
export const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API et Twitch (un test le vérifie). */
export const IMAGE_HOSTS = ['images.igdb.com'];

const TIMEOUT = 12000;
/** Un jeton est renouvelé quand il lui reste moins de cinq minutes. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;
const TOKEN_KEY = 'token';

/** Échec attendu (IGDB injoignable, identifiants refusés…) : `message` est un texte pour l'utilisateur. */
export class IgdbFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'IgdbFailure';
    this.key = key;
  }
}

/** Texte d'une chaîne Apicalypse : guillemets et barres obliques retirés (jamais de chaîne qui s'échappe). */
export const quote = (s) => `"${String(s ?? '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`;

/** Adresse `https:` d'une image d'IGDB d'après son identifiant (`size` : `cover_big_2x`, `1080p`…), sinon `null`. */
export function imageUrl(imageId, size) {
  return typeof imageId === 'string' && /^[a-z0-9_-]{1,40}$/i.test(imageId) ? `https://images.igdb.com/igdb/image/upload/t_${size}/${imageId}.jpg` : null;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const form = (values) =>
  Object.entries(values)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

/** Client IGDB d'un plugin : réglages relus à chaque requête. `now` et `sleep` : l'horloge et l'attente (tests). */
export function createIgdb(ctx, { now = () => Date.now(), sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const setting = (name) => {
    const v = ctx.settings.get(name);
    return typeof v === 'string' ? v.trim() : '';
  };

  // Jeton en mémoire, doublé dans le stockage du plugin ; oublié quand l'identifiant ou le secret change.
  let memory = null;
  let opening = null;
  ctx.settings.onChange((name) => {
    if (name !== 'clientId' && name !== 'clientSecret') return;
    memory = null;
    Promise.resolve(ctx.storage.delete(TOKEN_KEY)).catch(() => {});
  });

  const usable = (saved, clientId) =>
    saved && typeof saved === 'object' && saved.clientId === clientId && typeof saved.token === 'string' && saved.token && Number(saved.expiresAt) - now() > TOKEN_MARGIN_MS;

  async function once(url, options) {
    try {
      return await ctx.http.request(url, { timeout: TIMEOUT, ...options });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais).
      throw new IgdbFailure(t('unreachable'));
    }
  }

  async function fetchToken(clientId, clientSecret) {
    const res = await once(TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new IgdbFailure(t('keyRefused'), { key: true });
    if (res.status < 200 || res.status > 299) throw new IgdbFailure(t('status', { status: res.status }));
    let body;
    try {
      body = JSON.parse(res.text);
    } catch {
      body = null;
    }
    if (typeof body?.access_token !== 'string' || !body.access_token) throw new IgdbFailure(t('unreachable'));
    const seconds = Number(body.expires_in);
    const record = { clientId, token: body.access_token, expiresAt: now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000 };
    memory = record;
    await Promise.resolve(ctx.storage.set(TOKEN_KEY, record)).catch(() => {}); // sans stockage, le jeton reste en mémoire
    return record;
  }

  /** Jeton valable ; `renew` : un nouveau, IGDB ayant refusé l'ancien. Les demandes simultanées en partagent une seule. */
  async function session({ renew = false } = {}) {
    const clientId = setting('clientId');
    const clientSecret = setting('clientSecret');
    if (!clientId || !clientSecret) throw new IgdbFailure(t('noKey'), { key: true });
    if (!renew) {
      if (usable(memory, clientId)) return memory;
      const saved = await Promise.resolve(ctx.storage.get(TOKEN_KEY)).catch(() => undefined);
      if (usable(saved, clientId)) return (memory = saved);
    }
    opening ??= fetchToken(clientId, clientSecret).finally(() => {
      opening = null;
    });
    return opening;
  }

  async function send(url, options) {
    let res = await once(url, options);
    if (res.status === 429) {
      // IGDB accepte quatre requêtes par seconde : un seul nouvel essai, après une courte attente.
      await sleep(1100);
      res = await once(url, options);
      if (res.status === 429) throw new IgdbFailure(t('busy'));
    }
    return res;
  }

  return {
    t,
    hasKey: () => setting('clientId') !== '' && setting('clientSecret') !== '',
    /** Liste JSON d'un point d'accès (`games`) pour une requête Apicalypse ; lève `IgdbFailure` (message pour l'utilisateur). */
    async query(endpoint, body) {
      let res;
      // Un jeton refusé (révoqué, expiré) : un nouveau, puis un seul nouvel essai.
      for (let attempt = 0; ; attempt++) {
        const { token, clientId } = await session({ renew: attempt > 0 });
        res = await send(`${IGDB_API}/${endpoint}`, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'text/plain', 'client-id': clientId, authorization: `Bearer ${token}` },
          body,
        });
        if (res.status !== 401) break;
        memory = null;
        if (attempt === 1) throw new IgdbFailure(t('keyRefused'), { key: true });
      }
      if (res.status === 403) throw new IgdbFailure(t('keyRefused'), { key: true });
      if (res.status < 200 || res.status > 299) throw new IgdbFailure(t('status', { status: res.status }));
      try {
        const list = JSON.parse(res.text);
        return Array.isArray(list) ? list : [];
      } catch {
        throw new IgdbFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof IgdbFailure) return { failure: err.message };
    throw err;
  }
}
