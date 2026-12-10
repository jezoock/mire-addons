import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHomeChannels,
  computeParallaxOffset,
  createHomeStage,
  extractSpotlightCards,
  stepIndex,
} from '../dist/home-stage.mjs';
import { CATEGORY_ASSETS } from '../dist/assets.mjs';
import { CATALOGS } from '../dist/catalogs.mjs';
import { createTranslator } from '../dist/texts.mjs';

function makeFakeTimers() {
  let currentMs = 1000;
  let nextId = 1;
  const tasks = new Map();

  return {
    now: () => currentMs,
    setTimeoutFn(fn, delay = 0) {
      const id = nextId++;
      tasks.set(id, { fn, runAt: currentMs + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    pendingCount: () => tasks.size,
    async advanceBy(ms) {
      const target = currentMs + Math.max(0, ms);
      while (true) {
        let earliest = null;
        for (const [id, task] of tasks.entries()) {
          if (task.runAt <= target && (!earliest || task.runAt < earliest.task.runAt)) {
            earliest = { id, task };
          }
        }
        if (!earliest) break;
        currentMs = earliest.task.runAt;
        tasks.delete(earliest.id);
        earliest.task.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      currentMs = target;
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
      values() {
        return [...tokens];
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
    let rectVal = { left: 100, top: 200, width: 180, height: 48 };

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
      offsetTop: 0,
      offsetHeight: 0,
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
        const ev = { type, target: el, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn(ev);
        }
        return ev;
      },
      click() {
        if (el.disabled) return;
        return el.dispatchEvent('click');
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
  root.id = 'home-stage';
  root.setBoundingClientRect({ left: 0, top: 0, width: 1200, height: 700 });

  doc.createElement = createElement;
  doc.getElementById = (id) => (root.id === id ? root : root.querySelector(`#${id}`));
  doc.body = createElement('body');
  doc.documentElement = createElement('html');

  return { doc, root };
}

function makeRecorder() {
  const audioCalls = [];
  const rippleCalls = [];
  const tintCalls = [];
  return {
    audioCalls,
    rippleCalls,
    tintCalls,
    audio: {
      playMove: (step) => audioCalls.push(['move', step]),
      playSelect: () => audioCalls.push(['select']),
      playBack: () => audioCalls.push(['back']),
    },
    inkCanvas: {
      setCategoryTint: (color) => tintCalls.push(color),
      triggerRipple: (x, y, color) => rippleCalls.push({ x, y, color }),
    },
  };
}

describe('helpers purs de la scène d’accueil (home-stage.mjs)', () => {
  it('buildHomeChannels trie les pages (order asc, pinned desc, ordre initial), ajoute list:* et enrichit index/kanji/asset', () => {
    const pages = [
      { id: 'custom-unpinned', name: 'Divers', pinned: false },
      { id: 'series', name: 'Séries', icon: 'tv', pinned: true, order: 2 },
      { id: 'movies', name: 'Films', icon: 'film', pinned: false, order: 1 },
      { id: 'pinned-tie-a', name: 'Pin A', pinned: true, order: 2 },
      { id: 'custom-pinned', name: 'Épinglé sans ordre', pinned: true },
      { id: 'unpinned-order-2', name: 'Order 2 unpinned', pinned: false, order: 2 },
      null,
      { name: 'Sans ID' },
    ];
    const lists = [
      { id: 'favorites', name: 'Favoris', count: 4 },
      { id: 'watchlist', name: 'À voir', count: 2 },
      { id: '' },
    ];

    const channels = buildHomeChannels(pages, lists);
    assert.deepEqual(
      channels.map((c) => c.id),
      [
        'movies',
        'series',
        'pinned-tie-a',
        'unpinned-order-2',
        'custom-pinned',
        'custom-unpinned',
        'list:favorites',
        'list:watchlist',
      ],
    );

    assert.equal(channels[0].index, 1);
    assert.equal(channels[0].kanji, '〇一');
    assert.equal(channels[0].asset, CATEGORY_ASSETS.movies);
    assert.equal(channels[0].isList, false);

    // series garde sa catégorie series même avec icon: 'tv'
    assert.equal(channels[1].index, 2);
    assert.equal(channels[1].kanji, '〇二');
    assert.equal(channels[1].asset, CATEGORY_ASSETS.series);

    // listes mappées avec préfixe list:, isList: true et count
    assert.equal(channels[6].id, 'list:favorites');
    assert.equal(channels[6].isList, true);
    assert.equal(channels[6].count, 4);
    assert.equal(channels[6].kanji, '〇七');
    assert.equal(channels[6].asset, CATEGORY_ASSETS.lists);

    assert.deepEqual(buildHomeChannels(null, undefined), []);
  });

  it('stepIndex effectue un bouclage circulaire sûr dans tous les cas limites', () => {
    assert.equal(stepIndex(0, 1, 5), 1);
    assert.equal(stepIndex(4, 1, 5), 0);
    assert.equal(stepIndex(0, -1, 5), 4);
    assert.equal(stepIndex(0, -7, 5), 3);
    assert.equal(stepIndex(2, 0, 5), 2);
    assert.equal(stepIndex(3, 1, 0), 0);
    assert.equal(stepIndex(3, 1, -4), 0);
    assert.equal(stepIndex(Number.NaN, 2, 5), 2);
  });

  it('computeParallaxOffset borne [-1, 1], réduit à 0.4 en calm et annule en reduced', () => {
    const dyn = computeParallaxOffset(1, -1, 'dynamic');
    assert.deepEqual(dyn, {
      bgX: -10,
      bgY: 10,
      heroX: 15,
      heroY: -10,
      frameX: 5,
      frameY: -5,
    });

    // Bornage hors [-1, 1]
    assert.deepEqual(computeParallaxOffset(4, -9, 'dynamic'), dyn);

    // Calm = 0.4 * dynamic
    const calm = computeParallaxOffset(1, -1, 'calm');
    assert.deepEqual(calm, {
      bgX: -4,
      bgY: 4,
      heroX: 6,
      heroY: -4,
      frameX: 2,
      frameY: -2,
    });

    // Reduced = tout à zéro (sans -0)
    const reduced = computeParallaxOffset(0.8, -0.4, 'reduced');
    assert.deepEqual(reduced, { bgX: 0, bgY: 0, heroX: 0, heroY: 0, frameX: 0, frameY: 0 });
    for (const v of Object.values(reduced)) {
      assert.equal(Object.is(v, -0), false);
    }

    // NaN -> neutre 0
    assert.deepEqual(computeParallaxOffset(Number.NaN, Number.POSITIVE_INFINITY, 'dynamic'), {
      bgX: 0,
      bgY: 0,
      heroX: 0,
      heroY: 0,
      frameX: 0,
      frameY: 0,
    });
  });

  it('extractSpotlightCards extrait éléments (avec filtre image sûr) et groupes sous plafond maxCards', () => {
    const elementsLevel = {
      page: 'movies',
      total: 8,
      next: null,
      kind: 'elements',
      elements: [
        {
          id: 'e1',
          name: 'Paprika',
          kind: 'file',
          infos: { year: 2006 },
          images: { poster: '/theme/_core/image/paprika.svg', background: 'https://cdn.example/bg.jpg' },
        },
        {
          id: 'e2',
          name: 'Unsafe Poster',
          kind: 'file',
          infos: { artist: 'Sakamoto', year: 1996 },
          images: { poster: 'data:image/png;base64,AAA', background: 'mire-theme://sumi/_core/image/bg.webp' },
        },
        {
          id: 'e3',
          name: 'Blocked Both',
          kind: 'stream',
          infos: {},
          images: { poster: 'javascript:alert(1)', background: '//evil.example/bg.png' },
        },
        { id: 'e4', name: 'Item 4', kind: 'game', infos: {} },
        { id: 'e5', name: 'Item 5', kind: 'site', infos: {} },
        { id: 'e6', name: 'Item 6 (trop)', kind: 'file', infos: {} },
      ],
    };

    const elCards = extractSpotlightCards(elementsLevel);
    assert.equal(elCards.length, 5);
    assert.equal(elCards[0].kind, 'element');
    assert.equal(elCards[0].id, 'e1');
    assert.equal(elCards[0].image, '/theme/_core/image/paprika.svg');
    assert.equal(elCards[0].meta, '2006');
    assert.equal(elCards[0].element.id, 'e1');

    // Poster data: rejeté -> repli sûr sur background mire-theme://
    assert.equal(elCards[1].image, 'mire-theme://sumi/_core/image/bg.webp');
    assert.equal(elCards[1].meta, 'Sakamoto · 1996');

    // Deux URLs dangereuses -> null
    assert.equal(elCards[2].image, null);
    assert.equal(elCards[2].meta, 'stream');

    assert.equal(extractSpotlightCards(elementsLevel, 2).length, 2);

    const groupsLevel = {
      page: 'series',
      total: 3,
      next: null,
      kind: 'groups',
      groups: [
        { ref: 'g1', name: 'Lain', count: 13 },
        { ref: 'g2', name: 'Ghost in the Shell', count: 26 },
        { ref: 'g3', name: 'Cowboy Bebop', count: 26 },
      ],
    };
    const grpCards = extractSpotlightCards(groupsLevel, 2);
    assert.equal(grpCards.length, 2);
    assert.deepEqual(grpCards[0], {
      kind: 'group',
      ref: 'g1',
      name: 'Lain',
      count: 13,
      group: groupsLevel.groups[0],
    });

    assert.deepEqual(extractSpotlightCards(null), []);
    assert.deepEqual(extractSpotlightCards(elementsLevel, 0), []);
  });
});

describe('contrôleur createHomeStage (home-stage.mjs)', () => {
  const samplePages = [
    { id: 'movies', name: 'Films', icon: 'film', pinned: true, order: 1 },
    { id: 'series', name: 'Séries', icon: 'tv', pinned: true, order: 2 },
    { id: 'music', name: 'Musique', icon: 'music', pinned: true, order: 3 },
  ];
  const sampleLists = [
    { id: 'favorites', name: 'Favoris', count: 3 },
  ];

  it('restaure preferredId, rend les marqueurs pages/listes, indicateur, crossfade hero et sauvegarde sur changement', async () => {
    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument();
    const rec = makeRecorder();
    const saved = [];
    const selected = [];

    const stage = createHomeStage({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      loadLevel: async (id) => ({
        page: id,
        total: 1,
        next: null,
        kind: 'elements',
        elements: [{ id: `${id}-1`, name: `Titre ${id}`, kind: 'file', infos: { year: 2024 } }],
      }),
      onSaveLastChannel: (id) => saved.push(id),
      onSelectChannel: (ch, idx) => selected.push([ch?.id, idx]),
      now: timers.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    stage.setChannels(samplePages, sampleLists, { preferredId: 'series' });

    // Restauration de 'series' (index 1) sans réécriture redondante
    assert.equal(stage.getActiveChannel().id, 'series');
    assert.deepEqual(saved, []);
    assert.deepEqual(selected, [['series', 1]]);

    // Marqueurs pages/listes présents car les deux existent
    const markers = root.querySelectorAll('.sumi-pillar-section-label');
    assert.equal(markers.length, 2);
    assert.equal(markers[0].textContent, 'Pages');
    assert.equal(markers[1].textContent, 'Listes');

    // Piliers avec depth offsets, kanji, crest et pastille de compte sur liste
    const pillars = root.querySelectorAll('.sumi-pillar-btn');
    assert.equal(pillars.length, 4);
    assert.equal(pillars[0].getAttribute('data-depth'), '1');
    assert.equal(pillars[1].getAttribute('data-depth'), '0');
    assert.equal(pillars[1].classList.contains('is-active'), true);
    assert.equal(pillars[2].getAttribute('data-depth'), '1');
    assert.equal(pillars[3].getAttribute('data-depth'), '2');
    assert.equal(pillars[3].querySelector('.sumi-pillar-count').textContent, '3');

    // Indicateur ruban d'encre positionné via --indicator-y et --indicator-h
    const indicator = root.querySelector('#pillar-ink-indicator');
    assert.equal(indicator.style.getPropertyValue('--indicator-y'), '56px');
    assert.equal(indicator.style.getPropertyValue('--indicator-h'), '48px');

    // Hero initial sur plaque A
    const plateA = root.querySelector('#hero-plate-a');
    const plateB = root.querySelector('#hero-plate-b');
    assert.equal(plateA.src, CATEGORY_ASSETS.series.hero);
    assert.equal(plateA.classList.contains('is-active'), true);
    assert.equal(plateB.classList.contains('is-active'), false);

    // Passage au canal suivant ('music') -> crossfade vers plaque B + sauvegarde
    await timers.advanceBy(150);
    stage.selectIndex(2);
    assert.equal(stage.getActiveChannel().id, 'music');
    assert.deepEqual(saved, ['music']);
    assert.equal(plateB.src, CATEGORY_ASSETS.music.hero);
    assert.equal(plateB.classList.contains('is-active'), true);
    assert.equal(plateA.classList.contains('is-active'), false);
    assert.equal(root.querySelector('#hero-kanji').textContent, '〇三');

    stage.destroy();
    assert.equal(timers.pendingCount(), 0);
  });

  it('gère debounce 120ms, cache par canal, invalidateCache et garde de course monotone (run)', async () => {
    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument();
    const resolvers = new Map();
    const loadCalls = [];

    const stage = createHomeStage({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      loadLevel: (id) => {
        loadCalls.push(id);
        return new Promise((resolve) => {
          resolvers.set(`${id}#${loadCalls.length}`, resolve);
        });
      },
      now: timers.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    stage.setChannels(samplePages, []);

    // Défilement rapide : aucun RPC avant 120ms, seul le dernier canal déclenche un appel
    await timers.advanceBy(40);
    stage.handleKey({ key: 'ArrowDown', preventDefault() {} }); // series
    await timers.advanceBy(40);
    stage.handleKey({ key: 'ArrowDown', preventDefault() {} }); // music
    assert.deepEqual(loadCalls, []);

    await timers.advanceBy(120);
    assert.deepEqual(loadCalls, ['music']);

    // Changement avant résolution de 'music' -> sa réponse tardive (run périmé) doit être ignorée !
    stage.handleKey({ key: 'ArrowUp', preventDefault() {} }); // series
    await timers.advanceBy(120);
    assert.deepEqual(loadCalls, ['music', 'series']);

    // Résout d'abord 'series' (run courant)
    resolvers.get('series#2')({
      page: 'series',
      total: 1,
      next: null,
      kind: 'groups',
      groups: [{ ref: 'g-lain', name: 'Lain', count: 13 }],
    });
    await Promise.resolve();
    await Promise.resolve();

    let cards = root.querySelectorAll('.sumi-spotlight-card');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].querySelector('.sumi-spotlight-title').textContent, 'Lain');

    // Résout ensuite l'ancien appel périmé 'music#1' -> NE DOIT PAS écraser 'Lain' !
    resolvers.get('music#1')({
      page: 'music',
      total: 1,
      next: null,
      kind: 'elements',
      elements: [{ id: 'm1', name: 'Stale Music', kind: 'file', infos: {} }],
    });
    await Promise.resolve();
    await Promise.resolve();

    cards = root.querySelectorAll('.sumi-spotlight-card');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].querySelector('.sumi-spotlight-title').textContent, 'Lain');

    // Retour sur 'movies' puis retour sur 'series' : cache hit sans nouvel appel RPC !
    stage.selectIndex(0);
    await timers.advanceBy(120);
    assert.deepEqual(loadCalls, ['music', 'series', 'movies']);
    resolvers.get('movies#3')({
      page: 'movies',
      total: 1,
      next: null,
      kind: 'elements',
      elements: [{ id: 'mov1', name: 'Paprika', kind: 'file', infos: { year: 2006 } }],
    });
    await Promise.resolve();

    stage.selectIndex(1); // series déjà en cache !
    await timers.advanceBy(120);
    assert.deepEqual(loadCalls, ['music', 'series', 'movies']);
    assert.equal(root.querySelectorAll('.sumi-spotlight-card')[0].querySelector('.sumi-spotlight-title').textContent, 'Lain');

    // invalidateCache relance un chargement frais après debounce
    stage.invalidateCache();
    await timers.advanceBy(120);
    assert.deepEqual(loadCalls, ['music', 'series', 'movies', 'series']);
    resolvers.get('series#4')({
      page: 'series',
      total: 1,
      next: null,
      kind: 'groups',
      groups: [{ ref: 'g-lain-2', name: 'Lain Reloaded', count: 14 }],
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(root.querySelectorAll('.sumi-spotlight-card')[0].querySelector('.sumi-spotlight-title').textContent, 'Lain Reloaded');

    stage.destroy();
  });

  it('gère les 3 modalités d’entrée (clavier, manette, molette, clics), édition, origines et pause interactive', async () => {
    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument();
    const rec = makeRecorder();
    const openedChannels = [];
    const openedElements = [];
    const editedElements = [];

    const stage = createHomeStage({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      audio: rec.audio,
      inkCanvas: rec.inkCanvas,
      loadLevel: async (id) => {
        if (id === 'series') {
          return {
            page: 'series',
            total: 1,
            next: null,
            kind: 'groups',
            groups: [{ ref: 'g1', name: 'Lain S1', count: 13 }],
          };
        }
        return {
          page: id,
          total: 2,
          next: null,
          kind: 'elements',
          elements: [
            { id: 'mov-1', name: 'Paprika', kind: 'file', infos: { year: 2006 }, images: { poster: '/p1.svg' } },
            { id: 'mov-2', name: 'Kiki', kind: 'file', infos: { year: 1989 } },
          ],
        };
      },
      onOpenChannel: (ch, grp) => openedChannels.push([ch.id, grp?.ref ?? null]),
      onOpenElement: (el) => openedElements.push(el.id),
      onEditElement: (el) => editedElements.push(el.id),
      now: timers.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    stage.setChannels(samplePages, sampleLists);
    await timers.advanceBy(130);

    // Chiffre '2' -> saute directement à 'series'
    assert.equal(stage.handleKey({ key: '2', preventDefault() {} }), true);
    assert.equal(stage.getActiveChannel().id, 'series');
    assert.deepEqual(rec.audioCalls.at(-1), ['move', 1]);
    assert.ok(rec.rippleCalls.length >= 1);

    // Chiffre '1' -> revient sur 'movies', puis charge spotlight
    assert.equal(stage.handleKey({ key: '1', preventDefault() {} }), true);
    assert.equal(stage.getActiveChannel().id, 'movies');
    await timers.advanceBy(130);

    // Positionne des rects distincts pour vérifier getActiveOrigin()
    const pillars = root.querySelectorAll('.sumi-pillar-btn');
    const cards = root.querySelectorAll('.sumi-spotlight-card');
    pillars[0].setBoundingClientRect({ left: 20, top: 40, width: 200, height: 50 });
    cards[1].setBoundingClientRect({ left: 500, top: 420, width: 160, height: 120 });

    const pillarOrigin = stage.getActiveOrigin();
    assert.equal(pillarOrigin.x, 120);
    assert.equal(pillarOrigin.y, 65);
    assert.equal(pillarOrigin.color, CATEGORY_ASSETS.movies.accent);

    // Enter dans 'pillars' ouvre la collection (et appelle preventDefault pour éviter double click)
    let prevented = false;
    assert.equal(stage.handleKey({ key: 'Enter', preventDefault() { prevented = true; } }), true);
    assert.equal(prevented, true);
    assert.deepEqual(openedChannels.at(-1), ['movies', null]);

    // Clic sur pilier inactif sélectionne ; clic sur pilier actif ouvre
    pillars[2].click();
    assert.equal(stage.getActiveChannel().id, 'music');
    pillars[2].click();
    assert.deepEqual(openedChannels.at(-1), ['music', null]);

    // Clic CTA Explore ouvre toujours la collection courante
    root.querySelector('#hero-explore-btn').click();
    assert.deepEqual(openedChannels.at(-1), ['music', null]);

    // Retour sur 'movies' via clavier, entrée dans 'spotlight' avec ArrowRight
    stage.handleKey({ key: '1', preventDefault() {} });
    await timers.advanceBy(130);
    root.querySelectorAll('.sumi-spotlight-card')[1].setBoundingClientRect({ left: 500, top: 420, width: 160, height: 120 });
    assert.equal(stage.handleKey({ key: 'ArrowRight', preventDefault() {} }), true);
    assert.equal(root.getAttribute('data-focus-zone'), 'spotlight');

    // Déplacement vers la carte 2 puis édition ('e') et ouverture ('Enter')
    assert.equal(stage.handleKey({ key: 'ArrowRight', preventDefault() {} }), true);
    const cardOrigin = stage.getActiveOrigin();
    assert.equal(cardOrigin.x, 580);
    assert.equal(cardOrigin.y, 480);

    assert.equal(stage.handleKey({ key: 'e', preventDefault() {} }), true);
    assert.deepEqual(editedElements, ['mov-2']);

    assert.equal(stage.handleKey({ key: 'Enter', preventDefault() {} }), true);
    assert.deepEqual(openedElements, ['mov-2']);

    // ArrowLeft à l'index 1 revient à 0 ; ArrowLeft à 0 revient aux piliers avec playBack
    assert.equal(stage.handleKey({ key: 'ArrowLeft', preventDefault() {} }), true);
    assert.equal(root.getAttribute('data-focus-zone'), 'spotlight');
    assert.equal(stage.handleKey({ key: 'ArrowLeft', preventDefault() {} }), true);
    assert.equal(root.getAttribute('data-focus-zone'), 'pillars');
    assert.deepEqual(rec.audioCalls.at(-1), ['back']);

    // Navigation manette complète (rb, lb, right, x, a, b, down)
    assert.equal(stage.handlePad('rb', false), true);
    assert.equal(stage.getActiveChannel().id, 'series');
    await timers.advanceBy(130);

    // Carte groupe dans 'series' : x ne fait rien (false), a ouvre le groupe !
    assert.equal(stage.handlePad('right', false), true);
    assert.equal(stage.handlePad('x', false), false);
    assert.equal(stage.handlePad('a', false), true);
    assert.deepEqual(openedChannels.at(-1), ['series', 'g1']);

    // b revient aux piliers ; down depuis spotlight revient aux piliers et avance
    assert.equal(stage.handlePad('b', false), true);
    assert.equal(root.getAttribute('data-focus-zone'), 'pillars');
    assert.equal(stage.handlePad('right', false), true);
    assert.equal(stage.handlePad('down', false), true);
    assert.equal(root.getAttribute('data-focus-zone'), 'pillars');
    assert.equal(stage.getActiveChannel().id, 'music');

    // repeat: true ignoré pour 'a' / 'b' / 'x' mais actif pour direction
    assert.equal(stage.handlePad('a', true), false);
    assert.equal(stage.handlePad('lb', true), true);
    assert.equal(stage.getActiveChannel().id, 'series');

    // Molette avec cooldown 150ms
    root.dispatchEvent('wheel', { deltaY: 120, deltaX: 0 });
    assert.equal(stage.getActiveChannel().id, 'music');
    root.dispatchEvent('wheel', { deltaY: 120, deltaX: 0 }); // bloqué par cooldown
    assert.equal(stage.getActiveChannel().id, 'music');
    await timers.advanceBy(160);
    root.dispatchEvent('wheel', { deltaY: 120, deltaX: 0 });
    assert.equal(stage.getActiveChannel().id, 'list:favorites');

    // Erreur d'image sur poster spotlight -> affiche le repli monogramme + emblème
    stage.selectIndex(0);
    await timers.advanceBy(130);
    const posterImg = root.querySelector('.sumi-spotlight-poster');
    const fallbackEl = root.querySelector('.sumi-spotlight-fallback');
    assert.equal(fallbackEl.hidden, true);
    posterImg.dispatchEvent('error');
    assert.equal(posterImg.hidden, true);
    assert.equal(fallbackEl.hidden, false);

    // setInteractive(false) met les entrées en pause
    stage.setInteractive(false);
    assert.equal(stage.handleKey({ key: 'ArrowDown', preventDefault() {} }), false);
    assert.equal(stage.handlePad('down', false), false);
    assert.equal(stage.getActiveChannel().id, 'movies');

    stage.destroy();
  });

  it('met à jour parallaxe et retraduit dynamiquement via setSettings et setTranslator', async () => {
    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument();

    const stage = createHomeStage({
      root,
      doc,
      t: createTranslator('en', CATALOGS),
      loadLevel: async () => ({
        page: 'series',
        total: 1,
        next: null,
        kind: 'groups',
        groups: [{ ref: 'g1', name: 'Lain', count: 5 }],
      }),
      now: timers.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    stage.setChannels(samplePages, sampleLists);
    await timers.advanceBy(130);

    // Parallaxe sur pointermove en dynamic
    root.dispatchEvent('pointermove', { clientX: 1200, clientY: 0 });
    assert.equal(root.style.getPropertyValue('--sumi-px'), '-10px');
    assert.equal(root.style.getPropertyValue('--sumi-hero-x'), '15px');

    // Passage en reduced annule immédiatement les variables de parallaxe
    stage.setSettings({ motion: 'reduced' });
    assert.equal(root.style.getPropertyValue('--sumi-px'), '0px');
    assert.equal(root.style.getPropertyValue('--sumi-hero-x'), '0px');

    // Changement de langue EN -> FR retraduit marqueurs, CTA et cartes spotlight
    assert.equal(root.querySelector('#hero-explore-label').textContent, 'Open collection');
    assert.equal(root.querySelector('.sumi-spotlight-meta').textContent, '5 items');

    stage.setTranslator(createTranslator('fr', CATALOGS));
    assert.equal(root.querySelector('#hero-explore-label').textContent, 'Ouvrir la collection');
    assert.equal(root.querySelector('.sumi-spotlight-meta').textContent, '5 éléments');
    assert.equal(root.querySelectorAll('.sumi-pillar-section-label')[1].textContent, 'Listes');

    stage.destroy();
  });

  it('synchronise pilier, indicateur, plaque Hero, compteur singulier et spotlight lors de setChannels sans sauvegarde parasite', async () => {
    const timers = makeFakeTimers();
    const { doc, root } = makeMockDocument();
    const saved = [];

    const stage = createHomeStage({
      root,
      doc,
      t: createTranslator('fr', CATALOGS),
      loadLevel: async (id) => ({
        page: id,
        total: id === 'games' ? 1 : 2,
        next: null,
        kind: 'elements',
        elements: id === 'games'
          ? [{ id: 'gam-1', name: 'Ōkami', kind: 'file', infos: { year: 2006 }, images: { poster: '/okami.webp' } }]
          : [
              { id: 'ser-1', name: 'Lain', kind: 'file', infos: { year: 1998 }, images: { poster: '/lain.webp' } },
              { id: 'ser-2', name: 'Mushishi', kind: 'file', infos: { year: 2005 } },
            ],
      }),
      onSaveLastChannel: (id) => saved.push(id),
      now: timers.now,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });

    const pagesFr = [
      { id: 'series', name: 'Séries', icon: 'tv', pinned: true, order: 1 },
      { id: 'games', name: 'Jeux', icon: 'gamepad', pinned: true, order: 2 },
    ];
    stage.setChannels(pagesFr, [], { preferredId: 'games' });
    await timers.advanceBy(130);

    // Le canal 'games' doit être actif partout dès le premier rendu (pas de sauvegarde au chargement)
    assert.deepEqual(saved, []);
    assert.equal(stage.getActiveChannel().id, 'games');
    assert.equal(root.querySelector('#hero-title').textContent, 'Jeux');
    assert.equal(root.querySelector('#hero-kanji').textContent, '〇二');
    assert.equal(root.querySelector('#hero-count').textContent, '1 élément');
    const plateA = root.querySelector('#hero-plate-a');
    const plateB = root.querySelector('#hero-plate-b');
    const activePlate1 = plateA.classList.contains('is-active') ? plateA : plateB;
    assert.equal(activePlate1.src, CATEGORY_ASSETS.games.hero);

    let pillars = root.querySelectorAll('.sumi-pillar-btn');
    assert.equal(pillars[1].classList.contains('is-active'), true);
    assert.equal(pillars[1].getAttribute('aria-pressed'), 'true');
    assert.equal(pillars[0].classList.contains('is-active'), false);
    assert.equal(root.querySelector('.sumi-spotlight-title').textContent, 'Ōkami');

    // Simule un refresh passif (view.changed / language.changed) avec une nouvelle liste de pages en anglais
    const pagesEn = [
      { id: 'series', name: 'Series', icon: 'tv', pinned: true, order: 1 },
      { id: 'games', name: 'Games', icon: 'gamepad', pinned: true, order: 2 },
    ];
    stage.invalidateCache(null, { reload: false });
    stage.setTranslator(createTranslator('en', CATALOGS));
    stage.setChannels(pagesEn, []);
    await timers.advanceBy(130);

    assert.deepEqual(saved, []);
    assert.equal(stage.getActiveChannel().id, 'games');
    assert.equal(root.querySelector('#hero-title').textContent, 'Games');
    assert.equal(root.querySelector('#hero-kanji').textContent, '〇二');
    assert.equal(root.querySelector('#hero-count').textContent, '1 item');
    const activePlate2 = plateA.classList.contains('is-active') ? plateA : plateB;
    assert.equal(activePlate2.src, CATEGORY_ASSETS.games.hero);
    pillars = root.querySelectorAll('.sumi-pillar-btn');
    assert.equal(pillars[1].classList.contains('is-active'), true);
    assert.equal(root.querySelector('.sumi-spotlight-title').textContent, 'Ōkami');

    // Retour vers 'series' (2 éléments -> pluriel) + vérification géométrie indicateur dans #pillar-rail
    stage.selectIndex(0);
    await timers.advanceBy(130);
    assert.equal(root.querySelector('#hero-count').textContent, '2 items');

    const pillarList = root.querySelector('#pillar-list');
    const activeBtn = root.querySelectorAll('.sumi-pillar-btn')[0];
    assert.equal(activeBtn.classList.contains('is-active'), true);
    pillarList.offsetTop = 12;
    activeBtn.offsetParent = pillarList;
    activeBtn.offsetTop = 8;
    activeBtn.offsetHeight = 44;
    stage.focusActive();
    const indicator = root.querySelector('#pillar-ink-indicator');
    assert.equal(indicator.style.getPropertyValue('--indicator-y'), '20px');
    assert.equal(indicator.style.getPropertyValue('--indicator-h'), '44px');

    stage.destroy();
  });
});
