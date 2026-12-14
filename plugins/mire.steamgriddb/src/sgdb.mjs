/**
 * Client de l'API SteamGridDB v2 (https://www.steamgriddb.com/api/v2), par le client HTTP du contexte (seuls les hôtes
 * déclarés sont joignables). La clé d'API, créée dans le profil de l'utilisateur sur steamgriddb.com, est saisie dans
 * les réglages du plugin (`apiKey`, secret) et envoyée en `Authorization: Bearer`. Elle n'apparaît dans aucun message
 * ni aucun journal : les erreurs rendues sont des textes du plugin (`SgdbFailure`), jamais celles du client HTTP.
 */
import { translator } from './texts.mjs';

export const SGDB_API = 'https://www.steamgriddb.com/api/v2';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['cdn2.steamgriddb.com'];

const TIMEOUT = 12000;

/** Échec attendu (SteamGridDB injoignable, clé refusée…) : `message` est un texte pour l'utilisateur. */
export class SgdbFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'SgdbFailure';
    this.key = key;
  }
}

/** Adresse `https:` d'une image d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && !url.username && !url.password && IMAGE_HOSTS.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Adresse d'une route ; les paramètres vides ou absents sont omis. */
export function sgdbUrl(pathname, params) {
  const url = new URL(`${SGDB_API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Client SteamGridDB d'un plugin : clé relue à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createSgdb(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const key = () => {
    const v = ctx.settings.get('apiKey');
    return typeof v === 'string' ? v.trim() : '';
  };

  async function once(url, headers) {
    try {
      return await ctx.http.request(url, { headers, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais).
      throw new SgdbFailure(t('unreachable'));
    }
  }

  return {
    t,
    hasKey: () => key() !== '',
    /** `data` d'une route ; `null` pour 404 (jeu inconnu). Lève `SgdbFailure` (message pour l'utilisateur) sinon. */
    async get(pathname, params = {}) {
      const k = key();
      if (!k) throw new SgdbFailure(t('noKey'), { key: true });
      const url = sgdbUrl(pathname, params);
      const headers = { accept: 'application/json', authorization: `Bearer ${k}` };
      let res = await once(url, headers);
      if (res.status === 429) {
        await sleep(1500); // limite de débit : un seul nouvel essai
        res = await once(url, headers);
        if (res.status === 429) throw new SgdbFailure(t('busy'));
      }
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw new SgdbFailure(t('keyRefused'), { key: true });
      if (res.status < 200 || res.status > 299) throw new SgdbFailure(t('status', { status: res.status }));
      try {
        const body = JSON.parse(res.text);
        return body?.success === false ? null : (body?.data ?? null);
      } catch {
        throw new SgdbFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof SgdbFailure) return { failure: err.message };
    throw err;
  }
}
