/**
 * Infos en ligne des séries animées et des films d'animation (contribution `metadata`, id `anilist`), depuis AniList
 * (API GraphQL). Aucune clé.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : les images sont rendues par leur adresse (`s4.anilist.co`, déclaré
 * dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (AniList injoignable) est rendu
 * `{ failure: "<message>" }`. Seules des animations (`type: ANIME`, sans contenu pour adultes) sont cherchées : la
 * récupération groupée ne propose que les vidéos qui ressemblent à un épisode (`S01E03`, `[Groupe] Titre - 05`), pas les
 * films ; l'utilisateur peut toujours chercher une fiche à la main. Les résumés sont en anglais.
 */
import { bestMatch, episodeIndex, fold, parseVideo, plainText } from './text.mjs';
import { createAnilist, imageUrl, orFailure } from './anilist.mjs';

const TIMEOUT = 12000;
/** Recherches gardées en mémoire (une par série) avant d'être oubliées. */
const MEMORY = 500;

const FIELDS = `id title { romaji english native } synonyms format seasonYear startDate { year } description(asHtml: false) genres coverImage { extraLarge large } bannerImage`;
const SEARCH = `query ($search: String, $perPage: Int) { Page(perPage: $perPage) { media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) { ${FIELDS} } } }`;
const BY_ID = `query ($id: Int) { Media(id: $id, type: ANIME) { ${FIELDS} } }`;

const text = (v) => (typeof v === 'string' ? v : '');

/** Numéro d'épisode à la fin d'un nom d'animation (« Titre - 05 », « Titre - 05v2 ») : ce n'est pas le titre. */
const trailingEpisode = (title) => title.replace(/\s+-\s+\d{1,4}(?:v\d+)?$/i, '').trim();

/** Nom de vidéo qui ressemble à un épisode : `S01E03`, ou nom d'animation « [Groupe] Titre - 05 ». */
export function looksLikeEpisode(name) {
  const n = String(name ?? '');
  return episodeIndex(n) >= 0 || /^\[[^\]]+\]\s*\S/.test(n) || /\s-\s\d{1,4}(?:v\d+)?(?:[\s[(.]|$)/i.test(n);
}

/** Genres, en anglais, à deux au plus. */
const genreNames = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((g) => typeof g === 'string' && g)
    .slice(0, 2)
    .join(', ');

export default function createMetadata(ctx, options) {
  const anilist = createAnilist(ctx, options);
  const { t } = anilist;
  const query = (document, variables) => anilist.query(document, variables, { timeout: TIMEOUT });

  /** Animation d'après une `Media` d'AniList ; `null` si elle est inutilisable. */
  function normalize(m) {
    if (!m || !Number.isInteger(m.id)) return null;
    const names = m.title ?? {};
    const style = anilist.titles();
    const title = text(names[style]) || text(names.romaji) || text(names.english) || text(names.native);
    if (!title) return null;
    return {
      id: String(m.id),
      title,
      romaji: text(names.romaji),
      // Titres sous lesquels l'animation peut être demandée.
      titles: [names.romaji, names.english, names.native, ...(Array.isArray(m.synonyms) ? m.synonyms : [])].filter((x) => typeof x === 'string' && x),
      year: String(m.seasonYear || m.startDate?.year || ''),
      overview: plainText(m.description),
      genre: genreNames(m.genres),
      cover: m.coverImage?.extraLarge || m.coverImage?.large,
      small: m.coverImage?.large || m.coverImage?.extraLarge,
      banner: m.bannerImage,
      format: text(m.format),
    };
  }
  const found = (data) => (Array.isArray(data?.Page?.media) ? data.Page.media : []).map(normalize).filter(Boolean);

  const factsOf = (a) => ({
    title: a.title,
    year: a.year,
    overview: a.overview,
    genre: a.genre,
    image: imageUrl(a.cover),
    backdrop: imageUrl(a.banner),
    series: a.format !== 'MOVIE',
    source: 'AniList',
  });

  // Une seule recherche par série : les épisodes traités en parallèle partagent la même requête.
  const lookups = new Map();
  function lookup(title, year) {
    const k = `${anilist.titles()}\u0000${fold(title)}\u0000${year}`;
    if (!lookups.has(k)) {
      if (lookups.size >= MEMORY) lookups.clear();
      const search = query(SEARCH, { search: title, perPage: 10 }).then((data) => {
        const best = bestMatch(found(data), title, (a) => a.titles, (a) => a.year, year);
        return best ? factsOf(best) : null;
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

  // Le choix des titres change ce qui est affiché : ce qui a été appris avant est oublié.
  ctx.settings.onChange(() => lookups.clear());

  async function scrape(item, override) {
    const parsed = override ? { title: override.title, year: override.year || '' } : parseVideo(item ?? {});
    const title = trailingEpisode(String(parsed.title || ''));
    if (!title) return null;
    return lookup(title, parsed.year);
  }

  // Fiche choisie par l'utilisateur (le numéro de l'animation sur AniList).
  async function byId(pick) {
    const id = String(pick?.id ?? '');
    if (!/^\d{1,9}$/.test(id)) return undefined;
    const media = normalize((await query(BY_ID, { id: Number(id) }))?.Media);
    return media ? { ...factsOf(media), picked: true } : undefined;
  }

  const FORMATS = { MOVIE: 'movie', OVA: 'special', SPECIAL: 'special', MUSIC: 'special' };

  async function candidates({ query: wanted, year } = {}) {
    const list = found(await query(SEARCH, { search: wanted, perPage: 12 }));
    const first = year ? list.filter((a) => a.year === String(year)) : [];
    return [...first, ...list.filter((a) => !first.includes(a))].slice(0, 12).map((a) => ({
      id: a.id,
      title: a.title,
      year: a.year,
      sub: [t(FORMATS[a.format] ?? 'series'), a.romaji && a.romaji !== a.title ? a.romaji : ''].filter(Boolean).join(', '),
      image: imageUrl(a.small),
    }));
  }

  return {
    id: 'anilist',
    kinds: ['video'],
    group: 'videos',
    // AniList limite le débit par adresse IP (90 requêtes par minute, parfois moins) : peu de requêtes à la fois.
    concurrency: 2,
    key: (item) => `v:${item?.path ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.videos) ? opts.videos : []).filter((v) => looksLikeEpisode(v?.name)),
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
