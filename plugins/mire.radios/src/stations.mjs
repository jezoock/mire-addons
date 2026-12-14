/**
 * Stations de Radio Browser → éléments de Mire. Champs lus d'une station (documentation de l'API, `/json/stations`) :
 * `stationuuid`, `name`, `url`, `url_resolved`, `favicon`, `tags` (liste séparée par des virgules), `country`,
 * `language` (idem), `codec`, `bitrate`, `hls` (0 ou 1), `votes`. Tout est du texte d'un tiers : rien n'est interprété,
 * les valeurs sont bornées et seules les adresses `https:` (ou `http:` si l'utilisateur le veut) sont gardées.
 */

/** Longueurs maximales (texte d'un tiers). */
const MAX_NAME = 120;
const MAX_TEXT = 80;
const MAX_GENRES = 8;

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Liste « a, b, c » → textes propres, en minuscules, sans doublon. */
function commaList(v, max) {
  const seen = new Set();
  for (const part of clean(v, 400).split(',')) {
    const item = part.trim().toLowerCase().slice(0, MAX_TEXT);
    if (item) seen.add(item);
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** Adresse web lisible : `https:` toujours permis, `http:` seulement si `secureOnly` est faux ; sans identifiants. */
function webUrl(v, secureOnly) {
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

/**
 * Mire ne lit ni HLS (`.m3u8`) ni les listes de lecture (`.pls`, `.m3u`, `.asx`) : une station dont le flux n'est
 * qu'une telle adresse serait ajoutée mais ne se lirait pas.
 */
const UNPLAYABLE = /\.(m3u8?|pls|asx|xspf)$/i;

const playable = (url) => !UNPLAYABLE.test(new URL(url).pathname);

/** Élément de Mire pour une station, ou `null` si elle n'est pas utilisable. */
export function stationElement(station, { secureOnly = true } = {}) {
  if (!station || typeof station !== 'object') return null;
  const uuid = clean(station.stationuuid, 64);
  const name = clean(station.name, MAX_NAME);
  if (!uuid || !/^[0-9a-zA-Z-]+$/.test(uuid) || !name) return null;
  if (station.hls === 1 || station.hls === '1' || station.hls === true) return null;
  if (station.lastcheckok === 0 || station.lastcheckok === '0') return null;
  // `url_resolved` : adresse déjà débarrassée de sa liste de lecture et de ses redirections par l'annuaire.
  const stream = webUrl(station.url_resolved, secureOnly) ?? webUrl(station.url, secureOnly);
  if (!stream || !playable(stream)) return null;
  const infos = { mediaType: 'audio' };
  const genres = commaList(station.tags, MAX_GENRES);
  if (genres.length) infos.genres = genres;
  const country = clean(station.country, MAX_TEXT);
  if (country) infos.country = country;
  const language = commaList(station.language, 3).join(', ');
  if (language) infos.language = language;
  const codec = clean(station.codec, 16).toUpperCase();
  if (codec) infos.codec = codec;
  const bitrate = Number(station.bitrate);
  if (Number.isFinite(bitrate) && bitrate > 0 && bitrate <= 4000) infos.bitrate = Math.round(bitrate);
  const logo = webUrl(station.favicon, true);
  return {
    key: `radio:${uuid}`,
    name,
    open: { kind: 'stream', url: stream },
    tags: ['radio'],
    infos,
    images: logo ? { logo } : {},
  };
}

/**
 * Éléments de plusieurs réponses de l'annuaire : les plus votées d'abord (puis par nom), une seule fois chaque
 * station, même si deux pays la listent.
 */
export function stationElements(lists, options) {
  const best = new Map();
  for (const list of lists) {
    for (const station of list) {
      const element = stationElement(station, options);
      if (!element) continue;
      const votes = Number(station.votes) || 0;
      if (!best.has(element.key) || best.get(element.key).votes < votes) best.set(element.key, { element, votes });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.votes - a.votes || a.element.name.localeCompare(b.element.name, 'en'))
    .map((x) => x.element);
}
