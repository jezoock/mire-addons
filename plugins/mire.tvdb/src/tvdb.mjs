/**
 * Client de l'API TheTVDB v4 (https://thetvdb.github.io/v4-api/), par le client HTTP du contexte (seuls les hôtes
 * déclarés sont joignables). Il faut une clé d'API, saisie dans les réglages du plugin (`key`, secret ; `pin`, secret,
 * si la clé en demande un) : elle sert à ouvrir une session (`POST /login`) qui rend un jeton, gardé en mémoire seulement
 * et renouvelé quand TheTVDB le refuse. Ni la clé, ni le PIN, ni le jeton n'apparaissent dans un message ou un journal :
 * les erreurs rendues sont des textes du plugin (`TvdbFailure`), jamais celles du client HTTP.
 */
import { translator } from './texts.mjs';

export const TVDB_API = 'https://api4.thetvdb.com/v4';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['artworks.thetvdb.com'];

/** Codes de langue de TheTVDB (ISO 639-2, trois lettres) d'après les codes à deux lettres. */
const LANGUAGES = { fr: 'fra', en: 'eng', de: 'deu', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', ja: 'jpn', ko: 'kor', zh: 'zho', ru: 'rus', pl: 'pol', sv: 'swe', da: 'dan', no: 'nor', fi: 'fin', tr: 'tur', ar: 'ara', cs: 'ces', el: 'ell', he: 'heb', hu: 'hun' };

/** Échec attendu (TheTVDB injoignable, clé refusée…) : `message` est un texte pour l'utilisateur ; `key` : la clé est en cause. */
export class TvdbFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'TvdbFailure';
    this.key = key;
  }
}

/** Adresse d'une route ; les paramètres vides ou absents sont omis. */
export function tvdbUrl(pathname, params) {
  const url = new URL(`${TVDB_API}${pathname}`);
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

/**
 * Langue des fiches (code à trois lettres : `fra`) : le réglage `language` s'il est fixé (`fra`, `fr`, `fr-FR`), sinon
 * la langue de l'interface. Un code inconnu ou illisible donne l'anglais.
 */
export function metadataLanguage(setting, locale) {
  const fixed = typeof setting === 'string' ? setting.trim().toLowerCase() : '';
  const source = fixed && fixed !== 'auto' ? fixed : String(locale || 'en').toLowerCase();
  if (/^[a-z]{3}$/.test(source)) return source;
  return LANGUAGES[source.split(/[-_]/)[0]] ?? 'eng';
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Attente demandée par TheTVDB avant de réessayer (en-tête `Retry-After`, en secondes), bornée. */
const retryDelay = (res) => Math.min(Math.max(Number(res.headers?.['retry-after']) || 2, 1), 10) * 1000;

/** Client TheTVDB d'un plugin : réglages relus à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createTvdb(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const setting = (name) => {
    const v = ctx.settings.get(name);
    return typeof v === 'string' ? v.trim() : '';
  };
  const language = () => metadataLanguage(ctx.settings.get('language'), ctx.locale);

  // Jeton de session : en mémoire seulement, oublié quand la clé ou le PIN change.
  let token = null;
  let opening = null;
  ctx.settings.onChange((name) => {
    if (name === 'key' || name === 'pin') token = null;
  });

  async function once(url, options, timeout) {
    try {
      return await ctx.http.request(url, { ...options, ...(timeout ? { timeout } : {}) });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais).
      throw new TvdbFailure(t('unreachable'));
    }
  }

  /** Une requête ; une limite de débit (429) : un seul nouvel essai après l'attente demandée. */
  async function send(url, options, timeout) {
    let res = await once(url, options, timeout);
    if (res.status === 429) {
      await sleep(retryDelay(res));
      res = await once(url, options, timeout);
      if (res.status === 429) throw new TvdbFailure(t('busy'));
    }
    return res;
  }

  async function login(timeout) {
    const body = { apikey: setting('key') };
    if (setting('pin')) body.pin = setting('pin');
    const res = await send(`${TVDB_API}/login`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body }, timeout);
    if (res.status === 401 || res.status === 403) throw new TvdbFailure(t('keyRefused'), { key: true });
    if (res.status < 200 || res.status > 299) throw new TvdbFailure(t('status', { status: res.status }));
    let value;
    try {
      value = JSON.parse(res.text)?.data?.token;
    } catch {
      value = null;
    }
    if (typeof value !== 'string' || !value) throw new TvdbFailure(t('unreachable'));
    return value;
  }

  /** Jeton valable ; les connexions simultanées partagent la même ouverture de session. */
  async function session(timeout) {
    if (token) return token;
    opening ??= login(timeout)
      .then((value) => (token = value))
      .finally(() => {
        opening = null;
      });
    return opening;
  }

  return {
    t,
    hasKey: () => setting('key') !== '',
    language,
    /** JSON d'une route ; `null` pour 404. Lève `TvdbFailure` (message pour l'utilisateur) sinon. */
    async get(pathname, params = {}, { timeout } = {}) {
      if (!setting('key')) throw new TvdbFailure(t('noKey'), { key: true });
      const url = tvdbUrl(pathname, params);
      let res;
      // Un jeton refusé (expiré) : une nouvelle session, puis un seul nouvel essai.
      for (let attempt = 0; ; attempt++) {
        const bearer = await session(timeout);
        res = await send(url, { headers: { accept: 'application/json', authorization: `Bearer ${bearer}` } }, timeout);
        if (res.status !== 401) break;
        token = null;
        if (attempt === 1) throw new TvdbFailure(t('keyRefused'), { key: true });
      }
      if (res.status === 404) return null;
      if (res.status < 200 || res.status > 299) throw new TvdbFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new TvdbFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TvdbFailure) return { failure: err.message };
    throw err;
  }
}
