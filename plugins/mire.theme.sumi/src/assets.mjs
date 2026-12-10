/**
 * Registre des ressources visuelles de Sumi Pastel (fonds papier, planches Hero,
 * ornements calligraphiques SVG), résolution par catégorie et indexation en kanji.
 */

export const PAPER_BACKGROUNDS = Object.freeze({
  sakura: './assets/bg/sakura.webp',
  celadon: './assets/bg/celadon.webp',
  crepuscule: './assets/bg/crepuscule.webp',
});

export const SVG_ORNAMENTS = Object.freeze({
  hankoSeal: './assets/svg/hanko-seal.svg',
  brushSash: './assets/svg/brush-sash.svg',
  brushSlash: './assets/svg/brush-slash.svg',
  cornerBracket: './assets/svg/corner-bracket.svg',
  inkDivider: './assets/svg/ink-divider.svg',
});

export const CATEGORY_ASSETS = Object.freeze({
  movies: Object.freeze({
    id: 'movies',
    hero: './assets/hero/movies.webp',
    crest: './assets/svg/crest-movies.svg',
    accent: '#c95b7a',
    accentSoft: 'rgba(242, 181, 198, 0.34)',
    accentDark: '#8a314c',
    cyberGlow: 'rgba(201, 91, 122, 0.28)',
  }),
  series: Object.freeze({
    id: 'series',
    hero: './assets/hero/series.webp',
    crest: './assets/svg/crest-series.svg',
    accent: '#7c74c9',
    accentSoft: 'rgba(199, 203, 232, 0.38)',
    accentDark: '#4f4891',
    cyberGlow: 'rgba(124, 116, 201, 0.28)',
  }),
  music: Object.freeze({
    id: 'music',
    hero: './assets/hero/music.webp',
    crest: './assets/svg/crest-music.svg',
    accent: '#2c938a',
    accentSoft: 'rgba(184, 221, 212, 0.38)',
    accentDark: '#1c635d',
    cyberGlow: 'rgba(44, 147, 138, 0.28)',
  }),
  games: Object.freeze({
    id: 'games',
    hero: './assets/hero/games.webp',
    crest: './assets/svg/crest-games.svg',
    accent: '#2196a8',
    accentSoft: 'rgba(180, 210, 236, 0.38)',
    accentDark: '#166370',
    cyberGlow: 'rgba(33, 150, 168, 0.30)',
  }),
  tv: Object.freeze({
    id: 'tv',
    hero: './assets/hero/tv.webp',
    crest: './assets/svg/crest-tv.svg',
    accent: '#d47b59',
    accentSoft: 'rgba(245, 196, 174, 0.38)',
    accentDark: '#944b30',
    cyberGlow: 'rgba(212, 123, 89, 0.28)',
  }),
  streaming: Object.freeze({
    id: 'streaming',
    hero: './assets/hero/streaming.webp',
    crest: './assets/svg/crest-streaming.svg',
    accent: '#b65b9c',
    accentSoft: 'rgba(232, 190, 224, 0.38)',
    accentDark: '#7a3567',
    cyberGlow: 'rgba(182, 91, 156, 0.28)',
  }),
  images: Object.freeze({
    id: 'images',
    hero: './assets/hero/images.webp',
    crest: './assets/svg/crest-images.svg',
    accent: '#3b8572',
    accentSoft: 'rgba(166, 217, 201, 0.38)',
    accentDark: '#23594b',
    cyberGlow: 'rgba(59, 133, 114, 0.28)',
  }),
  lists: Object.freeze({
    id: 'lists',
    hero: './assets/hero/default.webp',
    crest: './assets/svg/crest-lists.svg',
    accent: '#c28344',
    accentSoft: 'rgba(236, 214, 178, 0.38)',
    accentDark: '#825222',
    cyberGlow: 'rgba(194, 131, 68, 0.26)',
  }),
  default: Object.freeze({
    id: 'default',
    hero: './assets/hero/default.webp',
    crest: './assets/svg/crest-default.svg',
    accent: '#b5455f',
    accentSoft: 'rgba(235, 214, 221, 0.36)',
    accentDark: '#7a2b3e',
    cyberGlow: 'rgba(181, 69, 95, 0.24)',
  }),
});

const KANJI_DIGITS = Object.freeze(['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九']);

// L'ordre vérifie `series` avant `tv` pour que « tv-series » ou « Séries TV » ne bascule pas en `tv`.
const CATEGORY_MATCHERS = Object.freeze([
  {
    category: 'lists',
    tokens: new Set(['list', 'lists', 'liste', 'listes', 'favori', 'favoris', 'favorite', 'favorites', 'watchlist', 'playlist', 'playlists', 'bookmark']),
    stems: ['watchlist', 'playlist', 'favorite', 'favori', 'liste'],
  },
  {
    category: 'series',
    tokens: new Set(['serie', 'series', 'show', 'shows', 'anime', 'animes', 'season', 'seasons', 'episode', 'episodes']),
    stems: ['tv-series', 'tvseries', 'series', 'serie', 'anime'],
  },
  {
    category: 'movies',
    tokens: new Set(['film', 'films', 'movie', 'movies', 'cinema', 'cinemas', 'video', 'videos', 'clapperboard']),
    stems: ['movie', 'film', 'cinema'],
  },
  {
    category: 'music',
    tokens: new Set(['music', 'musique', 'musiques', 'audio', 'album', 'albums', 'chanson', 'chansons', 'song', 'songs', 'track', 'tracks', 'sound']),
    stems: ['musique', 'music', 'audio', 'album', 'chanson'],
  },
  {
    category: 'games',
    tokens: new Set(['game', 'games', 'gaming', 'jeu', 'jeux', 'rom', 'roms', 'console', 'consoles', 'arcade', 'gamepad', 'retro', 'emulator']),
    stems: ['gaming', 'game', 'console', 'arcade', 'gamepad'],
  },
  {
    category: 'tv',
    tokens: new Set(['tv', 'iptv', 'webtv', 'television', 'tele', 'live', 'chaine', 'chaines', 'channel', 'channels', 'antenna', 'broadcast']),
    stems: ['television', 'chaines', 'chaine', 'antenna', 'webtv', 'iptv'],
  },
  {
    category: 'streaming',
    tokens: new Set(['stream', 'streaming', 'streams', 'web', 'vod', 'replay', 'replays', 'podcast', 'podcasts']),
    stems: ['streaming', 'stream', 'replay'],
  },
  {
    category: 'images',
    tokens: new Set(['image', 'images', 'photo', 'photos', 'galerie', 'galeries', 'gallery', 'picture', 'pictures', 'wallpaper', 'wallpapers']),
    stems: ['image', 'photo', 'galerie', 'gallery', 'picture'],
  },
]);

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchCategoryFromText(raw) {
  const norm = normalizeText(raw);
  if (!norm) return null;
  const tokens = norm.split(/[^a-z0-9]+/).filter(Boolean);
  for (const rule of CATEGORY_MATCHERS) {
    for (const token of tokens) {
      if (rule.tokens.has(token)) return rule.category;
    }
    for (const stem of rule.stems) {
      if (norm.includes(stem)) return rule.category;
    }
  }
  return null;
}

/** Résout l'image de fond papier washi normalisée, avec repli vers `sakura`. */
export function resolvePaperBackground(paper) {
  const key = normalizeText(paper);
  if (key && Object.hasOwn(PAPER_BACKGROUNDS, key)) {
    return PAPER_BACKGROUNDS[key];
  }
  return PAPER_BACKGROUNDS.sakura;
}

/**
 * Associe un canal (`ThemePage` ou `ThemeList`) à sa fiche visuelle de catégorie
 * (`hero`, `crest`, palette d'accent).
 */
export function resolveCategoryAsset(channel) {
  if (!channel || typeof channel !== 'object') {
    return CATEGORY_ASSETS.default;
  }

  const rawId = typeof channel.id === 'string' ? channel.id.trim().toLowerCase() : '';
  if (rawId.startsWith('list:')) {
    return CATEGORY_ASSETS.lists;
  }

  const fromId = matchCategoryFromText(channel.id);
  if (fromId) return CATEGORY_ASSETS[fromId];

  const fromIcon = matchCategoryFromText(channel.icon);
  const fromName = matchCategoryFromText(channel.name);
  // Mire déclare la page « series » avec `icon: "tv"` : le nom explicite de série prime sur l'icône générique `tv`.
  if (fromIcon === 'tv' && fromName === 'series') {
    return CATEGORY_ASSETS.series;
  }
  if (fromIcon) return CATEGORY_ASSETS[fromIcon];
  if (fromName) return CATEGORY_ASSETS[fromName];

  return CATEGORY_ASSETS.default;
}

/** Formate un entier `1..99` en numérotation éditoriale kanji à deux chiffres (`〇一`..`九九`). */
export function formatKanjiIndex(n) {
  if (!Number.isInteger(n) || n < 1 || n > 99) {
    return '〇〇';
  }
  const tens = Math.floor(n / 10);
  const units = n % 10;
  return `${KANJI_DIGITS[tens]}${KANJI_DIGITS[units]}`;
}
