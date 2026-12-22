/**
 * Choix des paroles dans les réponses de LRCLIB. Une fiche enregistrée n'est plus redemandée : mieux vaut aucune parole
 * que celles d'une autre chanson, d'où des comparaisons strictes pour la recherche de repli.
 */

/** Écart de durée (secondes) au-delà duquel un morceau n'est plus le même enregistrement (celui de `/api/get`). */
export const DURATION_TOLERANCE = 2;

// Bornes de `cleanLyrics` du SDK (`LYRICS_LIMITS`), que le plugin ne peut pas importer (aucun `node_modules` dans
// l'hôte isolé) : Mire écarterait un texte trop grand, autant se rabattre ici sur les paroles simples. Un test les
// compare à celles du SDK.
export const MAX_CHARS = 64 * 1024;
export const MAX_LINES = 2000;

// Précisions d'un titre qui désignent le même chant (« (Remastered 2011) », « feat. Untel »). « Live », « Remix » ou
// « Part 2 » restent : ce n'est pas le même enregistrement, parfois pas le même texte.
const NOISE = String.raw`remaster(?:ed)?|feat\b|ft\b|featuring|mono|stereo|radio edit|single version|album version|explicit|bonus track|anniversary|deluxe`;
const NOISE_BRACKETS = new RegExp(String.raw`\s*[([][^()[\]]*\b(?:${NOISE})[^()[\]]*[)\]]`, 'gi');
const NOISE_SUFFIX = new RegExp(String.raw`\s+-\s+(?:[^-]*\b)?(?:${NOISE})\b[^-]*$`, 'i');
// Invités hors parenthèses : dans un titre, seulement avec le point (« 10 ft Tall », « A Feat of Strength » restent).
const FEATURED_TITLE = /\s+(?:feat|ft)\.\s+.*$/i;
const FEATURED_ARTIST = /\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i;
// Noms mis faute d'artiste (compilations, fichiers mal étiquetés) : ils ne permettent pas de reconnaître un morceau.
const NO_ARTIST = new Set(['various artists', 'various', 'va', 'unknown artist', 'unknown', 'artistes divers', 'divers artistes', 'artistes varies', 'artiste inconnu', 'inconnu']);

/** Texte comparable : sans accents (ceux des lettres latines, grecques…), majuscules ni ponctuation. */
export const fold = (value) =>
  String(value ?? '')
    .normalize('NFD')
    // Les marques des autres écritures (voyelles thaïes, hindi…) font partie du mot.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/** Titre sans ses précisions ; le titre tel quel s'il n'en resterait rien. */
export const bareTitle = (title) => {
  const text = String(title ?? '').trim();
  return text.replace(NOISE_BRACKETS, '').replace(NOISE_SUFFIX, '').replace(FEATURED_TITLE, '').trim() || text;
};

/** Artiste sans ses invités (« Untel feat. Unetelle » → « Untel »). */
export const mainArtist = (artist) => {
  const text = String(artist ?? '').trim();
  return text.replace(NOISE_BRACKETS, '').replace(FEATURED_ARTIST, '').trim() || text;
};

/** Vrai si le nom désigne un artiste précis. */
export const knownArtist = (artist) => {
  const name = fold(artist);
  return !!name && !NO_ARTIST.has(name);
};

// Premier nom d'une liste (« Untel, Unetelle », « Untel & Unetelle »).
const firstArtist = (artist) => fold(mainArtist(artist).split(/\s*[,;/&]\s*/)[0]);
const sameArtist = (a, b) => fold(mainArtist(a)) === fold(mainArtist(b)) || firstArtist(a) === firstArtist(b);
// Un titre fait de ponctuation seule (« ? ») se compare tel quel : replié, il serait vide, comme tous les autres.
const titleKey = (title) => fold(title) || String(title ?? '').trim();
const sameTitle = (a, b) => titleKey(bareTitle(a)) === titleKey(bareTitle(b));

/** Paroles que Mire gardera (texte, fins de ligne `\n`), ou `null` : absentes, vides ou hors bornes. */
export function usable(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_CHARS * 2) return null;
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const text = lines.map((line) => line.trimEnd()).join('\n').replace(/^\n+|\n+$/g, '');
  if (!text.trim() || text.length > MAX_CHARS || text.split('\n').length > MAX_LINES) return null;
  return text;
}

const best = (record) => usable(record?.syncedLyrics) ?? usable(record?.plainLyrics);

/**
 * Réponse de `/api/get` (LRCLIB a déjà comparé titre, artiste, album et durée) : `{ lyrics }`, `{}` pour un morceau
 * instrumental, `null` si elle ne dit rien (on cherche alors autrement).
 */
export function fromRecord(record) {
  const lyrics = best(record);
  if (lyrics) return { lyrics };
  return record?.instrumental === true ? {} : null;
}

/**
 * Parmi les résultats de `/api/search`, ceux du même titre et du même artiste. Dans l'ordre : paroles synchronisées
 * d'un enregistrement de même durée, sinon ses paroles simples, sinon « instrumental » (`{}`), sinon les paroles
 * simples d'une autre durée (ses temps, eux, ne conviendraient pas). `null` si rien ne convient.
 */
export function fromSearch(records, track) {
  const same = (Array.isArray(records) ? records : []).filter((r) => r && sameTitle(r.trackName, track.title) && sameArtist(r.artistName, track.artist));
  const gap = (r) => (track.duration ? Math.abs(Number(r.duration) - track.duration) : 0);
  const album = (r) => (track.album && fold(r.albumName) === fold(track.album) ? 0 : 1);
  // Durée la plus proche d'abord ; à durée égale, le même album. Tri stable : sinon l'ordre de LRCLIB.
  const close = same.filter((r) => gap(r) <= DURATION_TOLERANCE).sort((a, b) => album(a) - album(b) || gap(a) - gap(b));
  const first = (list, field) => list.map((r) => usable(r[field])).find(Boolean);
  const lyrics = first(close, 'syncedLyrics') ?? first(close, 'plainLyrics');
  if (lyrics) return { lyrics };
  // Une version « (Instrumental) » d'un autre titre ne doit pas priver la chanson de ses paroles : titre exact.
  if (close.some((r) => r.instrumental === true && titleKey(r.trackName) === titleKey(track.title))) return {};
  const plain = first(same, 'plainLyrics');
  return plain ? { lyrics: plain } : null;
}
