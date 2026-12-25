/**
 * Éléments de Mire d'après les éléments d'un serveur Jellyfin ou Emby.
 *
 * Chaque fichier s'ouvre par l'adresse de flux du serveur, sans clé : `…/Videos/<id>/stream.mkv?static=true` (le fichier
 * tel quel, sans conversion). Mire y ajoute lui-même la clé d'API quand le lecteur la lit. L'extension vient du
 * conteneur annoncé : le lecteur choisit d'après elle (intégré, mpv ou VLC). La clé de l'élément est celle que lui
 * donnait le cœur, `remote:<adresse normalisée>` (`src/main/catalog/keys.ts`, `remoteFileKey`) : listes, reprise de
 * lecture, fiches et tags la retrouvent.
 *
 * Ce que le serveur sait d'un élément (titre, série, saison, épisode…) est marqué sûr (`sure`, P7-04 de Mire) : les
 * tags automatiques, qui devinent d'après le nom, ne le changent pas. Un film porte lui-même `movie`, un épisode
 * `series`, et ces deux tags sont sûrs : une émission rangée par année (saison 2024) n'est plus classée en film.
 */
import { extensionOf } from './formats.mjs';

/** Adresse sous sa forme de clé (comme `normalizeUrl` du cœur) : forme canonique de `URL`, sans fragment. */
export function normalizeUrl(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    return url.href;
  } catch {
    return u;
  }
}

/** Clé d'un fichier d'un serveur web : `remote:https://nas.local:8096/Videos/…`. */
export const remoteFileKey = (url) => `remote:${normalizeUrl(url)}`;

/** Types de média de Mire d'après le type d'élément du serveur. */
const KIND_OF_TYPE = { Movie: 'video', Episode: 'video', Video: 'video', MusicVideo: 'video', Audio: 'audio' };

/** Tags d'un film ou d'un épisode : le serveur dit lequel des deux il est (pas pour une vidéo perso ou un clip). */
const VIDEO_TAGS = ['movie', 'series'];
const TAG_OF_TYPE = { Movie: 'movie', Episode: 'series' };

/** Infos que le serveur garantit, selon le type d'élément. */
const SURE_INFOS = {
  Movie: ['title', 'year'],
  Episode: ['title', 'series', 'season', 'episode', 'year'],
  Audio: ['title', 'artist', 'album', 'track', 'year'],
};

/** Sous-titres en texte proposés au plus par vidéo. */
export const MAX_SUBTITLES = 8;

// Les identifiants du serveur sont des GUID (Jellyfin) ou des nombres (Emby) : on ne bâtit pas d'adresse avec autre chose.
const SAFE_ID = /^[\w-]{1,64}$/;

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const pad = (n) => String(n).padStart(2, '0');

/** Objet sans les valeurs absentes ou vides : un élément ne garde que ce qu'on sait de lui. */
function compact(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));
}

/** Nom affiché : « Amélie (2001) », « Friends S01E04 - Le titre », « Début » (musique). */
export function nameOf(item) {
  const name = text(item.Name);
  if (!name) return null;
  if (item.Type === 'Episode') {
    const series = text(item.SeriesName);
    const season = int(item.ParentIndexNumber);
    const episode = int(item.IndexNumber);
    const code = season !== null && episode !== null ? `S${pad(season)}E${pad(episode)}` : null;
    const head = [series, code].filter(Boolean).join(' ');
    return head ? `${head} - ${name}` : name;
  }
  const year = int(item.ProductionYear);
  return item.Type === 'Audio' || !year ? name : `${name} (${year})`;
}

/** Adresse d'une image du serveur (sans clé : `tag` n'est que l'empreinte de l'image, pour le cache). */
function imageUrl(root, id, type, tag, index = null) {
  if (!SAFE_ID.test(String(id ?? '')) || !text(tag)) return null;
  const q = new URLSearchParams({ tag, maxHeight: type === 'Backdrop' ? '1080' : '720' });
  return `${root}/Items/${encodeURIComponent(id)}/Images/${type}${index === null ? '' : `/${index}`}?${q}`;
}

function imagesOf(item, root) {
  const own = item.ImageTags?.Primary;
  const first = (v) => (Array.isArray(v) ? v[0] : undefined);
  const poster =
    item.Type === 'Episode' && item.SeriesId
      ? imageUrl(root, item.SeriesId, 'Primary', item.SeriesPrimaryImageTag) || imageUrl(root, item.Id, 'Primary', own)
      : item.Type === 'Audio' && item.AlbumId
        ? imageUrl(root, item.AlbumId, 'Primary', item.AlbumPrimaryImageTag) || imageUrl(root, item.Id, 'Primary', own)
        : imageUrl(root, item.Id, 'Primary', own);
  const background = imageUrl(root, item.Id, 'Backdrop', first(item.BackdropImageTags), 0) || imageUrl(root, item.ParentBackdropItemId, 'Backdrop', first(item.ParentBackdropImageTags), 0);
  return compact({ poster, background });
}

/** Sous-titres en texte de la source de média (`Stream.vtt` : le serveur les convertit), dans l'ordre du serveur. */
function subtitlesOf(source, itemId, base) {
  const streams = Array.isArray(source?.MediaStreams) ? source.MediaStreams : [];
  const sourceId = source?.Id;
  if (!SAFE_ID.test(String(sourceId ?? ''))) return [];
  return streams
    .filter((s) => s?.Type === 'Subtitle' && s.IsTextSubtitleStream === true && Number.isInteger(s.Index) && s.Index >= 0)
    .slice(0, MAX_SUBTITLES)
    .map((s) => `${base}/Videos/${encodeURIComponent(itemId)}/${encodeURIComponent(sourceId)}/Subtitles/${s.Index}/Stream.vtt`);
}

/**
 * Élément de Mire d'un élément du serveur, ou `null` (type ou conteneur non lu, identifiant inattendu, type de média
 * non demandé). `root` : adresse de base du serveur ; `prefix` : `''` ou `/emby` ; `kinds` : types de média demandés.
 */
export function elementOf(item, { root, prefix, kinds, host }) {
  const kind = KIND_OF_TYPE[item?.Type];
  const id = item?.Id;
  const name = nameOf(item || {});
  if (!kind || !kinds.has(kind) || !SAFE_ID.test(String(id ?? '')) || !name) return null;
  const source = Array.isArray(item.MediaSources) ? item.MediaSources[0] : null;
  const ext = extensionOf(source?.Container, kind);
  if (!ext) return null;
  const base = `${root}${prefix}`;
  const path = `${base}/${kind === 'video' ? 'Videos' : 'Audio'}/${encodeURIComponent(id)}/stream${ext}?static=true`;
  const artist = text(item.Artists?.[0]) || text(item.AlbumArtist);
  const title = text(item.Name);
  const year = int(item.ProductionYear);
  const infos =
    kind === 'audio'
      ? { title, artist, album: text(item.Album), track: int(item.IndexNumber), year, folder: text(item.Album), server: host }
      : item.Type === 'Episode'
        ? { title, series: text(item.SeriesName), season: int(item.ParentIndexNumber), episode: int(item.IndexNumber), year, folder: text(item.SeriesName), server: host }
        : { ...(item.Type === 'Movie' ? { title } : {}), year, server: host };
  const subtitles = kind === 'video' ? subtitlesOf(source, id, base) : [];
  const tag = TAG_OF_TYPE[item.Type];
  const sure = SURE_INFOS[item.Type];
  return {
    key: remoteFileKey(path),
    name,
    open: { kind: 'file', path },
    tags: tag ? ['remote', tag] : ['remote'],
    infos: compact({ ...infos, subtitles }),
    // Mire ne garde que les infos sûres que l'élément donne vraiment (une année absente n'est pas garantie).
    ...(sure ? { sure: { infos: sure, ...(tag ? { tags: VIDEO_TAGS } : {}) } } : {}),
    images: imagesOf(item, `${base}`),
  };
}
