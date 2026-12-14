/**
 * Infos en ligne des séries (contribution `metadata`, id `tvdb`), depuis TheTVDB. Il faut une clé d'API TheTVDB (réglage
 * `key`, secret) : sans elle, `requires` dit ce qui manque et aucune requête n'est faite.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : les images sont rendues par leur adresse (`artworks.thetvdb.com`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (clé refusée, TheTVDB injoignable) est
 * rendu `{ failure: "<message>" }`. Seules des séries sont cherchées : seuls les épisodes (`S01E03`) sont proposés à la
 * récupération groupée, et les films n'ont jamais de fiche ici. Titres et résumés : dans la langue choisie quand
 * TheTVDB la connaît, sinon dans celle d'origine.
 */
import { bestMatch, episodeIndex, fold, parseVideo, plainText } from './text.mjs';
import { createTvdb, imageUrl, orFailure } from './tvdb.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par série) avant d'être oubliées. */
const MEMORY = 500;

const text = (v) => (typeof v === 'string' ? v : '');
const names = (list) => (Array.isArray(list) ? list : []).map((g) => (typeof g === 'string' ? g : g?.name)).filter((n) => typeof n === 'string' && n);
const yearOf = (r) => String(r?.year || r?.first_air_time || r?.firstAired || '').slice(0, 4);

export default function createMetadata(ctx, options) {
  const tvdb = createTvdb(ctx, options);
  const { t } = tvdb;
  const get = (pathname, params) => tvdb.get(pathname, params, { timeout: TIMEOUT });

  /** Série d'après un résultat de recherche (`GET /search`), titre et résumé dans la langue choisie si TheTVDB l'a. */
  function fromSearch(r, lang) {
    const id = String(r?.tvdb_id ?? '') || String(r?.id ?? '').replace(/^series-/, '');
    if (!/^\d+$/.test(id) || !text(r.name)) return null;
    const translated = text(r.translations?.[lang]);
    return {
      id,
      original: r.name,
      title: translated || r.name,
      // Titres sous lesquels la série peut être demandée (original, traduit, autres noms).
      titles: [r.name, translated, ...names(r.aliases)].filter(Boolean),
      year: yearOf(r),
      overview: text(r.overviews?.[lang]) || text(r.overview),
      genres: names(r.genres),
      image: text(r.image_url) || text(r.thumbnail),
    };
  }
  const results = (data, lang) => (Array.isArray(data?.data) ? data.data : []).map((r) => fromSearch(r, lang)).filter(Boolean);

  const factsOf = (s) => ({
    title: s.title,
    year: s.year,
    overview: plainText(s.overview),
    genre: s.genres.slice(0, 2).join(', '),
    image: imageUrl(s.image),
    series: true,
    source: 'TheTVDB',
  });

  // Une seule recherche par série : les épisodes traités en parallèle partagent la même requête.
  const lookups = new Map();
  function lookupSeries(title, year, lang) {
    const k = `${lang}\u0000${fold(title)}\u0000${year}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const search = get('/search', { query: title, type: 'series', limit: 10 }).then((data) => {
        const found = bestMatch(results(data, lang), title, (s) => s.titles, (s) => s.year, year);
        return found ? factsOf(found) : null;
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

  // Une clé changée (ou une autre langue) : ce qui a été appris avec l'ancienne est oublié.
  ctx.settings.onChange(() => lookups.clear());

  async function scrape(item, override) {
    // Sans correction de l'utilisateur, seuls les épisodes sont cherchés : le plugin ne décrit pas les films.
    const parsed = override ? { type: 'tv', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (parsed.type !== 'tv' || !parsed.title) return null;
    return lookupSeries(parsed.title, parsed.year, tvdb.language());
  }

  // Fiche choisie par l'utilisateur (le numéro de la série sur TheTVDB).
  async function byId(pick) {
    const id = String(pick?.id ?? '');
    if (!/^\d+$/.test(id)) return undefined;
    const lang = tvdb.language();
    const record = (await get(`/series/${id}/extended`, { short: 'true' }))?.data;
    if (!record || !text(record.name)) return undefined;
    // La traduction manque souvent : sans elle, titre et résumé d'origine.
    const translation = (await get(`/series/${id}/translations/${lang}`).catch(() => null))?.data;
    return {
      ...factsOf({
        title: text(translation?.name) || record.name,
        year: yearOf(record),
        overview: text(translation?.overview) || text(record.overview),
        genres: names(record.genres),
        image: text(record.image),
      }),
      picked: true,
    };
  }

  async function candidates({ query, year } = {}) {
    const lang = tvdb.language();
    const list = results(await get('/search', { query, type: 'series', limit: 12 }), lang);
    const first = year ? list.filter((s) => s.year === String(year)) : [];
    return [...first, ...list.filter((s) => !first.includes(s))].slice(0, 12).map((s) => ({
      id: s.id,
      title: s.title,
      year: s.year,
      sub: [t('series'), s.original !== s.title ? s.original : ''].filter(Boolean).join(', '),
      image: imageUrl(s.image),
    }));
  }

  return {
    id: 'tvdb',
    kinds: ['video'],
    group: 'videos',
    concurrency: 3,
    requires: () => (tvdb.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []).filter((v) => episodeIndex(String(v?.name ?? '')) >= 0),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
