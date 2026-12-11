import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOGS } from '../dist/catalogs.mjs';
import { ThemeApiError } from '../dist/mire-theme-client.mjs';
import { createTranslator } from '../dist/texts.mjs';
import {
  clampVolume,
  computeProgressPercent,
  createPlaybackDock,
  formatTimecode,
  formatVolumePercent,
} from '../dist/playback.mjs';
import {
  clampSearchQuery,
  createSearchOverlay,
  flattenSearchGroups,
} from '../dist/search.mjs';
import {
  createTagsDrawer,
  filterItemsByTag,
  sortTagsByCount,
} from '../dist/tags.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(path.dirname(HERE), 'dist');

function makeFakeTimers() {
  let currentMs = 1000;
  let nextId = 1;
  const timeouts = new Map();
  const intervals = new Map();

  return {
    now: () => currentMs,
    setTimeoutFn(fn, delay = 0) {
      const id = nextId++;
      timeouts.set(id, { fn, runAt: currentMs + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeoutFn(id) {
      timeouts.delete(id);
    },
    setIntervalFn(fn, delay = 1000) {
      const id = nextId++;
      const period = Math.max(1, Number(delay) || 1000);
      intervals.set(id, { fn, period, nextAt: currentMs + period });
      return id;
    },
    clearIntervalFn(id) {
      intervals.delete(id);
    },
    timeoutCount: () => timeouts.size,
    intervalCount: () => intervals.size,
    async advanceBy(ms) {
      const target = currentMs + Math.max(0, ms);
      while (true) {
        let nextKind = null;
        let nextTaskId = null;
        let nextTime = Infinity;

        for (const [id, task] of timeouts.entries()) {
          if (task.runAt <= target && task.runAt < nextTime) {
            nextTime = task.runAt;
            nextKind = 'timeout';
            nextTaskId = id;
          }
        }
        for (const [id, task] of intervals.entries()) {
          if (task.nextAt <= target && task.nextAt < nextTime) {
            nextTime = task.nextAt;
            nextKind = 'interval';
            nextTaskId = id;
          }
        }

        if (!nextKind) break;
        currentMs = nextTime;

        if (nextKind === 'timeout') {
          const task = timeouts.get(nextTaskId);
          timeouts.delete(nextTaskId);
          task.fn();
        } else {
          const task = intervals.get(nextTaskId);
          if (task) {
            task.nextAt = currentMs + task.period;
            task.fn();
          }
        }
        await Promise.resolve();
        await Promise.resolve();
      }
      currentMs = target;
    },
  };
}

function makeMockDocument(rootId = 'root') {
  const doc = { activeElement: null };

  function createClassList(el) {
    const tokens = new Set();
    const syncAttr = () => {
      if (tokens.size > 0) el._attrs.set('class', [...tokens].join(' '));
      else el._attrs.delete('class');
    };
    return {
      add(...names) {
        for (const name of names) {
          for (const part of String(name).split(/\s+/).filter(Boolean)) tokens.add(part);
        }
        syncAttr();
      },
      remove(...names) {
        for (const name of names) {
          for (const part of String(name).split(/\s+/).filter(Boolean)) tokens.delete(part);
        }
        syncAttr();
      },
      toggle(name, force) {
        if (force === undefined) {
          if (tokens.has(name)) {
            tokens.delete(name);
            syncAttr();
            return false;
          }
          tokens.add(name);
          syncAttr();
          return true;
        }
        if (force) tokens.add(name);
        else tokens.delete(name);
        syncAttr();
        return Boolean(force);
      },
      contains(name) {
        return tokens.has(name);
      },
      setFromString(str) {
        tokens.clear();
        for (const part of String(str || '').split(/\s+/).filter(Boolean)) tokens.add(part);
        syncAttr();
      },
    };
  }

  function matchesSelector(el, selector) {
    if (selector.startsWith('#')) return el.id === selector.slice(1);
    if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
    const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(selector);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      if (val === null) return false;
      return attrMatch[2] === undefined ? true : val === attrMatch[2];
    }
    return false;
  }

  function walk(node, out = []) {
    for (const child of node.children) {
      out.push(child);
      walk(child, out);
    }
    return out;
  }

  function createElement(tagName) {
    const styles = new Map();
    const listeners = new Map();
    let hiddenVal = false;
    let rectVal = { left: 100, top: 80, width: 200, height: 24 };

    const el = {
      tagName: String(tagName).toUpperCase(),
      ownerDocument: doc,
      children: [],
      parentNode: null,
      _attrs: new Map(),
      textContent: '',
      value: '',
      disabled: false,
      type: '',
      src: '',
      alt: '',
      loading: '',
      decoding: '',
      width: 0,
      height: 0,
      clientWidth: 800,
      clientHeight: 500,
      scrolledIntoView: 0,
      get id() {
        return el._attrs.get('id') ?? '';
      },
      set id(v) {
        if (v) el._attrs.set('id', String(v));
        else el._attrs.delete('id');
      },
      get className() {
        return el._attrs.get('class') ?? '';
      },
      set className(v) {
        el.classList.setFromString(v);
      },
      get hidden() {
        return hiddenVal;
      },
      set hidden(v) {
        hiddenVal = Boolean(v);
      },
      style: {
        setProperty(k, v) {
          styles.set(k, String(v));
        },
        getPropertyValue(k) {
          return styles.get(k) ?? '';
        },
      },
      setAttribute(k, v) {
        const str = String(v);
        el._attrs.set(k, str);
        if (k === 'class') el.classList.setFromString(str);
      },
      getAttribute(k) {
        return el._attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        el._attrs.delete(k);
        if (k === 'class') el.classList.setFromString('');
      },
      append(...nodes) {
        for (const n of nodes) {
          if (!n) continue;
          n.parentNode = el;
          el.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        for (const old of el.children) old.parentNode = null;
        el.children = [];
        el.append(...nodes);
      },
      querySelectorAll(selector) {
        return walk(el).filter((node) => matchesSelector(node, selector));
      },
      querySelector(selector) {
        return walk(el).find((node) => matchesSelector(node, selector)) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      dispatchEvent(type, event = {}) {
        const ev = {
          type,
          target: el,
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          ...event,
        };
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn(ev);
        }
        return ev;
      },
      click(event = {}) {
        if (el.disabled) return null;
        return el.dispatchEvent('click', event);
      },
      focus() {
        doc.activeElement = el;
        el.dispatchEvent('focus');
      },
      scrollIntoView() {
        el.scrolledIntoView += 1;
      },
      setBoundingClientRect(nextRect) {
        rectVal = nextRect;
      },
      getBoundingClientRect() {
        return rectVal;
      },
    };
    el.classList = createClassList(el);
    return el;
  }

  const root = createElement('section');
  root.id = rootId;
  root.hidden = true;
  doc.createElement = createElement;
  doc.getElementById = (id) => (root.id === id ? root : root.querySelector(`#${id}`));
  doc.body = createElement('body');
  doc.documentElement = createElement('html');

  return { doc, root };
}

function makeRecorder() {
  const audioCalls = [];
  const rippleCalls = [];
  return {
    audioCalls,
    rippleCalls,
    audio: {
      playMove: (step) => audioCalls.push(['move', step]),
      playSelect: () => audioCalls.push(['select']),
      playBack: () => audioCalls.push(['back']),
      playOpen: () => audioCalls.push(['open']),
      playToggle: () => audioCalls.push(['toggle']),
    },
    inkCanvas: {
      triggerRipple: (x, y, color) => rippleCalls.push({ x, y, color }),
    },
  };
}

describe('helpers purs du ruban de lecture (playback.mjs)', () => {
  it('formatTimecode formate MM:SS et HH:MM:SS et rejette les valeurs invalides', () => {
    assert.equal(formatTimecode(0), '00:00');
    assert.equal(formatTimecode(9), '00:09');
    assert.equal(formatTimecode(134.9), '02:14');
    assert.equal(formatTimecode(3599), '59:59');
    assert.equal(formatTimecode(3600), '01:00:00');
    assert.equal(formatTimecode(5405), '01:30:05');

    for (const bad of [-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '', '60', false]) {
      assert.equal(formatTimecode(bad), '00:00', `Attendu 00:00 pour ${String(bad)}`);
    }
  });

  it('computeProgressPercent borne [0, 100] à 2 décimales et gère les durées invalides', () => {
    assert.equal(computeProgressPercent(45, 90), 50);
    assert.equal(computeProgressPercent(1, 3), 33.33);
    assert.equal(computeProgressPercent(150, 90), 100);
    assert.equal(computeProgressPercent(-10, 90), 0);
    assert.equal(computeProgressPercent(Number.NaN, 90), 0);
    assert.equal(computeProgressPercent(10, 0), 0);
    assert.equal(computeProgressPercent(10, -5), 0);
    assert.equal(computeProgressPercent(10, null), 0);
    assert.equal(computeProgressPercent(10, Number.NaN), 0);
  });

  it('clampVolume et formatVolumePercent bornent [0, 1] et 0..100 avec repli 1', () => {
    assert.equal(clampVolume(0.724), 0.72);
    assert.equal(clampVolume(0.726), 0.73);
    assert.equal(clampVolume(1.8), 1);
    assert.equal(clampVolume(-0.4), 0);
    assert.equal(Object.is(clampVolume(-0), -0), false);
    assert.equal(clampVolume(Number.NaN), 1);
    assert.equal(clampVolume(null), 1);
    assert.equal(clampVolume('0.5'), 1);

    assert.equal(formatVolumePercent(0.72), 72);
    assert.equal(formatVolumePercent(0.555), 56);
    assert.equal(formatVolumePercent(0), 0);
    assert.equal(formatVolumePercent(1.5), 100);
    assert.equal(formatVolumePercent(Number.NaN), 100);
  });
});

describe('contrôleur createPlaybackDock (playback.mjs)', () => {
  it('gère l’état veille, vidéo/musique, toutes les commandes, seek barre, ticker 1 Hz et erreurs', async () => {
    // Tolérant sans racine DOM
    const emptyDock = createPlaybackDock({ root: null });
    emptyDock.setState({ kind: 'music', playing: true, position: 10, duration: 100 });
    assert.equal(await emptyDock.toggle(), false);
    emptyDock.destroy();

    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument('playback-dock');
    root.hidden = false;
    const rec = makeRecorder();
    const commands = [];
    const errors = [];
    let nextResult = true;
    let nextError = null;

    const dock = createPlaybackDock({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      onControl: async (cmd, val) => {
        commands.push(val === undefined ? [cmd] : [cmd, val]);
        if (nextError) throw nextError;
        return nextResult;
      },
      onReportError: (err) => errors.push(err),
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    });

    // 1. État veille (kind === null) : boutons désactivés, aucun ticker
    assert.equal(root.getAttribute('data-kind'), 'idle');
    assert.equal(root.getAttribute('data-playing'), 'false');
    assert.equal(timers.intervalCount(), 0);
    assert.equal(root.querySelectorAll('.sumi-pb-eq-bar').length, 5);
    assert.equal(root.querySelector('#playback-title').textContent, 'Aucune lecture en cours');
    assert.equal(root.querySelector('#playback-timecode').textContent, '00:00');
    assert.equal(root.querySelector('#pb-toggle').disabled, true);
    assert.equal(root.querySelector('#pb-prev').disabled, true);
    assert.equal(root.querySelector('#pb-stop').disabled, true);
    assert.equal(root.querySelector('#pb-vol-up').disabled, true);
    assert.equal(await dock.toggle(), false);
    assert.deepEqual(commands, []);

    // 2. Lecture musique active : boutons activés, timecode & --sumi-pb-progress à jour, ticker 1 Hz actif
    dock.setState({
      kind: 'music',
      playing: true,
      position: 134,
      duration: 272,
      volume: 0.72,
      title: 'Merry Christmas Mr. Lawrence',
    });
    assert.equal(root.getAttribute('data-kind'), 'music');
    assert.equal(root.getAttribute('data-playing'), 'true');
    assert.equal(root.querySelector('#playback-kind').textContent, 'Musique');
    assert.equal(root.querySelector('#playback-title').textContent, 'Merry Christmas Mr. Lawrence');
    assert.equal(root.querySelector('#playback-timecode').textContent, '02:14 / 04:32');
    assert.equal(root.querySelector('#playback-volume-text').textContent, '72%');
    assert.equal(root.querySelector('#playback-progress-fill').style.getPropertyValue('--sumi-pb-progress'), '49.26%');
    assert.equal(root.querySelector('#pb-toggle').disabled, false);
    assert.equal(timers.intervalCount(), 1);

    // Le ticker 1 Hz avance de 2 secondes en 2000 ms
    await timers.advanceBy(2000);
    assert.equal(dock.getState().position, 136);
    assert.equal(root.querySelector('#playback-timecode').textContent, '02:16 / 04:32');

    // Masquage (view.changed visible: false) coupe immédiatement le ticker !
    dock.setVisible(false);
    assert.equal(timers.intervalCount(), 0);
    await timers.advanceBy(4000);
    assert.equal(dock.getState().position, 136);

    // Réaffichage relance le ticker tant que playing && kind !== null
    dock.setVisible(true);
    assert.equal(timers.intervalCount(), 1);
    await timers.advanceBy(1000);
    assert.equal(dock.getState().position, 137);

    // Pause coupe immédiatement le ticker
    dock.setState({ kind: 'video', playing: false, position: 60, duration: 5400, volume: 0.5, title: 'Paprika' });
    assert.equal(root.getAttribute('data-kind'), 'video');
    assert.equal(root.querySelector('#playback-kind').textContent, 'Vidéo');
    assert.equal(root.querySelector('#playback-timecode').textContent, '01:00 / 01:30:00');
    assert.equal(timers.intervalCount(), 0);

    // Toutes les commandes de transport + volume
    root.querySelector('#pb-prev').click();
    root.querySelector('#pb-seek-back').click();
    root.querySelector('#pb-toggle').click();
    root.querySelector('#pb-seek-fwd').click();
    root.querySelector('#pb-next').click();
    root.querySelector('#pb-stop').click();
    root.querySelector('#pb-vol-down').click();
    root.querySelector('#pb-vol-up').click();
    await dock.toggle(); // simulateur touche MediaPlayPause
    await Promise.resolve();

    assert.deepEqual(commands, [
      ['previous'],
      ['seek', -10],
      ['toggle'],
      ['seek', 10],
      ['next'],
      ['stop'],
      ['volume', 0.4],
      ['volume', 0.6],
      ['toggle'],
    ]);

    // Clic sur la barre de progression : seek proportionnel
    commands.length = 0;
    const bar = root.querySelector('#playback-progress-bar');
    bar.setBoundingClientRect({ left: 100, top: 0, width: 200, height: 8 });
    bar.click({ clientX: 200 }); // 50% de 5400s = 2700s -> delta = 2700 - 60 = +2640s
    await Promise.resolve();
    assert.deepEqual(commands, [['seek', 2640]]);

    // Flux sans durée connue (duration: null) : affiche uniquement la position et ignore clic seek
    commands.length = 0;
    dock.setState({ kind: 'video', playing: true, position: 95, duration: null, volume: 0.8, title: 'ARTE' });
    assert.equal(root.querySelector('#playback-timecode').textContent, '01:35');
    assert.equal(root.querySelector('#playback-progress-fill').style.getPropertyValue('--sumi-pb-progress'), '0%');
    bar.click({ clientX: 200 });
    await Promise.resolve();
    assert.deepEqual(commands, []);

    // Traduction dynamique en anglais
    dock.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#playback-kind').textContent, 'Video');
    assert.equal(root.querySelector('#pb-stop').getAttribute('aria-label'), 'Stop');

    // Erreur 'inactive' silencieuse ; 'failed' signalée via onReportError
    nextError = new ThemeApiError('inactive');
    assert.equal(await dock.control('toggle'), false);
    assert.equal(errors.length, 0);

    nextError = new ThemeApiError('failed');
    assert.equal(await dock.control('toggle'), false);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'failed');

    dock.destroy();
    assert.equal(timers.intervalCount(), 0);
  });

  it('bouton #playback-dock rendu dans le DOM synchronise disabled/aria-disabled et déclenche onControl pour chaque commande', async () => {
    const { doc, root } = makeMockDocument('playback-dock');
    const calls = [];

    const dock = createPlaybackDock({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      onControl: async (command, value) => {
        calls.push(value === undefined ? [command] : [command, value]);
        return true;
      },
    });

    const ids = ['#pb-prev', '#pb-seek-back', '#pb-toggle', '#pb-seek-fwd', '#pb-next', '#pb-stop', '#pb-vol-down', '#pb-vol-up'];
    // État inactif : attribut disabled présent et aucun RPC envoyé
    for (const id of ids) {
      const btn = root.querySelector(id);
      assert.equal(btn.disabled, true);
      assert.equal(btn.getAttribute('disabled'), '');
      assert.equal(btn.getAttribute('aria-disabled'), 'true');
      btn.click();
    }
    await Promise.resolve();
    assert.deepEqual(calls, []);

    // État actif : attribut disabled retiré, clics DOM déclenchent playback.control avec arguments exacts
    dock.setState({ kind: 'music', playing: false, position: 12, duration: 180, volume: 0.7, title: 'Yumeji' });
    for (const id of ids) {
      const btn = root.querySelector(id);
      assert.equal(btn.disabled, false);
      assert.equal(btn.getAttribute('disabled'), null);
      assert.equal(btn.getAttribute('aria-disabled'), 'false');
      assert.ok(btn.querySelector('.sumi-pb-btn-glyph'));
      btn.click();
    }
    await Promise.resolve();

    assert.deepEqual(calls, [
      ['previous'],
      ['seek', -10],
      ['toggle'],
      ['seek', 10],
      ['next'],
      ['stop'],
      ['volume', 0.6],
      ['volume', 0.8],
    ]);

    // Retour à l'état arrêté puis réactivation
    dock.setState(null);
    assert.equal(root.querySelector('#pb-toggle').getAttribute('disabled'), '');
    dock.setState({ kind: 'video', playing: true, position: 0, duration: 90, volume: 0.5, title: 'Paprika' });
    assert.equal(root.querySelector('#pb-toggle').getAttribute('disabled'), null);
    assert.equal(root.querySelector('#pb-toggle').getAttribute('aria-disabled'), 'false');

    dock.destroy();
  });
});

describe('helpers purs et contrôleur de recherche (search.mjs)', () => {
  it('clampSearchQuery tronque à 200 caractères et protège les paires UTF-16', () => {
    assert.equal(clampSearchQuery('   Paprika   '), 'Paprika');
    assert.equal(clampSearchQuery('   '), '');
    assert.equal(clampSearchQuery(null), '');
    assert.equal(clampSearchQuery(42), '');

    const long = 'a'.repeat(250);
    assert.equal(clampSearchQuery(long).length, 200);

    const withSurrogateAtBound = `${'x'.repeat(199)}🎬tail`;
    const clamped = clampSearchQuery(withSurrogateAtBound, 200);
    assert.ok(clamped.length <= 200);
    assert.equal(clamped, 'x'.repeat(199));
  });

  it('flattenSearchGroups aplatit les groupes, filtre les URLs d’image et extrait les métadonnées', () => {
    const res = flattenSearchGroups({
      query: 'lain',
      total: 3,
      groups: [
        {
          page: 'movies',
          name: 'Films',
          total: 2,
          elements: [
            {
              id: 'm1',
              name: 'Paprika',
              kind: 'file',
              infos: { year: 2006 },
              images: { poster: '/theme/_core/image/paprika.svg' },
            },
            {
              id: 'm2',
              name: 'Unsafe Poster',
              kind: 'stream',
              infos: { year: '1999' },
              images: { poster: 'data:image/png;base64,AAA', background: 'mire-theme://sumi/_core/image/bg.webp' },
            },
          ],
        },
        {
          page: 'series',
          name: 'Séries',
          total: 1,
          elements: [
            {
              id: 's1',
              name: 'Serial Experiments Lain',
              kind: 'unknown',
              infos: {},
              images: { poster: 'javascript:alert(1)' },
            },
          ],
        },
      ],
    });

    assert.equal(res.total, 3);
    assert.equal(res.groups.length, 2);
    assert.equal(res.items.length, 3);
    assert.deepEqual(
      {
        id: res.items[0].id,
        groupName: res.items[0].groupName,
        page: res.items[0].page,
        image: res.items[0].image,
        kindLabelKey: res.items[0].kindLabelKey,
        year: res.items[0].year,
        monogram: res.items[0].monogram,
      },
      {
        id: 'm1',
        groupName: 'Films',
        page: 'movies',
        image: '/theme/_core/image/paprika.svg',
        kindLabelKey: 'kind.file',
        year: '2006',
        monogram: 'PA',
      },
    );
    assert.equal(res.items[1].image, 'mire-theme://sumi/_core/image/bg.webp');
    assert.equal(res.items[1].kindLabelKey, 'kind.stream');
    assert.equal(res.items[2].image, null);
    assert.equal(res.items[2].kindLabelKey, null);
    assert.equal(res.items[2].monogram, 'SE');

    assert.deepEqual(flattenSearchGroups(null), { total: 0, groups: [], items: [] });
  });

  it('createSearchOverlay gère debounce 180 ms, garde de course run, clavier, manette, souris et erreurs', async () => {
    const emptyOverlay = createSearchOverlay({ root: null });
    assert.equal(emptyOverlay.isOpen(), false);
    emptyOverlay.destroy();

    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument('search-overlay');
    const rec = makeRecorder();
    const searchCalls = [];
    const resolvers = new Map();
    const opened = [];
    const edited = [];
    const errors = [];
    let coreSearchCount = 0;
    let closeCallbacks = 0;

    const overlay = createSearchOverlay({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      onSearch: (query, opts) => {
        searchCalls.push([query, opts]);
        const idx = searchCalls.length;
        return new Promise((resolve, reject) => {
          resolvers.set(idx, { resolve, reject });
        });
      },
      onOpenElement: (el) => opened.push(el.id),
      onEditElement: (el) => edited.push(el.id),
      onOpenCoreSearch: () => {
        coreSearchCount += 1;
      },
      onClose: () => {
        closeCallbacks += 1;
      },
      onReportError: (err) => errors.push(err),
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    assert.equal(overlay.isOpen(), false);
    overlay.toggle();
    assert.equal(overlay.isOpen(), true);
    assert.equal(root.hidden, false);

    const input = root.querySelector('#search-input');
    assert.equal(doc.activeElement, input);

    // Saisie rapide < 180 ms : ne déclenche qu'une seule requête finale
    input.value = 'la';
    input.dispatchEvent('input');
    await timers.advanceBy(100);
    assert.equal(searchCalls.length, 0);

    input.value = 'lain';
    input.dispatchEvent('input');
    await timers.advanceBy(179);
    assert.equal(searchCalls.length, 0);
    await timers.advanceBy(1);
    assert.deepEqual(searchCalls, [['lain', { limit: 40 }]]);

    // Nouvelle saisie avant résolution -> garde de course monotone (run) ignore la réponse #1 périmée !
    input.value = 'paprika';
    input.dispatchEvent('input');
    await timers.advanceBy(180);
    assert.deepEqual(searchCalls, [
      ['lain', { limit: 40 }],
      ['paprika', { limit: 40 }],
    ]);

    // Résout d'abord #2 (courante)
    resolvers.get(2).resolve({
      query: 'paprika',
      total: 2,
      groups: [
        {
          page: 'movies',
          name: 'Films',
          total: 2,
          elements: [
            { id: 'mov-paprika', name: 'Paprika', kind: 'file', infos: { year: 2006 }, images: { poster: '/p.svg' } },
            { id: 'mov-dream', name: 'Dream Machine', kind: 'file', infos: { year: 2010 } },
          ],
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();

    let cards = root.querySelectorAll('.sumi-search-card');
    assert.equal(cards.length, 2);
    assert.equal(cards[0].querySelector('.sumi-search-card-title').textContent, 'Paprika');
    assert.equal(root.querySelector('#search-count').textContent, '2 résultats');
    assert.equal(root.querySelector('#search-hint').hidden, true);

    // Résout ensuite #1 (tardive/périmée) -> NE DOIT PAS écraser Paprika !
    resolvers.get(1).resolve({
      query: 'lain',
      total: 1,
      groups: [{ page: 'series', name: 'Séries', total: 1, elements: [{ id: 'stale', name: 'Stale Lain', kind: 'file' }] }],
    });
    await Promise.resolve();
    await Promise.resolve();

    cards = root.querySelectorAll('.sumi-search-card');
    assert.equal(cards.length, 2);
    assert.equal(cards[0].querySelector('.sumi-search-card-title').textContent, 'Paprika');

    // Navigation clavier tout en ayant le focus dans <input> : ArrowDown, Enter
    assert.equal(overlay.handleKey({ key: 'ArrowDown', target: input, preventDefault() {} }), true);
    assert.equal(overlay.getState().selectedIndex, 1);
    assert.equal(overlay.handleKey({ key: 'Enter', target: input, preventDefault() {} }), true);
    assert.deepEqual(opened, ['mov-dream']);

    // Navigation manette : up -> 0, a -> ouvre, x -> édite, repeat ignoré
    assert.equal(overlay.handlePad('up', false), true);
    assert.equal(overlay.getState().selectedIndex, 0);
    assert.equal(overlay.handlePad('a', true), false);
    assert.equal(overlay.handlePad('a', false), true);
    assert.deepEqual(opened, ['mov-dream', 'mov-paprika']);
    assert.equal(overlay.handlePad('x', false), true);
    assert.deepEqual(edited, ['mov-paprika']);

    // Clic direct sur carte ouvre, bouton recherche cœur appelle onOpenCoreSearch
    cards[1].click();
    assert.deepEqual(opened, ['mov-dream', 'mov-paprika', 'mov-dream']);
    root.querySelector('#search-core-btn').click();
    assert.equal(coreSearchCount, 1);

    // Résultats vides + erreurs inactive/failed + masquage/réaffichage #search-hint
    input.value = 'vide';
    input.dispatchEvent('input');
    await timers.advanceBy(180);
    resolvers.get(3).resolve({ query: 'vide', total: 0, groups: [] });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(root.querySelector('#search-status').hidden, false);
    assert.equal(root.querySelector('#search-status').textContent, 'Aucun élément correspondant.');
    assert.equal(root.querySelector('#search-hint').hidden, true);

    input.value = 'err-inactive';
    input.dispatchEvent('input');
    await timers.advanceBy(180);
    resolvers.get(4).reject(new ThemeApiError('inactive'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(errors.length, 0);

    input.value = 'err-failed';
    input.dispatchEvent('input');
    await timers.advanceBy(180);
    resolvers.get(5).reject(new ThemeApiError('failed'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(errors.length, 1);

    // Résultat unique -> singulier '1 résultat' / '1 result' et champ vidé réaffiche #search-hint
    input.value = 'solo';
    input.dispatchEvent('input');
    await timers.advanceBy(180);
    resolvers.get(6).resolve({
      query: 'solo',
      total: 1,
      groups: [{ page: 'movies', name: 'Films', total: 1, elements: [{ id: 'mov-solo', name: 'Solo', kind: 'file' }] }],
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(root.querySelector('#search-count').textContent, '1 résultat');
    assert.equal(root.querySelector('#search-hint').hidden, true);

    overlay.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#search-count').textContent, '1 result');
    overlay.setTranslator(createTranslator('fr', CATALOGS));

    input.value = '';
    input.dispatchEvent('input');
    assert.equal(root.querySelector('#search-hint').hidden, false);

    // Fermeture Escape, backdrop, b, y + setVisible(false)
    assert.equal(overlay.handleKey({ key: 'Escape', target: input, preventDefault() {} }), true);
    assert.equal(overlay.isOpen(), false);
    assert.equal(closeCallbacks, 1);

    overlay.open();
    assert.equal(overlay.handlePad('b', false), true);
    assert.equal(overlay.isOpen(), false);

    overlay.open();
    assert.equal(overlay.handlePad('y', false), true);
    assert.equal(overlay.isOpen(), false);

    overlay.open();
    root.dispatchEvent('click', { target: root });
    assert.equal(overlay.isOpen(), false);

    overlay.open();
    overlay.setVisible(false);
    assert.equal(overlay.handleKey({ key: 'Escape', target: input, preventDefault() {} }), false);
    assert.equal(overlay.isOpen(), true);

    overlay.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#search-title').textContent, 'Search');

    overlay.destroy();
    assert.equal(timers.timeoutCount(), 0);
  });
});

describe('helpers purs et contrôleur du tiroir de tags (tags.mjs)', () => {
  it('sortTagsByCount filtre les entrées invalides et trie par count décroissant puis nom', () => {
    const sorted = sortTagsByCount([
      null,
      {},
      { id: '' },
      { name: 'Sans ID', count: 10 },
      { id: 'live', name: 'En direct', count: 2 },
      { id: 'ambient', name: 'Ambiant', count: 2 },
      { id: 'hd', name: 'Haute définition', count: 6 },
      { id: 'indie', name: 'Indépendant', count: -3 },
      { id: 'cyber', name: '', count: 3 },
    ]);

    assert.deepEqual(sorted, [
      { id: 'hd', name: 'Haute définition', count: 6 },
      { id: 'cyber', name: 'cyber', count: 3 },
      { id: 'ambient', name: 'Ambiant', count: 2 },
      { id: 'live', name: 'En direct', count: 2 },
      { id: 'indie', name: 'Indépendant', count: 0 },
    ]);
    assert.deepEqual(sortTagsByCount(null), []);
  });

  it('filterItemsByTag déduplique, filtre par tag.id/name insensible casse/accents et gère le repli', () => {
    const searchRes = {
      query: 'Animation',
      total: 4,
      groups: [
        {
          page: 'movies',
          name: 'Films',
          total: 2,
          elements: [
            { id: 'mov-paprika', name: 'Paprika', kind: 'file', tags: ['ANIME', 'cyber'] },
            { id: 'mov-unrelated', name: 'Animation Studio Doc', kind: 'file', tags: ['documentaire'] },
          ],
        },
        {
          page: 'lists',
          name: 'Listes',
          total: 2,
          elements: [
            { id: 'mov-paprika', name: 'Paprika', kind: 'file', tags: ['ANIME', 'cyber'] },
            { id: 'ser-lain', name: 'Lain', kind: 'file', tags: ['animation', 'cyber'] },
          ],
        },
      ],
    };

    const filtered = filterItemsByTag(searchRes, { id: 'anime', name: 'Animation' });
    assert.deepEqual(filtered.map((item) => item.id), ['mov-paprika', 'ser-lain']);

    // Repli sûr si l'hôte retourne des éléments correspondant au tag sans répéter le mot dans element.tags
    const hostMatchedWithoutTagRepeat = {
      query: 'Haute définition',
      total: 2,
      groups: [
        {
          page: 'movies',
          name: 'Films',
          total: 2,
          elements: [
            { id: 'e1', name: 'A', kind: 'file', tags: [] },
            { id: 'e2', name: 'B', kind: 'file', tags: ['autre'] },
          ],
        },
      ],
    };
    const fallback = filterItemsByTag(hostMatchedWithoutTagRepeat, { id: 'hd', name: 'Haute définition' });
    assert.deepEqual(fallback.map((item) => item.id), ['e1', 'e2']);

    assert.deepEqual(filterItemsByTag({ query: 'x', total: 0, groups: [] }, { id: 'hd', name: 'HD' }), []);
  });

  it('createTagsDrawer gère pierres à encre, garde de course run, 2 zones (clavier/manette/souris) et état vide', async () => {
    const emptyDrawer = createTagsDrawer({ root: null });
    assert.equal(emptyDrawer.isOpen(), false);
    emptyDrawer.destroy();

    const { doc, root } = makeMockDocument('tags-drawer');
    const rec = makeRecorder();
    const queried = [];
    const resolvers = new Map();
    const opened = [];
    const edited = [];
    const errors = [];
    let closeCount = 0;

    const drawer = createTagsDrawer({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      onSearchTag: (tag) => {
        queried.push(tag.id);
        const callId = queried.length;
        return new Promise((resolve, reject) => {
          resolvers.set(callId, { resolve, reject });
        });
      },
      onOpenElement: (el) => opened.push(el.id),
      onEditElement: (el) => edited.push(el.id),
      onClose: () => {
        closeCount += 1;
      },
      onReportError: (err) => errors.push(err),
      columns: 2,
    });

    // Sans tags -> message tags.empty
    drawer.setTags([]);
    drawer.open();
    assert.equal(drawer.isOpen(), true);
    assert.equal(root.querySelector('#tags-empty').hidden, false);
    assert.equal(root.querySelector('#tags-empty').textContent, 'Aucun tag disponible.');
    drawer.close();
    assert.equal(closeCount, 1);

    // Avec tags -> triés par count décroissant : hd (6), anime (4), cyber (3)
    drawer.setTags([
      { id: 'cyber', name: 'Cyberpunk', count: 3 },
      { id: 'hd', name: 'Haute définition', count: 6 },
      { id: 'anime', name: 'Animation', count: 4 },
    ]);

    const stones = root.querySelectorAll('.sumi-tag-stone');
    assert.deepEqual(stones.map((s) => s.getAttribute('data-tag-id')), ['hd', 'anime', 'cyber']);

    // Ouverture déclenche requête sur le premier tag ('hd')
    drawer.open();
    assert.deepEqual(queried, ['hd']);

    // Navigation rapide vers 'anime' (ArrowRight) avant résolution de 'hd' -> garde de course run
    assert.equal(drawer.handleKey({ key: 'ArrowRight', preventDefault() {} }), true);
    assert.deepEqual(queried, ['hd', 'anime']);

    // Résout 'anime' (#2) puis la réponse périmée 'hd' (#1)
    resolvers.get(2).resolve({
      query: 'Animation',
      total: 2,
      groups: [
        {
          page: 'movies',
          name: 'Films',
          total: 2,
          elements: [
            { id: 'mov-paprika', name: 'Paprika', kind: 'file', tags: ['anime'], images: { poster: '/p.svg' } },
            { id: 'mov-kiki', name: 'Kiki', kind: 'file', tags: ['anime'] },
          ],
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();

    resolvers.get(1).resolve({
      query: 'Haute définition',
      total: 1,
      groups: [{ page: 'movies', name: 'Films', total: 1, elements: [{ id: 'stale-hd', name: 'Stale HD', kind: 'file', tags: ['hd'] }] }],
    });
    await Promise.resolve();
    await Promise.resolve();

    let cards = root.querySelectorAll('.sumi-tags-card');
    assert.deepEqual(cards.map((c) => c.getAttribute('data-element-id')), ['mov-paprika', 'mov-kiki']);
    assert.equal(root.querySelector('#tags-count').textContent, '2 éléments étiquetés');

    // Zone 'tags' -> 'results' avec ArrowDown, puis droite/édition/ouverture
    assert.equal(drawer.getState().focusZone, 'tags');
    assert.equal(drawer.handleKey({ key: 'ArrowDown', preventDefault() {} }), true);
    assert.equal(drawer.getState().focusZone, 'results');
    assert.equal(drawer.handleKey({ key: 'ArrowRight', preventDefault() {} }), true);
    assert.equal(drawer.getState().resultIndex, 1);
    assert.equal(drawer.handleKey({ key: 'e', preventDefault() {} }), true);
    assert.deepEqual(edited, ['mov-kiki']);
    assert.equal(drawer.handleKey({ key: 'Enter', preventDefault() {} }), true);
    assert.deepEqual(opened, ['mov-kiki']);

    // ArrowUp depuis la première ligne ou Tab/Backspace ramène aux tags
    assert.equal(drawer.handleKey({ key: 'ArrowUp', preventDefault() {} }), true);
    assert.equal(drawer.getState().focusZone, 'tags');

    // Manette : right -> 'cyber', résout, a -> entre dans 'results', a -> ouvre, b -> revient aux tags, b -> ferme
    assert.equal(drawer.handlePad('right', false), true);
    assert.deepEqual(queried, ['hd', 'anime', 'cyber']);
    resolvers.get(3).resolve({
      query: 'Cyberpunk',
      total: 1,
      groups: [{ page: 'series', name: 'Séries', total: 1, elements: [{ id: 'ser-lain', name: 'Lain', kind: 'file', tags: ['cyber'] }] }],
    });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(drawer.handlePad('a', false), true);
    assert.equal(drawer.getState().focusZone, 'results');
    assert.equal(drawer.handlePad('a', false), true);
    assert.deepEqual(opened, ['mov-kiki', 'ser-lain']);

    assert.equal(drawer.handlePad('b', false), true);
    assert.equal(drawer.getState().focusZone, 'tags');

    // Clic souris sur pierre 'hd' relance la requête et clic carte ouvre
    root.querySelectorAll('.sumi-tag-stone')[0].click();
    assert.deepEqual(queried, ['hd', 'anime', 'cyber', 'hd']);
    resolvers.get(4).resolve({
      query: 'Haute définition',
      total: 1,
      groups: [{ page: 'games', name: 'Jeux', total: 1, elements: [{ id: 'gam-okami', name: 'Ōkami', kind: 'game', tags: ['hd'] }] }],
    });
    await Promise.resolve();
    await Promise.resolve();
    cards = root.querySelectorAll('.sumi-tags-card');
    assert.equal(root.querySelector('#tags-count').textContent, '1 élément étiqueté');
    drawer.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#tags-count').textContent, '1 tagged item');
    drawer.setTranslator(createTranslator('fr', CATALOGS));
    cards[0].click();
    assert.deepEqual(opened, ['mov-kiki', 'ser-lain', 'gam-okami']);
    assert.equal(drawer.getState().focusZone, 'results');

    // Pad 'b' depuis 'results' revient aux tags, puis 'b' depuis 'tags' ferme le tiroir
    assert.equal(drawer.handlePad('b', false), true);
    assert.equal(drawer.getState().focusZone, 'tags');
    assert.equal(drawer.isOpen(), true);
    assert.equal(drawer.handlePad('b', false), true);
    assert.equal(drawer.isOpen(), false);

    // Fermeture par Escape depuis 'results'
    drawer.open();
    drawer.handleKey({ key: 'Tab', preventDefault() {} });
    assert.equal(drawer.getState().focusZone, 'results');
    assert.equal(drawer.handleKey({ key: 'Escape', preventDefault() {} }), true);
    assert.equal(drawer.isOpen(), false);

    // Erreurs failed/inactive lors du changement de tag + fermeture par clic backdrop
    drawer.open();
    drawer.handleKey({ key: 'ArrowRight', preventDefault() {} }); // anime (#5)
    resolvers.get(5).reject(new ThemeApiError('failed'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(errors.length, 1);

    drawer.handleKey({ key: 'ArrowRight', preventDefault() {} }); // cyber (#6)
    resolvers.get(6).reject(new ThemeApiError('inactive'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(errors.length, 1);

    root.dispatchEvent('click', { target: root });
    assert.equal(drawer.isOpen(), false);

    drawer.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#tags-title').textContent, 'Tags');
    assert.equal(root.querySelector('#tags-count').textContent, '0 tagged items');

    drawer.destroy();
  });
});

describe('intégration CSS & orchestration SUMI-06 (dist/)', () => {
  it('style.css et app.mjs intègrent toutes les primitives de lecture, recherche, tags et routage prioritaire', () => {
    const css = readFileSync(path.join(DIST_DIR, 'style.css'), 'utf8');
    const app = readFileSync(path.join(DIST_DIR, 'app.mjs'), 'utf8');

    for (const token of [
      '.sumi-search-modal',
      '.sumi-tags-drawer',
      '.sumi-tag-stone',
      '.sumi-tag-hanko',
      '.sumi-playback-dock',
      '.sumi-pb-eq-bar',
      '--sumi-pb-progress',
      '.sumi-pb-progress-track',
      'sumi-pb-wave',
      '--sumi-font-kanji',
      '.sumi-pb-btn-glyph',
      'pointer-events: none',
      'repeat(2, minmax(0, 1fr))',
      '.sumi-btn-primary .sumi-hanko-dot',
      'z-index: 25',
      'z-index: 15',
    ]) {
      assert.ok(css.includes(token), `style.css doit définir ${token}`);
    }

    for (const needle of [
      'createPlaybackDock',
      'createSearchOverlay',
      'createTagsDrawer',
      'MediaPlayPause',
      'tags.list',
      'playback.state',
      'playback.control',
      'refreshLibrary',
      'scheduleLibraryRefresh',
      'needsLanguageRefresh',
      'needsSpotlightInvalidation',
      "input.button === 'y'",
    ]) {
      assert.ok(app.includes(needle), `app.mjs doit intégrer ${needle}`);
    }
  });
});
