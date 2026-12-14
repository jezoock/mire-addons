/**
 * Client de l'API web de RetroAchievements (https://api-docs.retroachievements.org/), par le client HTTP du contexte
 * (seuls les hôtes déclarés sont joignables). Le nom d'utilisateur (`username`) et la clé d'API web (`apiKey`, secret)
 * de l'utilisateur sont saisis dans les réglages du plugin ; l'API les lit dans les paramètres `z` et `y` de l'adresse.
 * La clé n'apparaît dans aucun message ni aucun journal : les erreurs rendues sont des textes du plugin
 * (`RaFailure`), jamais celles du client HTTP (dont l'adresse la contiendrait).
 */
import { translator } from './texts.mjs';

export const RA_API = 'https://retroachievements.org/API';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['media.retroachievements.org'];
const IMAGE_BASE = 'https://media.retroachievements.org';

const TIMEOUT = 15000;

/** Échec attendu (service injoignable, compte refusé…) : `message` est un texte pour l'utilisateur. */
export class RaFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'RaFailure';
  }
}

/**
 * Adresse `https:` d'une image d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). L'API rend un chemin
 * (`/Images/085573.png`, sur `media.retroachievements.org`) ; une adresse complète n'est gardée que sur cet hôte.
 */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const path = /^\/(?:Images|Badge)\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value);
    const url = new URL(path ? `${IMAGE_BASE}${value}` : value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && !url.username && !url.password && IMAGE_HOSTS.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Adresse d'une route de l'API ; les paramètres vides ou absents sont omis. Le compte (`z`, `y`) vient en dernier. */
export function raUrl(route, params, account) {
  const url = new URL(`${RA_API}/${route}.php`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  if (account?.username && account?.apiKey) {
    url.searchParams.set('z', account.username);
    url.searchParams.set('y', account.apiKey);
  }
  return url.toString();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Client RetroAchievements d'un plugin : compte relu à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createRa(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const read = (key) => {
    const v = ctx.settings.get(key);
    return typeof v === 'string' ? v.trim() : '';
  };
  const account = () => ({ username: read('username'), apiKey: read('apiKey') });

  async function once(url) {
    try {
      return await ctx.http.request(url, { headers: { accept: 'application/json' }, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais), et citerait l'adresse (donc la clé).
      throw new RaFailure(t('unreachable'));
    }
  }

  return {
    t,
    username: () => account().username,
    hasAccount: () => {
      const a = account();
      return a.username !== '' && a.apiKey !== '';
    },
    /** JSON d'une route ; `null` pour 404. Lève `RaFailure` (message pour l'utilisateur) sinon. */
    async get(route, params = {}) {
      const a = account();
      if (!a.username || !a.apiKey) throw new RaFailure(t('noKey'));
      const url = raUrl(route, params, a);
      let res = await once(url);
      if (res.status === 429) {
        await sleep(1500); // limite de débit : un seul nouvel essai
        res = await once(url);
        if (res.status === 429) throw new RaFailure(t('busy'));
      }
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw new RaFailure(t('keyRefused'));
      if (res.status < 200 || res.status > 299) throw new RaFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new RaFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof RaFailure) return { failure: err.message };
    throw err;
  }
}
