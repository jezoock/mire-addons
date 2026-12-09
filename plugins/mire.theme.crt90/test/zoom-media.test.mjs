import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ThemeApiError } from '../dist/mire-theme-client.mjs';
import {
  computeZoomState,
  createZoomTransition,
  easeInExpo,
  easeInOutCubic,
  ZOOM_DURATION_IN,
  ZOOM_DURATION_OUT,
} from '../dist/transition.mjs';
import {
  createMediaView,
  extractElementTelemetry,
  moveGridIndex,
  needsMore,
} from '../dist/media-view.mjs';

function makeFakeScheduler() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    get time() {
      return time;
    },
    set time(v) {
      time = v;
    },
    now: () => time,
    requestFrame: (cb) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      pending.delete(id);
    },
    pendingCount: () => pending.size,
    stepTo: (nextMs) => {
      time = nextMs;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, cb] of entries) cb(time);
    },
  };
}

function makeFakeCanvas(width = 960, height = 540) {
  const ops = [];
  const ctx = {
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    strokeStyle: '#000',
    fillStyle: '#000',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    setTransform: () => {},
    clearRect: () => ops.push('clearRect'),
    fillRect: () => ops.push('fillRect'),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => ops.push('stroke'),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return {
    hidden: true,
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    getBoundingClientRect: () => ({ width, height, top: 0, left: 0 }),
    getContext: (kind) => (kind === '2d' ? ctx : null),
    ctx,
    ops,
  };
}

/** Fabrique un faux DOM arborescent léger pour tester `createMediaView` sous Node sans jsdom. */
function makeFakeDocument() {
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

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.classList = new FakeClassList();
      this.dataset = {};
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.scrollTop = 0;
      this.scrollHeight = 600;
      this.clientHeight = 600;
      this.offsetTop = 0;
      this.focused = 0;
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
    get firstElementChild() {
      return this.children[0] ?? null;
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
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type, event = {}) {
      const payload = { target: this, ...event };
      for (const fn of this.listeners.get(type) ?? []) {
        fn(payload);
      }
    }
    matches(selector) {
      if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
      const m = /^\[data-index="(\d+)"\]$/.exec(selector);
      if (m) return this.dataset.index === m[1];
      if (selector === '[data-btn-text]') return this.attrs.has('data-btn-text') || this.dataset.btnText !== undefined;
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
    querySelector(selector) {
      for (const child of this.children) {
        if (child.matches(selector)) return child;
        const deep = child.querySelector(selector);
        if (deep) return deep;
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
    }
    scrollIntoView() {
      this.scrolledIntoView += 1;
    }
  }

  const fakeDoc = {
    createElement: (tag) => new FakeElement(tag),
  };

  return fakeDoc;
}

describe('mire.theme.crt90 — calculs purs de zoom 3D (transition.mjs)', () => {
  it('borne easeInOutCubic et easeInExpo sur [0, 1]', () => {
    assert.equal(ZOOM_DURATION_IN, 520);
    assert.equal(ZOOM_DURATION_OUT, 440);

    assert.equal(easeInOutCubic(-1), 0);
    assert.equal(easeInOutCubic(0), 0);
    assert.equal(easeInOutCubic(0.5), 0.5);
    assert.equal(easeInOutCubic(1), 1);
    assert.equal(easeInOutCubic(2), 1);
    assert.equal(easeInOutCubic(Number.NaN), 0);

    assert.equal(easeInExpo(-0.2), 0);
    assert.equal(easeInExpo(0), 0);
    assert.equal(easeInExpo(1), 1);
    assert.equal(easeInExpo(1.5), 1);
    assert.ok(easeInExpo(0.5) < 0.1);
    assert.ok(easeInExpo(0.8) > easeInExpo(0.5));
  });

  it('calcule computeZoomState pour in et out de façon cohérente', () => {
    const inStart = computeZoomState('in', 0);
    assert.equal(inStart.cameraZOffset, 0);
    assert.equal(inStart.fovBoost, 0);
    assert.equal(inStart.activeScaleBoost, 1);
    assert.equal(inStart.hideOthersAlpha, 1);
    assert.equal(inStart.gridSpeedBoost, 0);
    assert.equal(inStart.tunnelIntensity, 0);
    assert.equal(inStart.flashAlpha, 0);
    assert.equal(inStart.mediaOpacity, 0);
    assert.equal(inStart.midpointReached, false);

    const inMid = computeZoomState('in', 0.72);
    assert.equal(inMid.midpointReached, true);
    assert.ok(inMid.cameraZOffset > 2.5);
    assert.ok(inMid.tunnelIntensity > 0.8);
    assert.ok(inMid.flashAlpha > 0.3);
    assert.equal(inMid.hideOthersAlpha, 0);

    const inEnd = computeZoomState('in', 1);
    assert.equal(inEnd.midpointReached, true);
    assert.ok(inEnd.cameraZOffset > 4.5);
    assert.equal(inEnd.mediaScale, 1);
    assert.equal(inEnd.mediaOpacity, 1);
    assert.equal(inEnd.tunnelIntensity, 0);
    assert.equal(inEnd.flashAlpha, 0);

    const outStart = computeZoomState('out', 0);
    assert.ok(outStart.cameraZOffset > 4.5);
    assert.equal(outStart.hideOthersAlpha, 0);
    assert.equal(outStart.mediaOpacity, 1);
    assert.equal(outStart.mediaScale, 1);
    assert.equal(outStart.midpointReached, false);

    const outMid = computeZoomState('out', 0.38);
    assert.equal(outMid.midpointReached, true);
    assert.equal(outMid.mediaOpacity, 0);
    assert.ok(outMid.tunnelIntensity > 0.8);

    const outEnd = computeZoomState('out', 1);
    assert.equal(outEnd.midpointReached, true);
    assert.equal(outEnd.cameraZOffset, 0);
    assert.equal(outEnd.fovBoost, 0);
    assert.equal(outEnd.activeScaleBoost, 1);
    assert.equal(outEnd.hideOthersAlpha, 1);
    assert.equal(outEnd.gridSpeedBoost, 0);
    assert.equal(outEnd.tunnelIntensity, 0);
    assert.equal(outEnd.flashAlpha, 0);
    assert.equal(outEnd.mediaOpacity, 0);
  });
});

describe('mire.theme.crt90 — contrôleur de transition zoom 3D (createZoomTransition)', () => {
  it('pilote zoomIn puis zoomOut avec le carrousel, le tunnel canvas et les callbacks', () => {
    const doc = makeFakeDocument();
    const homeEl = doc.createElement('main');
    const mediaEl = doc.createElement('section');
    mediaEl.hidden = true;
    const canvas = makeFakeCanvas();
    const scheduler = makeFakeScheduler();

    const extStates = [];
    const visCalls = [];
    const zoomSounds = [];

    const carousel = {
      setExternalRenderState: (st) => extStates.push(st),
      setVisible: (v) => visCalls.push(v),
    };
    const audio = {
      playZoom: (dir) => zoomSounds.push(dir),
    };

    const transition = createZoomTransition({
      canvas,
      homeEl,
      mediaEl,
      carousel,
      audio,
      getPhosphor: () => 'trinitron',
      getReducedMotion: () => false,
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    let inMid = 0;
    let inDone = 0;
    transition.zoomIn({
      onMidpoint: () => {
        inMid += 1;
        mediaEl.hidden = false;
      },
      onComplete: () => {
        inDone += 1;
      },
    });

    assert.equal(transition.isActive(), true);
    assert.equal(canvas.hidden, false);
    assert.deepEqual(zoomSounds, ['in']);
    assert.ok(extStates[0] && extStates[0].cameraZOffset === 0);

    scheduler.stepTo(260);
    assert.equal(inMid, 0);
    assert.ok(canvas.ops.includes('stroke'));

    scheduler.stepTo(400);
    assert.equal(inMid, 1);
    assert.equal(inDone, 0);
    assert.equal(mediaEl.classList.contains('crt-media--entering'), true);

    scheduler.stepTo(540);
    assert.equal(inDone, 1);
    assert.equal(transition.isActive(), false);
    assert.equal(canvas.hidden, true);
    assert.equal(homeEl.hidden, true);
    assert.equal(mediaEl.hidden, false);
    assert.equal(extStates.at(-1), null);
    assert.equal(mediaEl.attrs.has('style'), false);
    assert.equal(scheduler.pendingCount(), 0);

    // Zoom arrière (out).
    let outMid = 0;
    let outDone = 0;
    transition.zoomOut({
      onMidpoint: () => {
        outMid += 1;
      },
      onComplete: () => {
        outDone += 1;
      },
    });

    assert.equal(transition.isActive(), true);
    assert.equal(homeEl.hidden, false);
    assert.equal(canvas.hidden, false);
    assert.deepEqual(zoomSounds, ['in', 'out']);

    scheduler.stepTo(740);
    assert.equal(outMid, 1);
    assert.equal(mediaEl.hidden, true);

    scheduler.stepTo(1000);
    assert.equal(outDone, 1);
    assert.equal(transition.isActive(), false);
    assert.equal(homeEl.hidden, false);
    assert.equal(mediaEl.hidden, true);
    assert.equal(canvas.hidden, true);
    assert.equal(extStates.at(-1), null);
    assert.equal(scheduler.pendingCount(), 0);
  });

  it('bascule instantanément en mouvement réduit et annule proprement les chevauchements', () => {
    const doc = makeFakeDocument();
    const homeEl = doc.createElement('main');
    const mediaEl = doc.createElement('section');
    mediaEl.hidden = true;
    const canvas = makeFakeCanvas();
    const scheduler = makeFakeScheduler();
    const zoomSounds = [];
    const extStates = [];

    const reduced = createZoomTransition({
      canvas,
      homeEl,
      mediaEl,
      carousel: { setExternalRenderState: (st) => extStates.push(st), setVisible: () => {} },
      audio: { playZoom: (d) => zoomSounds.push(d) },
      getReducedMotion: () => true,
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    let rMid = 0;
    let rDone = 0;
    reduced.zoomIn({
      onMidpoint: () => {
        rMid += 1;
      },
      onComplete: () => {
        rDone += 1;
      },
    });
    assert.equal(rMid, 1);
    assert.equal(rDone, 1);
    assert.equal(reduced.isActive(), false);
    assert.equal(homeEl.hidden, true);
    assert.equal(mediaEl.hidden, false);
    assert.equal(canvas.hidden, true);
    assert.equal(zoomSounds.length, 0);
    assert.equal(scheduler.pendingCount(), 0);

    // Chevauchement : zoomOut en plein zoomIn annule l'ancien jeton.
    homeEl.hidden = false;
    mediaEl.hidden = true;
    const overlapping = createZoomTransition({
      canvas,
      homeEl,
      mediaEl,
      carousel: { setExternalRenderState: (st) => extStates.push(st), setVisible: () => {} },
      audio: { playZoom: () => {} },
      getReducedMotion: () => false,
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    let oldDone = 0;
    let newDone = 0;
    overlapping.zoomIn({ onComplete: () => (oldDone += 1) });
    scheduler.stepTo(100);
    overlapping.zoomOut({ onComplete: () => (newDone += 1) });
    scheduler.stepTo(600);
    assert.equal(oldDone, 0);
    assert.equal(newDone, 1);

    // Nettoyage sur setVisible(false) en cours d'animation.
    overlapping.zoomIn();
    assert.equal(overlapping.isActive(), true);
    overlapping.setVisible(false);
    assert.equal(overlapping.isActive(), false);
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(extStates.at(-1), null);
    assert.equal(canvas.hidden, true);

    overlapping.destroy();
  });
});

describe('mire.theme.crt90 — aides pures du navigateur média (media-view.mjs)', () => {
  it('évalue needsMore et borne moveGridIndex sur toutes les directions', () => {
    assert.equal(needsMore(0, 20, null), false);
    assert.equal(needsMore(0, 20, undefined), false);
    assert.equal(needsMore(0, 20, ''), false);
    assert.equal(needsMore(2, 20, '20', 16), false);
    assert.equal(needsMore(4, 20, '20', 16), true);
    assert.equal(needsMore(18, 20, '20', 8), true);

    assert.equal(moveGridIndex(0, 'right', 0, 4), -1);
    assert.equal(moveGridIndex(0, 'left', 10, 4), 0);
    assert.equal(moveGridIndex(2, 'right', 10, 4), 3);
    assert.equal(moveGridIndex(9, 'right', 10, 4), 9);
    assert.equal(moveGridIndex(1, 'down', 10, 4), 5);
    assert.equal(moveGridIndex(7, 'down', 10, 4), 9);
    assert.equal(moveGridIndex(6, 'up', 10, 4), 2);
    assert.equal(moveGridIndex(2, 'up', 10, 4), 0);
    assert.equal(moveGridIndex(5, 'home', 10, 4), 0);
    assert.equal(moveGridIndex(2, 'end', 10, 4), 9);
    assert.equal(moveGridIndex(1, 'pageDown', 30, 4), 13);
    assert.equal(moveGridIndex(25, 'pageDown', 30, 4), 29);
    assert.equal(moveGridIndex(20, 'pageUp', 30, 4), 8);
    assert.equal(moveGridIndex(5, 'pageUp', 30, 4), 0);
  });

  it('extrait extractElementTelemetry de façon défensive sur des entrées riches ou incomplètes', () => {
    const t = (k) => k;
    const rich = extractElementTelemetry(
      {
        id: 'el-1',
        name: 'The X-Files',
        kind: 'file',
        unavailable: true,
        tags: ['mystery', 'Sci-Fi', '90s'],
        infos: {
          year: 1993,
          duration: 2880,
          genres: ['Sci-Fi', 'Mystery'],
          genre: 'Thriller',
          artist: 'Mark Snow',
          album: 'OST',
          season: 1,
          episode: 4,
          rating: 8.6,
          description: 'Résumé de test.',
        },
      },
      t,
    );

    assert.equal(rich.year, '1993');
    assert.equal(rich.unavailable, true);
    assert.equal(rich.overview, 'Résumé de test.');
    const texts = rich.chips.map((c) => c.text);
    assert.ok(texts.includes('kind.file'));
    assert.ok(texts.includes('media.unavailable'));
    assert.ok(texts.includes('1993'));
    assert.ok(texts.includes('48 min'));
    assert.ok(texts.includes('S01E04'));
    assert.ok(texts.includes('Mark Snow'));
    assert.ok(texts.includes('OST'));
    assert.ok(texts.includes('Sci-Fi'));
    assert.ok(texts.includes('★ 8.6'));
    // Les tags doublons de genre ('mystery', 'Sci-Fi') ne doivent pas être dupliqués.
    assert.equal(texts.filter((x) => x.toLowerCase() === 'mystery').length, 1);
    assert.ok(texts.includes('90s'));

    // Entrées nulles ou corrompues -> aucun plantage.
    assert.deepEqual(extractElementTelemetry(null, t), {
      chips: [],
      overview: '',
      year: null,
      unavailable: false,
      kind: '',
    });
    const malformed = extractElementTelemetry(
      { kind: 42, tags: [null, 123, '  '], infos: ['bad'] },
      t,
    );
    assert.equal(malformed.overview, '');
    assert.deepEqual(malformed.chips, []);
  });
});

describe('mire.theme.crt90 — intégration contrôleur média (createMediaView)', () => {
  function setupMediaTest(pagesImpl, extraHandlers = {}) {
    const doc = makeFakeDocument();
    const rootEl = doc.createElement('section');
    const backBtn = doc.createElement('button');
    const crumbsEl = doc.createElement('ol');
    const countEl = doc.createElement('span');
    const gridEl = doc.createElement('ul');
    const emptyEl = doc.createElement('p');
    const moreEl = doc.createElement('div');
    const detailTagEl = doc.createElement('div');
    const detailVisualEl = doc.createElement('div');
    const detailTitleEl = doc.createElement('h2');
    const detailChipsEl = doc.createElement('div');
    const detailOverviewEl = doc.createElement('p');
    const detailOpenBtn = doc.createElement('button');
    const detailEditBtn = doc.createElement('button');
    const detailHintEl = doc.createElement('p');

    const audioCalls = [];
    const statuses = [];
    const errors = [];
    let exits = 0;

    const view = createMediaView({
      rootEl,
      backBtn,
      crumbsEl,
      countEl,
      gridEl,
      emptyEl,
      moreEl,
      detailTagEl,
      detailVisualEl,
      detailTitleEl,
      detailChipsEl,
      detailOverviewEl,
      detailOpenBtn,
      detailEditBtn,
      detailHintEl,
      doc,
      client: {
        pages: { level: pagesImpl },
        elements: {
          open: extraHandlers.open ?? (async () => true),
          edit: extraHandlers.edit ?? (async () => true),
        },
      },
      audio: {
        unlock: () => audioCalls.push('unlock'),
        playChannelTick: () => audioCalls.push('tick'),
        playSelect: () => audioCalls.push('select'),
        playBack: () => audioCalls.push('back'),
      },
      t: (k, v = {}) => `${k}:${JSON.stringify(v)}`,
      onStatus: (s) => statuses.push(s),
      onReportError: (e) => errors.push(e),
      onExitToHome: () => {
        exits += 1;
      },
    });

    return {
      view,
      els: {
        rootEl,
        backBtn,
        crumbsEl,
        countEl,
        gridEl,
        emptyEl,
        moreEl,
        detailTagEl,
        detailVisualEl,
        detailTitleEl,
        detailChipsEl,
        detailOverviewEl,
        detailOpenBtn,
        detailEditBtn,
        detailHintEl,
      },
      audioCalls,
      statuses,
      errors,
      get exits() {
        return exits;
      },
    };
  }

  it('pagine par tranches, précharge sur navigation/scroll et restaure la position au retour', async () => {
    const items30 = Array.from({ length: 30 }, (_, i) => ({
      id: `el-${i}`,
      name: `Cassette ${i}`,
      kind: 'file',
      tags: ['90s'],
      infos: { year: 1990 + (i % 10), overview: `Synopsis ${i}` },
      added: 1700000000000 + i,
      images:
        i === 0
          ? { poster: 'mire-theme://crt90/_core/image/tok-0' }
          : i === 1
            ? { poster: 'javascript:alert(1)' }
            : undefined,
    }));

    const calls = [];
    const ctx = setupMediaTest(async (page, group, cursor) => {
      calls.push([page, group, cursor ?? null]);
      if (!group) {
        const groups = Array.from({ length: 45 }, (_, i) => ({
          ref: `grp-${i}`,
          name: `Dossier ${i}`,
          count: 30,
        }));
        const offset = cursor ? Number(cursor) : 0;
        const slice = groups.slice(offset, offset + 20);
        return {
          page,
          total: groups.length,
          next: offset + 20 < groups.length ? String(offset + 20) : null,
          kind: 'groups',
          groups: slice,
        };
      }
      const offset = cursor ? Number(cursor) : 0;
      const slice = items30.slice(offset, offset + 20);
      return {
        page,
        total: items30.length,
        next: offset + 20 < items30.length ? String(offset + 20) : null,
        kind: 'elements',
        elements: slice,
      };
    });

    await ctx.view.openChannel({ id: 'movies', name: 'Films', kind: 'page' }, 0);
    assert.equal(ctx.view.isOpen(), true);
    assert.equal(ctx.els.gridEl.children.length, 20);
    const firstNodeRef = ctx.els.gridEl.children[0];

    // Navigue à l'index 6 (20 - 6 = 14 <= 16) -> précharge la 2e tranche (40) sans reconstruire les cartes existantes.
    ctx.view.selectCard(6);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ctx.els.gridEl.children.length, 40);
    assert.equal(ctx.els.gridEl.children[0], firstNodeRef);

    // Navigue vers l'index 38 (au-delà de la 2e tranche -> précharge la 3e jusqu'à 45), puis entre dans le dossier 38.
    ctx.view.selectCard(38);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ctx.els.gridEl.children.length, 45);

    await ctx.view.enterGroup({ ref: 'grp-38', name: 'Dossier 38', count: 30 });
    assert.equal(ctx.view.getState().trail.length, 1);
    assert.equal(ctx.els.crumbsEl.children.length, 2);
    assert.equal(ctx.els.gridEl.children.length, 20);

    // Vérifie qu'une image `mire-theme://` sûre est rendue sur el-0, mais PAS l'URL dangereuse sur el-1.
    const card0Img = ctx.els.gridEl.children[0].querySelector('.crt-card-img');
    const card1Img = ctx.els.gridEl.children[1].querySelector('.crt-card-img');
    assert.ok(card0Img);
    assert.equal(card0Img.src, 'mire-theme://crt90/_core/image/tok-0');
    assert.equal(card1Img, null);

    // Défilement proche du bas déclenche loadMore() -> charge les 10 derniers éléments (30).
    ctx.els.gridEl.scrollHeight = 1000;
    ctx.els.gridEl.clientHeight = 500;
    ctx.els.gridEl.scrollTop = 420;
    ctx.els.gridEl.dispatch('scroll');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ctx.els.gridEl.children.length, 30);

    // Remonte d'un niveau : doit recharger la racine et paginer via fillTo(38) pour restaurer index=38 !
    await ctx.view.upLevel();
    assert.equal(ctx.view.getState().trail.length, 0);
    assert.equal(ctx.view.getState().selected, 38);
    assert.ok(ctx.els.gridEl.children.length >= 39);

    // À profondeur 0, upLevel() sort vers l'accueil via onExitToHome().
    await ctx.view.upLevel();
    assert.equal(ctx.exits, 1);
  });

  it('gère le fil d’Ariane cliquable, la garde anti-course run et les erreurs Mire v2', async () => {
    let resolveSlow;
    let callCount = 0;
    const opened = [];
    const edited = [];

    const ctx = setupMediaTest(
      (page, group) => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveSlow = () =>
              resolve({
                page,
                total: 1,
                next: null,
                kind: 'elements',
                elements: [{ id: 'stale', name: 'Ancienne réponse', kind: 'file', tags: [], infos: {}, added: 1 }],
              });
          });
        }
        if (group === 'g1') {
          return Promise.resolve({
            page,
            total: 1,
            next: null,
            kind: 'groups',
            groups: [{ ref: 'g2', name: 'Sous-dossier', count: 2 }],
          });
        }
        if (group === 'g2') {
          return Promise.resolve({
            page,
            total: 3,
            next: null,
            kind: 'elements',
            elements: [
              { id: 'el-ok', name: 'Film OK', kind: 'file', tags: ['vhs'], infos: { year: 1992 }, added: 2 },
              { id: 'el-missing', name: 'Film Absent', kind: 'file', tags: [], infos: {}, added: 3 },
              { id: 'el-unavail', name: 'Film Indispo', kind: 'file', tags: [], infos: {}, added: 4, unavailable: true },
            ],
          });
        }
        return Promise.resolve({
          page,
          total: 2,
          next: null,
          kind: 'groups',
          groups: [
            { ref: 'g0', name: 'G0', count: 1 },
            { ref: 'g1', name: 'G1', count: 1 },
          ],
        });
      },
      {
        open: async (id) => {
          opened.push(id);
          if (id === 'el-missing') return false;
          if (id === 'el-no-input') throw new ThemeApiError('no-input', 'elements.open');
          if (id === 'el-inactive') throw new ThemeApiError('inactive', 'elements.open');
          return true;
        },
        edit: async (id) => {
          edited.push(id);
          if (id === 'el-inactive') throw new ThemeApiError('inactive', 'elements.edit');
          if (id === 'el-no-input') throw new ThemeApiError('no-input', 'elements.edit');
          return true;
        },
      },
    );

    // Lance une requête lente puis une seconde plus rapide : l'ancienne réponse doit être jetée.
    const slowP = ctx.view.openChannel({ id: 'ch-slow', name: 'Slow' }, 0);
    const fastP = ctx.view.openChannel({ id: 'movies', name: 'Films' }, 1);
    resolveSlow();
    await Promise.all([slowP, fastP]);
    assert.equal(ctx.view.getState().channel.id, 'movies');
    assert.equal(ctx.view.getState().items.length, 2);
    assert.equal(ctx.view.getState().items[0].group.ref, 'g0');

    // Entre dans G1 (index 1) -> puis dans Sous-dossier (g2).
    ctx.view.selectCard(1);
    await ctx.view.activateSelected();
    assert.equal(ctx.view.getState().trail.length, 1);
    await ctx.view.activateSelected();
    assert.equal(ctx.view.getState().trail.length, 2);
    assert.equal(ctx.els.crumbsEl.children.length, 3);

    // Ouverture élément normal -> status opening puis vidé.
    await ctx.view.activateSelected();
    assert.deepEqual(opened, ['el-ok']);
    assert.equal(ctx.statuses.at(-1), '');

    // Ouverture élément retournant false -> status.notFound.
    ctx.view.handleAction('right');
    assert.equal(ctx.view.getState().selected, 1);
    await ctx.view.activateSelected();
    assert.match(ctx.statuses.at(-1), /^status\.notFound/);

    // Élément unavailable -> status.notFound sans appeler elements.open.
    ctx.view.handleAction('right');
    const callsBefore = opened.length;
    await ctx.view.activateSelected();
    assert.equal(opened.length, callsBefore);
    assert.match(ctx.statuses.at(-1), /^status\.notFound/);

    // Édition élément -> client.elements.edit appelé.
    await ctx.view.editSelected();
    assert.deepEqual(edited, ['el-unavail']);

    // Clic sur le premier fil d'Ariane (depth 0) -> revient à la racine sur G1 (index 1).
    await ctx.view.jumpToCrumb(0);
    assert.equal(ctx.view.getState().trail.length, 0);
    assert.equal(ctx.view.getState().selected, 1);
    assert.equal(ctx.errors.length, 0);
  });

  it('ignore proprement ThemeApiError inactive et remonte no-input via onReportError', async () => {
    const ctx = setupMediaTest(
      async (page) => ({
        page,
        total: 2,
        next: null,
        kind: 'elements',
        elements: [
          { id: 'el-inactive', name: 'Inactif', kind: 'file', tags: [], infos: {}, added: 1 },
          { id: 'el-no-input', name: 'Sans entrée', kind: 'file', tags: [], infos: {}, added: 2 },
        ],
      }),
      {
        open: async (id) => {
          throw new ThemeApiError(id === 'el-inactive' ? 'inactive' : 'no-input', 'elements.open');
        },
        edit: async (id) => {
          throw new ThemeApiError(id === 'el-inactive' ? 'inactive' : 'no-input', 'elements.edit');
        },
      },
    );

    await ctx.view.openChannel({ id: 'movies', name: 'Films' }, 0);
    await ctx.view.activateSelected();
    assert.equal(ctx.errors.length, 0);
    assert.equal(ctx.statuses.at(-1), '');

    await ctx.view.editSelected();
    assert.equal(ctx.errors.length, 0);

    ctx.view.handleAction('right');
    await ctx.view.activateSelected();
    assert.equal(ctx.errors.length, 1);
    assert.equal(ctx.errors[0].code, 'no-input');

    await ctx.view.editSelected();
    assert.equal(ctx.errors.length, 2);
    assert.equal(ctx.errors[1].code, 'no-input');

    ctx.view.close();
    assert.equal(ctx.view.isOpen(), false);
    ctx.view.destroy();
  });
});
