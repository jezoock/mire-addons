/**
 * Client de l'API OMDb (https://www.omdbapi.com/), par le client HTTP du contexte (seuls les hôtes déclarés sont
 * joignables). La clé saisie dans les réglages du plugin (`key`, secret) est un paramètre de l'adresse (OMDb n'en
 * connaît pas d'autre) : elle n'est jamais écrite dans un message ni un journal, et les erreurs rendues sont des
 * textes du plugin (`OmdbFailure`), jamais celles du client HTTP, qui pourraient citer l'adresse.
 *
 * OMDb répond toujours en JSON, même pour une erreur : `{ "Response": "False", "Error": "…" }`, avec le code 200, ou
 * 401 pour une clé refusée ou une limite atteinte. Le texte de `Error` est en anglais et fait foi.
 */
import { translator } from './texts.mjs';

export const OMDB_API = 'https://www.omdbapi.com/';
/** Hôtes des images : ceux de `permissions.hosts` hors l'API (un test le vérifie). */
export const IMAGE_HOSTS = ['m.media-amazon.com'];

/** Échec attendu (OMDb injoignable, clé refusée…) : `message` est un texte pour l'utilisateur ; `key` : la clé est en cause. */
export class OmdbFailure extends Error {
  constructor(message, { key = false } = {}) {
    super(message);
    this.name = 'OmdbFailure';
    this.key = key;
  }
}

/** Adresse d'une requête ; les paramètres vides ou absents sont omis. */
export function omdbUrl(params) {
  const url = new URL(OMDB_API);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

/** Adresse `https:` d'une affiche d'un hôte déclaré, sinon `null` (« N/A » : OMDb n'en a pas). */
export function imageUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.replace(/^http:\/\//i, 'https://'));
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Réponses « rien trouvé » d'OMDb (`Error`), qui ne sont pas des pannes. */
const NOT_FOUND = /not found|incorrect imdb id|too many results/i;

/** Client OMDb d'un plugin : la clé est relue à chaque requête. */
export function createOmdb(ctx) {
  const t = translator(ctx.locale);
  const key = () => {
    const v = ctx.settings.get('key');
    return typeof v === 'string' ? v.trim() : '';
  };
  return {
    t,
    hasKey: () => key() !== '',
    /** JSON d'une requête ; `null` quand OMDb ne trouve rien. Lève `OmdbFailure` (message pour l'utilisateur) sinon. */
    async get(params = {}, { timeout } = {}) {
      const k = key();
      if (!k) throw new OmdbFailure(t('noKey'), { key: true });
      let res;
      try {
        res = await ctx.http.request(omdbUrl({ apikey: k, r: 'json', ...params }), { headers: { accept: 'application/json' }, ...(timeout ? { timeout } : {}) });
      } catch {
        // Le message du client HTTP n'est pas repris : il est technique (et cite l'adresse, donc la clé).
        throw new OmdbFailure(t('unreachable'));
      }
      let body = null;
      try {
        body = JSON.parse(res.text);
      } catch {
        // Réponse illisible : traitée plus bas d'après le code.
      }
      const error = typeof body?.Error === 'string' ? body.Error : '';
      if (/request limit/i.test(error)) throw new OmdbFailure(t('limit'));
      if (res.status === 401 || res.status === 403 || /api key/i.test(error)) throw new OmdbFailure(t('keyRefused'), { key: true });
      if (res.status === 404) return null;
      if (res.status < 200 || res.status > 299) throw new OmdbFailure(t('status', { status: res.status }));
      if (!body || typeof body !== 'object') throw new OmdbFailure(t('unreachable'));
      if (body.Response === 'False') {
        if (!error || NOT_FOUND.test(error)) return null;
        throw new OmdbFailure(t('unreachable'));
      }
      return body;
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof OmdbFailure) return { failure: err.message };
    throw err;
  }
}
