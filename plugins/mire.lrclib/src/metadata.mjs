/**
 * Paroles du morceau écouté (contribution `metadata` de nature `track`, id `lrclib`), depuis LRCLIB. Mire n'appelle
 * `scrape` que pendant la lecture d'un morceau sans paroles, et garde la fiche.
 *
 * Deux requêtes au plus : le morceau exact (`/api/get`, qui demande titre, artiste, album et durée), puis, s'il n'est
 * pas trouvé ou si l'album ou la durée manquent, une seule recherche (`/api/search`, titre et artiste).
 *
 * Résultats (contrat du cœur) : une fiche avec `lyrics` (LRC si LRCLIB en a, sinon texte simple) ; une fiche sans
 * `lyrics` pour un instrumental ; `null` si LRCLIB ne connaît pas le morceau (redemandé dans 14 jours) ; `undefined`
 * sans titre ou sans artiste connu (rien n'est envoyé ni noté) ; `{ failure }` si LRCLIB ne répond pas (redemandé à la
 * prochaine lecture).
 */
import { LrclibFailure, createClient } from './client.mjs';
import { bareTitle, fromRecord, fromSearch, knownArtist, mainArtist } from './lyrics.mjs';

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const seconds = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

export default function createMetadata(ctx) {
  const client = createClient(ctx);

  async function find(track) {
    const { title, artist, album, duration } = track;
    if (album && duration) {
      const record = await client.getJson('/api/get', { track_name: title, artist_name: artist, album_name: album, duration: String(duration) });
      const exact = record && fromRecord(record);
      if (exact) return exact;
    }
    const records = await client.getJson('/api/search', { track_name: bareTitle(title), artist_name: mainArtist(artist) });
    return fromSearch(records, track);
  }

  // L'artiste du morceau, quand Mire le donne (P7-03 : compilation, invité), sinon celui de l'album.
  const artistOf = (item) => (knownArtist(text(item?.trackArtist)) ? text(item.trackArtist) : text(item?.artist));

  async function scrape(item) {
    const track = { title: text(item?.title), artist: artistOf(item), album: text(item?.album), duration: seconds(item?.duration) };
    if (!track.title || !knownArtist(track.artist)) return undefined;
    try {
      const found = await find(track);
      return found && { title: track.title, image: null, ...found, source: 'LRCLIB' };
    } catch (err) {
      if (err instanceof LrclibFailure) return { failure: err.message };
      throw err;
    }
  }

  return {
    id: 'lrclib',
    kinds: ['track'],
    group: 'music',
    concurrency: 1,
    key: () => '', // Mire calcule la clé lui-même
    collect: () => [], // jamais de récupération groupée
    scrape,
    byId: async () => undefined,
    candidates: async () => [],
  };
}
