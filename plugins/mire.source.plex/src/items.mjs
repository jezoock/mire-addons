/**
 * Fiches de Plex → éléments de Mire. Un élément s'ouvre par l'adresse nue de son fichier (`/library/parts/…`), lu tel
 * quel par le lecteur, et garde la clé d'un fichier en ligne (`remote:<adresse>`) : « Reprendre », listes et fiches le
 * retrouvent. Le nom suit la forme d'un nom de fichier (« Film (2001) », « Série S01E03 - Titre », « 01 - Titre »),
 * que lisent les tags automatiques des films, des séries et de la musique ; le dossier d'un morceau est
 * « Artiste - Album », que lit celui de la musique.
 *
 * Ce que le serveur sait d'une fiche (titre, série, saison, épisode…) est marqué sûr (`sure`, P7-04 de Mire) : les tags
 * automatiques, qui devinent d'après le nom, ne le changent pas. Une vidéo porte elle-même `movie` ou `series`, et ces
 * deux tags sont sûrs : une émission rangée par année (saison 2024) n'est plus classée en film.
 */
import { addressOf } from './api.mjs';

/** Bibliothèques lues : sorte de Plex → types de Mire, et numéro Plex des fiches demandées (films, épisodes…). */
export const SECTIONS = {
  movie: { kind: 'video', type: 1 },
  show: { kind: 'video', type: 4 },
  artist: { kind: 'audio', type: 10 },
  photo: { kind: 'image', type: 13 },
};

const NAME_MAX = 500;
const OVERVIEW_MAX = 1000;
const GENRES_MAX = 20;

/** Tags dont Plex sait s'ils conviennent à une vidéo : sa bibliothèque dit si c'est un film ou une série. */
const VIDEO_TAGS = ['movie', 'series'];

const text = (v, max = NAME_MAX) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const pad = (n) => String(n).padStart(2, '0');

/** Objet sans les valeurs absentes ou vides : un élément ne garde que ce qu'on sait de lui. */
function compact(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));
}

const genresOf = (meta) =>
  (Array.isArray(meta.Genre) ? meta.Genre : [])
    .map((g) => text(g?.tag, 100))
    .filter(Boolean)
    .slice(0, GENRES_MAX);

/** « Artiste - Album » : un « - » dans l'artiste (ou dans un album seul) tromperait le découpage, il devient un tiret long. */
const unsplit = (s) => s.replace(/\s+-\s+/g, ' – ');
const musicFolder = (artist, album, section) => (artist && album ? `${unsplit(artist)} - ${album}` : unsplit(album || artist || section));

/** Nom, tags, infos, infos et tags sûrs, images (chemins du serveur) d'une fiche, selon sa bibliothèque. */
const DESCRIBE = {
  movie(meta, section) {
    const title = text(meta.title);
    const year = int(meta.year);
    return {
      name: title && year ? `${title} (${year})` : title,
      tags: ['movie'],
      infos: { title, year, genres: genresOf(meta), overview: text(meta.summary, OVERVIEW_MAX), folder: section },
      sure: { infos: ['title', 'year', 'genres', 'overview'], tags: VIDEO_TAGS },
      images: { poster: meta.thumb, background: meta.art },
    };
  },
  show(meta, section) {
    const series = text(meta.grandparentTitle);
    const title = text(meta.title);
    const season = int(meta.parentIndex);
    const episode = int(meta.index);
    // Au-delà de S99 (émissions rangées par année), la mention ne serait pas reconnue.
    const mark = season !== null && season < 100 && episode !== null && episode < 1000 ? ` S${pad(season)}E${pad(episode)}` : '';
    return {
      name: [`${series}${mark}`.trim(), title].filter(Boolean).join(' - '),
      tags: ['series'],
      infos: { title, series, season, episode, year: int(meta.year), overview: text(meta.summary, OVERVIEW_MAX), folder: series || section },
      sure: { infos: ['title', 'series', 'season', 'episode', 'year', 'overview'], tags: VIDEO_TAGS },
      images: { poster: meta.grandparentThumb || meta.parentThumb || meta.thumb, background: meta.grandparentArt || meta.art },
    };
  },
  artist(meta, section) {
    const title = text(meta.title);
    // L'artiste de l'album (« Artistes variés » pour une compilation) : ses morceaux restent ensemble.
    const artist = text(meta.grandparentTitle) || text(meta.originalTitle);
    const album = text(meta.parentTitle);
    const track = int(meta.index);
    return {
      name: title && track ? `${pad(track)} - ${title}` : title,
      infos: { title, artist, album, track: track || null, year: int(meta.parentYear) ?? int(meta.year), folder: musicFolder(artist, album, section) },
      sure: { infos: ['title', 'artist', 'album', 'track', 'year'] },
      images: { poster: meta.parentThumb || meta.grandparentThumb || meta.thumb, background: meta.grandparentArt || meta.art },
    };
  },
  photo(meta, section) {
    const title = text(meta.title);
    return { name: title, infos: { year: int(meta.year), folder: text(meta.parentTitle) || section }, images: {} };
  },
};

/** Fichiers d'une fiche : ceux de sa première version lisible (plusieurs pour un film coupé en plusieurs fichiers). */
function filesOf(meta, base) {
  for (const media of Array.isArray(meta.Media) ? meta.Media : []) {
    const files = (Array.isArray(media?.Part) ? media.Part : [])
      // `deletedAt` : fichier disparu du disque du serveur.
      .filter((p) => !p?.deletedAt)
      .map((p) => addressOf(base, p?.key))
      .filter(Boolean);
    if (files.length && !media.deletedAt) return files;
  }
  return [];
}

const fileName = (url) => {
  const last = new URL(url).pathname.split('/').pop();
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/** Ajoute à `out` les éléments d'une fiche d'une bibliothèque (`sort` : sa sorte Plex), sans dépasser `max`. */
export function addElements(meta, { base, sort, section, t }, out, seen, max) {
  if (!meta || typeof meta !== 'object' || meta.deletedAt) return;
  const files = filesOf(meta, base);
  if (!files.length) return;
  const { name, tags = [], infos, sure, images } = DESCRIBE[sort](meta, section);
  const art = compact(Object.fromEntries(Object.entries(images).map(([k, v]) => [k, addressOf(base, v)])));
  files.forEach((url, i) => {
    const key = `remote:${url}`;
    if (seen.has(key) || out.length >= max) return;
    seen.add(key);
    const label = name || fileName(url);
    out.push({
      key,
      name: files.length > 1 ? `${label} - ${t('part', { n: i + 1 })}` : label,
      open: { kind: 'file', path: url },
      tags: ['remote', ...tags],
      // `mediaType` : type de l'élément si l'extension du fichier n'est pas reconnue.
      infos: compact({ ...infos, server: base.host, mediaType: SECTIONS[sort].kind }),
      // Mire ne garde que les infos sûres que l'élément donne vraiment (une année absente n'est pas garantie).
      ...(sure ? { sure } : {}),
      images: { ...art },
    });
  });
}
