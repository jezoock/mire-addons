/**
 * Clients de fanart.tv (API v3, https://fanart.tv/api-docs/) et de Wikidata, par le client HTTP du contexte (seuls les
 * hôtes déclarés sont joignables).
 *
 * fanart.tv ne se cherche pas par titre : il faut le numéro TMDB ou IMDb d'un film, ou le numéro TheTVDB d'une série.
 * Un plugin ne reçoit que le nom du fichier, pas ces numéros : Wikidata (sans clé) les donne d'après le titre. C'est
 * pourquoi `www.wikidata.org` figure dans `permissions.hosts`.
 *
 * La clé saisie dans les réglages du plugin (`key`, secret) est le paramètre `api_key` de l'adresse (celui que fanart.tv
 * documente). Elle n'apparaît dans aucun message ni aucun journal : les erreurs rendues sont des textes du plugin
 * (`FanartFailure`), jamais celles du client HTTP, qui citent l'adresse.
 */
import { translator } from './texts.mjs';

export const FANART_API = 'https://webservice.fanart.tv/v3';
export const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
/** Hôtes des images : ceux de `permissions.hosts` hors les API (un test le vérifie). */
export const IMAGE_HOSTS = ['assets.fanart.tv'];

/** Échec attendu (fanart.tv injoignable, clé refusée…) : `message` est un texte pour l'utilisateur ; `key` : la clé est en cause. */
export class FanartFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'FanartFailure';
    this.key = key;
  }
}

/** Adresse d'une route de fanart.tv (`/movies/603`, `/tv/81189`) ; les paramètres vides ou absents sont omis. */
export function fanartUrl(pathname, params) {
  const url = new URL(`${FANART_API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

/** Adresse d'une action de l'API de Wikidata (réponse en JSON) ; les paramètres vides ou absents sont omis. */
export function wikidataUrl(params) {
  const url = new URL(WIKIDATA_API);
  for (const [k, v] of Object.entries({ ...params, format: 'json' })) if (v !== '' && v != null) url.searchParams.set(k, String(v));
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

/**
 * Langue des images et des titres (deux lettres) : le réglage `language` s'il est fixé (`fr`, `fr-FR`), sinon la langue
 * de l'interface. Un code illisible donne l'anglais.
 */
export function imageLanguage(setting, locale) {
  const fixed = typeof setting === 'string' ? setting.trim().toLowerCase() : '';
  const source = fixed && fixed !== 'auto' ? fixed : String(locale || 'en').toLowerCase();
  const code = source.split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : 'en';
}

/** Client d'un plugin : réglages relus à chaque requête. */
export function createFanart(ctx) {
  const t = translator(ctx.locale);
  const key = () => {
    const v = ctx.settings.get('key');
    return typeof v === 'string' ? v.trim() : '';
  };
  const language = () => imageLanguage(ctx.settings.get('language'), ctx.locale);

  async function request(url, timeout, failure) {
    let res;
    try {
      res = await ctx.http.request(url, { headers: { accept: 'application/json' }, ...(timeout ? { timeout } : {}) });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et cite l'adresse, donc la clé).
      throw new FanartFailure(t(failure));
    }
    return res;
  }

  async function json(res, failure) {
    if (res.status === 429) throw new FanartFailure(t('busy'));
    if (res.status < 200 || res.status > 299) throw new FanartFailure(t('status', { status: res.status }));
    try {
      return JSON.parse(res.text);
    } catch {
      throw new FanartFailure(t(failure));
    }
  }

  return {
    t,
    hasKey: () => key() !== '',
    language,
    /** JSON d'une route de fanart.tv ; `null` quand il ne connaît pas ce numéro (404). Lève `FanartFailure` sinon. */
    async get(pathname, { timeout } = {}) {
      const k = key();
      if (!k) throw new FanartFailure(t('noKey'), { key: true });
      const res = await request(fanartUrl(pathname, { api_key: k }), timeout, 'unreachable');
      if (res.status === 401 || res.status === 403) throw new FanartFailure(t('keyRefused'), { key: true });
      if (res.status === 404) return null;
      const data = await json(res, 'unreachable');
      return data && typeof data === 'object' ? data : null;
    },
    /** Réponse d'une action de Wikidata ; une réponse d'erreur de l'API (`error`) est une panne. */
    async wikidata(params, { timeout } = {}) {
      const res = await request(wikidataUrl(params), timeout, 'wikidata');
      if (res.status === 404) throw new FanartFailure(t('wikidata'));
      const data = await json(res, 'wikidata');
      if (!data || typeof data !== 'object' || data.error) throw new FanartFailure(t('wikidata'));
      return data;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof FanartFailure) return { failure: err.message };
    throw err;
  }
}
