/**
 * Pochettes et infos des albums (contribution `metadata`, id `deezer-covers`), depuis l'API publique de Deezer : sans
 * clé ni compte.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : la pochette est rendue par son adresse (hôtes de Deezer déclarés
 * dans `permissions.hosts`) et Mire la copie lui-même ; un échec attendu (Deezer injoignable) est rendu
 * `{ failure: "<message>" }`. La recherche de Deezer est floue : un résultat dont le titre (et l'artiste, quand on le
 * connaît) ne ressemble pas à ce qui est demandé n'est pas gardé.
 */
import { apiUrl, createClient, imageUrl, orFailure } from './client.mjs';
import { parseAlbum, rankByTitle, titleScore } from './text.mjs';
import { translator } from './texts.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');
const yearOf = (v) => (/^\d{4}/.test(text(v)) ? text(v).slice(0, 4) : '');
const idOf = (a) => (Number.isInteger(a?.id) || /^\d+$/.test(text(a?.id)) ? String(a.id) : '');
// La plus grande pochette utile : 500 px, sinon ce que Deezer donne.
const coverOf = (a) => imageUrl(a?.cover_big) || imageUrl(a?.cover_medium) || imageUrl(a?.cover_xl) || imageUrl(a?.cover);

/** Recherche avancée de Deezer : `artist:"x" album:"y"` (les guillemets du texte sont retirés). */
const searchQuery = (title, artist) => {
  const q = (s) => s.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return [artist ? `artist:"${q(artist)}"` : '', `album:"${q(title)}"`].filter(Boolean).join(' ');
};

/** Fabrique de la contribution ; `options` (intervalle, horloge) ne sert qu'aux tests. */
export default function createMetadata(ctx, options = {}) {
  const t = translator(ctx.locale);
  const client = createClient(ctx, t, options);

  const search = (title, artist, limit) => client.getJson(apiUrl('/search/album', { q: searchQuery(title, artist), limit })).then((d) => list(d?.data));

  // Détails d'un album (genre, date) ; sans eux (album retiré, panne), la fiche reste faite d'après la recherche.
  const detail = (id) => client.getJson(apiUrl(`/album/${encodeURIComponent(id)}`)).catch(() => null);

  const factsOf = (a, d) => ({
    title: text(d?.title) || text(a?.title),
    artist: text(d?.artist?.name) || text(a?.artist?.name),
    year: yearOf(d?.release_date),
    genre: text(list(d?.genres?.data)[0]?.name),
    image: coverOf(d) || coverOf(a),
    source: 'Deezer',
  });

  async function scrape(album, override) {
    const parsed = parseAlbum(album, override);
    if (!parsed) return null;
    const { title, artist } = parsed;
    const found = rankByTitle(await search(title, artist, 5), title, (a) => a?.title).find(
      (a) => idOf(a) && coverOf(a) && titleScore(a.title, title) > 0 && (!artist || titleScore(a?.artist?.name, artist) > 0),
    );
    return found ? factsOf(found, await detail(idOf(found))) : null;
  }

  // Album choisi par l'utilisateur dans la liste des candidats ; sans détails, ceux du candidat.
  async function byId(pick) {
    const id = text(pick?.id);
    if (!/^\d+$/.test(id)) return undefined;
    const d = await detail(id);
    if (!d || !text(d.title)) return undefined;
    return { ...factsOf(null, d), picked: true };
  }

  async function candidates({ query, artist } = {}) {
    const title = String(query ?? '');
    return rankByTitle(await search(title, artist ? String(artist) : '', 12), title, (a) => a?.title)
      .filter((a) => idOf(a) && text(a.title))
      .map((a) => ({
        id: idOf(a),
        title: a.title,
        year: '',
        sub: [text(a.artist?.name), text(a.record_type) === 'album' ? t('album') : ''].filter(Boolean).join(', '),
        image: coverOf(a),
      }));
  }

  return {
    id: 'deezer-covers',
    kinds: ['album'],
    group: 'music',
    concurrency: 2,
    key: (album) => `a:${album?.dir ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.albums) ? opts.albums : []),
    scrape: (album, override) => orFailure(() => scrape(album, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
