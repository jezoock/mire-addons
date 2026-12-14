/**
 * Titre, année, saison et épisode d'après le nom d'un fichier vidéo (`Le.Fabuleux.Destin.2001.1080p.mkv`,
 * `Serie S02E05 720p.mkv`). Le nom est la seule information sur la vidéo : le plugin ne lit pas le contenu du fichier.
 */

/** Mots d'une release (qualité, source, codec, langue) : le titre s'arrête au premier. */
const JUNK =
  /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr|bluray|blu-ray|bdrip|brrip|dvdrip|dvdscr|webrip|web-dl|webdl|hdtv|hdrip|x264|x265|h264|h265|hevc|xvid|divx|aac|ac3|dts|multi|vff|vfq|vfi|vostfr|truefrench|french|remux|proper|repack|extended|unrated|internal)\b/i;
const EPISODE = /\bS(\d{1,2})[ ._-]?E(\d{1,3})\b/i;
const EPISODE_X = /\b(\d{1,2})x(\d{2,3})\b/i;
const YEAR = /(?:^|[\s(\[])((?:19|20)\d{2})(?=$|[\s)\]])/g;

/** Dossier et nom d'un chemin, avec les séparateurs de Windows comme ceux des autres systèmes. */
export const fileNameOf = (p) => String(p).slice(Math.max(String(p).lastIndexOf('/'), String(p).lastIndexOf('\\')) + 1);

/** Titre propre : espaces simples, sans séparateur ni parenthèse en bout. */
const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–(\[]+$/g, '')
    .replace(/^[\s\-–)\]]+/g, '')
    .trim();

/** `{ title, year?, season?, episode? }` d'un nom de fichier ; `title` vide si rien n'est exploitable. */
export function parseName(fileName) {
  let s = String(fileName ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
  // Groupes entre crochets (`[YTS]`, `[1080p]`) : du bruit, jamais le titre.
  s = s.replace(/\[[^\]]*\]/g, ' ').replace(/[._]+/g, ' ');

  const ep = EPISODE.exec(s) ?? EPISODE_X.exec(s);
  if (ep) {
    return { title: tidy(s.slice(0, ep.index)), season: Number(ep[1]), episode: Number(ep[2]) };
  }

  // Dernière année avant les mots de release, mais pas au tout début (« 2001 l'odyssée de l'espace » reste un titre ;
  // « Blade Runner 2049 2017 » : 2017 est l'année du film).
  const junk = s.search(JUNK);
  const before = junk >= 0 ? s.slice(0, junk) : s;
  const years = [...before.matchAll(YEAR)].filter((m) => m.index + m[0].indexOf(m[1]) > 0);
  const year = years[years.length - 1];
  const yearAt = year ? year.index + year[0].indexOf(year[1]) : -1;
  const cut = [yearAt, junk].filter((i) => i >= 0);
  const end = cut.length ? Math.min(...cut) : s.length;
  const out = { title: tidy(s.slice(0, end)) };
  if (year) out.year = Number(year[1]);
  return out;
}
