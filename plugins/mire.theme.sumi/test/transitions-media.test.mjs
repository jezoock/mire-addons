import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORY_ASSETS } from '../dist/assets.mjs';
import { CATALOGS } from '../dist/catalogs.mjs';
import { ThemeApiError } from '../dist/mire-theme-client.mjs';
import { createTranslator } from '../dist/texts.mjs';
import {
  clamp01,
  computeBrushSlashFrame,
  computeShojiSlideFrame,
  createTransitionEngine,
  easeInOutQuint,
  easeOutBack,
  easeOutExpo,
} from '../dist/transition.mjs';
import {
  createMediaView,
  extractElementMetadata,
  formatDuration,
  moveIndexInLayout,
  needsMoreItems,
} from '../dist/media-view.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(path.dirname(HERE), 'dist');

function makeMockCanvas({ clientWidth = 1280, clientHeight = 720 } = {}) {
  const drawOps = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    save: () => drawOps.push({ op: 'save' }),
    restore: () => drawOps.push({ op: 'restore' }),
    setTransform: (a, b, c, d, e, f) => drawOps.push({ op: 'setTransform', a, b, c, d, e, f }),
    clearRect: (x, y, w, h) => drawOps.push({ op: 'clearRect', x, y, w, h }),
    fillRect(x, y, w, h) {
      drawOps.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle, alpha: this.globalAlpha });
    },
    translate: (x, y) => drawOps.push({ op: 'translate', x, y }),
    rotate: (a) => drawOps.push({ op: 'rotate', a }),
    beginPath: () => drawOps.push({ op: 'beginPath' }),
    closePath: () => drawOps.push({ op: 'closePath' }),
    moveTo: (x, y) => drawOps.push({ op: 'moveTo', x, y }),
    lineTo: (x, y) => drawOps.push({ op: 'lineTo', x, y }),
    quadraticCurveTo: (cx, cy, x, y) => drawOps.push({ op: 'quadraticCurveTo', cx, cy, x, y }),
    bezierCurveTo: (c1x, c1y, c2x, c2y, x, y) => drawOps.push({ op: 'bezierCurveTo', c1x, c1y, c2x, c2y, x, y }),
    arc: (x, y, r, s, e) => drawOps.push({ op: 'arc', x, y, r, s, e }),
    fill() {
      drawOps.push({ op: 'fill', fillStyle: this.fillStyle, alpha: this.globalAlpha });
    },
    stroke() {
      drawOps.push({ op: 'stroke', strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, alpha: this.globalAlpha });
    },
    createRadialGradient: () => ({
      stops: [],
      addColorStop(offset, color) {
        this.stops.push([offset, color]);
      },
    }),
    createLinearGradient: () => ({
      stops: [],
      addColorStop(offset, color) {
        this.stops.push([offset, color]);
      },
    }),
  };

  return {
    clientWidth,
    clientHeight,
    width: clientWidth,
    height: clientHeight,
    getBoundingClientRect: () => ({ width: clientWidth, height: clientHeight, left: 0, top: 0 }),
    getContext: (kind) => (kind === '2d' ? ctx : null),
    ctx,
    drawOps,
  };
}

function makeFakeEnv({ dpr = 1, reducedMatches = false } = {}) {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  const winListeners = new Map();
  const mediaListeners = new Set();

  const mediaQuery = {
    matches: reducedMatches,
    addEventListener(type, fn) {
      if (type === 'change') mediaListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') mediaListeners.delete(fn);
    },
    dispatchChange(nextMatches) {
      this.matches = Boolean(nextMatches);
      for (const fn of mediaListeners) fn({ matches: this.matches });
    },
  };

  const win = {
    devicePixelRatio: dpr,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame(cb) {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    matchMedia: () => mediaQuery,
  };

  return {
    win,
    mediaQuery,
    now: () => time,
    setTime(v) {
      time = v;
    },
    pendingCount: () => pending.size,
    listenerCount: (type) => winListeners.get(type)?.size ?? 0,
    mediaListenerCount: () => mediaListeners.size,
    stepTo(nextMs) {
      time = nextMs;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, cb] of entries) cb(time);
    },
  };
}

function makeMockDocument() {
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
    let rectVal = { left: 40, top: 60, width: 180, height: 240 };

    const el = {
      tagName: String(tagName).toUpperCase(),
      ownerDocument: doc,
      children: [],
      parentNode: null,
      _attrs: new Map(),
      textContent: '',
      disabled: false,
      type: '',
      src: '',
      alt: '',
      loading: '',
      decoding: '',
      width: 0,
      height: 0,
      scrollTop: 0,
      scrollHeight: 0,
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
        removeProperty(k) {
          styles.delete(k);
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
      click(detail = 1) {
        if (el.disabled) return;
        return el.dispatchEvent('click', { detail });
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
  root.id = 'media-view';
  root.setBoundingClientRect({ left: 0, top: 0, width: 1200, height: 700 });

  doc.createElement = createElement;
  doc.getElementById = (id) => (root.id === id ? root : root.querySelector(`#${id}`));
  doc.body = createElement('body');
  doc.documentElement = createElement('html');

  return { doc, root, createElement };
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
      playSlash: (dir) => audioCalls.push(['slash', dir]),
    },
    inkCanvas: {
      triggerRipple: (x, y, color) => rippleCalls.push({ x, y, color }),
    },
  };
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('helpers mathématiques de transition (transition.mjs)', () => {
  it('clamp01 et les courbes de lissage respectent strictement les bornes', () => {
    assert.equal(clamp01(-0.5), 0);
    assert.equal(clamp01(0), 0);
    assert.equal(clamp01(0.42), 0.42);
    assert.equal(clamp01(1.8), 1);
    assert.equal(clamp01(Number.NaN), 0);
    assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);

    assert.equal(easeOutExpo(0), 0);
    assert.equal(easeOutExpo(1), 1);
    assert.ok(easeOutExpo(0.5) > 0.9);

    assert.equal(easeInOutQuint(0), 0);
    assert.equal(easeInOutQuint(0.5), 0.5);
    assert.equal(easeInOutQuint(1), 1);

    assert.equal(easeOutBack(0), 0);
    assert.equal(easeOutBack(1), 1);
    assert.ok(easeOutBack(0.6) > 1);
  });

  it('computeBrushSlashFrame calcule l’entaille, l’éclosion depuis origin et pastMidpoint à 0.46', () => {
    const start = computeBrushSlashFrame(0, 1280, 720, { x: 200, y: 150 }, 'in');
    assert.equal(start.pastMidpoint, false);
    assert.deepEqual(start.origin, { x: 200, y: 150 });
    assert.equal(start.outOpacity, 1);
    assert.equal(start.outScale, 1);
    assert.equal(start.outShiftX, 0);
    assert.equal(start.inOpacity, 0);

    const mid = computeBrushSlashFrame(0.46, 1280, 720, null, 'in');
    assert.equal(mid.pastMidpoint, true);
    assert.deepEqual(mid.origin, { x: 640, y: 360 });
    assert.equal(mid.outOpacity, 0);
    assert.ok(mid.ribbonThickness > 15);
    assert.ok(mid.bloomRadius > 200);
    assert.ok(mid.cyberIntensity > 0);
    assert.ok(mid.splatterSpread > 0);

    const outMid = computeBrushSlashFrame(0.3, 1280, 720, { x: 100, y: 100 }, 'out');
    assert.equal(outMid.pastMidpoint, false);
    assert.ok(outMid.outShiftX > 0);
    assert.ok(outMid.outScale > 1);

    const end = computeBrushSlashFrame(1, 1280, 720, { x: 200, y: 150 }, 'in');
    assert.equal(end.pastMidpoint, true);
    assert.equal(end.inOpacity, 1);
    assert.equal(end.inScale, 1);
    assert.equal(end.inShiftX, 0);
    assert.equal(end.veilAlpha, 0);
  });

  it('computeShojiSlideFrame calcule forward, back et layout avec pastMidpoint à 0.45', () => {
    const f0 = computeShojiSlideFrame(0, 'forward');
    const f1 = computeShojiSlideFrame(1, 'forward');
    assert.equal(f0.axis, 'x');
    assert.equal(f0.pastMidpoint, false);
    assert.ok(f0.veilPos > f1.veilPos);
    assert.equal(f1.pastMidpoint, true);
    assert.equal(f1.inOpacity, 1);
    assert.equal(f1.inShiftX, 0);
    assert.equal(f1.trailAlpha, 0);

    const b0 = computeShojiSlideFrame(0, 'back');
    const b1 = computeShojiSlideFrame(1, 'back');
    assert.ok(b0.veilPos < b1.veilPos);

    const mid = computeShojiSlideFrame(0.45, 'forward');
    assert.equal(mid.pastMidpoint, true);
    assert.ok(mid.inkEdgeWidth > 10);
    assert.ok(mid.trailAlpha > 0.5);

    const layoutMid = computeShojiSlideFrame(0.6, 'layout');
    assert.equal(layoutMid.axis, 'y');
    assert.equal(layoutMid.pastMidpoint, true);
    assert.equal(layoutMid.inShiftX, 0);
    assert.ok(layoutMid.inShiftY >= 0);
  });
});

describe('contrôleur createTransitionEngine (transition.mjs)', () => {
  it('pilote runMenuToMedia / runMediaToMenu / runShojiSweep en dynamic & calm et nettoie styles et canevas', async () => {
    const canvas = makeMockCanvas({ clientWidth: 1000, clientHeight: 500 });
    const env = makeFakeEnv({ dpr: 3, reducedMatches: false });
    const sounds = [];
    const { createElement } = makeMockDocument();
    const homeEl = createElement('section');
    const mediaEl = createElement('section');

    const engine = createTransitionEngine({
      canvas,
      win: env.win,
      matchMedia: env.win.matchMedia,
      now: env.now,
      onSound: (kind, dir) => sounds.push([kind, dir]),
    });

    // DPR plafonné à 2
    assert.equal(canvas.width, 2000);
    assert.equal(canvas.height, 1000);

    let midCount = 0;
    let doneCount = 0;
    const pIn = engine.runMenuToMedia({
      origin: { x: 180, y: 220 },
      accentColor: '#c95b7a',
      paper: 'sakura',
      outgoingEl: homeEl,
      incomingEl: mediaEl,
      onMidpoint: () => {
        midCount += 1;
      },
      onComplete: () => {
        doneCount += 1;
      },
    });

    assert.equal(engine.isRunning(), true);
    assert.equal(midCount, 0);
    assert.deepEqual(sounds.at(-1), ['slash', 'in']);
    assert.equal(homeEl.style.getPropertyValue('opacity'), '1');

    // Avant midpoint (200ms / 560ms = 0.357 < 0.46)
    env.stepTo(200);
    assert.equal(midCount, 0);
    assert.ok(canvas.drawOps.some((op) => op.op === 'stroke'));

    // Point médian franchi (280ms / 560ms = 0.50 >= 0.46)
    env.stepTo(280);
    assert.equal(midCount, 1);
    assert.equal(homeEl.style.getPropertyValue('opacity'), '');
    assert.notEqual(mediaEl.style.getPropertyValue('opacity'), '');

    // Achèvement à 560ms
    env.stepTo(560);
    await pIn;
    assert.equal(doneCount, 1);
    assert.equal(engine.isRunning(), false);
    assert.equal(mediaEl.style.getPropertyValue('opacity'), '');
    assert.equal(mediaEl.style.getPropertyValue('transform'), '');
    assert.equal(canvas.drawOps.at(-2)?.op, 'clearRect');
    assert.equal(canvas.drawOps.at(-1)?.op, 'restore');

    // Mode calm : Shoji dure 240ms
    engine.setSettings({ motion: 'calm', paper: 'crepuscule', cyberFx: false });
    let shojiMid = 0;
    let shojiDone = 0;
    const pShoji = engine.runShojiSweep({
      direction: 'forward',
      outgoingEl: mediaEl,
      incomingEl: mediaEl,
      onMidpoint: () => {
        shojiMid += 1;
      },
      onComplete: () => {
        shojiDone += 1;
      },
    });
    assert.equal(shojiMid, 0);
    env.stepTo(680); // +120ms / 240ms = 0.5 >= 0.45
    assert.equal(shojiMid, 1);
    env.stepTo(800); // +240ms
    await pShoji;
    assert.equal(shojiDone, 1);
    assert.equal(engine.isRunning(), false);

    // runMediaToMenu en calm (300ms)
    let outDone = 0;
    const pOut = engine.runMediaToMenu({
      origin: { x: 180, y: 220 },
      outgoingEl: mediaEl,
      incomingEl: homeEl,
      onMidpoint: () => {},
      onComplete: () => {
        outDone += 1;
      },
    });
    env.stepTo(1100);
    await pOut;
    assert.equal(outDone, 1);

    engine.destroy();
    assert.equal(env.listenerCount('resize'), 0);
    assert.equal(env.mediaListenerCount(), 0);
  });

  it('bascule instantanément à 0ms en mode reduced et sous prefers-reduced-motion', async () => {
    const canvas = makeMockCanvas();
    const env = makeFakeEnv({ reducedMatches: true });
    const engine = createTransitionEngine({
      canvas,
      win: env.win,
      matchMedia: env.win.matchMedia,
      now: env.now,
    });

    const events = [];
    await engine.runMenuToMedia({
      onMidpoint: () => events.push('mid'),
      onComplete: () => events.push('done'),
    });
    assert.deepEqual(events, ['mid', 'done']);
    assert.equal(engine.isRunning(), false);
    assert.equal(env.pendingCount(), 0);

    env.mediaQuery.dispatchChange(false);
    engine.setSettings({ motion: 'reduced' });
    events.length = 0;
    await engine.runShojiSweep({
      direction: 'layout',
      onMidpoint: () => events.push('shoji-mid'),
      onComplete: () => events.push('shoji-done'),
    });
    assert.deepEqual(events, ['shoji-mid', 'shoji-done']);
    assert.equal(env.pendingCount(), 0);

    engine.destroy();
  });

  it('est sûr à la réentrance et finalise proprement sur setVisible(false)', async () => {
    const canvas = makeMockCanvas();
    const env = makeFakeEnv();
    const { createElement } = makeMockDocument();
    const homeEl = createElement('section');
    const mediaEl = createElement('section');
    const engine = createTransitionEngine({
      canvas,
      win: env.win,
      matchMedia: env.win.matchMedia,
      now: env.now,
    });

    const log = [];
    const pFirst = engine.runMenuToMedia({
      outgoingEl: homeEl,
      incomingEl: mediaEl,
      onMidpoint: () => log.push('first-mid'),
      onComplete: () => log.push('first-done'),
    });

    // Interruption immédiate avant midpoint par runMediaToMenu
    const pSecond = engine.runMediaToMenu({
      outgoingEl: mediaEl,
      incomingEl: homeEl,
      onMidpoint: () => log.push('second-mid'),
      onComplete: () => log.push('second-done'),
    });

    const resFirst = await pFirst;
    assert.deepEqual(resFirst, { cancelled: true });
    assert.deepEqual(log, ['first-mid']);
    assert.equal(engine.isRunning(), true);

    // setVisible(false) finalise la transition active (onMidpoint + onComplete + canvas vidé)
    canvas.drawOps.length = 0;
    engine.setVisible(false);
    const resSecond = await pSecond;
    assert.deepEqual(resSecond, { cancelled: false });
    assert.deepEqual(log, ['first-mid', 'second-mid', 'second-done']);
    assert.equal(engine.isRunning(), false);
    assert.equal(env.pendingCount(), 0);
    assert.equal(mediaEl.style.getPropertyValue('opacity'), '');
    assert.equal(homeEl.style.getPropertyValue('transform'), '');
    assert.equal(canvas.drawOps.at(-2)?.op, 'clearRect');
    assert.equal(canvas.drawOps.at(-1)?.op, 'restore');

    engine.destroy();
  });
});

describe('helpers purs du navigateur média (media-view.mjs)', () => {
  it('needsMoreItems détecte la proximité de fin selon hasNext et threshold', () => {
    assert.equal(needsMoreItems(0, 50, false, 16), false);
    assert.equal(needsMoreItems(0, 0, true, 16), false);
    assert.equal(needsMoreItems(0, 50, true, 16), false);
    assert.equal(needsMoreItems(32, 50, true, 16), false); // 49 - 32 = 17
    assert.equal(needsMoreItems(33, 50, true, 16), true);  // 49 - 33 = 16
    assert.equal(needsMoreItems(48, 50, true, 16), true);
    assert.equal(needsMoreItems(2, 10, true, 16), true);
  });

  it('moveIndexInLayout gère gallery et scroll pour les 8 directions et borne [0, count - 1]', () => {
    // Mode gallery (4 colonnes, 10 éléments)
    assert.equal(moveIndexInLayout(0, 'left', 10, 4, 'gallery'), 0);
    assert.equal(moveIndexInLayout(0, 'right', 10, 4, 'gallery'), 1);
    assert.equal(moveIndexInLayout(1, 'down', 10, 4, 'gallery'), 5);
    assert.equal(moveIndexInLayout(5, 'up', 10, 4, 'gallery'), 1);
    assert.equal(moveIndexInLayout(8, 'down', 10, 4, 'gallery'), 9);
    assert.equal(moveIndexInLayout(0, 'end', 10, 4, 'gallery'), 9);
    assert.equal(moveIndexInLayout(9, 'home', 10, 4, 'gallery'), 0);
    assert.equal(moveIndexInLayout(0, 'pageDown', 30, 4, 'gallery'), 12);
    assert.equal(moveIndexInLayout(20, 'pageUp', 30, 4, 'gallery'), 8);

    // Mode scroll (1 colonne large)
    assert.equal(moveIndexInLayout(0, 'down', 10, 4, 'scroll'), 1);
    assert.equal(moveIndexInLayout(3, 'up', 10, 4, 'scroll'), 2);
    assert.equal(moveIndexInLayout(2, 'right', 10, 4, 'scroll'), 3);
    assert.equal(moveIndexInLayout(2, 'left', 10, 4, 'scroll'), 1);
    assert.equal(moveIndexInLayout(0, 'pageDown', 20, 4, 'scroll'), 6);
    assert.equal(moveIndexInLayout(8, 'pageUp', 20, 4, 'scroll'), 2);
    assert.equal(moveIndexInLayout(0, 'down', 0, 4, 'gallery'), 0);
  });

  it('formatDuration formate proprement heures/minutes/secondes et rejette les valeurs invalides', () => {
    assert.equal(formatDuration(6120), '1h 42m');
    assert.equal(formatDuration(3600), '1h');
    assert.equal(formatDuration(2880), '48m');
    assert.equal(formatDuration(258), '4m 18s');
    assert.equal(formatDuration(45), '45s');
    assert.equal(formatDuration('1h 42m'), '1h 42m');
    assert.equal(formatDuration('2880'), '48m');

    for (const bad of [0, -15, Number.NaN, Number.POSITIVE_INFINITY, null, undefined, '', '  ', 'invalid', '0m']) {
      assert.equal(formatDuration(bad), null, `Attendu null pour ${String(bad)}`);
    }
  });

  it('extractElementMetadata filtre les URLs d’image, extrait logo/SxxExx/unavailable et protège les champs', () => {
    const tFr = createTranslator('fr', CATALOGS);
    const meta = extractElementMetadata({
      id: 'ep-1',
      name: 'Layer 01: Weird',
      kind: 'file',
      unavailable: true,
      tags: ['anime', 'Cyber', 'anime'],
      infos: {
        year: 1998,
        duration: 1440,
        season: 1,
        episode: 2,
        artist: 'BOA',
        album: 'Duvet',
        rating: 8.7,
        genres: ['Sci-Fi', 'Animation'],
        overview: 'Wired signals.',
      },
      images: {
        poster: 'mire-theme://sumi/_core/image/poster.png',
        background: 'https://cdn.example.org/bg.jpg',
        logo: '/theme/_core/image/logo.svg',
      },
    }, tFr);

    assert.equal(meta.id, 'ep-1');
    assert.equal(meta.name, 'Layer 01: Weird');
    assert.equal(meta.kind, 'file');
    assert.equal(meta.kindLabel, 'Fichier');
    assert.equal(meta.poster, 'mire-theme://sumi/_core/image/poster.png');
    assert.equal(meta.background, 'https://cdn.example.org/bg.jpg');
    assert.equal(meta.logo, '/theme/_core/image/logo.svg');
    assert.equal(meta.year, '1998');
    assert.equal(meta.durationText, '24m');
    assert.equal(meta.seasonEpisode, 'S01 É02');
    assert.equal(meta.artist, 'BOA');
    assert.equal(meta.album, 'Duvet');
    assert.equal(meta.rating, '8.7');
    assert.deepEqual(meta.genres, ['Sci-Fi', 'Animation']);
    assert.deepEqual(meta.tags, ['anime', 'Cyber']);
    assert.equal(meta.overview, 'Wired signals.');
    assert.equal(meta.unavailable, true);
    assert.equal(meta.monogram, 'L0');

    const unsafe = extractElementMetadata({
      id: 'bad',
      name: 'Unsafe',
      kind: 'stream',
      images: {
        poster: 'data:image/png;base64,AAA',
        background: 'blob:https://mire.local/123',
        logo: 'javascript:alert(1)',
      },
    }, tFr);
    assert.equal(unsafe.poster, null);
    assert.equal(unsafe.background, null);
    assert.equal(unsafe.logo, null);
    assert.equal(unsafe.kindLabel, 'Flux');
    assert.equal(extractElementMetadata(null, tFr).monogram, '✦');
  });
});

describe('contrôleur createMediaView (media-view.mjs)', () => {
  const sampleChannel = {
    id: 'series',
    name: 'Séries',
    kanji: '〇二',
    asset: CATEGORY_ASSETS.series,
  };

  it('gère pagination incrémentale sans reconstruire les cartes existantes, préchargement navigation & scroll', async () => {
    const { doc, root } = makeMockDocument();
    const rec = makeRecorder();
    const calls = [];

    const makeItems = (start, count) => Array.from({ length: count }, (_, i) => ({
      id: `item-${start + i}`,
      name: `Titre ${start + i}`,
      kind: 'file',
      tags: ['hd'],
      infos: { year: 2000 + start + i, duration: 5400, overview: `Résumé ${start + i}` },
      images: {
        poster: `/theme/_core/image/p-${start + i}.svg`,
        background: `/theme/_core/image/bg-${start + i}.svg`,
        logo: (start + i) === 1 ? '/theme/_core/image/logo-1.svg' : undefined,
      },
    }));

    const view = createMediaView({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      prefetchThreshold: 2,
      scrollThresholdPx: 260,
      columns: 4,
      loadLevel: async (chId, groupRef, cursor) => {
        calls.push([chId, groupRef, cursor]);
        if (!cursor) {
          return { page: chId, total: 10, next: 'p2', kind: 'elements', elements: makeItems(0, 5) };
        }
        if (cursor === 'p2') {
          return { page: chId, total: 10, next: 'p3', kind: 'elements', elements: makeItems(5, 3) };
        }
        return { page: chId, total: 10, next: null, kind: 'elements', elements: makeItems(8, 2) };
      },
    });

    await view.openChannel(sampleChannel);
    assert.equal(calls.length, 1);
    const initialCards = root.querySelectorAll('.sumi-media-card');
    assert.equal(initialCards.length, 5);
    const firstCardRef = initialCards[0];

    // Fond ambiant et logo du détail pour item-1
    view.handleKey({ key: 'ArrowRight', preventDefault() {} });
    const detailLogo = root.querySelector('#media-detail-logo');
    const detailTitle = root.querySelector('#media-detail-title');
    assert.equal(detailLogo.hidden, false);
    assert.equal(detailLogo.src, '/theme/_core/image/logo-1.svg');
    assert.equal(detailTitle.hidden, true);
    const activeAmbient = root.querySelectorAll('.sumi-media-ambient-img').find((img) => img.classList.contains('is-active'));
    assert.equal(activeAmbient?.src, '/theme/_core/image/bg-1.svg');

    // Erreur sur le logo -> repli propre sur le titre serif
    detailLogo.dispatchEvent('error');
    assert.equal(detailLogo.hidden, true);
    assert.equal(detailTitle.hidden, false);

    // Navigation vers index 2 -> 5 - 1 - 2 = 2 <= threshold(2) -> charge p2 sans reconstruire les 5 premières cartes
    view.handleKey({ key: 'ArrowRight', preventDefault() {} });
    await flushMicrotasks();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], ['series', null, 'p2']);
    const afterP2 = root.querySelectorAll('.sumi-media-card');
    assert.equal(afterP2.length, 8);
    assert.equal(afterP2[0], firstCardRef);

    // Scroll proche du bas (scrollHeight - scrollTop - clientHeight <= 260) -> charge p3
    const listWrap = root.querySelector('.sumi-media-list-wrap');
    listWrap.scrollHeight = 1400;
    listWrap.clientHeight = 500;
    listWrap.scrollTop = 720; // reste 180 <= 260
    listWrap.dispatchEvent('scroll');
    await flushMicrotasks();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2], ['series', null, 'p3']);
    assert.equal(root.querySelectorAll('.sumi-media-card').length, 10);
    assert.equal(root.querySelectorAll('.sumi-media-card')[0], firstCardRef);

    view.destroy();
  });

  it('gère groupes imbriqués, transitions Shoji, fillTo à la remontée, fil d’Ariane et garde de course run', async () => {
    const { doc, root } = makeMockDocument();
    const rec = makeRecorder();
    const shojiCalls = [];
    const exited = [];
    const deferred = new Map();

    const mockTransition = {
      runShojiSweep(opts) {
        shojiCalls.push(opts.direction);
        opts.onMidpoint?.();
        opts.onComplete?.();
        return Promise.resolve();
      },
    };

    const view = createMediaView({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      transition: mockTransition,
      onExitHome: () => exited.push('exit'),
      loadLevel: (chId, groupRef, cursor) => {
        if (!groupRef) {
          if (!cursor) {
            return Promise.resolve({
              page: chId,
              total: 6,
              next: 'root-p2',
              kind: 'groups',
              groups: [
                { ref: 'g0', name: 'G0', count: 1 },
                { ref: 'g1', name: 'G1', count: 1 },
                { ref: 'g2', name: 'G2', count: 1 },
              ],
            });
          }
          return Promise.resolve({
            page: chId,
            total: 6,
            next: null,
            kind: 'groups',
            groups: [
              { ref: 'g3', name: 'G3', count: 1 },
              { ref: 'g4', name: 'G4', count: 1 },
              { ref: 'g5', name: 'Lain Show', count: 2 },
            ],
          });
        }
        if (groupRef === 'g5') {
          return Promise.resolve({
            page: chId,
            total: 1,
            next: null,
            kind: 'groups',
            groups: [{ ref: 's1', name: 'Saison 1', count: 2 }],
          });
        }
        if (groupRef === 's1') {
          return new Promise((resolve) => {
            deferred.set('s1', resolve);
          });
        }
        return Promise.resolve(null);
      },
    });

    await view.openChannel(sampleChannel);
    const listWrap = root.querySelector('.sumi-media-list-wrap');
    listWrap.scrollHeight = 1000;
    listWrap.clientHeight = 500;
    listWrap.scrollTop = 300;
    listWrap.dispatchEvent('scroll');
    await flushMicrotasks();

    // Sélectionne l'index 5 (g5) puis descend dedans
    for (let i = 0; i < 5; i += 1) {
      view.handleKey({ key: 'ArrowRight', preventDefault() {} });
    }
    assert.equal(view.getState().focusedIndex, 5);
    listWrap.scrollTop = 240;

    view.handleKey({ key: 'Enter', preventDefault() {} });
    await flushMicrotasks();
    assert.deepEqual(shojiCalls, ['forward']);
    assert.equal(view.getState().groupRef, 'g5');
    assert.equal(view.getState().trail.length, 1);

    // Descend dans s1 (requête différée pour tester la garde de course run)
    view.handleKey({ key: 'Enter', preventDefault() {} });
    await flushMicrotasks();
    assert.equal(view.getState().groupRef, 's1');
    assert.equal(view.getState().trail.length, 2);

    // Clic sur le fil d'Ariane racine (depth 0) AVANT la réponse tardive de s1 !
    const crumbs = root.querySelectorAll('.sumi-crumb-btn');
    assert.equal(crumbs.length, 3);
    crumbs[0].click();
    await flushMicrotasks();

    // La réponse périmée de s1 arrive ensuite -> doit être ignorée (ne doit pas écraser la racine)
    deferred.get('s1')({
      page: 'series',
      total: 1,
      next: null,
      kind: 'elements',
      elements: [{ id: 'stale-ep', name: 'Stale Episode', kind: 'file', infos: {} }],
    });
    await flushMicrotasks();

    assert.equal(view.getState().trail.length, 0);
    assert.equal(view.getState().focusedIndex, 5);
    assert.equal(listWrap.scrollTop, 240);
    assert.equal(root.querySelectorAll('.sumi-media-card').length, 6);

    // Escape à la racine déclenche onExitHome
    view.handleKey({ key: 'Escape', preventDefault() {} });
    assert.deepEqual(exited, ['exit']);

    view.destroy();
  });

  it('gère bascule Galerie/Défilement, entrée manette/souris, édition, erreurs inactive/no-input et i18n', async () => {
    const { doc, root } = makeMockDocument();
    const rec = makeRecorder();
    const savedLayouts = [];
    const opened = [];
    const edited = [];
    const reportedErrors = [];
    const shojiDirs = [];

    const view = createMediaView({
      root,
      doc,
      t: createTranslator('en', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      transition: {
        runShojiSweep(opts) {
          shojiDirs.push(opts.direction);
          opts.onMidpoint?.();
          opts.onComplete?.();
          return Promise.resolve();
        },
      },
      onSaveLayout: (l) => savedLayouts.push(l),
      onOpenElement: async (el) => {
        if (el.id === 'err-inactive') throw new ThemeApiError('inactive');
        if (el.id === 'err-no-input') throw new ThemeApiError('no-input');
        opened.push(el.id);
      },
      onEditElement: (el) => edited.push(el.id),
      onReportError: (err) => reportedErrors.push(err.code),
      loadLevel: async (channelId) => (
        channelId === 'single-ch'
          ? {
              page: 'single-ch',
              total: 1,
              next: null,
              kind: 'elements',
              elements: [{ id: 'mov-solo', name: 'Solo', kind: 'file', infos: { year: 2020 } }],
            }
          : {
              page: 'movies',
              total: 3,
              next: null,
              kind: 'elements',
              elements: [
                { id: 'mov-1', name: 'Paprika', kind: 'file', infos: { year: 2006 } },
                { id: 'err-inactive', name: 'Hidden', kind: 'file', infos: {} },
                { id: 'err-no-input', name: 'Blocked', kind: 'file', infos: {} },
              ],
            }
      ),
    });

    await view.openChannel({ id: 'movies', name: 'Movies', kanji: '〇一', asset: CATEGORY_ASSETS.movies });

    // Bascule Galerie -> Défilement avec 'l' puis manette 'rb'
    assert.equal(view.handleKey({ key: 'l', preventDefault() {} }), true);
    assert.equal(view.getState().layout, 'scroll');
    assert.equal(root.querySelector('#media-items').getAttribute('data-layout'), 'scroll');
    assert.deepEqual(savedLayouts, ['scroll']);
    assert.deepEqual(shojiDirs, ['layout']);

    assert.equal(view.handlePad('rb', false), true);
    assert.equal(view.getState().layout, 'gallery');
    assert.deepEqual(savedLayouts, ['scroll', 'gallery']);
    assert.deepEqual(rec.audioCalls.filter((c) => c[0] === 'toggle').length, 2);

    // Clic simple sur carte 1 focalise sans ouvrir ; 2e clic ouvre (en ignorant inactive)
    const cards = root.querySelectorAll('.sumi-media-card');
    cards[1].click(1);
    assert.equal(view.getState().focusedIndex, 1);
    assert.deepEqual(opened, []);
    cards[1].click(1);
    await flushMicrotasks();
    assert.deepEqual(reportedErrors, []); // 'inactive' silencieux !

    // Double-clic sur carte 2 déclenche onOpenElement et reporte 'no-input'
    cards[2].dispatchEvent('dblclick');
    await flushMicrotasks();
    assert.deepEqual(reportedErrors, ['no-input']);

    // Séquence réelle navigateur pointerdown -> focus -> click sur carte non focalisée (0) :
    // 1er clic focalise uniquement sans ouvrir ; 2e clic sur carte focalisée ouvre !
    cards[0].dispatchEvent('pointerdown');
    cards[0].focus();
    cards[0].click(1);
    await flushMicrotasks();
    assert.equal(view.getState().focusedIndex, 0);
    assert.equal(root.querySelector('#media-detail-title').textContent, 'Paprika');
    assert.deepEqual(opened, []);

    cards[0].click(1);
    await flushMicrotasks();
    assert.deepEqual(opened, ['mov-1']);

    // Manette 'a' et 'x' sur carte 0
    assert.equal(view.handlePad('a', false), true);
    assert.equal(view.handlePad('x', false), true);
    await flushMicrotasks();
    assert.deepEqual(opened, ['mov-1', 'mov-1']);
    assert.deepEqual(edited, ['mov-1']);

    // Retraduction dynamique EN -> FR
    assert.equal(root.querySelector('#media-back-btn').textContent, 'Back');
    view.setTranslator(createTranslator('fr', CATALOGS));
    assert.equal(root.querySelector('#media-back-btn').textContent, 'Retour');
    assert.equal(root.querySelector('#media-detail-open').textContent, 'Ouvrir');

    // Compteur singulier / pluriel dans l'en-tête média
    assert.equal(root.querySelector('#media-count').textContent, '3 éléments');
    await view.openChannel(
      { id: 'single-ch', name: 'Unique', kanji: '〇九', asset: CATEGORY_ASSETS.movies },
    );
    assert.equal(root.querySelector('#media-count').textContent, '1 élément');
    view.setTranslator(createTranslator('en', CATALOGS));
    assert.equal(root.querySelector('#media-count').textContent, '1 item');

    // Pause interactive
    view.setInteractive(false);
    assert.equal(view.handleKey({ key: 'ArrowRight', preventDefault() {} }), false);
    assert.equal(view.handlePad('a', false), false);

    view.destroy();
  });

  it('gère openChannel avec initialGroup, refresh, Home/End/lt/rt et erreurs loadLevel', async () => {
    const { doc, root } = makeMockDocument();
    const errors = [];
    let failMode = null;

    const view = createMediaView({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      onReportError: (err) => errors.push(err.code),
      loadLevel: async (chId, groupRef) => {
        if (failMode) throw new ThemeApiError(failMode);
        if (groupRef === 'lain-s1') {
          return {
            page: chId,
            total: 3,
            next: null,
            kind: 'elements',
            elements: [
              { id: 'e1', name: 'Ep 1', kind: 'file', infos: { season: 1, episode: 1 } },
              { id: 'e2', name: 'Ep 2', kind: 'file', infos: { season: 1, episode: 2 } },
              { id: 'e3', name: 'Ep 3', kind: 'file', infos: { season: 1, episode: 3 } },
            ],
          };
        }
        return {
          page: chId,
          total: 1,
          next: null,
          kind: 'groups',
          groups: [{ ref: 'lain-s1', name: 'Lain S1', count: 3 }],
        };
      },
    });

    await view.openChannel(sampleChannel, { ref: 'lain-s1', name: 'Lain S1' });
    assert.equal(view.getState().groupRef, 'lain-s1');
    assert.equal(view.getState().trail.length, 1);
    assert.equal(root.querySelectorAll('.sumi-crumb-btn').length, 2);

    // Home / End / rt / lt
    view.handleKey({ key: 'End', preventDefault() {} });
    assert.equal(view.getState().focusedIndex, 2);
    view.handlePad('lt', false);
    assert.equal(view.getState().focusedIndex, 0);
    view.handlePad('rt', false);
    assert.equal(view.getState().focusedIndex, 2);

    // refresh() préserve la sélection sur l'élément courant
    await view.refresh({ ...sampleChannel, name: 'Séries TV' });
    assert.equal(view.getState().focusedIndex, 2);
    assert.equal(root.querySelector('#media-title').textContent, 'Séries TV');

    // Retour manette 'b' remonte vers le niveau racine du canal
    view.handlePad('b', false);
    await flushMicrotasks();
    assert.equal(view.getState().groupRef, null);
    assert.equal(view.getState().trail.length, 0);

    // Erreurs loadLevel : inactive ignoré, failed reporté
    failMode = 'inactive';
    await view.refresh();
    assert.deepEqual(errors, []);

    failMode = 'failed';
    await view.refresh();
    assert.deepEqual(errors, ['failed']);

    view.destroy();
  });

  it('style.css et app.mjs intègrent toutes les classes média et la persistance sumi.mediaLayout', () => {
    const css = readFileSync(path.join(DIST_DIR, 'style.css'), 'utf8');
    for (const selector of [
      '.sumi-media-ambient',
      '.sumi-media-header',
      '.sumi-crumbs',
      '.sumi-layout-toggle',
      '.sumi-media-workspace',
      ".sumi-media-grid[data-layout='gallery']",
      ".sumi-media-grid[data-layout='scroll']",
      '.sumi-media-card',
      '.sumi-detail-panel',
    ]) {
      assert.ok(css.includes(selector), `style.css doit contenir ${selector}`);
    }

    const appSource = readFileSync(path.join(DIST_DIR, 'app.mjs'), 'utf8');
    assert.ok(appSource.includes('sumi.mediaLayout'));
    assert.ok(appSource.includes('runMenuToMedia'));
    assert.ok(appSource.includes('runMediaToMenu'));
  });
});
