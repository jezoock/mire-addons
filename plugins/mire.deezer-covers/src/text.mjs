// Nettoyage et classement des titres d'albums. Repris de `mire.musicbrainz` (un plugin n'importe rien d'un autre).

/** Minuscules sans accents (« Été » → « ete »). */
export const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// Tout ce qui suit une mention technique (résolution, source, codec, langue…) est retiré du titre.
const JUNK =
  /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?|dv|bluray|blu-ray|brrip|bdrip|webrip|web-dl|webdl|web|hdtv|dvdrip|dvd|remux|x264|x265|h264|h265|hevc|avc|aac|ac3|eac3|dts|truehd|atmos|10bit|multi|vff|vfq|vfi|vf2|vf|vostfr|vost|truefrench|french|subfrench|custom|proper|repack|extended|unrated|remastered|imax|internal|complete|integrale|intégrale)\b.*$/i;

/** Titre lisible d'après un nom de dossier : « Discovery.[FLAC] » → « Discovery ». */
export function cleanTitle(s) {
  return String(s)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(JUNK, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s([{-]+$/, '')
    .trim();
}

/** Clé de comparaison de titres : « Tom & Jerry ! » → « tom and jerry ». */
export const titleKey = (s) =>
  fold(s)
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ressemblance de deux titres : 3 identiques, 1,5 l'un commence par l'autre, 1 l'un contient l'autre, 0 sinon. */
export function titleScore(a, b) {
  const x = titleKey(a);
  const y = titleKey(b);
  if (!x || !y) return 0;
  return x === y ? 3 : x.startsWith(`${y} `) || y.startsWith(`${x} `) ? 1.5 : x.includes(y) || y.includes(x) ? 1 : 0;
}

/** Classe des résultats d'après leur titre : identique > commence par > contient, l'ordre d'origine départage. */
export function rankByTitle(list, query, getTitle) {
  return list
    .map((x, i) => ({ x, score: titleScore(getTitle(x), query), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.x);
}

/**
 * Artiste et titre d'un album d'après le nom de son dossier (« Artiste - Titre (2001) »), ou d'après la correction de
 * l'utilisateur. `null` quand il ne reste pas de titre.
 */
export function parseAlbum(album, override) {
  let artist = '';
  let title = String(album?.folder ?? '');
  const m = /^(.+?)\s+-\s+(.+)$/.exec(title);
  if (m) {
    artist = m[1];
    title = m[2];
  }
  if (override) {
    artist = String(override.artist || '');
    title = String(override.title || '');
  }
  title = cleanTitle(title.replace(/\((19|20)\d{2}\)/, ''));
  return title ? { artist: cleanTitle(artist), title } : null;
}
