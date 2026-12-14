/**
 * Client de l'API AniList (GraphQL, https://anilist.gitbook.io/anilist-apiv2-docs), par le client HTTP du contexte
 * (seuls les hôtes déclarés sont joignables). Aucune clé : une requête GraphQL est un simple `POST` d'un document JSON
 * `{ query, variables }`, sans bibliothèque. Les erreurs rendues sont des textes du plugin (`AnilistFailure`), jamais
 * celles du client HTTP (techniques, en anglais).
 */
import { translator } from './texts.mjs';

export const ANILIST_API = 'https://graphql.anilist.co';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['s4.anilist.co'];

/** Échec attendu (AniList injoignable, trop de demandes…) : `message` est un texte pour l'utilisateur. */
export class AnilistFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'AnilistFailure';
  }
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

/** Langue des titres (réglage `titles`) : `romaji`, `english` ou `native` ; toute autre valeur donne `romaji`. */
export function titleStyle(setting) {
  return setting === 'english' || setting === 'native' ? setting : 'romaji';
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Attente demandée par AniList avant de réessayer (en-tête `Retry-After`, en secondes), bornée. */
const retryDelay = (res) => Math.min(Math.max(Number(res.headers?.['retry-after']) || 5, 1), 15) * 1000;

/** Client AniList d'un plugin. `sleep` : l'attente avant un nouvel essai (remplacée dans les tests). */
export function createAnilist(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  async function once(body, timeout) {
    try {
      return await ctx.http.request(ANILIST_API, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body,
        ...(timeout ? { timeout } : {}),
      });
    } catch {
      throw new AnilistFailure(t('unreachable'));
    }
  }
  return {
    t,
    titles: () => titleStyle(ctx.settings.get('titles')),
    /**
     * `data` d'une requête GraphQL ; `null` si AniList ne trouve rien (404). Lève `AnilistFailure` sinon. Une limite de
     * débit (429) : un seul nouvel essai.
     */
    async query(query, variables = {}, { timeout } = {}) {
      const body = { query, variables };
      let res = await once(body, timeout);
      if (res.status === 429) {
        await sleep(retryDelay(res));
        res = await once(body, timeout);
        if (res.status === 429) throw new AnilistFailure(t('busy'));
      }
      let json = null;
      try {
        json = JSON.parse(res.text);
      } catch {
        // Pas du JSON : jugé plus bas d'après le code HTTP.
      }
      // AniList signale ses erreurs dans `errors`, avec leur propre code (404 : introuvable).
      const code = Number(json?.errors?.[0]?.status) || res.status;
      if (code === 404) return null;
      if (code < 200 || code > 299 || (res.status >= 200 && res.status <= 299 && Array.isArray(json?.errors) && json.errors.length)) {
        throw new AnilistFailure(t('status', { status: code }));
      }
      if (!json || typeof json.data !== 'object' || json.data === null) throw new AnilistFailure(t('unreachable'));
      return json.data;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof AnilistFailure) return { failure: err.message };
    throw err;
  }
}
