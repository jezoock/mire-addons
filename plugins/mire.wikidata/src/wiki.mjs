/**
 * Clients de Wikidata (API `w/api.php`) et de Wikipédia (résumé d'un article, API REST), par le client HTTP du
 * contexte (seuls les hôtes déclarés sont joignables). Aucune clé ni aucun compte. Un hôte de Wikipédia par langue :
 * `WIKI_LANGUAGES` est la liste des langues du manifeste (un test le vérifie), pas de joker.
 *
 * Identité : Mire envoie lui-même son `User-Agent` (`Mire/1.0 (lecteur multimédia personnel)`) et écarte celui qu'un
 * plugin voudrait y mettre ; il n'y figure aucune donnée personnelle. Les requêtes se font une à la fois par fiche, et
 * un code 429 (trop de demandes) n'est jamais réessayé : un message simple est rendu.
 */
import { translator } from './texts.mjs';

export const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
/** Langues de Wikipédia dont l'hôte est déclaré dans `permissions.hosts` (`<langue>.wikipedia.org`). */
export const WIKI_LANGUAGES = Object.freeze(['fr', 'en', 'de', 'es', 'it']);
/** Hôtes des images : ceux de `permissions.hosts` qui ne sont ni Wikidata ni une Wikipédia (un test le vérifie). */
export const IMAGE_HOSTS = ['upload.wikimedia.org'];

/** Échec attendu (Wikipédia injoignable, trop de demandes…) : `message` est un texte pour l'utilisateur. */
export class WikiFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'WikiFailure';
  }
}

/**
 * Langue de l'article et des textes : le réglage `language` s'il est fixé et connu, sinon la langue de l'interface si
 * elle fait partie de `WIKI_LANGUAGES`, sinon l'anglais (la Wikipédia la plus fournie).
 */
export function wikiLanguage(setting, locale) {
  const fixed = typeof setting === 'string' ? setting.trim().toLowerCase() : '';
  const wanted = fixed && fixed !== 'auto' ? fixed : String(locale || 'en').toLowerCase().split(/[-_]/)[0];
  return WIKI_LANGUAGES.includes(wanted) ? wanted : 'en';
}

/** Adresse d'une action de l'API de Wikidata (réponse en JSON) ; les paramètres vides ou absents sont omis. */
export function apiUrl(params) {
  const url = new URL(WIKIDATA_API);
  for (const [k, v] of Object.entries({ ...params, format: 'json' })) if (v !== '' && v != null) url.searchParams.set(k, String(v));
  return url.toString();
}

/** Adresse du résumé d'un article (`title` : le titre de la page, avec ses espaces). */
export const summaryUrl = (lang, title) => `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(String(title).replace(/ /g, '_'))}`;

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

/** Client d'un plugin : la langue est relue à chaque requête. */
export function createWiki(ctx) {
  const t = translator(ctx.locale);
  const language = () => wikiLanguage(ctx.settings.get('language'), ctx.locale);

  /** JSON d'une adresse ; `null` pour 404. Lève `WikiFailure` (message pour l'utilisateur) sinon. */
  async function getJson(url, timeout) {
    let res;
    try {
      res = await ctx.http.request(url, { headers: { accept: 'application/json' }, ...(timeout ? { timeout } : {}) });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais).
      throw new WikiFailure(t('unreachable'));
    }
    if (res.status === 404) return null;
    if (res.status === 429) throw new WikiFailure(t('busy'));
    if (res.status < 200 || res.status > 299) throw new WikiFailure(t('status', { status: res.status }));
    try {
      return JSON.parse(res.text);
    } catch {
      throw new WikiFailure(t('unreachable'));
    }
  }

  return {
    t,
    language,
    /** Réponse d'une action de Wikidata ; une réponse d'erreur de l'API (`error`) est une panne. */
    async api(params, { timeout } = {}) {
      const data = await getJson(apiUrl(params), timeout);
      if (!data || typeof data !== 'object' || data.error) throw new WikiFailure(t('unreachable'));
      return data;
    },
    /** Résumé de l'article `title` de la Wikipédia `lang` ; `null` s'il n'existe pas. */
    summary: (lang, title, { timeout } = {}) => getJson(summaryUrl(lang, title), timeout),
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof WikiFailure) return { failure: err.message };
    throw err;
  }
}
