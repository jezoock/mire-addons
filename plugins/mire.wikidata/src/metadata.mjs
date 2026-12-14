/**
 * Infos en ligne des films et séries (contribution `metadata`, id `wikidata`), depuis Wikidata (titre, année, genres)
 * et Wikipédia (résumé de l'article et son image, souvent l'affiche). Aucune clé ni aucun compte.
 *
 * Déroulement d'une fiche : recherche de l'entité sur Wikidata d'après le titre, lecture de ses déclarations (seules
 * celles d'un film ou d'une série sont gardées, d'après leur classe ou leurs identifiants TMDB, TheTVDB, IMDb), puis
 * résumé de l'article dans la langue choisie (à défaut, en anglais) et libellés des genres.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : l'image est rendue par son adresse (`upload.wikimedia.org`, déclaré
 * dans `permissions.hosts`) et Mire la copie lui-même ; un échec attendu est rendu `{ failure: "<message>" }`.
 */
import { articleOf, genreIds, kindOf, labelIn, yearOf } from './entity.mjs';
import { bestMatch, fold, parseVideo, plainText, rankByTitle } from './text.mjs';
import { createWiki, imageUrl, orFailure } from './wiki.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par titre) avant d'être oubliées. */
const MEMORY = 500;
/** Entités lues pour une recherche : Wikidata classe par pertinence, les suivantes ne sont presque jamais le bon film. */
const SEARCHED = 8;

const languagesOf = (lang) => (lang === 'en' ? ['en'] : [lang, 'en']);

export default function createMetadata(ctx) {
  const wiki = createWiki(ctx);
  const { t } = wiki;
  const api = (params) => wiki.api(params, { timeout: TIMEOUT });

  /** Entités de Wikidata (numéros `Q…`) avec ce qu'il faut pour les reconnaître et les décrire. */
  async function entities(ids, lang) {
    if (!ids.length) return [];
    const data = await api({
      action: 'wbgetentities',
      ids: ids.join('|'),
      props: 'claims|labels|descriptions|sitelinks',
      languages: languagesOf(lang).join('|'),
      sitefilter: languagesOf(lang).map((l) => `${l}wiki`).join('|'),
    });
    return ids.map((id) => data?.entities?.[id]).filter((e) => e && typeof e.id === 'string' && !('missing' in e));
  }

  /** Films et séries que Wikidata trouve pour `title`, dans la langue choisie puis, sans résultat, en anglais. */
  async function searchTitles(title, lang) {
    for (const l of languagesOf(lang)) {
      const data = await api({ action: 'wbsearchentities', search: title, language: l, uselang: l, type: 'item', limit: 10 });
      const ids = (Array.isArray(data?.search) ? data.search : []).map((r) => r?.id).filter((id) => /^Q\d+$/.test(String(id)));
      const found = (await entities(ids.slice(0, SEARCHED), lang)).filter((e) => kindOf(e));
      if (found.length) return found;
    }
    return [];
  }

  const titlesOf = (e, lang) => [...new Set(languagesOf(lang).map((l) => labelIn(e.labels, [l])).filter(Boolean))];

  /** Libellés (deux au plus) des genres de l'entité. */
  async function genres(entity, lang) {
    const ids = genreIds(entity).slice(0, 4);
    if (!ids.length) return '';
    const data = await api({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels', languages: languagesOf(lang).join('|') });
    return ids
      .map((id) => labelIn(data?.entities?.[id]?.labels, languagesOf(lang)))
      .filter(Boolean)
      .slice(0, 2)
      .join(', ');
  }

  /** Fiche d'après une entité : résumé et image de son article, libellés des genres. `null` si on n'a rien à apprendre. */
  async function factsOf(entity, lang, picked) {
    const article = articleOf(entity, lang);
    const summary = article ? await wiki.summary(article.lang, article.title, { timeout: TIMEOUT }) : null;
    // Une page d'homonymie n'est ni un résumé ni une affiche.
    const standard = summary?.type === 'standard' ? summary : null;
    const extract = plainText(standard?.extract);
    const image = imageUrl(standard?.thumbnail?.source);
    // Sans article, la courte description de Wikidata (« film français de 2001 ») vaut mieux que rien.
    const overview = extract || labelIn(entity.descriptions, languagesOf(lang));
    const genre = await genres(entity, lang);
    if (!picked && !overview && !image && !genre) return null;
    return {
      title: labelIn(entity.labels, languagesOf(lang)) || article?.title || '',
      year: yearOf(entity),
      overview,
      genre,
      image,
      series: kindOf(entity) === 'series',
      source: extract || image ? 'Wikipedia' : 'Wikidata',
      ...(picked ? { picked: true } : {}),
    };
  }

  async function find({ type, title, year }, lang) {
    const found = await searchTitles(title, lang);
    // Un épisode est décrit par sa série, jamais par un film ; un film peut être une série mal nommée.
    const wanted = found.filter((e) => kindOf(e) === (type === 'tv' ? 'series' : 'movie'));
    const pool = wanted.length || type === 'tv' ? wanted : found;
    const hit = bestMatch(pool, title, (e) => titlesOf(e, lang), yearOf, year);
    return hit ? factsOf(hit, lang) : null;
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

  // Une autre langue : ce qui a été appris dans l'ancienne est oublié.
  ctx.settings.onChange(() => lookups.clear());

  async function scrape(item, override) {
    const parsed = override ? { type: override.type || 'movie', title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    if (!parsed.title) return null;
    return lookup(parsed, wiki.language());
  }

  // Fiche choisie par l'utilisateur (le numéro Wikidata, `Q…`).
  async function byId(pick) {
    const id = String(pick?.id ?? '');
    if (!/^Q\d+$/.test(id)) return undefined;
    const lang = wiki.language();
    const [entity] = await entities([id], lang);
    return entity ? factsOf(entity, lang, true) : undefined;
  }

  async function candidates({ item, query, year } = {}) {
    const lang = wiki.language();
    // Une série (regroupement) ou un épisode : seulement les séries.
    const tvOnly = item?.tv === true || /S\d{1,2}\s*E\d{1,3}/i.test(item?.name || '');
    const found = (await searchTitles(query, lang)).filter((e) => !tvOnly || kindOf(e) === 'series');
    return rankByTitle(found, query, (e) => titlesOf(e, lang), yearOf, year)
      .slice(0, 12)
      .map((e) => {
        const title = labelIn(e.labels, languagesOf(lang)) || e.id;
        const description = labelIn(e.descriptions, languagesOf(lang));
        return { id: e.id, title, year: yearOf(e), sub: [kindOf(e) === 'series' ? t('series') : t('movie'), description].filter(Boolean).join(', '), image: null };
      });
  }

  return {
    id: 'wikidata',
    kinds: ['video'],
    group: 'videos',
    concurrency: 3,
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
