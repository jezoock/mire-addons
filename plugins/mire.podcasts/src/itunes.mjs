/**
 * Annuaire de podcasts d'Apple (API de recherche iTunes, sans clé ni compte) : https://itunes.apple.com.
 * - recherche par nom : `/search?media=podcast&entity=podcast&term=…&country=FR&limit=1` ;
 * - épisodes d'un podcast : `/lookup?id=<collectionId>&entity=podcastEpisode&limit=<n>` (le podcast d'abord, puis ses
 *   épisodes, les plus récents d'abord ; 200 au plus).
 * Un seul hôte, déclaré dans `permissions.hosts`. Les adresses des fichiers des épisodes (`episodeUrl`), elles, sont
 * ouvertes par le lecteur de Mire : le plugin n'a pas à les lire.
 * Identité : Mire envoie lui-même son `User-Agent` ; aucune donnée de l'utilisateur ne part, hors le nom cherché.
 */

export const HOST = 'itunes.apple.com';
export const TIMEOUT = 15000;
/** L'API refuse plus de 200 épisodes d'une requête. */
export const MAX_EPISODES = 200;

/** Pays de l'annuaire (deux lettres) d'après la langue de Mire (`fr` → FR, `fr-BE` → BE, `en` → US). */
const LANGUAGE_COUNTRY = { fr: 'FR', en: 'US', de: 'DE', es: 'ES', it: 'IT', pt: 'PT', nl: 'NL', ja: 'JP' };
export function defaultCountry(locale) {
  const m = /^([a-z]{2,3})(?:[-_][A-Za-z]{4})?(?:[-_]([A-Za-z]{2}))?\b/i.exec(String(locale || ''));
  if (!m) return 'US';
  return m[2] ? m[2].toUpperCase() : (LANGUAGE_COUNTRY[m[1].toLowerCase()] ?? 'US');
}

export function searchUrl(term, country) {
  const query = new URLSearchParams({ media: 'podcast', entity: 'podcast', term, country, limit: '1' });
  return `https://${HOST}/search?${query}`;
}

export function lookupUrl(id, country, limit) {
  const query = new URLSearchParams({ id, entity: 'podcastEpisode', country, limit: String(Math.min(limit, MAX_EPISODES)) });
  return `https://${HOST}/lookup?${query}`;
}

/**
 * Ce que l'utilisateur a écrit pour désigner un podcast : un numéro (`1234567890`), un lien Apple Podcasts
 * (`https://podcasts.apple.com/fr/podcast/nom/id1234567890`), sinon un nom à chercher. `null` : ligne vide.
 */
export function parseEntry(raw) {
  const s = String(raw ?? '').trim().slice(0, 200);
  if (!s) return null;
  if (/^\d{4,12}$/.test(s)) return { id: s };
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && /(^|\.)podcasts\.apple\.com$/i.test(u.hostname)) {
      const m = /\/id(\d{4,12})(?:[/?#]|$)/.exec(u.pathname);
      if (m) return { id: m[1] };
    }
    // Une autre adresse n'est pas un podcast de l'annuaire : l'adresse d'un flux se met dans la bibliothèque.
    return null;
  } catch {
    return { term: s };
  }
}

async function getJson(ctx, url) {
  const answer = await ctx.http.getJson(url, { timeout: TIMEOUT, headers: { accept: 'application/json' } });
  if (!answer || typeof answer !== 'object' || !Array.isArray(answer.results)) throw new Error('iTunes: unexpected answer.');
  return answer.results;
}

/** Numéro du premier podcast trouvé pour un nom, ou `null` s'il n'y en a pas. */
export async function findShow(ctx, term, country) {
  const results = await getJson(ctx, searchUrl(term, country));
  const first = results.find((r) => r && typeof r === 'object' && Number.isInteger(r.collectionId));
  return first ? String(first.collectionId) : null;
}

/**
 * Podcast et épisodes d'un numéro : `{ show, episodes }` (`show` : première réponse de la sorte « podcast », `null` si
 * elle manque). Les épisodes sont rendus au format de `episode.mjs`.
 */
export async function lookupShow(ctx, id, country, limit) {
  const results = await getJson(ctx, lookupUrl(id, country, limit));
  const show = results.find((r) => r && typeof r === 'object' && r.kind === 'podcast') ?? null;
  const title = typeof show?.collectionName === 'string' ? show.collectionName : '';
  const episodes = results
    .filter((r) => r && typeof r === 'object' && r.wrapperType === 'podcastEpisode')
    .map((r) => ({
      key: `podcast:apple:${id}|${r.trackId}`,
      title: r.trackName,
      url: r.episodeUrl,
      mime: r.episodeContentType,
      show: r.collectionName || title,
      author: show?.artistName,
      overview: r.description || r.shortDescription,
      published: typeof r.releaseDate === 'string' ? Date.parse(r.releaseDate) || null : null,
      duration: Number.isFinite(r.trackTimeMillis) ? r.trackTimeMillis / 1000 : null,
      image: r.artworkUrl600 || show?.artworkUrl600 || r.artworkUrl160,
      genres: Array.isArray(r.genres) ? r.genres.map((g) => (typeof g === 'string' ? g : g?.name)) : show ? [show.primaryGenreName] : [],
    }));
  return { show, episodes };
}
