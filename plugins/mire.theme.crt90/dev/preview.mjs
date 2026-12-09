/**
 * Hôte simulé Mire v2 pour le développement local du thème CRT 90.
 * Implémente la poignée de main `MessageChannel`, les méthodes v2 et la fenêtre d'entrée utilisateur.
 */
import {
  THEME_API_VERSION,
  THEME_HANDSHAKE_KEY,
  THEME_LIMITS,
  themeEvents,
  themeMethods,
} from '../dist/mire-theme-api.mjs';

const frame = document.getElementById('theme-frame');
const logEl = document.getElementById('host-log');
const ctrlLang = document.getElementById('ctrl-language');
const ctrlPhosphor = document.getElementById('ctrl-phosphor');
const ctrlScanlines = document.getElementById('ctrl-scanlines');
const ctrlCurvature = document.getElementById('ctrl-curvature');
const ctrlBootStatic = document.getElementById('ctrl-boot-static');
const ctrlSound = document.getElementById('ctrl-sound');
const btnVisible = document.getElementById('btn-visible');

const host = {
  port: null,
  language: 'fr',
  visible: true,
  lastInputAt: Date.now(),
  extraRevision: 0,
  settings: {
    phosphor: 'trinitron',
    scanlines: 'medium',
    curvature: true,
    bootStatic: true,
    sound: true,
  },
  playback: {
    kind: 'video',
    playing: false,
    position: 412,
    duration: 5820,
    volume: 0.8,
    title: 'Blade Runner (1982)',
  },
  storage: new Map(),
};

const PAGE_LABELS = {
  fr: {
    movies: 'Films',
    series: 'Séries',
    music: 'Musique',
    images: 'Images',
    games: 'Jeux',
    tv: 'Télévision',
    streaming: 'Streaming',
  },
  en: {
    movies: 'Movies',
    series: 'Series',
    music: 'Music',
    images: 'Images',
    games: 'Games',
    tv: 'Television',
    streaming: 'Streaming',
  },
};

const PAGE_ICONS = {
  movies: 'movie',
  series: 'tv',
  music: 'music',
  images: 'image',
  games: 'game',
  tv: 'antenna',
  streaming: 'stream',
};

const MOCK_LIBRARY = {
  movies: {
    groups: [
      {
        ref: 'movies:scifi',
        name: 'Sci-Fi & Cyberpunk',
        elements: [
          {
            id: 'el-blade-runner',
            name: 'Blade Runner (1982)',
            kind: 'file',
            tags: ['scifi', '90s-vhs'],
            infos: { year: 1982, duration: '117 min' },
            added: 1700000000000,
          },
          {
            id: 'el-akira',
            name: 'Akira (1988)',
            kind: 'file',
            tags: ['animation', 'scifi'],
            infos: { year: 1988, duration: '124 min' },
            added: 1700000100000,
          },
        ],
      },
      {
        ref: 'movies:action',
        name: 'Action 90s',
        elements: [
          {
            id: 'el-t2',
            name: 'Terminator 2: Judgment Day',
            kind: 'file',
            tags: ['action', 'scifi'],
            infos: { year: 1991, duration: '137 min' },
            added: 1700000200000,
          },
          {
            id: 'el-lost-tape',
            name: 'Cassette introuvable (demo)',
            kind: 'file',
            tags: [],
            infos: {},
            added: 1700000300000,
            unavailable: true,
          },
        ],
      },
    ],
  },
  series: {
    groups: [
      {
        ref: 'series:xfiles',
        name: 'The X-Files',
        elements: [
          {
            id: 'el-xf-s01e01',
            name: 'S01E01 — Pilot',
            kind: 'file',
            tags: ['mystery'],
            infos: { year: 1993 },
            added: 1700000400000,
          },
          {
            id: 'el-xf-s01e02',
            name: 'S01E02 — Deep Throat',
            kind: 'file',
            tags: ['mystery'],
            infos: { year: 1993 },
            added: 1700000500000,
          },
        ],
      },
    ],
  },
  music: {
    elements: [
      {
        id: 'el-daft',
        name: 'Daft Punk — Homework (1997)',
        kind: 'file',
        tags: ['electronic'],
        infos: { year: 1997 },
        added: 1700000600000,
      },
      {
        id: 'el-kavinsky',
        name: 'Nightcall — Synthwave Mix',
        kind: 'file',
        tags: ['synthwave'],
        infos: { year: 2010 },
        added: 1700000700000,
      },
    ],
  },
  images: {
    elements: [
      {
        id: 'el-photo-1',
        name: 'Tokyo Neon 1994',
        kind: 'file',
        tags: ['photo'],
        infos: { year: 1994 },
        added: 1700000800000,
      },
    ],
  },
  games: {
    elements: [
      {
        id: 'el-chrono',
        name: 'Chrono Trigger (SNES)',
        kind: 'game',
        tags: ['rpg', 'snes'],
        infos: { year: 1995 },
        added: 1700000900000,
      },
      {
        id: 'el-doom',
        name: 'DOOM (1993)',
        kind: 'program',
        tags: ['fps', 'dos'],
        infos: { year: 1993 },
        added: 1700001000000,
      },
    ],
  },
  tv: {
    elements: [
      {
        id: 'el-tv-arte',
        name: 'ARTE Direct',
        kind: 'stream',
        tags: ['live'],
        infos: {},
        added: 1700001100000,
      },
      {
        id: 'el-tv-retro',
        name: 'MTV 90s Classics',
        kind: 'stream',
        tags: ['music', 'live'],
        infos: {},
        added: 1700001200000,
      },
    ],
  },
  streaming: {
    elements: [
      {
        id: 'el-web-archive',
        name: 'Internet Archive',
        kind: 'site',
        tags: ['archive'],
        infos: {},
        added: 1700001300000,
      },
    ],
  },
};

function log(direction, payload) {
  const time = new Date().toISOString().slice(11, 23);
  const line = `[${time}] ${direction} ${JSON.stringify(payload)}\n`;
  logEl.textContent = (line + logEl.textContent).slice(0, 12000);
}

function allElements() {
  const out = [];
  for (const [page, data] of Object.entries(MOCK_LIBRARY)) {
    for (const el of data.elements ?? []) out.push({ page, ...el });
    for (const grp of data.groups ?? []) {
      for (const el of grp.elements) out.push({ page, ...el });
    }
  }
  return out;
}

function getPages() {
  const labels = PAGE_LABELS[host.language] ?? PAGE_LABELS.en;
  const order = ['movies', 'series', 'music', 'images', 'games', 'tv', 'streaming'];
  return order.map((id, idx) => ({
    id,
    name: idx === 0 && host.extraRevision > 0 ? `${labels[id]} (${host.extraRevision})` : labels[id],
    icon: PAGE_ICONS[id],
    pinned: true,
    order: idx,
  }));
}

function getLists() {
  return [
    {
      id: 'favorites',
      name: host.language === 'fr' ? 'Favoris' : 'Favorites',
      count: 2,
    },
    {
      id: 'watchlist',
      name: host.language === 'fr' ? 'À voir' : 'Watchlist',
      count: 1,
    },
  ];
}

function emit(name, data) {
  if (!host.port) return;
  const msg = data === undefined ? { type: 'event', name } : { type: 'event', name, data };
  log('EVENT ->', msg);
  host.port.postMessage(msg);
}

function requireActiveAndInput() {
  if (!host.visible) throw 'inactive';
  if (Date.now() - host.lastInputAt > THEME_LIMITS.inputWindow) throw 'no-input';
}

function handleCall(method, args) {
  switch (method) {
    case 'app.info':
      return { apiVersion: THEME_API_VERSION, language: host.language };
    case 'settings.get':
      return { ...host.settings };
    case 'pages.list':
      return getPages();
    case 'lists.list':
      return getLists();
    case 'tags.list':
      return [
        { id: 'scifi', name: 'Sci-Fi', count: 2 },
        { id: 'live', name: 'Live', count: 2 },
      ];
    case 'pages.level': {
      const [page, group] = args;
      if (page === 'list:favorites') {
        const items = allElements().slice(0, 2);
        return { page, total: items.length, next: null, kind: 'elements', elements: items };
      }
      if (page === 'list:watchlist') {
        const items = allElements().slice(2, 3);
        return { page, total: items.length, next: null, kind: 'elements', elements: items };
      }
      const data = MOCK_LIBRARY[page];
      if (!data) return null;
      if (group) {
        const found = (data.groups ?? []).find((g) => g.ref === group);
        if (!found) return null;
        return { page, total: found.elements.length, next: null, kind: 'elements', elements: found.elements };
      }
      if (data.groups) {
        const groups = data.groups.map((g) => ({ ref: g.ref, name: g.name, count: g.elements.length }));
        return { page, total: groups.length, next: null, kind: 'groups', groups };
      }
      const elements = data.elements ?? [];
      return { page, total: elements.length, next: null, kind: 'elements', elements };
    }
    case 'elements.get': {
      const [id] = args;
      return allElements().find((e) => e.id === id) ?? null;
    }
    case 'elements.open': {
      requireActiveAndInput();
      const [id] = args;
      const found = allElements().find((e) => e.id === id);
      if (!found) return false;
      if (found.kind === 'file' || found.kind === 'stream') {
        host.playback = {
          kind: found.id === 'el-daft' || found.id === 'el-kavinsky' ? 'music' : 'video',
          playing: true,
          position: 0,
          duration: 3600,
          volume: host.playback.volume,
          title: found.name,
        };
        emit('playback.changed');
      }
      return true;
    }
    case 'elements.edit': {
      requireActiveAndInput();
      const [id] = args;
      return allElements().some((e) => e.id === id);
    }
    case 'screens.open': {
      requireActiveAndInput();
      return true;
    }
    case 'playback.state':
      return { ...host.playback };
    case 'playback.control': {
      if (!host.visible) throw 'inactive';
      const [cmd, value] = args;
      if (!host.playback.kind) return false;
      if (cmd === 'pause') host.playback.playing = false;
      else if (cmd === 'resume') host.playback.playing = true;
      else if (cmd === 'toggle') host.playback.playing = !host.playback.playing;
      else if (cmd === 'seek' && typeof value === 'number') {
        host.playback.position = Math.max(0, host.playback.position + value);
      } else if (cmd === 'volume' && typeof value === 'number') {
        host.playback.volume = Math.max(0, Math.min(1, value));
      } else if (cmd === 'stop') {
        host.playback = { kind: null, playing: false, position: 0, duration: null, volume: 1, title: null };
      }
      emit('playback.changed');
      return true;
    }
    case 'storage.get':
      return host.storage.has(args[0]) ? host.storage.get(args[0]) : null;
    case 'storage.set':
      host.storage.set(args[0], args[1]);
      return true;
    case 'storage.remove':
      return host.storage.delete(args[0]);
    case 'storage.keys':
      return [...host.storage.keys()];
    case 'search': {
      const q = String(args[0] ?? '').toLowerCase();
      const matches = allElements().filter((e) => e.name.toLowerCase().includes(q));
      return {
        query: String(args[0] ?? ''),
        total: matches.length,
        groups: matches.length ? [{ page: null, name: 'Results', total: matches.length, elements: matches }] : [],
      };
    }
    default:
      throw 'unknown-method';
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow) return;
  if (!event.data || event.data[THEME_HANDSHAKE_KEY] !== 'ready') return;
  log('RECV <-', event.data);

  const channel = new MessageChannel();
  host.port = channel.port1;
  host.port.onmessage = (msgEvent) => {
    const msg = msgEvent.data;
    log('RECV <-', msg);
    if (msg?.type === 'hello') {
      const welcome = {
        type: 'welcome',
        version: THEME_API_VERSION,
        methods: [...themeMethods(THEME_API_VERSION)],
        events: [...themeEvents(THEME_API_VERSION)],
      };
      log('SEND ->', welcome);
      host.port.postMessage(welcome);
      return;
    }
    if (msg?.type === 'call') {
      try {
        const value = handleCall(msg.method, msg.args ?? []);
        const res = { type: 'result', id: msg.id, ok: true, value };
        log('SEND ->', { type: 'result', id: msg.id, ok: true });
        host.port.postMessage(res);
      } catch (err) {
        const code = typeof err === 'string' ? err : 'failed';
        const res = { type: 'result', id: msg.id, ok: false, error: code };
        log('SEND ->', res);
        host.port.postMessage(res);
      }
    }
  };

  frame.contentWindow.postMessage({ [THEME_HANDSHAKE_KEY]: 'port' }, '*', [channel.port2]);
});

document.addEventListener('pointerdown', () => {
  host.lastInputAt = Date.now();
});

ctrlLang.addEventListener('change', () => {
  host.language = ctrlLang.value;
  emit('language.changed');
});

function updateSettings() {
  host.settings = {
    phosphor: ctrlPhosphor.value,
    scanlines: ctrlScanlines.value,
    curvature: ctrlCurvature.checked,
    bootStatic: ctrlBootStatic.checked,
    sound: ctrlSound.checked,
  };
  emit('view.changed', { visible: host.visible });
}

for (const el of [ctrlPhosphor, ctrlScanlines, ctrlCurvature, ctrlBootStatic, ctrlSound]) {
  el.addEventListener('change', updateSettings);
}

btnVisible.addEventListener('click', () => {
  host.visible = !host.visible;
  btnVisible.textContent = `Visible : ${host.visible ? 'oui' : 'non'}`;
  emit('view.changed', { visible: host.visible });
});

document.getElementById('btn-replay-boot').addEventListener('click', () => {
  host.lastInputAt = Date.now();
  host.port?.close?.();
  host.port = null;
  log('HOST', { action: 'replay-boot', settings: host.settings });
  frame.src = 'about:blank';
  requestAnimationFrame(() => {
    frame.src = '../dist/index.html';
  });
});

document.getElementById('btn-pages-changed').addEventListener('click', () => {
  host.extraRevision += 1;
  emit('pages.changed');
});

for (const [id, button] of [
  ['btn-pad-left', 'left'],
  ['btn-pad-right', 'right'],
  ['btn-pad-a', 'a'],
  ['btn-pad-b', 'b'],
]) {
  document.getElementById(id).addEventListener('click', () => {
    host.lastInputAt = Date.now();
    emit('input', { device: 'pad', button, repeat: false });
  });
}

document.getElementById('btn-clear-log').addEventListener('click', () => {
  logEl.textContent = '';
});
