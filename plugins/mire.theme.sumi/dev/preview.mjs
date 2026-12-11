/**
 * Hôte simulé Mire v2 (MessageChannel) avec catalogue bilingue,
 * groupes imbriqués, recherche, lecture et manette virtuelle.
 */

const THEME_HANDSHAKE_KEY = 'mire-theme';
const METHODS_V2 = [
  'app.info',
  'pages.list',
  'pages.level',
  'elements.get',
  'tags.list',
  'lists.list',
  'search',
  'elements.open',
  'elements.edit',
  'screens.open',
  'playback.state',
  'playback.control',
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.keys',
  'settings.get',
];
const EVENTS_V2 = ['pages.changed', 'lists.changed', 'language.changed', 'playback.changed', 'view.changed', 'input'];
const INPUT_WINDOW_MS = 2000;

const img = (name) => `/theme/_core/image/${name}.svg`;

const MOCK_PAGES = [
  { id: 'movies', names: { fr: 'Films', en: 'Movies' }, icon: 'film', pinned: true, order: 1 },
  { id: 'series', names: { fr: 'Séries', en: 'Series' }, icon: 'tv', pinned: true, order: 2 },
  { id: 'music', names: { fr: 'Musique', en: 'Music' }, icon: 'music', pinned: true, order: 3 },
  { id: 'games', names: { fr: 'Jeux', en: 'Games' }, icon: 'gamepad', pinned: true, order: 4 },
  { id: 'tv', names: { fr: 'Télévision', en: 'TV' }, icon: 'broadcast', pinned: true, order: 5 },
  { id: 'streaming', names: { fr: 'Streaming', en: 'Streaming' }, icon: 'play', pinned: false, order: 6 },
  { id: 'images', names: { fr: 'Images', en: 'Images' }, icon: 'image', pinned: false, order: 7 },
];

const MOCK_TAGS = [
  { id: 'anime', names: { fr: 'Animation', en: 'Animation' } },
  { id: 'cyber', names: { fr: 'Cyberpunk', en: 'Cyberpunk' } },
  { id: 'ambient', names: { fr: 'Ambiant', en: 'Ambient' } },
  { id: 'indie', names: { fr: 'Indépendant', en: 'Indie' } },
  { id: 'live', names: { fr: 'En direct', en: 'Live' } },
  { id: 'hd', names: { fr: 'Haute définition', en: 'High Definition' } },
];

const MOCK_ELEMENTS = [
  {
    id: 'mov-paprika',
    page: 'movies',
    name: 'Paprika',
    kind: 'file',
    tags: ['anime', 'cyber', 'hd'],
    infos: { year: 2006, duration: 5400, rating: 8.2, genres: ['Animation', 'Sci-Fi'], overview: 'Un rêve lucide déborde sur la ville.' },
    added: 1730000000000,
    images: { poster: img('paprika-poster'), background: img('paprika-backdrop') },
  },
  {
    id: 'mov-kiki',
    page: 'movies',
    name: 'Kiki la petite sorcière',
    kind: 'file',
    tags: ['anime', 'hd'],
    infos: { year: 1989, duration: 6180, rating: 8.1, genres: ['Animation', 'Fantasy'], overview: 'Une jeune sorcière ouvre son service de livraison.' },
    added: 1730000050000,
    images: { poster: img('kiki-poster'), background: img('kiki-backdrop') },
  },
  {
    id: 'ser-lain-s1e1',
    page: 'series',
    group: 'lain-s1',
    name: 'Layer 01: Weird',
    kind: 'file',
    tags: ['anime', 'cyber', 'hd'],
    infos: { year: 1998, season: 1, episode: 1, duration: 1440, overview: 'Des messages surgissent sur le Wired.' },
    added: 1730000100000,
    images: { poster: img('lain-poster'), background: img('lain-backdrop') },
  },
  {
    id: 'ser-lain-s1e2',
    page: 'series',
    group: 'lain-s1',
    name: 'Layer 02: Girls',
    kind: 'file',
    tags: ['anime', 'cyber'],
    infos: { year: 1998, season: 1, episode: 2, duration: 1440, overview: 'Lain découvre un nouveau processeur.' },
    added: 1730000150000,
    images: { poster: img('lain-poster'), background: img('lain-backdrop') },
  },
  {
    id: 'mus-sakamoto-1',
    page: 'music',
    group: 'sakamoto-1996',
    name: 'Merry Christmas Mr. Lawrence',
    kind: 'file',
    tags: ['ambient', 'hd'],
    infos: { artist: 'Ryuichi Sakamoto', album: '1996', year: 1996, duration: 295 },
    added: 1730000200000,
    images: { poster: img('sakamoto-poster'), background: img('sakamoto-backdrop') },
  },
  {
    id: 'mus-nujabes-1',
    page: 'music',
    group: 'nujabes-modal',
    name: 'Feather',
    kind: 'file',
    tags: ['ambient', 'indie'],
    infos: { artist: 'Nujabes', album: 'Modal Soul', year: 2005, duration: 176 },
    added: 1730000250000,
    images: { poster: img('nujabes-poster'), background: img('nujabes-backdrop') },
  },
  {
    id: 'gam-okami',
    page: 'games',
    name: 'Ōkami HD',
    kind: 'game',
    tags: ['indie', 'hd'],
    infos: { year: 2006, genres: ['Action', 'Adventure'], overview: 'Peignez le monde au pinceau céleste.' },
    added: 1730000300000,
    images: { poster: img('okami-poster'), background: img('okami-backdrop') },
  },
  {
    id: 'tv-arte',
    page: 'tv',
    name: 'ARTE Direct',
    kind: 'stream',
    tags: ['live', 'hd'],
    infos: { overview: 'Chaîne culturelle européenne en direct.' },
    added: 1730000350000,
    images: { poster: img('arte-poster'), background: img('arte-backdrop') },
  },
  {
    id: 'str-mubi',
    page: 'streaming',
    name: 'MUBI',
    kind: 'site',
    tags: ['live'],
    infos: { overview: 'Cinéma d’auteur sélectionné.' },
    added: 1730000400000,
    images: { poster: img('mubi-poster'), background: img('mubi-backdrop') },
  },
  {
    id: 'img-kyoto',
    page: 'images',
    name: 'Kyoto Washi Mist',
    kind: 'file',
    tags: ['hd'],
    infos: { year: 2025, overview: 'Estampe numérique pastel.' },
    added: 1730000450000,
    images: { poster: img('kyoto-poster'), background: img('kyoto-backdrop') },
  },
];

const MOCK_LISTS = [
  { id: 'favorites', names: { fr: 'Favoris', en: 'Favorites' }, items: ['mov-paprika', 'gam-okami', 'mus-sakamoto-1'] },
  { id: 'watchlist', names: { fr: 'À regarder', en: 'Watchlist' }, items: ['mov-kiki', 'ser-lain-s1e1'] },
];

const hostState = {
  language: 'fr',
  visible: true,
  lastInputAt: Date.now(),
  port: null,
  settings: {
    paper: 'sakura',
    motion: 'dynamic',
    inkTexture: true,
    cyberFx: true,
    sound: true,
  },
  playback: {
    kind: 'music',
    playing: true,
    position: 42,
    duration: 295,
    volume: 0.72,
    title: 'Merry Christmas Mr. Lawrence',
  },
  storage: new Map(),
};

const frame = document.getElementById('theme-frame');
const logEl = document.getElementById('event-log');
const badgeEl = document.getElementById('handshake-badge');

function log(line) {
  const stamp = new Date().toLocaleTimeString('fr-FR', { hour12: false });
  logEl.textContent = `[${stamp}] ${line}\n${logEl.textContent}`.slice(0, 12000);
}

function sendEvent(name, data) {
  if (!hostState.port) return;
  hostState.port.postMessage(data === undefined ? { type: 'event', name } : { type: 'event', name, data });
  log(`← event ${name}${data ? ` ${JSON.stringify(data)}` : ''}`);
}

function stripPage(el) {
  const { page: _p, group: _g, ...rest } = el;
  return rest;
}

function checkInteractive(allowInput = true) {
  if (!hostState.visible) return 'inactive';
  if (allowInput && Date.now() - hostState.lastInputAt > INPUT_WINDOW_MS) return 'no-input';
  return null;
}

function handleLevel(page, group) {
  if (page.startsWith('list:')) {
    const listId = page.slice('list:'.length);
    const list = MOCK_LISTS.find((l) => l.id === listId);
    if (!list) return null;
    const elements = list.items.map((id) => MOCK_ELEMENTS.find((e) => e.id === id)).filter(Boolean).map(stripPage);
    return { page, total: elements.length, next: null, kind: 'elements', elements };
  }

  if (page === 'series') {
    if (!group) {
      return { page, total: 1, next: null, kind: 'groups', groups: [{ ref: 'lain-show', name: 'Serial Experiments Lain', count: 2 }] };
    }
    if (group === 'lain-show') {
      return { page, total: 1, next: null, kind: 'groups', groups: [{ ref: 'lain-s1', name: 'Saison 1', count: 2 }] };
    }
    const eps = MOCK_ELEMENTS.filter((e) => e.page === 'series' && e.group === group).map(stripPage);
    return { page, total: eps.length, next: null, kind: 'elements', elements: eps };
  }

  if (page === 'music') {
    if (!group) {
      return {
        page,
        total: 2,
        next: null,
        kind: 'groups',
        groups: [
          { ref: 'artist-sakamoto', name: 'Ryuichi Sakamoto', count: 1 },
          { ref: 'artist-nujabes', name: 'Nujabes', count: 1 },
        ],
      };
    }
    if (group === 'artist-sakamoto') {
      return { page, total: 1, next: null, kind: 'groups', groups: [{ ref: 'sakamoto-1996', name: '1996', count: 1 }] };
    }
    if (group === 'artist-nujabes') {
      return { page, total: 1, next: null, kind: 'groups', groups: [{ ref: 'nujabes-modal', name: 'Modal Soul', count: 1 }] };
    }
    const tracks = MOCK_ELEMENTS.filter((e) => e.page === 'music' && e.group === group).map(stripPage);
    return { page, total: tracks.length, next: null, kind: 'elements', elements: tracks };
  }

  const pageExists = MOCK_PAGES.some((p) => p.id === page);
  if (!pageExists) return null;
  const elements = MOCK_ELEMENTS.filter((e) => e.page === page).map(stripPage);
  return { page, total: elements.length, next: null, kind: 'elements', elements };
}

const TAG_SEARCH_SYNONYMS = new Map(
  MOCK_TAGS.map((t) => [t.id, [t.id, t.names?.fr, t.names?.en].filter(Boolean)]),
);

const PLAYABLE_MOCK_ELEMENTS = MOCK_ELEMENTS.filter(
  (e) => e.page === 'music' || e.page === 'movies' || e.page === 'series',
);

function handleSearch(query, opts = {}) {
  const q = String(query ?? '').trim().toLowerCase();
  const limit = Number.isFinite(opts?.limit) ? Math.max(1, Math.min(200, opts.limit)) : 50;
  if (!q) return { query: q, total: 0, groups: [] };

  const matches = MOCK_ELEMENTS.filter((el) => {
    const expandedTags = (el.tags ?? []).flatMap((tagId) => TAG_SEARCH_SYNONYMS.get(tagId) ?? [tagId]);
    const hay = [el.name, el.infos.artist, el.infos.album, ...(el.infos.genres ?? []), ...expandedTags]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }).slice(0, limit);

  const byPage = new Map();
  for (const el of matches) {
    if (!byPage.has(el.page)) byPage.set(el.page, []);
    byPage.get(el.page).push(stripPage(el));
  }
  const groups = [...byPage.entries()].map(([pageId, elements]) => {
    const pageObj = MOCK_PAGES.find((p) => p.id === pageId);
    return {
      page: pageId,
      name: pageObj ? pageObj.names[hostState.language] : pageId,
      total: elements.length,
      elements,
    };
  });
  return { query: String(query), total: matches.length, groups };
}

function stepMockPlayback(delta) {
  if (!hostState.playback.kind || PLAYABLE_MOCK_ELEMENTS.length === 0) return false;
  const curIdx = PLAYABLE_MOCK_ELEMENTS.findIndex((e) => e.name === hostState.playback.title);
  const len = PLAYABLE_MOCK_ELEMENTS.length;
  const base = curIdx >= 0 ? curIdx : 0;
  const nextEl = PLAYABLE_MOCK_ELEMENTS[(((base + delta) % len) + len) % len];
  hostState.playback = {
    kind: nextEl.page === 'music' ? 'music' : 'video',
    playing: true,
    position: 0,
    duration: Number(nextEl.infos.duration ?? 120),
    volume: hostState.playback.volume,
    title: nextEl.name,
  };
  return true;
}

function countMockTagItems(tagId) {
  return MOCK_ELEMENTS.filter((el) => Array.isArray(el.tags) && el.tags.includes(tagId)).length;
}

function handleCall(method, args) {
  switch (method) {
    case 'app.info':
      return { ok: true, value: { apiVersion: 2, language: hostState.language } };
    case 'pages.list':
      return {
        ok: true,
        value: MOCK_PAGES.map((p) => ({ id: p.id, name: p.names[hostState.language], icon: p.icon, pinned: p.pinned, order: p.order })),
      };
    case 'pages.level':
      return { ok: true, value: handleLevel(String(args[0] ?? ''), args[1] ?? null) };
    case 'elements.get': {
      const el = MOCK_ELEMENTS.find((e) => e.id === args[0]);
      return { ok: true, value: el ? stripPage(el) : null };
    }
    case 'tags.list':
      return {
        ok: true,
        value: MOCK_TAGS.map((t) => ({ id: t.id, name: t.names[hostState.language], count: countMockTagItems(t.id) })),
      };
    case 'lists.list':
      return { ok: true, value: MOCK_LISTS.map((l) => ({ id: l.id, name: l.names[hostState.language], count: l.items.length })) };
    case 'search':
      return { ok: true, value: handleSearch(args[0], args[1]) };
    case 'settings.get':
      return { ok: true, value: { ...hostState.settings } };
    case 'storage.get':
      return { ok: true, value: hostState.storage.has(args[0]) ? hostState.storage.get(args[0]) : null };
    case 'storage.set':
      hostState.storage.set(String(args[0]), args[1]);
      return { ok: true, value: true };
    case 'storage.remove':
      return { ok: true, value: hostState.storage.delete(String(args[0])) };
    case 'storage.keys':
      return { ok: true, value: [...hostState.storage.keys()] };
    case 'playback.state':
      return { ok: true, value: { ...hostState.playback } };
    case 'playback.control': {
      const err = checkInteractive(false);
      if (err) return { ok: false, error: err };
      const [cmd, val] = args;
      if (!hostState.playback.kind) return { ok: true, value: false };
      if (cmd === 'pause') hostState.playback.playing = false;
      else if (cmd === 'resume') hostState.playback.playing = true;
      else if (cmd === 'toggle') hostState.playback.playing = !hostState.playback.playing;
      else if (cmd === 'seek') {
        const maxDur = hostState.playback.duration > 0 ? hostState.playback.duration : Number.POSITIVE_INFINITY;
        hostState.playback.position = Math.max(0, Math.min(maxDur, hostState.playback.position + Number(val || 0)));
      } else if (cmd === 'volume') hostState.playback.volume = Math.max(0, Math.min(1, Number(val ?? 1)));
      else if (cmd === 'next') stepMockPlayback(1);
      else if (cmd === 'previous') stepMockPlayback(-1);
      else if (cmd === 'stop') hostState.playback = { kind: null, playing: false, position: 0, duration: null, volume: hostState.playback.volume, title: null };
      sendEvent('playback.changed');
      return { ok: true, value: true };
    }
    case 'elements.open': {
      hostState.lastInputAt = Date.now();
      const err = checkInteractive(true);
      if (err) return { ok: false, error: err };
      const el = MOCK_ELEMENTS.find((e) => e.id === args[0]);
      if (!el) return { ok: false, error: 'not-found' };
      if (el.page === 'music' || el.page === 'movies' || el.page === 'series') {
        hostState.playback = {
          kind: el.page === 'music' ? 'music' : 'video',
          playing: true,
          position: 0,
          duration: Number(el.infos.duration ?? 120),
          volume: hostState.playback.volume,
          title: el.name,
        };
        sendEvent('playback.changed');
      }
      log(`Ouverture élément : ${el.name}`);
      return { ok: true, value: true };
    }
    case 'elements.edit': {
      hostState.lastInputAt = Date.now();
      const err = checkInteractive(true);
      if (err) return { ok: false, error: err };
      const el = MOCK_ELEMENTS.find((e) => e.id === args[0]);
      if (!el) return { ok: false, error: 'not-found' };
      log(`Édition élément : ${el.name}`);
      return { ok: true, value: true };
    }
    case 'screens.open': {
      hostState.lastInputAt = Date.now();
      const err = checkInteractive(true);
      if (err) return { ok: false, error: err };
      log(`Ouverture écran cœur : ${String(args[0])}`);
      return { ok: true, value: true };
    }
    default:
      return { ok: false, error: 'unknown-method' };
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow) return;
  if (!event.data || event.data[THEME_HANDSHAKE_KEY] !== 'ready') return;

  const channel = new MessageChannel();
  hostState.port = channel.port1;
  channel.port1.onmessage = (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hello') {
      const version = Array.isArray(msg.versions) && msg.versions.includes(2) ? 2 : 1;
      channel.port1.postMessage({ type: 'welcome', version, methods: METHODS_V2, events: EVENTS_V2 });
      badgeEl.textContent = `Connecté v${version}`;
      log(`Handshake v${version} terminé`);
    } else if (msg.type === 'call') {
      const res = handleCall(msg.method, msg.args ?? []);
      log(`→ call ${msg.method}(${JSON.stringify(msg.args ?? [])})`);
      channel.port1.postMessage(res.ok ? { type: 'result', id: msg.id, ok: true, value: res.value } : { type: 'result', id: msg.id, ok: false, error: res.error });
    }
  };
  frame.contentWindow.postMessage({ [THEME_HANDSHAKE_KEY]: 'port' }, '*', [channel.port2]);
});

const refreshSettingsView = () => {
  if (hostState.visible) sendEvent('view.changed', { visible: true });
};

document.getElementById('ctrl-paper').addEventListener('change', (e) => {
  hostState.settings.paper = e.target.value;
  refreshSettingsView();
});

document.getElementById('ctrl-motion').addEventListener('change', (e) => {
  hostState.settings.motion = e.target.value;
  refreshSettingsView();
});

document.getElementById('ctrl-ink').addEventListener('change', (e) => {
  hostState.settings.inkTexture = e.target.checked;
  refreshSettingsView();
});

document.getElementById('ctrl-cyber').addEventListener('change', (e) => {
  hostState.settings.cyberFx = e.target.checked;
  refreshSettingsView();
});

document.getElementById('ctrl-sound').addEventListener('change', (e) => {
  hostState.settings.sound = e.target.checked;
  refreshSettingsView();
});

document.getElementById('ctrl-lang').addEventListener('change', (e) => {
  hostState.language = e.target.value;
  sendEvent('language.changed');
  sendEvent('pages.changed');
  sendEvent('lists.changed');
});

const viewBtn = document.getElementById('ctrl-view');
viewBtn.addEventListener('click', () => {
  hostState.visible = !hostState.visible;
  viewBtn.textContent = `view.changed: ${hostState.visible ? 'visible' : 'masqué'}`;
  sendEvent('view.changed', { visible: hostState.visible });
});

document.getElementById('ctrl-playback').addEventListener('click', () => {
  if (hostState.playback.kind) {
    hostState.playback.playing = !hostState.playback.playing;
    if (!hostState.playback.playing) {
      hostState.playback = { kind: null, playing: false, position: 0, duration: null, volume: 0.72, title: null };
    }
  } else {
    hostState.playback = { kind: 'video', playing: true, position: 120, duration: 5400, volume: 0.8, title: 'Paprika' };
  }
  sendEvent('playback.changed');
});

for (const btn of document.querySelectorAll('[data-pad]')) {
  btn.addEventListener('click', () => {
    hostState.lastInputAt = Date.now();
    sendEvent('input', { device: 'pad', button: btn.getAttribute('data-pad'), repeat: false });
  });
}

document.getElementById('ctrl-clear-log').addEventListener('click', () => {
  logEl.textContent = '';
});
