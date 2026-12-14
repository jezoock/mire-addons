/**
 * Client de l'API TVmaze (https://www.tvmaze.com/api), par le client HTTP du contexte (seuls les hôtes déclarés sont
 * joignables). Aucune clé. Les erreurs rendues sont des textes du plugin (`TvmazeFailure`), jamais celles du client
 * HTTP (techniques, en anglais).
 */
import { translator } from './texts.mjs';

export const TVMAZE_API = 'https://api.tvmaze.com';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['static.tvmaze.com'];

/** Échec attendu (TVmaze injoignable, trop de demandes…) : `message` est un texte pour l'utilisateur. */
export class TvmazeFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'TvmazeFailure';
  }
}

/** Adresse d'une route ; les paramètres vides ou absents sont omis. */
export function tvmazeUrl(pathname, params) {
  const url = new URL(`${TVMAZE_API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

/** Adresse `https:` d'une image d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Attente demandée par TVmaze avant de réessayer (en-tête `Retry-After`, en secondes), bornée. */
const retryDelay = (res) => Math.min(Math.max(Number(res.headers?.['retry-after']) || 2, 1), 10) * 1000;

/** Client TVmaze d'un plugin. `sleep` : l'attente avant un nouvel essai (remplacée dans les tests). */
export function createTvmaze(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  async function once(url, timeout) {
    try {
      return await ctx.http.request(url, { headers: { accept: 'application/json' }, ...(timeout ? { timeout } : {}) });
    } catch {
      throw new TvmazeFailure(t('unreachable'));
    }
  }
  return {
    t,
    /** JSON d'une route ; `null` pour 404. Lève `TvmazeFailure` sinon. Une limite de débit (429) : un seul nouvel essai. */
    async get(pathname, params = {}, { timeout } = {}) {
      const url = tvmazeUrl(pathname, params);
      let res = await once(url, timeout);
      if (res.status === 429) {
        await sleep(retryDelay(res));
        res = await once(url, timeout);
        if (res.status === 429) throw new TvmazeFailure(t('busy'));
      }
      if (res.status === 404) return null;
      if (res.status < 200 || res.status > 299) throw new TvmazeFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new TvmazeFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TvmazeFailure) return { failure: err.message };
    throw err;
  }
}
