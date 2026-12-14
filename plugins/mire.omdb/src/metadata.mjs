/**
 * Infos en ligne des films et séries (contribution `metadata`, id `omdb`), depuis OMDb (qui reprend les fiches d'IMDb).
 * Il faut une clé OMDb (réglage `key`, secret) : sans elle, `requires` dit ce qui manque et aucune requête n'est faite.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : les affiches sont rendues par leur adresse (`m.media-amazon.com`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (clé refusée, limite du jour,
 * OMDb injoignable) est rendu `{ failure: "<message>" }`. OMDb ne connaît que les titres anglais (et d'origine) : un
 * film cherché sous son titre français n'y est pas toujours. Elle ne donne ni image de fond, ni langue au choix.
 */
import { bestMatch, fold, parseVideo, rankByTitle } from './text.mjs';
import { createOmdb, imageUrl, orFailure } from './omdb.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par série) avant d'être oubliées. */
const MEMORY = 500;

/** Texte d'un champ d'OMDb : « N/A » (absent) devient vide. */
const field = (v) => (typeof v === 'string' && v.trim() && v.trim() !== 'N/A' ? v.trim() : '');
/** « 2015–2018 » (série) ou « 2001 » → « 2015 » ; rien d'autre n'est gardé. */
const yearOf = (v) => (/^\d{4}/.exec(field(v)) ?? [''])[0];
const isTitle = (r) => r && typeof r === 'object' && /^tt\d+$/.test(String(r.imdbID ?? '')) && field(r.Title) !== '' && (r.Type === 'movie' || r.Type === 'series');

/** Fiche d'après une réponse d'OMDb (`?i=` ou `?t=`). */
function factsOf(r, picked) {
  return {
    title: field(r.Title),
    year: yearOf(r.Year),
    overview: field(r.Plot),
    genre: field(r.Genre)
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(', '),
    image: imageUrl(field(r.Poster)),
    series: r.Type === 'series',
    source: 'OMDb',
    ...(picked ? { picked: true } : {}),
  };
}

export default function createMetadata(ctx) {
  const omdb = createOmdb(ctx);
  const { t } = omdb;
  const get = (params) => omdb.get(params, { timeout: TIMEOUT });

  /** Fiche d'après son numéro IMDb (`tt0133093`), résumé complet. */
  const byImdb = async (id) => {
    const r = await get({ i: id, plot: 'full' });
    return isTitle(r) ? r : null;
  };

  async function find({ type, title, year }) {
    const kind = type === 'tv' ? 'series' : 'movie';
    // Un titre exact d'abord (avec l'année, puis sans : l'année d'un nom de fichier est parfois fausse), puis la
    // recherche, qui rend plusieurs titres parmi lesquels on choisit celui qui ressemble.
    for (const y of year ? [year, ''] : ['']) {
      const r = await get({ t: title, type: kind, y, plot: 'full' });
      if (isTitle(r) && bestMatch([r], title, (x) => x.Title)) return r;
    }
    const list = ((await get({ s: title, type: kind, y: year }))?.Search ?? []).filter(isTitle);
    const hit = bestMatch(list, title, (x) => x.Title, (x) => yearOf(x.Year), year);
    return hit ? byImdb(hit.imdbID) : null;
  }

  // Une seule recherche par série : les épisodes traités en parallèle partagent la même requête.
  const lookups = new Map();
  function lookup(parsed) {
    // Un épisode est décrit par sa série : l'année d'un nom d'épisode n'a pas de sens.
    const k = `${parsed.type}\u0000${fold(parsed.title)}\u0000${parsed.type === 'tv' ? '' : parsed.year}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const search = find(parsed).then((r) => (r ? factsOf(r) : null));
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

  // Une clé changée : ce qui a été appris avec l'ancienne est oublié.
  ctx.settings.onChange(() => lookups.clear());

  async function scrape(item, override) {
    const parsed = override ? { type: override.type || 'movie', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (!parsed.title) return null;
    return lookup(parsed);
  }

  // Fiche choisie par l'utilisateur (le numéro IMDb).
  async function byId(pick) {
    const id = String(pick?.id ?? '');
    if (!/^tt\d+$/.test(id)) return undefined;
    const r = await byImdb(id);
    return r ? factsOf(r, true) : undefined;
  }

  async function candidates({ item, query, year } = {}) {
    // Une série (regroupement) ou un épisode : seulement les séries.
    const tvOnly = item?.tv === true || /S\d{1,2}\s*E\d{1,3}/i.test(item?.name || '');
    const data = await get({ s: query, type: tvOnly ? 'series' : '', y: tvOnly ? '' : year });
    const list = (data?.Search ?? []).filter(isTitle);
    return rankByTitle(list, query, (r) => r.Title, (r) => yearOf(r.Year), year)
      .slice(0, 12)
      .map((r) => ({
        id: r.imdbID,
        title: field(r.Title),
        year: yearOf(r.Year),
        sub: r.Type === 'series' ? t('series') : t('movie'),
        image: imageUrl(field(r.Poster)),
      }));
  }

  return {
    id: 'omdb',
    kinds: ['video'],
    group: 'videos',
    // La clé gratuite d'OMDb est limitée à 1 000 demandes par jour : on ne les gaspille pas en parallèle.
    concurrency: 2,
    requires: () => (omdb.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
