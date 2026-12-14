/**
 * Épisode de podcast → élément de Mire. Commun aux deux sources (flux lu à une adresse, annuaire iTunes) : tout ce
 * qui vient d'un tiers (titres, résumés, adresses) est du texte brut, borné, jamais interprété.
 */

/** Longueurs maximales (texte d'un tiers). */
const MAX_NAME = 200;
const MAX_TEXT = 120;
const MAX_OVERVIEW = 1200;
const MAX_KEY = 400;

/** Marque posée sur les éléments. */
export const TAG = 'podcast';

/** Nombre d'épisodes par podcast, d'après le réglage `episodes` (une valeur illisible reprend 50). */
export const EPISODE_LIMITS = [25, 50, 100, 200];
export const DEFAULT_EPISODES = 50;
export function episodeLimit(ctx) {
  const n = Number(ctx.settings.get('episodes'));
  return EPISODE_LIMITS.includes(n) ? n : DEFAULT_EPISODES;
}

/** `https:` toujours permis, `http:` seulement si `secureOnly` est faux ; jamais d'identifiants dans l'adresse. */
export function webUrl(v, secureOnly = true) {
  if (typeof v !== 'string' || v.length > 2000) return null;
  try {
    const u = new URL(v.trim());
    if (u.username || u.password) return null;
    if (u.protocol === 'https:' || (u.protocol === 'http:' && !secureOnly)) return u.href;
  } catch {
    // adresse illisible : écartée
  }
  return null;
}

/** Texte d'une ligne : espaces réduits, borné. */
export const line = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const HTML_ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', laquo: '«', raquo: '»', ndash: '–', mdash: '—' };

/**
 * Résumé en texte brut : un résumé de flux est souvent du HTML (parfois échappé). Les balises sont retirées (les
 * sauts de paragraphe deviennent des espaces) et les entités courantes remplacées ; rien n'est jamais interprété.
 */
export function plainText(v, max = MAX_OVERVIEW) {
  if (typeof v !== 'string') return '';
  const text = v
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,6});/g, (whole, body) => {
      if (body[0] === '#') {
        const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return code >= 32 && code < 0x110000 && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : ' ';
      }
      return HTML_ENTITIES[body] ?? whole;
    });
  return line(text, max);
}

/** Durée (`3600`, `59:30`, `1:02:03`, ou millisecondes données à part) → secondes entières, ou `null`. */
export function parseDuration(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Math.round(Number(s));
    return n > 0 && n < 7 * 24 * 3600 ? n : null;
  }
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return n > 0 ? n : null;
}

/** Date d'un épisode → millisecondes depuis 1970, ou `null` (date illisible ou absurde). */
export function parseDate(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v.trim());
  return Number.isFinite(t) && t > Date.UTC(1990, 0, 1) && t < Date.now() + 366 * 24 * 3600 * 1000 ? t : null;
}

/** Genre de média d'après le type MIME de la pièce jointe (`video/mp4` → `video`), `audio` par défaut. */
export const mediaTypeOf = (mime) => (/^video\//i.test(String(mime ?? '')) ? 'video' : 'audio');

/**
 * Élément d'un épisode, ou `null` s'il n'est pas utilisable. `episode` : `{ key, title, url, mime, show, author,
 * overview, published (ms), duration (s), image, season, number, genres }` (champs facultatifs sauf `key`, `title` et
 * `url`).
 */
export function episodeElement(episode, { secureOnly = true } = {}) {
  const name = line(episode.title, MAX_NAME);
  const key = typeof episode.key === 'string' ? episode.key.slice(0, MAX_KEY) : '';
  const url = webUrl(episode.url, secureOnly);
  if (!name || !key || !url) return null;
  const infos = { mediaType: mediaTypeOf(episode.mime) };
  const show = line(episode.show);
  if (show) infos.series = show;
  const author = line(episode.author);
  if (author) infos.artist = author;
  const overview = plainText(episode.overview);
  if (overview) infos.overview = overview;
  if (episode.published) {
    infos.published = new Date(episode.published).toISOString().slice(0, 10);
    infos.year = new Date(episode.published).getUTCFullYear();
  }
  const duration = parseDuration(episode.duration);
  if (duration) infos.duration = duration;
  for (const k of ['season', 'number']) {
    const n = Number(episode[k]);
    if (Number.isInteger(n) && n > 0 && n < 100000) infos[k === 'number' ? 'episode' : k] = n;
  }
  const genres = (Array.isArray(episode.genres) ? episode.genres : []).map((g) => line(g, 60).toLowerCase()).filter(Boolean);
  if (genres.length) infos.genres = [...new Set(genres)].slice(0, 6);
  const poster = webUrl(episode.image, true);
  return { key, name, open: { kind: 'file', path: url }, tags: [TAG], infos, images: poster ? { poster } : {} };
}

/** Éléments des épisodes, les plus récents d'abord, `limit` au plus, sans clé en double. */
export function episodeElements(episodes, { secureOnly = true, limit = DEFAULT_EPISODES } = {}) {
  const sorted = [...episodes].sort((a, b) => (b.published ?? 0) - (a.published ?? 0));
  const seen = new Set();
  const out = [];
  for (const e of sorted) {
    const el = episodeElement(e, { secureOnly });
    if (!el || seen.has(el.key)) continue;
    seen.add(el.key);
    out.push(el);
    if (out.length >= limit) break;
  }
  return out;
}
