/**
 * Client de l'API Trakt (https://trakt.docs.apiary.io/), par le client HTTP du contexte (seul `api.trakt.tv` est
 * joignable). Il faut l'application de l'utilisateur (identifiant et secret, réglages `clientId` et `clientSecret`,
 * secrets) : l'identifiant va dans l'en-tête `trakt-api-key`, le secret ne sert qu'à l'autorisation du compte
 * (`account.mjs`). **Rien n'est envoyé à Trakt tant que la synchronisation n'est pas activée** (réglage `sync`) : toute
 * requête passe par `request`, qui le vérifie. Ni l'identifiant, ni le secret, ni un jeton n'apparaissent dans une
 * adresse, un message ou un journal : les erreurs rendues sont des textes du plugin (`TraktFailure`), jamais celles du
 * client HTTP.
 */
import { translator } from './texts.mjs';

export const TRAKT_API = 'https://api.trakt.tv';

/** Codes de langue à trois lettres (ISO 639-2) acceptés dans le réglage, ramenés à deux lettres (Trakt). */
const LANGUAGES = { fra: 'fr', fre: 'fr', eng: 'en', deu: 'de', ger: 'de', spa: 'es', ita: 'it', por: 'pt', nld: 'nl', dut: 'nl', jpn: 'ja', kor: 'ko', zho: 'zh', rus: 'ru', pol: 'pl', swe: 'sv' };

/** Échec attendu (Trakt injoignable, application refusée…) : `message` est un texte pour l'utilisateur ; `key` : l'application est en cause. */
export class TraktFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'TraktFailure';
    this.key = key;
  }
}

/** Adresse d'une route ; les paramètres vides ou absents sont omis. */
export function traktUrl(pathname, params) {
  const url = new URL(`${TRAKT_API}${pathname}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

/**
 * Langue des traductions (code à deux lettres) : le réglage `language` s'il est fixé (`fr`, `fr-FR`, `fra`), sinon la
 * langue de l'interface. Un code inconnu ou illisible donne l'anglais.
 */
export function metadataLanguage(setting, locale) {
  const fixed = typeof setting === 'string' ? setting.trim().toLowerCase() : '';
  const source = (fixed && fixed !== 'auto' ? fixed : String(locale || 'en').toLowerCase()).split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(source)) return source;
  return LANGUAGES[source] ?? 'en';
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Attente demandée par Trakt avant de réessayer (en-tête `Retry-After`, en secondes), bornée. */
const retryDelay = (res) => Math.min(Math.max(Number(res.headers?.['retry-after']) || 2, 1), 10) * 1000;

/** Client Trakt d'un plugin : réglages relus à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createTrakt(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const setting = (name) => {
    const v = ctx.settings.get(name);
    return typeof v === 'string' ? v.trim() : '';
  };
  const enabled = () => ctx.settings.get('sync') === true;

  async function once(url, options) {
    try {
      return await ctx.http.request(url, options);
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais).
      throw new TraktFailure(t('unreachable'));
    }
  }

  /**
   * Une requête, rendue telle quelle (`{ status, json }`, `json` à `null` si le corps n'est pas du JSON). Une limite de
   * débit (429) : un seul nouvel essai après l'attente demandée, sauf avec `patient: false` (l'autorisation par code
   * d'appareil traite elle-même le 429). `force` : même sans synchronisation (révocation du jeton à la désactivation).
   */
  async function request(method, pathname, { params, body, bearer, timeout, force = false, patient = true } = {}) {
    if (!force && !enabled()) throw new TraktFailure(t('needSync'));
    const options = {
      method,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'trakt-api-version': '2',
        'trakt-api-key': setting('clientId'),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      ...(body ? { body } : {}),
      ...(timeout ? { timeout } : {}),
    };
    const url = traktUrl(pathname, params);
    let res = await once(url, options);
    if (res.status === 429 && patient) {
      await sleep(retryDelay(res));
      res = await once(url, options);
      if (res.status === 429) throw new TraktFailure(t('busy'));
    }
    let json = null;
    try {
      json = JSON.parse(res.text);
    } catch {
      json = null;
    }
    return { status: res.status, json };
  }

  return {
    t,
    enabled,
    setting,
    request,
    /** Application saisie (identifiant et secret) ? */
    hasCredentials: () => setting('clientId') !== '' && setting('clientSecret') !== '',
    /** Prêt à interroger Trakt : synchronisation activée et application saisie. */
    ready: () => enabled() && setting('clientId') !== '' && setting('clientSecret') !== '',
    language: () => metadataLanguage(ctx.settings.get('language'), ctx.locale),
    /** JSON d'une route ; `null` pour 404. Lève `TraktFailure` (message pour l'utilisateur) sinon. */
    async get(pathname, params = {}, { bearer, timeout } = {}) {
      if (enabled() && setting('clientId') === '') throw new TraktFailure(t('noKey'), { key: true });
      const { status, json } = await request('GET', pathname, { params, bearer, timeout });
      if (status === 404) return null;
      if (status === 401 || status === 403) throw new TraktFailure(t('keyRefused'), { key: true });
      if (status < 200 || status > 299 || json === null) throw new TraktFailure(status >= 200 && status <= 299 ? t('unreachable') : t('status', { status }));
      return json;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TraktFailure) return { failure: err.message };
    throw err;
  }
}
