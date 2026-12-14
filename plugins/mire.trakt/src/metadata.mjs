/**
 * Infos en ligne des films et séries (contribution `metadata`, id `trakt`), depuis Trakt, et ce que l'utilisateur y a vu.
 *
 * Il faut l'application Trakt de l'utilisateur (réglages `clientId` et `clientSecret`) et la synchronisation activée
 * (réglage `sync`) : sans elles, `requires` dit ce qui manque et **aucune requête n'est faite**. Une fois la
 * synchronisation activée, le plugin relie le compte (code d'appareil, `account.mjs`) ; les titres déjà vus sur Trakt
 * (`/sync/watched`) sont alors signalés (« Vu sur Trakt ») dans la liste des fiches proposées au choix.
 *
 * Ce que Mire ne permet pas encore (SDK 0.1.0) : aucun événement de lecture n'est donné aux plugins (`ctx.events`
 * n'annonce que la langue) et une fiche n'a pas de champ « vu » ; le plugin n'envoie donc rien à Trakt de ce que
 * l'utilisateur regarde dans Mire.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : un échec attendu (application refusée, Trakt injoignable) est rendu
 * `{ failure: "<message>" }`. Trakt ne sert aucune image : les fiches n'en ont pas. Titres et résumés : dans la langue
 * choisie quand Trakt la connaît, sinon dans celle d'origine.
 */
import { createAccount } from './account.mjs';
import { bestMatch, fold, parseVideo, plainText, rankByTitle } from './text.mjs';
import { createTrakt, orFailure, TraktFailure } from './trakt.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par série) avant d'être oubliées. */
const MEMORY = 500;
/** Durée pendant laquelle la liste des titres vus est gardée. */
const WATCHED_TTL = 10 * 60 * 1000;

const text = (v) => (typeof v === 'string' ? v : '');
const yearOf = (x) => (Number.isInteger(x?.year) ? String(x.year) : text(x?.year).slice(0, 4));
/** « science-fiction » → « Science fiction » ; deux genres au plus. */
const genreText = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((g) => typeof g === 'string' && g)
    .slice(0, 2)
    .map((g) => g.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()))
    .join(', ');
/** Numéro Trakt d'un film ou d'une série, ou `''`. */
const traktId = (x) => (Number.isInteger(x?.ids?.trakt) && x.ids.trakt > 0 ? String(x.ids.trakt) : '');
const route = (type) => (type === 'show' ? 'shows' : 'movies');

export default function createMetadata(ctx, options) {
  const api = createTrakt(ctx, options);
  const account = createAccount(ctx, api, options);
  const { t } = api;
  const get = (pathname, params, extra) => api.get(pathname, params, { timeout: TIMEOUT, ...extra });

  const lookups = new Map();

  // Titres vus sur Trakt : lus une fois, gardés quelques minutes ; vides si le compte n'est pas relié ou Trakt ne répond pas.
  let watchedList = null;
  const clock = options?.now ?? Date.now;
  async function watched() {
    if (watchedList && clock() - watchedList.at < WATCHED_TTL) return watchedList.ids;
    const bearer = await account.accessToken().catch(() => null);
    if (!bearer) return new Set();
    try {
      const [movies, shows] = await Promise.all([get('/sync/watched/movies', {}, { bearer }), get('/sync/watched/shows', { extended: 'noseasons' }, { bearer })]);
      const ids = new Set();
      for (const r of Array.isArray(movies) ? movies : []) if (traktId(r?.movie)) ids.add(`movie:${traktId(r.movie)}`);
      for (const r of Array.isArray(shows) ? shows : []) if (traktId(r?.show)) ids.add(`show:${traktId(r.show)}`);
      watchedList = { ids, at: clock() };
      return ids;
    } catch (err) {
      if (!(err instanceof TraktFailure)) throw err;
      return new Set();
    }
  }

  // Au démarrage du plugin, et à chaque réglage qui change : compte relié ou abandonné selon la synchronisation.
  const safely = (run) =>
    run().catch((err) => {
      // Jamais le détail : une erreur du client HTTP pourrait citer une adresse ou un en-tête.
      ctx.log.warn(`Trakt : ${err instanceof Error ? err.name : 'erreur'}`);
    });
  let wasOn = api.enabled();
  let credentialsKey = `${api.setting('clientId')}\u0000${api.setting('clientSecret')}`;
  ctx.settings.onChange((name) => {
    if (name === 'sync') {
      const on = api.enabled();
      if (on === wasOn) return;
      wasOn = on;
      watchedList = null;
      lookups.clear();
      safely(() => (on ? account.start() : account.stop()));
    } else if (name === 'clientId' || name === 'clientSecret') {
      const key = `${api.setting('clientId')}\u0000${api.setting('clientSecret')}`;
      if (key === credentialsKey) return;
      credentialsKey = key;
      watchedList = null;
      if (api.enabled()) safely(() => account.reset());
    } else if (name === 'language') lookups.clear();
  });
  if (api.enabled()) safely(() => account.start());

  /** Fiche d'un film ou d'une série de Trakt, titre et résumé dans la langue choisie si Trakt la connaît. */
  async function factsOf(type, media, extra = {}) {
    const lang = api.language();
    let title = text(media.title);
    let overview = text(media.overview);
    const id = traktId(media);
    if (lang !== 'en' && id) {
      const translations = await get(`/${route(type)}/${id}/translations/${lang}`).catch(() => null);
      const found = (Array.isArray(translations) ? translations : []).find((x) => text(x?.title) || text(x?.overview));
      if (found) {
        title = text(found.title) || title;
        overview = text(found.overview) || overview;
      }
    }
    return { title, year: yearOf(media), overview: plainText(overview), genre: genreText(media.genres), image: null, series: type === 'show', source: 'Trakt', ...extra };
  }

  /** Résultats d'une recherche (`GET /search/<types>`) : `[{ type, media }]`. */
  async function search(types, params) {
    const data = await get(`/search/${types}`, { extended: 'full', limit: 10, ...params });
    return (Array.isArray(data) ? data : [])
      .map((r) => ({ type: r?.type === 'show' ? 'show' : r?.type === 'movie' ? 'movie' : '', media: r?.[r?.type] }))
      .filter((r) => r.type && r.media && text(r.media.title) && traktId(r.media));
  }
  const titlesOf = (r) => [r.media.title];

  // Une seule recherche par série : les épisodes traités en parallèle partagent la même requête.
  function lookupSeries(title, lang) {
    const k = `${lang}\u0000${fold(title)}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const found = search('show', { query: title }).then((list) => {
        const best = bestMatch(list, title, titlesOf, (r) => yearOf(r.media), '');
        return best ? factsOf('show', best.media) : null;
      });
      // Une recherche en échec n'est pas gardée : nouvel essai à l'épisode suivant.
      lookups.set(
        k,
        found.catch((err) => {
          lookups.delete(k);
          throw err;
        }),
      );
    }
    return lookups.get(k);
  }

  async function lookupMovie(title, year) {
    const best = (list) => bestMatch(list, title, titlesOf, (r) => yearOf(r.media), year);
    let found = best(await search('movie', { query: title, years: year }));
    if (!found && year) found = best(await search('movie', { query: title }));
    return found ? factsOf('movie', found.media) : null;
  }

  async function scrape(item, override) {
    const parsed = override ? { type: override.type === 'tv' ? 'tv' : 'movie', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (!parsed.title) return null;
    return parsed.type === 'tv' ? lookupSeries(parsed.title, api.language()) : lookupMovie(parsed.title, parsed.year);
  }

  // Fiche choisie par l'utilisateur (« movie:123 » ou « show:456 », numéros Trakt).
  async function byId(pick) {
    const [type, id] = String(pick?.id ?? '').split(':');
    if ((type !== 'movie' && type !== 'show') || !/^\d+$/.test(id ?? '')) return undefined;
    const media = await get(`/${route(type)}/${id}`, { extended: 'full' });
    if (!media || !text(media.title)) return undefined;
    return factsOf(type, { ...media, ids: { ...media.ids, trakt: Number(id) } }, { picked: true });
  }

  async function candidates({ item, query, year } = {}) {
    // Une série (regroupement) ou un épisode : seulement les séries.
    const tvOnly = item?.tv === true || /S\d{1,2}\s*E\d{1,3}/i.test(item?.name || '');
    const list = await search(tvOnly ? 'show' : 'movie,show', { query, limit: 20 });
    const seen = await watched();
    return rankByTitle(list, query, titlesOf, (r) => yearOf(r.media), year)
      .slice(0, 12)
      .map((r) => {
        const original = text(r.media.title);
        return {
          id: `${r.type}:${traktId(r.media)}`,
          title: original,
          year: yearOf(r.media),
          sub: [r.type === 'show' ? t('series') : t('movie'), seen.has(`${r.type}:${traktId(r.media)}`) ? t('watched') : ''].filter(Boolean).join(', '),
          image: null,
        };
      });
  }

  return {
    id: 'trakt',
    kinds: ['video'],
    group: 'videos',
    concurrency: 3,
    requires: () => (api.ready() ? null : { skipped: t('skipped'), error: api.enabled() ? t('noKey') : t('needSync') }),
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
