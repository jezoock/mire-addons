/**
 * Infos et pochettes des albums (contribution `metadata`, id `discogs`), depuis Discogs. Il faut un jeton personnel
 * Discogs (réglage `token`, secret) : sans lui, `requires` dit ce qui manque et aucune requête n'est faite.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : la pochette est rendue par son adresse (hôte des images de Discogs
 * déclaré dans `permissions.hosts`) et Mire la copie lui-même ; un échec attendu (jeton refusé, Discogs injoignable)
 * est rendu `{ failure: "<message>" }`. On cherche d'abord une « master » (l'album, toutes éditions confondues), à défaut
 * une édition ; la recherche donne déjà titre, année, genres et pochette : une seule requête par album.
 */
import { apiUrl, createClient, imageUrl, orFailure } from './client.mjs';
import { parseAlbum, rankByTitle, titleScore } from './text.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');
const yearOf = (v) => (/^\d{4}$/.test(String(v ?? '')) ? String(v) : '');
// Discogs distingue les homonymes par un numéro : « Nirvana (2) » est « Nirvana ».
const personName = (v) => text(v).replace(/\s+\(\d+\)$/, '').trim();
// Les résultats s'intitulent « Artiste - Titre ».
function splitTitle(value) {
  const m = /^(.+?)\s+-\s+(.+)$/.exec(text(value));
  return m ? { artist: personName(m[1]), title: m[2].trim() } : { artist: '', title: text(value).trim() };
}
// Genre de Discogs, puis son premier style : « Electronic, House ».
const genreOf = (r) => [text(list(r?.genre ?? r?.genres)[0]), text(list(r?.style ?? r?.styles)[0])].filter(Boolean).join(', ');
const MAX_ID = 24;
/** Numéro d'un résultat : `m<numéro>` (master) ou `r<numéro>` (édition) ; `null` s'il n'a pas la bonne forme. */
const parseId = (id) => {
  const m = typeof id === 'string' && id.length <= MAX_ID ? /^([mr])(\d+)$/.exec(id) : null;
  return m ? { kind: m[1] === 'm' ? 'masters' : 'releases', number: m[2] } : null;
};
const idOf = (r) => (Number.isInteger(r?.id) && r.id > 0 ? `${r.type === 'master' ? 'm' : 'r'}${r.id}` : '');

/** Fabrique de la contribution ; `options` (intervalle, horloge) ne sert qu'aux tests. */
export default function createMetadata(ctx, options = {}) {
  const client = createClient(ctx, options);
  const { t } = client;

  async function search(title, artist, type, perPage) {
    const data = await client.getJson(apiUrl('/database/search', { type, release_title: title, artist, per_page: perPage }));
    return list(data?.results).filter((r) => idOf(r) && text(r.title));
  }

  function factsOf(r, picked) {
    const { artist, title } = splitTitle(r.title);
    const facts = { title, artist, year: yearOf(r.year), genre: genreOf(r), image: imageUrl(r.cover_image), source: 'Discogs' };
    if (picked) facts.picked = true;
    return facts;
  }

  async function scrape(album, override) {
    const parsed = parseAlbum(album, override);
    if (!parsed) return null;
    const { title, artist } = parsed;
    // Une master d'abord ; sans master, une édition.
    for (const type of ['master', 'release']) {
      const found = rankByTitle(await search(title, artist, type, 5), title, (r) => splitTitle(r.title).title).find((r) => {
        const split = splitTitle(r.title);
        return titleScore(split.title, title) > 0 && (!artist || titleScore(split.artist, artist) > 0);
      });
      if (found) return factsOf(found);
    }
    return null;
  }

  // Album choisi par l'utilisateur dans la liste des candidats : la fiche de la master ou de l'édition.
  async function byId(pick) {
    const id = parseId(pick?.id);
    if (!id) return undefined;
    const r = await client.getJson(apiUrl(`/${id.kind}/${id.number}`));
    if (!r || !text(r.title)) return undefined;
    const primary = list(r.images).find((i) => i?.type === 'primary') ?? list(r.images)[0];
    return {
      title: text(r.title),
      artist: list(r.artists).map((a) => personName(a?.name)).filter(Boolean).join(', '),
      year: yearOf(r.year),
      genre: genreOf(r),
      image: imageUrl(primary?.uri),
      source: 'Discogs',
      picked: true,
    };
  }

  async function candidates({ query, artist } = {}) {
    const title = String(query ?? '');
    return rankByTitle(await search(title, artist ? String(artist) : '', 'master', 12), title, (r) => splitTitle(r.title).title).map((r) => {
      const split = splitTitle(r.title);
      return { id: idOf(r), title: split.title, year: yearOf(r.year), sub: [split.artist, t('album')].filter(Boolean).join(', '), image: imageUrl(r.cover_image) };
    });
  }

  return {
    id: 'discogs',
    kinds: ['album'],
    group: 'music',
    concurrency: 1,
    requires: () => (client.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key: (album) => `a:${album?.dir ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.albums) ? opts.albums : []),
    scrape: (album, override) => orFailure(() => scrape(album, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
