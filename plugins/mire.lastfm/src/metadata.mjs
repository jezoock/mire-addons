/**
 * Infos et pochettes des albums (contribution `metadata`, id `lastfm`), depuis Last.fm. Il faut une clé d'API Last.fm
 * (réglage `key`, secret) : sans elle, `requires` dit ce qui manque et aucune requête n'est faite.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : la pochette est rendue par son adresse (hôte de Last.fm déclaré
 * dans `permissions.hosts`) et Mire la copie lui-même ; un échec attendu (clé refusée, Last.fm injoignable) est rendu
 * `{ failure: "<message>" }`. Last.fm ne donne pas d'année de sortie : la fiche n'en a pas. Le résumé (« wiki ») est
 * dans la langue de l'interface quand Last.fm l'a, sinon en anglais.
 */
import { createClient, imageUrl, orFailure } from './client.mjs';
import { parseAlbum, plainText, rankByTitle, titleScore } from './text.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');
// Un seul élément : Last.fm rend un objet au lieu d'une liste quand il n'y en a qu'un.
const many = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const artistName = (a) => (typeof a === 'string' ? a : text(a?.name));
// Pochettes de la plus grande à la plus petite utile (`mega` ≈ 600 px, `extralarge` 300 px).
const SIZES = ['mega', 'extralarge', 'large', 'medium'];
const coverOf = (a) => {
  const images = list(a?.image);
  for (const size of SIZES) {
    const url = imageUrl(images.find((i) => i?.size === size)?.['#text']);
    if (url) return url;
  }
  return null;
};
const MAX_ID = 400;

/** Fabrique de la contribution ; `options` (intervalle, horloge) ne sert qu'aux tests. */
export default function createMetadata(ctx, options = {}) {
  const client = createClient(ctx, options);
  const { t } = client;

  // Étiquettes les plus citées (déjà dans l'ordre de Last.fm), les deux premières ; un nom d'artiste n'en est pas un.
  const genreOf = (info) =>
    many(info?.tags?.tag)
      .map((g) => text(g?.name).trim())
      .filter((n) => n && n.length <= 40)
      .slice(0, 2)
      .map((n) => n.charAt(0).toUpperCase() + n.slice(1))
      .join(', ');

  const info = (artist, album) => client.get('album.getinfo', { artist, album, autocorrect: 1, lang: client.language() }).then((d) => d?.album ?? null);

  function factsOf(a, picked) {
    const facts = {
      title: text(a.name),
      artist: artistName(a.artist),
      genre: genreOf(a),
      overview: plainText(a.wiki?.summary),
      image: coverOf(a),
      source: 'Last.fm',
    };
    if (picked) facts.picked = true;
    return facts;
  }
  // Une fiche sans titre, ou sans rien à montrer, n'est pas enregistrée.
  const usable = (a) => text(a?.name) && (coverOf(a) || genreOf(a) || plainText(a.wiki?.summary));

  async function search(title, limit) {
    const data = await client.get('album.search', { album: title, limit });
    return many(data?.results?.albummatches?.album).filter((a) => text(a?.name) && artistName(a.artist));
  }

  async function scrape(album, override) {
    const parsed = parseAlbum(album, override);
    if (!parsed) return null;
    const { title, artist } = parsed;
    // Artiste connu : la fiche se demande directement ; sinon (ou si Last.fm ne la connaît pas), par la recherche.
    if (artist) {
      const direct = await info(artist, title);
      if (direct && usable(direct)) return factsOf(direct);
    }
    const found = rankByTitle(await search(title, 5), title, (a) => a.name).find(
      (a) => titleScore(a.name, title) > 0 && (!artist || titleScore(artistName(a.artist), artist) > 0),
    );
    if (!found) return null;
    const detail = await info(artistName(found.artist), found.name);
    return detail && usable(detail) ? factsOf(detail) : null;
  }

  // Le numéro d'un candidat est l'artiste et l'album, en JSON : Last.fm les demande ensemble.
  const idOf = (a) => JSON.stringify([artistName(a.artist), a.name]);
  function parseId(id) {
    if (typeof id !== 'string' || id.length > MAX_ID) return null;
    try {
      const [artist, name] = JSON.parse(id);
      return typeof artist === 'string' && typeof name === 'string' && artist && name ? { artist, name } : null;
    } catch {
      return null;
    }
  }

  // Album choisi par l'utilisateur dans la liste des candidats.
  async function byId(pick) {
    const id = parseId(pick?.id);
    if (!id) return undefined;
    const detail = await info(id.artist, id.name);
    return detail && text(detail.name) ? factsOf(detail, true) : undefined;
  }

  async function candidates({ query, artist } = {}) {
    const title = String(query ?? '');
    const wanted = artist ? String(artist) : '';
    const found = rankByTitle(await search(title, 12), title, (a) => a.name);
    // Les albums de l'artiste demandé d'abord, l'ordre de classement par titre est gardé dans chaque groupe.
    const mine = wanted ? found.filter((a) => titleScore(artistName(a.artist), wanted) > 0) : [];
    return [...mine, ...found.filter((a) => !mine.includes(a))].slice(0, 12).map((a) => ({
      id: idOf(a),
      title: a.name,
      year: '',
      sub: [artistName(a.artist), t('album')].join(', '),
      image: coverOf(a),
    }));
  }

  return {
    id: 'lastfm',
    kinds: ['album'],
    group: 'music',
    concurrency: 2,
    requires: () => (client.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key: (album) => `a:${album?.dir ?? ''}`,
    collect: (opts) => (Array.isArray(opts?.albums) ? opts.albums : []),
    scrape: (album, override) => orFailure(() => scrape(album, override ?? undefined)),
    byId: (pick) => orFailure(() => byId(pick)),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
