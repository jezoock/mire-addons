import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ThemeApiError } from '../dist/mire-theme-client.mjs';
import {
  clampVolume,
  createPlaybackDeck,
  formatTapeCounter,
  formatVolumeLevel,
  playbackProgressPercent,
} from '../dist/playback.mjs';
import {
  clampSearchQuery,
  createSearchOverlay,
  flattenSearchResults,
  MAX_SEARCH_QUERY,
} from '../dist/search.mjs';

/** Fabrique une fausse minuterie pilotable (`setInterval` / `setTimeout`) pour tests déterministes. */
function makeFakeTimers() {
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    setIntervalFn: (fn, ms) => {
      const id = nextId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearIntervalFn: (id) => {
      intervals.delete(id);
    },
    intervalCount: () => intervals.size,
    tickIntervals: (times = 1) => {
      for (let i = 0; i < times; i += 1) {
        for (const entry of [...intervals.values()]) entry.fn();
      }
    },
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timeouts.delete(id);
    },
    timeoutCount: () => timeouts.size,
    lastTimeoutMs: () => [...timeouts.values()].at(-1)?.ms ?? null,
    flushTimeouts: () => {
      const entries = [...timeouts.entries()];
      timeouts.clear();
      for (const [, entry] of entries) entry.fn();
    },
  };
}

/** Fabrique un faux DOM minimal (compatible CSP et `setProperty`) pour les contrôleurs VCR et Recherche. */
function makeFakeDom() {
  const fakeDoc = {};

  class FakeClassList {
    constructor() {
      this.set = new Set();
    }
    add(...names) {
      for (const n of names) if (n) this.set.add(n);
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
    }
    contains(n) {
      return this.set.has(n);
    }
  }

  class FakeStyle {
    constructor() {
      this.props = new Map();
    }
    setProperty(name, value) {
      this.props.set(name, String(value));
    }
    getPropertyValue(name) {
      return this.props.get(name) ?? '';
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.id = '';
      this.children = [];
      this.parentElement = null;
      this.classList = new FakeClassList();
      this.dataset = {};
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = new FakeStyle();
      this.hidden = false;
      this.disabled = false;
      this.value = '';
      this.placeholder = '';
      this.focused = 0;
      this.selectedCount = 0;
      this.scrolledIntoView = 0;
      this._text = '';
      this._className = '';
      this.ownerDocument = fakeDoc;
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val ?? '');
      this.classList = new FakeClassList();
      for (const part of this._className.split(/\s+/).filter(Boolean)) {
        this.classList.add(part);
      }
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.get(k) ?? null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        node.parentElement = this;
        this.children.push(node);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this._text = '';
      this.append(...nodes);
    }
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type, event = {}) {
      const payload = {
        target: event.target ?? this,
        stopPropagation() {},
        preventDefault() {},
        ...event,
      };
      for (const fn of this.listeners.get(type) ?? []) {
        fn(payload);
      }
    }
    matches(selector) {
      if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      for (const child of this.children) {
        if (child.matches(selector)) out.push(child);
        out.push(...child.querySelectorAll(selector));
      }
      return out;
    }
    focus() {
      this.focused += 1;
      fakeDoc.activeElement = this;
    }
    select() {
      this.selectedCount += 1;
    }
    scrollIntoView() {
      this.scrolledIntoView += 1;
    }
  }

  fakeDoc.body = new FakeElement('body');
  fakeDoc.activeElement = fakeDoc.body;
  fakeDoc.createElement = (tag) => new FakeElement(tag);

  return fakeDoc;
}

function makeTranslator() {
  const dict = {
    'osd.spMode': 'SP MODE',
    'vcr.video': 'VIDEO',
    'vcr.audio': 'AUDIO',
    'vcr.play': 'PLAY',
    'vcr.pause': 'PAUSE',
    'vcr.stop': 'STOP',
    'vcr.idle': 'STANDBY',
    'vcr.prev': 'Previous',
    'vcr.rew': 'Rewind 10s',
    'vcr.fwd': 'Forward 10s',
    'vcr.next': 'Next',
    'vcr.volDown': 'Volume down',
    'vcr.volUp': 'Volume up',
    'vcr.volume': 'VOL {level}%',
    'search.placeholder': 'Search all channels…',
    'search.empty': 'No results for “{query}”.',
    'search.results': '{count} results',
    'search.prompt': 'TYPE TO SEARCH',
    'search.loading': 'SEARCHING…',
    'media.groupCount': '{count} items',
    'media.unavailable': 'Unavailable',
    'kind.file': 'File',
    'kind.game': 'Game',
    'kind.stream': 'Stream',
    'status.opening': 'Opening…',
    'status.notFound': 'Not found',
  };
  return (key, vars = {}) => {
    const tpl = dict[key] ?? key;
    return tpl.replace(/\{(\w+)\}/g, (_, name) => (name in vars ? String(vars[name]) : `{${name}}`));
  };
}

describe('mire.theme.crt90 — aides pures platine VCR (playback.mjs)', () => {
  it('formate le compteur bande HH:MM:SS et gère les entrées invalides', () => {
    assert.equal(formatTapeCounter(0), '00:00:00');
    assert.equal(formatTapeCounter(59), '00:00:59');
    assert.equal(formatTapeCounter(60), '00:01:00');
    assert.equal(formatTapeCounter(2538.9), '00:42:18');
    assert.equal(formatTapeCounter(3661), '01:01:01');
    assert.equal(formatTapeCounter(-12), '00:00:00');
    assert.equal(formatTapeCounter(Number.NaN), '00:00:00');
    assert.equal(formatTapeCounter(Infinity), '00:00:00');
    assert.equal(formatTapeCounter(null), '00:00:00');
  });

  it('calcule playbackProgressPercent dans [0, 100]', () => {
    assert.equal(playbackProgressPercent(0, 100), 0);
    assert.equal(playbackProgressPercent(30, 120), 25);
    assert.equal(playbackProgressPercent(150, 120), 100);
    assert.equal(playbackProgressPercent(-10, 120), 0);
    assert.equal(playbackProgressPercent(40, null), 0);
    assert.equal(playbackProgressPercent(40, 0), 0);
    assert.equal(playbackProgressPercent(40, -5), 0);
    assert.equal(playbackProgressPercent(Number.NaN, 100), 0);
  });

  it('calcule formatVolumeLevel (0..10) et clampVolume (2 décimales)', () => {
    assert.equal(formatVolumeLevel(0), 0);
    assert.equal(formatVolumeLevel(0.24), 2);
    assert.equal(formatVolumeLevel(0.8), 8);
    assert.equal(formatVolumeLevel(1), 10);
    assert.equal(formatVolumeLevel(1.5), 10);
    assert.equal(formatVolumeLevel(-0.3), 0);
    assert.equal(formatVolumeLevel(Number.NaN), 0);

    assert.equal(clampVolume(0.8 - 0.1), 0.7);
    assert.equal(clampVolume(0.8 + 0.1), 0.9);
    assert.equal(clampVolume(-0.4), 0);
    assert.equal(clampVolume(1.25), 1);
    assert.equal(clampVolume(Infinity), 0);
  });
});

describe('mire.theme.crt90 — contrôleur platine VCR (createPlaybackDeck)', () => {
  function setupDeck(clientImpl = {}) {
    const doc = makeFakeDom();
    const timers = makeFakeTimers();
    const audioCalls = [];
    const errors = [];

    const els = {
      rootEl: doc.createElement('footer'),
      modeEl: doc.createElement('span'),
      stateEl: doc.createElement('span'),
      counterEl: doc.createElement('span'),
      durationEl: doc.createElement('span'),
      titleEl: doc.createElement('span'),
      progressFillEl: doc.createElement('span'),
      volTextEl: doc.createElement('span'),
      prevBtn: doc.createElement('button'),
      rewBtn: doc.createElement('button'),
      toggleBtn: doc.createElement('button'),
      fwdBtn: doc.createElement('button'),
      nextBtn: doc.createElement('button'),
      stopBtn: doc.createElement('button'),
      volDownBtn: doc.createElement('button'),
      volUpBtn: doc.createElement('button'),
    };

    const deck = createPlaybackDeck({
      ...els,
      client: {
        playback: {
          state: clientImpl.state ?? (async () => ({ kind: null, playing: false, position: 0, duration: null, volume: 1, title: null })),
          control: clientImpl.control ?? (async () => true),
        },
      },
      audio: {
        unlock: () => audioCalls.push('unlock'),
        playSelect: () => audioCalls.push('select'),
        playChannelTick: () => audioCalls.push('tick'),
      },
      t: makeTranslator(),
      onReportError: (err) => errors.push(err),
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    });

    return { deck, els, timers, audioCalls, errors };
  }

  it('rend les états standby, video, music, et désactive les boutons en veille', async () => {
    const { deck, els, timers } = setupDeck();

    // État initial en veille (standby).
    assert.equal(els.rootEl.dataset.active, 'false');
    assert.equal(els.modeEl.textContent, 'SP MODE');
    assert.equal(els.stateEl.textContent, 'STANDBY');
    assert.equal(els.counterEl.textContent, '00:00:00');
    assert.equal(els.durationEl.hidden, true);
    assert.equal(els.titleEl.textContent, '—');
    assert.equal(els.progressFillEl.style.getPropertyValue('--vcr-progress'), '0%');
    assert.equal(els.prevBtn.disabled, true);
    assert.equal(els.toggleBtn.disabled, true);
    assert.equal(els.volUpBtn.disabled, true);
    assert.equal(timers.intervalCount(), 0);

    // Lecture vidéo active.
    deck.update({
      kind: 'video',
      playing: true,
      position: 150,
      duration: 600,
      volume: 0.8,
      title: 'Blade Runner (1982)',
    });
    assert.equal(els.rootEl.dataset.active, 'true');
    assert.equal(els.modeEl.textContent, 'VIDEO');
    assert.equal(els.stateEl.textContent, 'PLAY ▶');
    assert.equal(els.counterEl.textContent, '00:02:30');
    assert.equal(els.durationEl.hidden, false);
    assert.equal(els.durationEl.textContent, '/ 00:10:00');
    assert.equal(els.titleEl.textContent, 'Blade Runner (1982)');
    assert.equal(els.progressFillEl.style.getPropertyValue('--vcr-progress'), '25%');
    assert.equal(els.volTextEl.textContent, 'VOL 80%');
    assert.equal(els.volTextEl.dataset.level, '8');
    assert.equal(els.toggleBtn.textContent, '❚❚');
    assert.equal(els.toggleBtn.disabled, false);
    assert.equal(timers.intervalCount(), 1);

    // Pause musique sans durée connue.
    deck.update({
      kind: 'music',
      playing: false,
      position: 42,
      duration: null,
      volume: 0.5,
      title: 'Da Funk',
    });
    assert.equal(els.modeEl.textContent, 'AUDIO');
    assert.equal(els.stateEl.textContent, 'PAUSE ❚❚');
    assert.equal(els.counterEl.textContent, '00:00:42');
    assert.equal(els.durationEl.hidden, true);
    assert.equal(els.progressFillEl.style.getPropertyValue('--vcr-progress'), '0%');
    assert.equal(els.volTextEl.textContent, 'VOL 50%');
    assert.equal(els.toggleBtn.textContent, '▶');
    assert.equal(timers.intervalCount(), 0);

    deck.destroy();
  });

  it('déclenche toutes les commandes transport et volume et gère refreshTexts/ThemeApiError', async () => {
    const calls = [];
    const { deck, els, errors } = setupDeck({
      state: async () => ({
        kind: 'music',
        playing: true,
        position: 90,
        duration: 180,
        volume: 0.8,
        title: 'Around the World',
      }),
      control: async (cmd, val) => {
        calls.push(val === undefined ? [cmd] : [cmd, val]);
        if (cmd === 'stop') throw new ThemeApiError('inactive');
        if (cmd === 'next') throw new ThemeApiError('no-input');
        return true;
      },
    });

    await deck.refresh();
    assert.equal(deck.getState().title, 'Around the World');
    assert.equal(els.progressFillEl.style.getPropertyValue('--vcr-progress'), '50%');

    els.prevBtn.dispatch('click');
    els.rewBtn.dispatch('click');
    els.toggleBtn.dispatch('click');
    els.fwdBtn.dispatch('click');
    els.volDownBtn.dispatch('click');
    els.volUpBtn.dispatch('click');
    els.stopBtn.dispatch('click'); // inactive -> ignoré
    els.nextBtn.dispatch('click'); // no-input -> remonté via onReportError

    await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(calls, [
      ['previous'],
      ['seek', -10],
      ['toggle'],
      ['seek', 10],
      ['volume', 0.7],
      ['volume', 0.9],
      ['stop'],
      ['next'],
    ]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'no-input');

    deck.refreshTexts();
    assert.equal(els.volTextEl.textContent, 'VOL 80%');
    deck.destroy();
  });

  it('avance le compteur chaque seconde puis se met en pause sur setVisible(false)', () => {
    const { deck, els, timers } = setupDeck();

    deck.update({
      kind: 'video',
      playing: true,
      position: 58,
      duration: 60,
      volume: 1,
      title: 'Short Clip',
    });
    assert.equal(timers.intervalCount(), 1);

    timers.tickIntervals(1);
    assert.equal(els.counterEl.textContent, '00:00:59');
    timers.tickIntervals(3); // plafonne à duration (60 s)
    assert.equal(els.counterEl.textContent, '00:01:00');
    assert.equal(els.progressFillEl.style.getPropertyValue('--vcr-progress'), '100%');

    deck.setVisible(false);
    assert.equal(timers.intervalCount(), 0);
    deck.setVisible(true);
    assert.equal(timers.intervalCount(), 1);

    deck.destroy();
    assert.equal(timers.intervalCount(), 0);
  });
});

describe('mire.theme.crt90 — aides pures recherche Télétexte (search.mjs)', () => {
  it('borne clampSearchQuery à 200 caractères et nettoie les entrées invalides', () => {
    assert.equal(MAX_SEARCH_QUERY, 200);
    assert.equal(clampSearchQuery('   Blade Runner  '), 'Blade Runner');
    assert.equal(clampSearchQuery(null), '');
    assert.equal(clampSearchQuery(42), '');
    const long = `  ${'x'.repeat(260)}  `;
    assert.equal(clampSearchQuery(long).length, 200);
  });

  it('aplatit ThemeSearchResult via flattenSearchResults', () => {
    assert.deepEqual(flattenSearchResults(null), { total: 0, groups: [], flat: [] });
    const flattened = flattenSearchResults({
      query: 'blade',
      total: 3,
      groups: [
        { page: 'movies', name: 'Films', total: 2, elements: [{ id: 'a' }, { id: 'b' }] },
        { page: 'games', name: 'Jeux', total: 0, elements: [] },
        { page: 'music', name: 'Musique', total: 1, elements: [{ id: 'c' }] },
      ],
    });
    assert.equal(flattened.total, 3);
    assert.equal(flattened.groups.length, 2);
    assert.deepEqual(
      flattened.flat.map((item) => [item.page, item.pageName, item.element.id]),
      [
        ['movies', 'Films', 'a'],
        ['movies', 'Films', 'b'],
        ['music', 'Musique', 'c'],
      ],
    );
  });
});

describe('mire.theme.crt90 — contrôleur recherche Télétexte (createSearchOverlay)', () => {
  function setupSearch(clientImpl = {}) {
    const doc = makeFakeDom();
    const timers = makeFakeTimers();
    const audioCalls = [];
    const statuses = [];
    const errors = [];
    const afterOpen = [];

    const overlayEl = doc.createElement('section');
    overlayEl.hidden = true;
    const inputEl = doc.createElement('input');
    const countEl = doc.createElement('span');
    const resultsEl = doc.createElement('div');
    const emptyEl = doc.createElement('p');
    emptyEl.hidden = true;
    const closeBtn = doc.createElement('button');
    const nativeSearchBtn = doc.createElement('button');

    overlayEl.append(inputEl, countEl, resultsEl, emptyEl, closeBtn, nativeSearchBtn);

    const overlay = createSearchOverlay({
      overlayEl,
      inputEl,
      countEl,
      resultsEl,
      emptyEl,
      closeBtn,
      nativeSearchBtn,
      doc,
      client: {
        search: clientImpl.search ?? (async (query) => ({ query, total: 0, groups: [] })),
        elements: { open: clientImpl.open ?? (async () => true) },
        screens: { open: clientImpl.screensOpen ?? (async () => true) },
      },
      audio: {
        unlock: () => audioCalls.push('unlock'),
        playSelect: () => audioCalls.push('select'),
        playBack: () => audioCalls.push('back'),
        playChannelTick: () => audioCalls.push('tick'),
      },
      t: makeTranslator(),
      onStatus: (s) => statuses.push(s),
      onReportError: (e) => errors.push(e),
      onAfterOpenElement: (el) => afterOpen.push(el.id),
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    return {
      overlay,
      els: { overlayEl, inputEl, countEl, resultsEl, emptyEl, closeBtn, nativeSearchBtn },
      timers,
      audioCalls,
      statuses,
      errors,
      afterOpen,
    };
  }

  it('gère open/close, rebond 180 ms, navigation clavier/manette et lancement', async () => {
    const queries = [];
    const openedIds = [];
    const screens = [];

    const ctx = setupSearch({
      search: async (query, opts) => {
        queries.push([query, opts]);
        return {
          query,
          total: 3,
          groups: [
            {
              page: 'movies',
              name: 'Movies',
              total: 2,
              elements: [
                { id: 'el-blade', name: 'Blade Runner', kind: 'file', infos: { year: 1982 } },
                { id: 'el-dead', name: 'Blade Lost Tape', kind: 'file', infos: { year: 1994 }, unavailable: true },
              ],
            },
            {
              page: 'games',
              name: 'Games',
              total: 1,
              elements: [{ id: 'el-chrono', name: 'Blade Chrono', kind: 'game', infos: { year: 1995 } }],
            },
          ],
        };
      },
      open: async (id) => {
        openedIds.push(id);
        return true;
      },
      screensOpen: async (scr) => {
        screens.push(scr);
        return true;
      },
    });

    ctx.overlay.open();
    assert.equal(ctx.overlay.isOpen(), true);
    assert.equal(ctx.els.overlayEl.hidden, false);
    assert.equal(ctx.els.inputEl.focused, 1);
    assert.equal(ctx.els.countEl.textContent, 'TYPE TO SEARCH');

    // Saisie avec rebond 180 ms.
    ctx.els.inputEl.value = '  blade  ';
    ctx.els.inputEl.dispatch('input');
    assert.equal(ctx.timers.lastTimeoutMs(), 180);
    assert.equal(queries.length, 0);

    ctx.timers.flushTimeouts();
    await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(queries, [['blade', { limit: 40 }]]);
    assert.equal(ctx.els.countEl.textContent, '3 results');
    assert.equal(ctx.els.emptyEl.hidden, true);
    const items = ctx.els.resultsEl.querySelectorAll('.crt-search-item');
    assert.equal(items.length, 3);
    assert.equal(items[0].classList.contains('crt-search-item--selected'), true);
    assert.equal(items[0].getAttribute('aria-selected'), 'true');
    assert.equal(items[1].classList.contains('crt-search-item--unavailable'), true);

    // Navigation bas -> passe sur l'élément indisponible (index 1) : ouverture bloquée proprement.
    ctx.overlay.handleAction('down');
    assert.equal(items[0].getAttribute('aria-selected'), 'false');
    assert.equal(items[1].getAttribute('aria-selected'), 'true');
    ctx.overlay.handleAction('activate');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(openedIds.length, 0);
    assert.equal(ctx.statuses.at(-1), 'Not found');

    // Navigation bas -> index 2 (élément valide dans le 2e groupe) -> Enter ouvre l'élément.
    ctx.overlay.handleAction('down');
    assert.equal(items[2].getAttribute('aria-selected'), 'true');
    ctx.overlay.handleAction('activate');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(openedIds, ['el-chrono']);
    assert.deepEqual(ctx.afterOpen, ['el-chrono']);

    // Effacement de la requête vide les résultats sans lancer d'appel.
    ctx.els.inputEl.value = '   ';
    ctx.els.inputEl.dispatch('input');
    assert.equal(ctx.els.resultsEl.children.length, 0);
    assert.equal(ctx.els.countEl.textContent, 'TYPE TO SEARCH');

    // Bouton MIRE SEARCH ouvre l'écran cœur 'search'.
    ctx.els.nativeSearchBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(screens, ['search']);
    assert.equal(ctx.overlay.isOpen(), false);

    // Clic sur le fond ferme la modale.
    ctx.overlay.open();
    ctx.els.overlayEl.dispatch('click', { target: ctx.els.overlayEl });
    assert.equal(ctx.overlay.isOpen(), false);

    ctx.overlay.destroy();
  });

  it('ignore les réponses tardives (anti-course run) et gère états vides et erreurs', async () => {
    let resolveSlow;
    const ctx = setupSearch({
      search: (query) => {
        if (query === 'slow') {
          return new Promise((resolve) => {
            resolveSlow = () =>
              resolve({
                query: 'slow',
                total: 1,
                groups: [{ page: 'movies', name: 'Movies', total: 1, elements: [{ id: 'stale', name: 'Stale' }] }],
              });
          });
        }
        if (query === 'err') {
          return Promise.reject(new ThemeApiError('timeout'));
        }
        return Promise.resolve({ query, total: 0, groups: [] });
      },
    });

    ctx.overlay.open();
    ctx.els.inputEl.value = 'slow';
    ctx.els.inputEl.dispatch('input');
    ctx.timers.flushTimeouts();

    ctx.els.inputEl.value = 'none';
    ctx.els.inputEl.dispatch('input');
    ctx.timers.flushTimeouts();
    await new Promise((r) => setTimeout(r, 10));

    // Résout la vieille requête 'slow' après 'none' : doit être jetée !
    resolveSlow();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.overlay.getState().count, 0);
    assert.equal(ctx.els.emptyEl.hidden, false);
    assert.equal(ctx.els.emptyEl.textContent, 'No results for “none”.');

    // Erreur API -> remontée via onReportError.
    ctx.els.inputEl.value = 'err';
    ctx.els.inputEl.dispatch('input');
    ctx.timers.flushTimeouts();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.errors.length, 1);
    assert.equal(ctx.errors[0].code, 'timeout');

    // Mise à jour de langue recharge placeholder.
    ctx.overlay.refreshTexts();
    assert.equal(ctx.els.inputEl.placeholder, 'Search all channels…');

    // Fermeture via bouton annule un minuteur en attente.
    ctx.els.inputEl.value = 'pending';
    ctx.els.inputEl.dispatch('input');
    assert.equal(ctx.timers.timeoutCount(), 1);
    ctx.els.closeBtn.dispatch('click');
    assert.equal(ctx.overlay.isOpen(), false);
    assert.equal(ctx.timers.timeoutCount(), 0);

    ctx.overlay.destroy();
  });

  it('gère le clic direct sur un résultat, inactive silencieux et no-input sur open', async () => {
    const opened = [];
    const ctx = setupSearch({
      search: async (query) => ({
        query,
        total: 2,
        groups: [
          {
            page: 'movies',
            name: 'Movies',
            total: 2,
            elements: [
              { id: 'el-inactive', name: 'Inactive Film', kind: 'file' },
              { id: 'el-no-input', name: 'No Input Film', kind: 'file' },
            ],
          },
        ],
      }),
      open: async (id) => {
        opened.push(id);
        if (id === 'el-inactive') throw new ThemeApiError('inactive');
        if (id === 'el-no-input') throw new ThemeApiError('no-input');
        return true;
      },
    });

    ctx.overlay.open();
    ctx.els.inputEl.value = 'film';
    ctx.els.inputEl.dispatch('input');
    ctx.timers.flushTimeouts();
    await new Promise((r) => setTimeout(r, 10));

    const items = ctx.els.resultsEl.querySelectorAll('.crt-search-item');
    assert.equal(items.length, 2);

    // Clic direct sur résultat 0 -> inactive ignoré.
    ctx.els.resultsEl.dispatch('click', { target: items[0].children[0] });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(opened, ['el-inactive']);
    assert.equal(ctx.errors.length, 0);

    // Clic direct sur résultat 1 -> no-input remonté.
    ctx.els.resultsEl.dispatch('click', { target: items[1] });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(opened, ['el-inactive', 'el-no-input']);
    assert.equal(ctx.errors.length, 1);
    assert.equal(ctx.errors[0].code, 'no-input');

    ctx.overlay.destroy();
  });
});
