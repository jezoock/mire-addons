/**
 * Client de l'API TheGamesDB v1 (https://api.thegamesdb.net/), par le client HTTP du contexte (seuls les hôtes
 * déclarés sont joignables). La clé d'API, demandée gratuitement sur le forum de TheGamesDB, est saisie dans les
 * réglages du plugin (`apiKey`, secret) ; l'API la lit dans le paramètre `apikey` de l'adresse. Elle n'apparaît dans
 * aucun message ni aucun journal : les erreurs rendues sont des textes du plugin (`TgdbFailure`), jamais celles du
 * client HTTP (dont l'adresse la contiendrait).
 */
import { translator } from './texts.mjs';

export const TGDB_API = 'https://api.thegamesdb.net/v1';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['cdn.thegamesdb.net'];
/** Dossier des images quand la réponse n'indique pas le sien (`include.boxart.base_url`). */
export const IMAGE_BASE = 'https://cdn.thegamesdb.net/images/';

const TIMEOUT = 15000;

/** Échec attendu (TheGamesDB injoignable, clé refusée…) : `message` est un texte pour l'utilisateur. */
export class TgdbFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'TgdbFailure';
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

/** Adresse (sans la clé) d'une route ; les paramètres vides ou absents sont omis. */
export function tgdbUrl(pathname, params, apiKey) {
  const url = new URL(`${TGDB_API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  if (apiKey) url.searchParams.set('apikey', apiKey);
  return url.toString();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Client TheGamesDB d'un plugin : clé relue à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createTgdb(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const key = () => {
    const v = ctx.settings.get('apiKey');
    return typeof v === 'string' ? v.trim() : '';
  };

  async function once(url) {
    try {
      return await ctx.http.request(url, { headers: { accept: 'application/json' }, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais), et citerait l'adresse (donc la clé).
      throw new TgdbFailure(t('unreachable'));
    }
  }

  return {
    t,
    hasKey: () => key() !== '',
    /** JSON d'une route ; `null` pour 404. Lève `TgdbFailure` (message pour l'utilisateur) sinon. */
    async get(pathname, params = {}) {
      const k = key();
      if (!k) throw new TgdbFailure(t('noKey'), { key: true });
      const url = tgdbUrl(pathname, params, k);
      let res = await once(url);
      if (res.status === 429) {
        await sleep(1500); // limite de débit : un seul nouvel essai
        res = await once(url);
        if (res.status === 429) throw new TgdbFailure(t('busy'));
      }
      if (res.status === 404) return null;
      // Clé inconnue ou quota mensuel dépassé : TheGamesDB répond de la même façon.
      if (res.status === 401 || res.status === 403) throw new TgdbFailure(t('keyRefused'), { key: true });
      if (res.status < 200 || res.status > 299) throw new TgdbFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new TgdbFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TgdbFailure) return { failure: err.message };
    throw err;
  }
}
