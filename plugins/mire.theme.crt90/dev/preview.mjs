/**
 * Hôte simulé Mire v2 pour le développement local du thème CRT 90.
 * Implémente la poignée de main `MessageChannel`, des groupes imbriqués et une pagination par tranches.
 */
import {
  THEME_API_VERSION,
  THEME_HANDSHAKE_KEY,
  THEME_LIMITS,
  themeEvents,
  themeMethods,
} from '../dist/mire-theme-api.mjs';

const SLICE_SIZE = 12;

const frame = document.getElementById('theme-frame');
const logEl = document.getElementById('host-log');
const ctrlLang = document.getElementById('ctrl-language');
const ctrlPhosphor = document.getElementById('ctrl-phosphor');
const ctrlScanlines = document.getElementById('ctrl-scanlines');
const ctrlCurvature = document.getElementById('ctrl-curvature');
const ctrlBootStatic = document.getElementById('ctrl-boot-static');
const ctrlSound = document.getElementById('ctrl-sound');
const ctrlNoInput = document.getElementById('ctrl-no-input');
const btnVisible = document.getElementById('btn-visible');

const host = {
  port: null,
  language: 'fr',
  visible: true,
  simulateNoInput: false,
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

/** Construit un lot de cassettes Action 90s paginées (>24 éléments) pour tester le curseur `next`. */
function buildActionCatalog() {
  const featured = [
    {
      id: 'el-t2',
      name: 'Terminator 2: Judgment Day',
      kind: 'file',
      tags: ['action', 'cyber', 'vhs'],
      infos: {
        year: 1991,
        duration: '137 min',
        genres: ['Action', 'Sci-Fi'],
        rating: 8.6,
        overview: 'Un cyborg reprogrammé traverse le temps pour protéger le jeune John Connor face au modèle T-1000.',
      },
      added: 1700000200000,
    },
    {
      id: 'el-lost-tape',
      name: 'Cassette introuvable (demo)',
      kind: 'file',
      tags: ['archive'],
      infos: {
        year: 1994,
        genres: ['Démo'],
        overview: 'Exemple de cassette dont la source locale est actuellement débranchée.',
      },
      added: 1700000300000,
      unavailable: true,
    },
    {
      id: 'el-point-break',
      name: 'Point Break (1991)',
      kind: 'file',
      tags: ['thriller', '90s'],
      infos: {
        year: 1991,
        duration: '122 min',
        genres: ['Action', 'Crime'],
        rating: 7.3,
        overview: 'Un agent du FBI infiltre une bande de surfeurs soupçonnés de braquer des banques sous les masques des anciens présidents.',
      },
      added: 1700000310000,
    },
    {
      id: 'el-speed',
      name: 'Speed (1994)',
      kind: 'file',
      tags: ['action', 'bus'],
      infos: {
        year: 1994,
        duration: '116 min',
        genres: ['Action', 'Thriller'],
        rating: 7.3,
        overview: 'Un bus urbain piégé explose si sa vitesse descend sous les 50 miles à l’heure dans les rues de Los Angeles.',
      },
      added: 1700000320000,
    },
  ];

  const titles = [
    ['True Lies', 1994, '141 min', 7.3],
    ['Die Hard with a Vengeance', 1995, '128 min', 7.6],
    ['Heat', 1995, '170 min', 8.3],
    ['The Rock', 1996, '136 min', 7.4],
    ['Face/Off', 1997, '138 min', 7.3],
    ['Con Air', 1997, '115 min', 6.9],
    ['The Fifth Element', 1997, '126 min', 7.6],
    ['Ronin', 1998, '122 min', 7.2],
    ['Blade', 1998, '120 min', 7.1],
    ['The Matrix', 1999, '136 min', 8.7],
    ['Total Recall', 1990, '113 min', 7.5],
    ['Cliffhanger', 1993, '112 min', 6.5],
    ['Demolition Man', 1993, '115 min', 6.7],
    ['GoldenEye', 1995, '130 min', 7.2],
    ['Bad Boys', 1995, '119 min', 6.8],
    ['Eraser', 1996, '115 min', 6.1],
    ['Broken Arrow', 1996, '108 min', 6.1],
    ['Starship Troopers', 1997, '129 min', 7.3],
    ['Enemy of the State', 1998, '132 min', 7.3],
    ['Rush Hour', 1998, '98 min', 7.0],
    ['The Fugitive', 1993, '130 min', 7.8],
    ['Hard Boiled', 1992, '128 min', 7.7],
    ['Lethal Weapon 3', 1992, '118 min', 6.7],
    ['Stargate', 1994, '121 min', 7.0],
  ];

  const extra = titles.map(([name, year, duration, rating], idx) => ({
    id: `el-action-${idx + 5}`,
    name: `${name} (${year})`,
    kind: 'file',
    tags: ['action', '90s-vhs', `k7-${String(idx + 5).padStart(2, '0')}`],
    infos: {
      year,
      duration,
      genres: ['Action', 'Vidéoclub'],
      rating,
      overview: `Édition cassette VHS Hi-Fi Stéréo (${year}) — bande magnétique restaurée pour le banc d’essai CRT 90.`,
    },
    added: 1700000330000 + idx * 1000,
  }));

  return [...featured, ...extra];
}

const MOCK_LIBRARY = {
  movies: {
    groups: [
      {
        ref: 'movies:scifi',
        name: 'Sci-Fi & Cyberpunk',
        groups: [
          {
            ref: 'movies:scifi:classics',
            name: 'Classiques 80s–90s',
            elements: [
              {
                id: 'el-blade-runner',
                name: 'Blade Runner (1982)',
                kind: 'file',
                tags: ['scifi', 'noir', '90s-vhs'],
                infos: {
                  year: 1982,
                  duration: '117 min',
                  genres: ['Science-Fiction', 'Néo-Noir'],
                  rating: 8.1,
                  overview: 'Los Angeles, novembre 2019 : Rick Deckard traque quatre réplicants échappés sous une pluie néon incessante.',
                },
                added: 1700000000000,
              },
              {
                id: 'el-tron',
                name: 'TRON (1982)',
                kind: 'file',
                tags: ['vector', 'arcade'],
                infos: {
                  year: 1982,
                  duration: '96 min',
                  genres: ['Science-Fiction', 'Aventure'],
                  rating: 6.7,
                  overview: 'Un programmeur est numérisé à l’intérieur d’un ordinateur central peuplé de grilles lumineuses et de motos-lumière.',
                },
                added: 1700000050000,
              },
              {
                id: 'el-robocop',
                name: 'RoboCop (1987)',
                kind: 'file',
                tags: ['cyberpunk', 'vhs'],
                infos: {
                  year: 1987,
                  duration: '102 min',
                  genres: ['Action', 'Science-Fiction'],
                  rating: 7.6,
                  overview: 'Dans un Détroit dystopique, un policier grièvement blessé devient le premier agent cybernétique d’OCP.',
                },
                added: 1700000060000,
              },
            ],
          },
          {
            ref: 'movies:scifi:anime',
            name: 'Animation Culte',
            elements: [
              {
                id: 'el-akira',
                name: 'Akira (1988)',
                kind: 'file',
                tags: ['animation', 'cyberpunk'],
                infos: {
                  year: 1988,
                  duration: '124 min',
                  genres: ['Animation', 'Science-Fiction'],
                  rating: 8.0,
                  overview: 'À Néo-Tokyo en 2019, Kaneda tente de sauver son ami Tetsuo dont les pouvoirs télékinétiques s’emballent.',
                },
                added: 1700000100000,
              },
              {
                id: 'el-gits',
                name: 'Ghost in the Shell (1995)',
                kind: 'file',
                tags: ['animation', 'cyber'],
                infos: {
                  year: 1995,
                  duration: '83 min',
                  genres: ['Animation', 'Cyberpunk'],
                  rating: 7.9,
                  overview: 'La major Motoko Kusanagi enquête sur le Puppet Master, un pirate fantôme capable de réécrire les esprits.',
                },
                added: 1700000120000,
              },
            ],
          },
        ],
      },
      {
        ref: 'movies:action',
        name: 'Action 90s (28 K7)',
        elements: buildActionCatalog(),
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
            name: 'Pilot — Nous ne sommes pas seuls',
            kind: 'file',
            tags: ['mystery', '90s-tv'],
            infos: {
              year: 1993,
              season: 1,
              episode: 1,
              duration: '48 min',
              genres: ['Mystère', 'Science-Fiction'],
              rating: 8.3,
              overview: 'L’agent Dana Scully est affectée au bureau des affaires non classées auprès de Fox Mulder.',
            },
            added: 1700000400000,
          },
          {
            id: 'el-xf-s01e02',
            name: 'Deep Throat — Gorge profonde',
            kind: 'file',
            tags: ['mystery', 'conspiracy'],
            infos: {
              year: 1993,
              season: 1,
              episode: 2,
              duration: '45 min',
              genres: ['Mystère', 'Thriller'],
              rating: 8.1,
              overview: 'Un informateur mystérieux met Mulder sur la piste d’essais d’appareils militaires secrets.',
            },
            added: 1700000500000,
          },
        ],
      },
    ],
  },
  music: {
    groups: [
      {
        ref: 'music:daft',
        name: 'Daft Punk',
        groups: [
          {
            ref: 'music:daft:homework',
            name: 'Homework (1997)',
            elements: [
              {
                id: 'el-daft-alive',
                name: 'Da Funk',
                kind: 'file',
                tags: ['french-touch', 'cassette'],
                infos: {
                  year: 1997,
                  duration: '5 min',
                  artist: 'Daft Punk',
                  album: 'Homework',
                  genres: ['Électronique', 'House'],
                  overview: 'Ligne de basse TB-303 acide emblématique de la scène électronique française de 1995–1997.',
                },
                added: 1700000600000,
              },
              {
                id: 'el-daft-around',
                name: 'Around the World',
                kind: 'file',
                tags: ['french-touch', '90s'],
                infos: {
                  year: 1997,
                  duration: '7 min',
                  artist: 'Daft Punk',
                  album: 'Homework',
                  genres: ['Électronique', 'Funk'],
                  overview: 'Boucle vocoder hypnotique et ligne de basse disco tournée à l’ère MTV Europe.',
                },
                added: 1700000650000,
              },
            ],
          },
        ],
      },
      {
        ref: 'music:synth',
        name: 'Synthwave & Bandes Originales',
        elements: [
          {
            id: 'el-kavinsky',
            name: 'Nightcall — Synthwave Mix',
            kind: 'file',
            tags: ['synthwave', 'night'],
            infos: {
              year: 2010,
              duration: '4 min',
              artist: 'Kavinsky',
              album: 'OutRun',
              genres: ['Synthwave', 'Électronique'],
              overview: 'Synthés analogiques nocturnes taillés pour une virée sur autoroute illuminée au néon.',
            },
            added: 1700000700000,
          },
        ],
      },
    ],
  },
  images: {
    elements: [
      {
        id: 'el-photo-1',
        name: 'Tokyo Neon 1994',
        kind: 'file',
        tags: ['photo', 'akihabara'],
        infos: {
          year: 1994,
          genres: ['Photographie'],
          overview: 'Archives diapositives 35 mm des ruelles d’Akihabara et de Shinjuku sous la pluie.',
        },
        added: 1700000800000,
      },
      {
        id: 'el-photo-2',
        name: 'Salon Hi-Fi Trinitron (1992)',
        kind: 'file',
        tags: ['photo', 'crt'],
        infos: {
          year: 1992,
          genres: ['Archives'],
          overview: 'Catalogue constructeur Sony PVM / Trinitron 29 pouces avec décodeur stéréo Nicam.',
        },
        added: 1700000850000,
      },
    ],
  },
  games: {
    elements: [
      {
        id: 'el-chrono',
        name: 'Chrono Trigger (SNES)',
        kind: 'game',
        tags: ['rpg', 'snes', '16-bit'],
        infos: {
          year: 1995,
          genres: ['RPG', 'Aventure'],
          rating: 9.5,
          overview: 'Un voyage à travers sept époques pour empêcher la chute de la planète en 1999.',
        },
        added: 1700000900000,
      },
      {
        id: 'el-doom',
        name: 'DOOM (1993)',
        kind: 'program',
        tags: ['fps', 'dos'],
        infos: {
          year: 1993,
          genres: ['Action', 'FPS'],
          rating: 9.0,
          overview: 'Courez dans les bases martiennes de l’UAC en rendu raycasting 320×200.',
        },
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
        tags: ['live', 'culture'],
        infos: {
          genres: ['Direct TV', 'Culture'],
          overview: 'Flux direct européen : documentaires, cinéma d’auteur et concerts nocturnes.',
        },
        added: 1700001100000,
      },
      {
        id: 'el-tv-retro',
        name: 'MTV 90s Classics',
        kind: 'stream',
        tags: ['music', 'live'],
        infos: {
          genres: ['Musique', 'Direct TV'],
          overview: 'Clips musicaux et émissions cultes des années 90 en diffusion continue.',
        },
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
        tags: ['archive', 'web'],
        infos: {
          genres: ['Portail Web'],
          overview: 'Bibliothèque numérique ouverte regroupant films du domaine public, logiciels rétro et concerts.',
        },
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

function walkGroup(group, page, outElements, outGroups) {
  outGroups.push({ page, group });
  for (const el of group.elements ?? []) {
    outElements.push({ page, ...el });
  }
  for (const sub of group.groups ?? []) {
    walkGroup(sub, page, outElements, outGroups);
  }
}

function indexLibrary() {
  const elements = [];
  const groups = [];
  for (const [page, data] of Object.entries(MOCK_LIBRARY)) {
    for (const el of data.elements ?? []) elements.push({ page, ...el });
    for (const grp of data.groups ?? []) walkGroup(grp, page, elements, groups);
  }
  return { elements, groups };
}

function allElements() {
  return indexLibrary().elements;
}

function countGroupItems(group) {
  if (Array.isArray(group.groups)) return group.groups.length;
  return (group.elements ?? []).length;
}

function paginateSlice(list, cursor) {
  const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;
  const slice = list.slice(offset, offset + SLICE_SIZE);
  const next = offset + SLICE_SIZE < list.length ? String(offset + SLICE_SIZE) : null;
  return { slice, total: list.length, next };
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
  if (host.simulateNoInput) throw 'no-input';
}

function toPublicElement(entry) {
  const { page: _page, ...element } = entry;
  return element;
}

function playableQueue() {
  return allElements().filter((e) => (e.kind === 'file' || e.kind === 'stream') && !e.unavailable);
}

function playbackFromElement(item, volume = host.playback.volume) {
  const isMusic = item.page === 'music' || Boolean(item.infos?.artist);
  return {
    kind: isMusic ? 'music' : 'video',
    playing: true,
    position: 0,
    duration: isMusic ? 245 : 5400,
    volume: Math.round(Math.max(0, Math.min(1, volume)) * 100) / 100,
    title: item.name,
  };
}

function elementMatchesQuery(entry, q) {
  if (!q) return false;
  const haystacks = [
    entry.name,
    ...(entry.tags ?? []),
    entry.infos?.artist,
    entry.infos?.album,
    entry.infos?.overview,
    entry.infos?.year !== undefined ? String(entry.infos.year) : '',
    ...(Array.isArray(entry.infos?.genres) ? entry.infos.genres : []),
  ];
  return haystacks.some((val) => typeof val === 'string' && val.toLowerCase().includes(q));
}

function performSearch(rawQuery, rawOpts) {
  const cleanQuery = String(rawQuery ?? '').trim().slice(0, THEME_LIMITS.query);
  const q = cleanQuery.toLowerCase();
  const limitRaw = Number(rawOpts?.limit ?? 40);
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(THEME_LIMITS.searchLimit, Math.trunc(limitRaw)))
    : 40;

  if (!q) {
    return { query: cleanQuery, total: 0, groups: [] };
  }

  const allMatches = allElements().filter((entry) => elementMatchesQuery(entry, q));
  const pages = getPages();
  const pageNames = new Map(pages.map((p) => [p.id, p.name]));
  const byPage = new Map();

  for (const entry of allMatches) {
    const pageId = entry.page || 'other';
    if (!byPage.has(pageId)) byPage.set(pageId, []);
    byPage.get(pageId).push(entry);
  }

  const groups = [];
  let remaining = limit;
  for (const [pageId, list] of byPage) {
    if (remaining <= 0) break;
    const slice = list.slice(0, remaining).map(toPublicElement);
    remaining -= slice.length;
    groups.push({
      page: pageId,
      name: pageNames.get(pageId) ?? pageId,
      total: list.length,
      elements: slice,
    });
  }

  return {
    query: cleanQuery,
    total: allMatches.length,
    groups,
  };
}

function stepMockPlayback(delta) {
  const queue = playableQueue();
  if (queue.length === 0) return false;
  const currentIdx = queue.findIndex((item) => item.name === host.playback.title);
  const baseIdx = currentIdx >= 0 ? currentIdx : 0;
  const nextIdx = (((baseIdx + delta) % queue.length) + queue.length) % queue.length;
  host.playback = playbackFromElement(queue[nextIdx], host.playback.volume);
  return true;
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
        { id: 'scifi', name: 'Sci-Fi', count: 5 },
        { id: 'live', name: 'Live', count: 2 },
      ];
    case 'pages.level': {
      const [page, groupRef, cursor] = args;
      if (page === 'list:favorites') {
        const items = allElements().slice(0, 2).map(toPublicElement);
        return { page, total: items.length, next: null, kind: 'elements', elements: items };
      }
      if (page === 'list:watchlist') {
        const items = allElements().slice(2, 3).map(toPublicElement);
        return { page, total: items.length, next: null, kind: 'elements', elements: items };
      }
      const data = MOCK_LIBRARY[page];
      if (!data) return null;

      let node = data;
      if (groupRef) {
        const found = indexLibrary().groups.find((entry) => entry.page === page && entry.group.ref === groupRef);
        if (!found) return null;
        node = found.group;
      }

      if (Array.isArray(node.groups)) {
        const mapped = node.groups.map((g) => ({ ref: g.ref, name: g.name, count: countGroupItems(g) }));
        const { slice, total, next } = paginateSlice(mapped, cursor);
        return { page, total, next, kind: 'groups', groups: slice };
      }

      const elements = node.elements ?? [];
      const { slice, total, next } = paginateSlice(elements, cursor);
      return { page, total, next, kind: 'elements', elements: slice };
    }
    case 'elements.get': {
      const [id] = args;
      const found = allElements().find((e) => e.id === id);
      return found ? toPublicElement(found) : null;
    }
    case 'elements.open': {
      requireActiveAndInput();
      const [id] = args;
      const found = allElements().find((e) => e.id === id);
      if (!found) return false;
      if (found.kind === 'file' || found.kind === 'stream') {
        host.playback = playbackFromElement(found, host.playback.volume);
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
      else if (cmd === 'previous') stepMockPlayback(-1);
      else if (cmd === 'next') stepMockPlayback(1);
      else if (cmd === 'seek' && typeof value === 'number' && Number.isFinite(value)) {
        const clampedDelta = Math.max(-THEME_LIMITS.seek, Math.min(THEME_LIMITS.seek, value));
        const maxPos = host.playback.duration ?? Infinity;
        host.playback.position = Math.max(0, Math.min(maxPos, host.playback.position + clampedDelta));
      } else if (cmd === 'volume' && typeof value === 'number' && Number.isFinite(value)) {
        host.playback.volume = Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
      } else if (cmd === 'stop') {
        host.playback = { kind: null, playing: false, position: 0, duration: null, volume: 1, title: null };
      } else {
        throw 'invalid-args';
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
    case 'search':
      return performSearch(args[0], args[1]);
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

ctrlNoInput?.addEventListener('change', () => {
  host.simulateNoInput = Boolean(ctrlNoInput.checked);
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

let simTrackToggle = false;
document.getElementById('btn-sim-playing')?.addEventListener('click', () => {
  host.lastInputAt = Date.now();
  simTrackToggle = !simTrackToggle;
  host.playback = simTrackToggle
    ? {
        kind: 'music',
        playing: true,
        position: 94,
        duration: 245,
        volume: 0.8,
        title: 'Daft Punk — Da Funk (1997)',
      }
    : {
        kind: 'video',
        playing: true,
        position: 1620,
        duration: 5820,
        volume: 0.75,
        title: 'Blade Runner (1982)',
      };
  emit('playback.changed');
});

for (const [id, button] of [
  ['btn-pad-left', 'left'],
  ['btn-pad-right', 'right'],
  ['btn-pad-up', 'up'],
  ['btn-pad-down', 'down'],
  ['btn-pad-a', 'a'],
  ['btn-pad-b', 'b'],
  ['btn-pad-x', 'x'],
  ['btn-pad-y', 'y'],
]) {
  document.getElementById(id)?.addEventListener('click', () => {
    host.lastInputAt = Date.now();
    emit('input', { device: 'pad', button, repeat: false });
  });
}

setInterval(() => {
  if (!host.playback.kind || !host.playback.playing) return;
  const next = host.playback.position + 1;
  if (host.playback.duration && next >= host.playback.duration) {
    host.playback.position = host.playback.duration;
    host.playback.playing = false;
    emit('playback.changed');
  } else {
    host.playback.position = next;
  }
}, 1000);

document.getElementById('btn-clear-log').addEventListener('click', () => {
  logEl.textContent = '';
});
