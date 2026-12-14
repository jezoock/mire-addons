/**
 * Infos en ligne des séries (contribution `metadata`, id `tvmaze`), depuis TVmaze. Aucune clé.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : les images sont rendues par leur adresse (`static.tvmaze.com`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (TVmaze injoignable) est rendu
 * `{ failure: "<message>" }`. TVmaze ne connaît que des séries, en anglais : seuls les épisodes (`S01E03`) sont
 * proposés à la récupération groupée, et les films n'ont jamais de fiche ici.
 */
import { bestMatch, episodeIndex, fold, parseVideo, plainText } from './text.mjs';
import { createTvmaze, imageUrl, orFailure } from './tvmaze.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par série) avant d'être oubliées. */
const MEMORY = 500;

const yearOf = (show) => String(show?.premiered || '').slice(0, 4);

/** Fiche d'après une série de TVmaze. */
function factsOf(show) {
  const poster = show.image?.original || show.image?.medium;
  return {
    title: show.name,
    year: yearOf(show),
    overview: plainText(show.summary),
    genre: (Array.isArray(show.genres) ? show.genres : []).slice(0, 2).join(', '),
    image: imageUrl(poster),
    series: true,
    source: 'TVmaze',
  };
}

export default function createMetadata(ctx, options) {
  const tvmaze = createTvmaze(ctx, options);
  const { t } = tvmaze;
  const get = (pathname, params) => tvmaze.get(pathname, params, { timeout: TIMEOUT });
  const shows = (data) => (Array.isArray(data) ? data : []).map((r) => r?.show).filter((s) => s && typeof s.name === 'string' && Number.isInteger(s.id));

  // Une seule recherche par série : les épisodes traités en parallèle partagent la même requête.
  const lookups = new Map();
  function lookupSeries(title, year) {
    const k = `${fold(title)}\u0000${year}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const search = get('/search/shows', { q: title }).then((data) => {
        const show = bestMatch(shows(data), title, (s) => s.name, yearOf, year);
        return show ? factsOf(show) : null;
      });
      // Une recherche en échec n'est pas gardée : nouvel essai à l'épisode suivant.
      lookups.set(
        k,
        search.catch((err) => {
          lookups.delete(k);
          throw err;
        }),
      );
    }
    return lookups.get(k);
  }

  async function scrape(item, override) {
    // Sans correction de l'utilisateur, seuls les épisodes sont cherchés : TVmaze n'a pas de films.
    const parsed = override ? { type: 'tv', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (parsed.type !== 'tv' || !parsed.title) return null;
    return lookupSeries(parsed.title, parsed.year);
  }

  // Fiche choisie par l'utilisateur (le numéro de la série sur TVmaze).
  async function byId(pick) {
    const id = String(pick?.id ?? '');
    if (!/^\d+$/.test(id)) return undefined;
    const show = await get(`/shows/${id}`);
    if (!show || typeof show.name !== 'string') return undefined;
    return { ...factsOf(show), picked: true };
  }

  async function candidates({ query, year } = {}) {
    const data = await get('/search/shows', { q: query });
    // Les résultats de TVmaze sont déjà classés par pertinence ; l'année, si elle est donnée, passe devant.
    const list = shows(data);
    const first = year ? list.filter((s) => yearOf(s) === String(year)) : [];
    return [...first, ...list.filter((s) => !first.includes(s))].slice(0, 12).map((s) => ({
      id: String(s.id),
      title: s.name,
      year: yearOf(s),
      sub: [t('series'), s.network?.name || s.webChannel?.name || ''].filter(Boolean).join(', '),
      image: imageUrl(s.image?.medium),
    }));
  }

  return {
    id: 'tvmaze',
    kinds: ['video'],
    group: 'videos',
    concurrency: 2,
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []).filter((v) => episodeIndex(String(v?.name ?? '')) >= 0),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
