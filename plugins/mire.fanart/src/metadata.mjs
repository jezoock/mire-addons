/**
 * Images des films et séries (contribution `metadata`, id `fanart`), depuis fanart.tv : affiche et image de fond, dans la
 * langue choisie quand elles existent. Il faut une clé fanart.tv (réglage `key`, secret) : sans elle, `requires` dit ce
 * qui manque et aucune requête n'est faite. La fiche ne porte que le titre, l'année et les images : le résumé et les
 * genres viennent des autres sources d'infos.
 *
 * fanart.tv ne se cherche pas par titre (voir `fanart.mjs`) : Wikidata, sans clé, donne d'après le titre le numéro TMDB
 * ou IMDb d'un film, ou TheTVDB d'une série ; fanart.tv donne alors ses images. Une série qui n'a pas de numéro TheTVDB
 * sur Wikidata n'a pas d'image ici.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : les images sont rendues par leur adresse (`assets.fanart.tv`, déclaré
 * dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (clé refusée, service injoignable) est rendu
 * `{ failure: "<message>" }`.
 */
import { fanartIds, kindOf, labelIn, yearOf } from './entity.mjs';
import { createFanart, imageUrl, orFailure } from './fanart.mjs';
import { bestMatch, fold, parseVideo, rankByTitle } from './text.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par titre) avant d'être oubliées. */
const MEMORY = 500;
/** Entités lues pour une recherche : Wikidata classe par pertinence, les suivantes ne sont presque jamais le bon film. */
const SEARCHED = 8;
/** Langue des images sans texte chez fanart.tv : `00`, ou vide. */
const TEXTLESS = ['00', ''];

const languagesOf = (lang) => (lang === 'en' ? ['en'] : [lang, 'en']);
const likes = (x) => Number(x?.likes) || 0;

/** L'image la plus aimée dont la langue est la première de `order` qui en a une ; sinon la plus aimée de toutes. */
function choose(list, order) {
  const usable = (Array.isArray(list) ? list : []).filter((x) => imageUrl(x?.url));
  const byLikes = (a, b) => likes(b) - likes(a);
  for (const lang of order) {
    const found = usable.filter((x) => String(x.lang ?? '').toLowerCase() === lang).sort(byLikes);
    if (found.length) return imageUrl(found[0].url);
  }
  return usable.length ? imageUrl([...usable].sort(byLikes)[0].url) : null;
}

export default function createMetadata(ctx) {
  const fanart = createFanart(ctx);
  const { t } = fanart;
  const get = (pathname) => fanart.get(pathname, { timeout: TIMEOUT });
  const wikidata = (params) => fanart.wikidata(params, { timeout: TIMEOUT });

  /** Films et séries de Wikidata (avec un numéro que fanart.tv comprend) pour `title`, dans la langue puis en anglais. */
  async function searchTitles(title, lang) {
    for (const l of languagesOf(lang)) {
      const data = await wikidata({ action: 'wbsearchentities', search: title, language: l, uselang: l, type: 'item', limit: 10 });
      const ids = (Array.isArray(data?.search) ? data.search : []).map((r) => r?.id).filter((id) => /^Q\d+$/.test(String(id)));
      if (!ids.length) continue;
      const found = await wikidata({ action: 'wbgetentities', ids: ids.slice(0, SEARCHED).join('|'), props: 'claims|labels', languages: languagesOf(lang).join('|') });
      const list = ids
        .slice(0, SEARCHED)
        .map((id) => found?.entities?.[id])
        .filter((e) => e && typeof e.id === 'string' && !('missing' in e) && kindOf(e) && fanartIds(e).length);
      if (list.length) return list;
    }
    return [];
  }

  const titlesOf = (e, lang) => [...new Set(languagesOf(lang).map((l) => labelIn(e.labels, [l])).filter(Boolean))];

  /** Fiche d'après la réponse de fanart.tv ; `null` quand elle n'a ni affiche ni image de fond. */
  function factsOf(data, { series, title, year, picked }, lang) {
    const poster = choose(series ? data?.tvposter : data?.movieposter, [lang, 'en', ...TEXTLESS]);
    const backdrop = choose(series ? data?.showbackground : data?.moviebackground, [...TEXTLESS, lang, 'en']);
    if (!poster && !backdrop) return null;
    return {
      title: title || (typeof data?.name === 'string' ? data.name : ''),
      year: year || '',
      image: poster,
      ...(backdrop ? { backdrop } : {}),
      series,
      source: 'fanart.tv',
      ...(picked ? { picked: true } : {}),
    };
  }

  /** Images du premier numéro que fanart.tv connaît. */
  async function imagesOf(kind, ids) {
    for (const id of ids) {
      const data = await get(`/${kind === 'series' ? 'tv' : 'movies'}/${id}`);
      if (data) return data;
    }
    return null;
  }

  async function find({ type, title, year }, lang) {
    const found = await searchTitles(title, lang);
    // Un épisode est décrit par sa série, jamais par un film ; un film peut être une série mal nommée.
    const wanted = found.filter((e) => kindOf(e) === (type === 'tv' ? 'series' : 'movie'));
    const pool = wanted.length || type === 'tv' ? wanted : found;
    const hit = bestMatch(pool, title, (e) => titlesOf(e, lang), yearOf, year);
    if (!hit) return null;
    const series = kindOf(hit) === 'series';
    const data = await imagesOf(series ? 'series' : 'movie', fanartIds(hit));
    return data ? factsOf(data, { series, title: labelIn(hit.labels, languagesOf(lang)), year: yearOf(hit) }, lang) : null;
  }

  // Une seule recherche par titre : les épisodes traités en parallèle partagent la même requête.
  const lookups = new Map();
  function lookup(parsed, lang) {
    const k = `${lang}\u0000${parsed.type}\u0000${fold(parsed.title)}\u0000${parsed.type === 'tv' ? '' : parsed.year}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const search = find(parsed, lang);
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
    const parsed = override ? { type: override.type || 'movie', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (!parsed.title) return null;
    return lookup(parsed, fanart.language());
  }

  // Fiche choisie par l'utilisateur (« movie:603 », « movie:tt0133093 » ou « tv:81189 »).
  async function byId(pick) {
    const m = /^(movie|tv):(\d+|tt\d+)$/.exec(String(pick?.id ?? ''));
    if (!m) return undefined;
    const series = m[1] === 'tv';
    const data = await get(`/${series ? 'tv' : 'movies'}/${m[2]}`);
    const facts = data ? factsOf(data, { series, title: typeof pick?.title === 'string' ? pick.title : '', year: String(pick?.year ?? ''), picked: true }, fanart.language()) : null;
    return facts ?? undefined;
  }

  async function candidates({ item, query, year } = {}) {
    const lang = fanart.language();
    // Une série (regroupement) ou un épisode : seulement les séries.
    const tvOnly = item?.tv === true || /S\d{1,2}\s*E\d{1,3}/i.test(item?.name || '');
    const found = (await searchTitles(query, lang)).filter((e) => !tvOnly || kindOf(e) === 'series');
    return rankByTitle(found, query, (e) => titlesOf(e, lang), yearOf, year)
      .slice(0, 12)
      .map((e) => {
        const series = kindOf(e) === 'series';
        return {
          id: `${series ? 'tv' : 'movie'}:${fanartIds(e)[0]}`,
          title: labelIn(e.labels, languagesOf(lang)) || e.id,
          year: yearOf(e),
          sub: series ? t('series') : t('movie'),
          image: null,
        };
      });
  }

  return {
    id: 'fanart',
    kinds: ['video'],
    group: 'videos',
    concurrency: 3,
    requires: () => (fanart.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
