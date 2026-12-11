/**
 * Scène d’accueil Emakimono Cyber-Éditorial de Sumi Pastel :
 * rail sculptural de piliers (pages + listes) avec ruban d’encre glissant,
 * planche Hero en fondu croisé avec parallaxe multi-couches et ruban À l’affiche
 * chargé paresseusement (débouncé, mis en cache et protégé contre les courses).
 */
import {
  CATEGORY_ASSETS,
  formatKanjiIndex,
  resolveCategoryAsset,
  SVG_ORNAMENTS,
} from './assets.mjs';
import { isSafeImageUrl } from './bridge.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { applyTranslations, formatCount } from './texts.mjs';

const DEFAULT_DEBOUNCE_MS = 120;
const DEFAULT_WHEEL_COOLDOWN_MS = 150;
const DEFAULT_MAX_SPOTLIGHT = 5;
const PARALLAX_SETTLE_MS = 240;

const DIGIT_KEYS = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9']);

/**
 * Fusionne et ordonne les pages Mire (`order` croissant, puis `pinned` décroissant,
 * ordre initial conservé en cas d’égalité) et les listes (`list:<id>`), puis enrichit
 * chaque canal avec son rang 1-indexé, son index kanji et ses ressources visuelles.
 */
export function buildHomeChannels(pages, lists) {
  const safePages = Array.isArray(pages) ? pages : [];
  const safeLists = Array.isArray(lists) ? lists : [];

  const normalizedPages = [];
  for (let i = 0; i < safePages.length; i += 1) {
    const raw = safePages[i];
    if (!raw || typeof raw !== 'object' || raw.id === undefined || raw.id === null) continue;
    const id = String(raw.id).trim();
    if (!id) continue;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
    const order = Number.isFinite(raw.order) ? raw.order : null;
    normalizedPages.push({
      id,
      name,
      icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : null,
      pinned: Boolean(raw.pinned),
      order,
      isList: false,
      kind: 'page',
      count: null,
      _origIndex: i,
    });
  }

  normalizedPages.sort((a, b) => {
    const aOrder = a.order === null ? Number.POSITIVE_INFINITY : a.order;
    const bOrder = b.order === null ? Number.POSITIVE_INFINITY : b.order;
    if (aOrder !== bOrder) return aOrder - bOrder;
    const aPinned = a.pinned ? 1 : 0;
    const bPinned = b.pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return a._origIndex - b._origIndex;
  });

  const normalizedLists = [];
  for (let i = 0; i < safeLists.length; i += 1) {
    const raw = safeLists[i];
    if (!raw || typeof raw !== 'object' || raw.id === undefined || raw.id === null) continue;
    const rawId = String(raw.id).trim();
    if (!rawId) continue;
    const id = rawId.startsWith('list:') ? rawId : `list:${rawId}`;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : rawId;
    const count = Number.isFinite(raw.count) ? Math.max(0, Math.trunc(raw.count)) : 0;
    normalizedLists.push({
      id,
      rawId,
      name,
      icon: 'list',
      pinned: false,
      order: null,
      isList: true,
      kind: 'list',
      count,
    });
  }

  const combined = [...normalizedPages, ...normalizedLists];
  return combined.map((entry, idx) => {
    const { _origIndex: _ignored, ...channel } = entry;
    const index = idx + 1;
    const kanji = formatKanjiIndex(index);
    const asset = resolveCategoryAsset(channel);
    return {
      ...channel,
      index,
      kanji,
      asset,
    };
  });
}

/** Calcule l’indice suivant avec bouclage circulaire sûr (`0` si `length <= 0`). */
export function stepIndex(current, delta, length) {
  if (!Number.isFinite(length) || length <= 0) return 0;
  const len = Math.trunc(length);
  if (len <= 0) return 0;
  const cur = Number.isFinite(current) ? Math.trunc(current) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((cur + step) % len) + len) % len;
}

function clampUnit(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function roundOffset(value) {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Calcule les décalages de parallaxe tactile pour les différentes couches (`bg`, `hero`, `frame`),
 * bornés sur `[-1, 1]`, adoucis à `0.4` en mode `calm` et annulés en mode `reduced`.
 */
export function computeParallaxOffset(normX, normY, motion = 'dynamic') {
  if (motion === 'reduced') {
    return { bgX: 0, bgY: 0, heroX: 0, heroY: 0, frameX: 0, frameY: 0 };
  }
  const scale = motion === 'calm' ? 0.4 : 1;
  const nx = clampUnit(normX);
  const ny = clampUnit(normY);
  return {
    bgX: roundOffset(-nx * 10 * scale),
    bgY: roundOffset(-ny * 10 * scale),
    heroX: roundOffset(nx * 15 * scale),
    heroY: roundOffset(ny * 10 * scale),
    frameX: roundOffset(nx * 5 * scale),
    frameY: roundOffset(ny * 5 * scale),
  };
}

function buildElementMeta(element) {
  const parts = [];
  if (typeof element?.infos?.artist === 'string' && element.infos.artist.trim()) {
    parts.push(element.infos.artist.trim());
  }
  if (Number.isFinite(element?.infos?.year)) {
    parts.push(String(Math.trunc(element.infos.year)));
  }
  if (parts.length > 0) return parts.join(' · ');
  return typeof element?.kind === 'string' && element.kind.trim() ? element.kind.trim() : '';
}

/**
 * Extrait jusqu’à `maxCards` cartes d’aperçu sûres depuis un `ThemePageLevel`
 * (`elements` ou `groups`) en filtrant les URLs d’images via `isSafeImageUrl`.
 */
export function extractSpotlightCards(level, maxCards = DEFAULT_MAX_SPOTLIGHT) {
  if (!level || typeof level !== 'object') return [];
  const limit = Number.isFinite(maxCards) && maxCards > 0 ? Math.trunc(maxCards) : 0;
  if (limit <= 0) return [];

  const cards = [];
  if (level.kind === 'elements' && Array.isArray(level.elements)) {
    for (const el of level.elements) {
      if (cards.length >= limit) break;
      if (!el || typeof el !== 'object' || el.id === undefined || el.id === null) continue;
      const id = String(el.id).trim();
      if (!id) continue;
      const name = typeof el.name === 'string' && el.name.trim() ? el.name.trim() : id;
      const poster = el.images?.poster;
      const background = el.images?.background;
      const image = isSafeImageUrl(poster)
        ? poster.trim()
        : (isSafeImageUrl(background) ? background.trim() : null);
      cards.push({
        kind: 'element',
        id,
        name,
        image,
        meta: buildElementMeta(el),
        element: el,
      });
    }
    return cards;
  }

  if (level.kind === 'groups' && Array.isArray(level.groups)) {
    for (const grp of level.groups) {
      if (cards.length >= limit) break;
      if (!grp || typeof grp !== 'object' || grp.ref === undefined || grp.ref === null) continue;
      const ref = String(grp.ref).trim();
      if (!ref) continue;
      const name = typeof grp.name === 'string' && grp.name.trim() ? grp.name.trim() : ref;
      const count = Number.isFinite(grp.count) ? Math.max(0, Math.trunc(grp.count)) : 0;
      cards.push({
        kind: 'group',
        ref,
        name,
        count,
        group: grp,
      });
    }
    return cards;
  }

  return [];
}

function buildMonogram(name) {
  if (typeof name !== 'string' || !name.trim()) return '✦';
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const first = Array.from(words[0])[0] ?? '';
    const second = Array.from(words[1])[0] ?? '';
    return `${first}${second}`.toUpperCase();
  }
  const chars = Array.from(words[0]);
  return chars.slice(0, 2).join('').toUpperCase() || '✦';
}

function findExistingElement(root, doc, id) {
  const fromRoot = root?.querySelector?.(`#${id}`) ?? null;
  if (fromRoot) return fromRoot;
  if ((root?.children?.length ?? 0) > 0 && typeof doc?.getElementById === 'function') {
    return doc.getElementById(id) ?? null;
  }
  return null;
}

function buildStageDom(root, doc) {
  const existingRail = findExistingElement(root, doc, 'pillar-rail');
  const existingPlateA = findExistingElement(root, doc, 'hero-plate-a');
  const existingStrip = findExistingElement(root, doc, 'spotlight-strip');

  if (existingRail && existingPlateA && existingStrip) {
    return {
      pillarRail: existingRail,
      pillarIndicator: findExistingElement(root, doc, 'pillar-ink-indicator'),
      pillarList: findExistingElement(root, doc, 'pillar-list'),
      pillarEmpty: findExistingElement(root, doc, 'pillar-empty'),
      heroStage: findExistingElement(root, doc, 'hero-stage'),
      heroFrame: findExistingElement(root, doc, 'hero-frame'),
      plateA: existingPlateA,
      plateB: findExistingElement(root, doc, 'hero-plate-b'),
      heroKanji: findExistingElement(root, doc, 'hero-kanji'),
      heroCrest: findExistingElement(root, doc, 'hero-crest'),
      heroKicker: findExistingElement(root, doc, 'hero-kicker'),
      heroCount: findExistingElement(root, doc, 'hero-count'),
      heroTitle: findExistingElement(root, doc, 'hero-title'),
      heroExploreBtn: findExistingElement(root, doc, 'hero-explore-btn'),
      heroExploreLabel: findExistingElement(root, doc, 'hero-explore-label'),
      spotlightSection: root.querySelector?.('.sumi-spotlight-section') ?? null,
      spotlightHeading: findExistingElement(root, doc, 'spotlight-heading'),
      spotlightStatus: findExistingElement(root, doc, 'spotlight-status'),
      spotlightStrip: existingStrip,
      spotlightEmpty: findExistingElement(root, doc, 'spotlight-empty'),
    };
  }

  const el = (tag, className, attrs = {}) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'text') node.textContent = v;
      else if (k === 'hidden') node.hidden = Boolean(v);
      else node.setAttribute(k, String(v));
    }
    return node;
  };

  const layout = el('div', 'sumi-emakimono-layout');

  const railWrap = el('aside', 'sumi-pillar-rail-wrap', { 'data-i18n-aria': 'home.collections' });
  const pillarRail = el('div', 'sumi-pillar-rail', { id: 'pillar-rail' });
  const pillarIndicator = el('div', 'sumi-pillar-ink-indicator', { id: 'pillar-ink-indicator', 'aria-hidden': 'true' });
  const sashImg = el('img', 'sumi-pillar-sash-img', { src: SVG_ORNAMENTS.brushSash, alt: '' });
  pillarIndicator.append(sashImg);
  const pillarList = el('div', 'sumi-pillar-list', { id: 'pillar-list' });
  pillarRail.append(pillarIndicator, pillarList);

  const pillarEmpty = el('p', 'sumi-empty sumi-pillar-empty', {
    id: 'pillar-empty',
    'data-i18n': 'home.emptyLibrary',
    hidden: true,
    text: 'No items in the library yet.',
  });
  railWrap.append(pillarRail, pillarEmpty);

  const heroStage = el('div', 'sumi-hero-stage', { id: 'hero-stage' });
  const heroFrame = el('figure', 'sumi-hero-frame sumi-glass', { id: 'hero-frame' });

  for (const pos of ['is-tl', 'is-tr', 'is-bl', 'is-br']) {
    heroFrame.append(el('img', `sumi-corner-ornament ${pos}`, {
      src: SVG_ORNAMENTS.cornerBracket,
      alt: '',
      'aria-hidden': 'true',
      width: 28,
      height: 28,
    }));
  }

  const viewport = el('div', 'sumi-hero-viewport');
  const plateA = el('img', 'sumi-hero-plate is-active', {
    id: 'hero-plate-a',
    src: CATEGORY_ASSETS.default.hero,
    alt: '',
    decoding: 'async',
  });
  const plateB = el('img', 'sumi-hero-plate', {
    id: 'hero-plate-b',
    src: CATEGORY_ASSETS.default.hero,
    alt: '',
    decoding: 'async',
  });
  const scrim = el('div', 'sumi-hero-scrim', { 'aria-hidden': 'true' });
  const sheen = el('div', 'sumi-cyber-sheen', { 'aria-hidden': 'true' });
  const slash = el('img', 'sumi-hero-slash', {
    src: SVG_ORNAMENTS.brushSlash,
    alt: '',
    'aria-hidden': 'true',
  });
  const heroKanji = el('span', 'sumi-hero-kanji-watermark', {
    id: 'hero-kanji',
    'aria-hidden': 'true',
    text: '〇一',
  });
  viewport.append(plateA, plateB, scrim, sheen, slash, heroKanji);

  const plaque = el('div', 'sumi-hero-plaque');
  const plaqueMeta = el('div', 'sumi-hero-plaque-meta');
  const heroCrest = el('img', 'sumi-crest-icon', {
    id: 'hero-crest',
    src: CATEGORY_ASSETS.default.crest,
    alt: '',
    width: 34,
    height: 34,
  });
  const heroKicker = el('span', 'sumi-kicker', {
    id: 'hero-kicker',
    'data-i18n': 'home.spotlight',
    text: 'Spotlight',
  });
  const sep = el('span', 'sumi-telemetry-sep', { 'aria-hidden': 'true', text: '·' });
  const heroCount = el('span', 'sumi-stage-subcount', { id: 'hero-count' });
  plaqueMeta.append(heroCrest, heroKicker, sep, heroCount);

  const plaqueMain = el('div', 'sumi-hero-plaque-main');
  const titleGroup = el('div', 'sumi-hero-title-group');
  const heroTitle = el('h2', 'sumi-hero-title', {
    id: 'hero-title',
    'data-i18n': 'home.explore',
    text: 'Explore',
  });
  const heroSash = el('img', 'sumi-brush-sash sumi-hero-sash', {
    src: SVG_ORNAMENTS.brushSash,
    alt: '',
    'aria-hidden': 'true',
  });
  titleGroup.append(heroTitle, heroSash);

  const heroExploreBtn = el('button', 'sumi-btn sumi-btn-primary sumi-hero-cta', {
    id: 'hero-explore-btn',
    type: 'button',
  });
  const btnDot = el('span', 'sumi-hanko-dot', { 'aria-hidden': 'true' });
  const heroExploreLabel = el('span', '', {
    id: 'hero-explore-label',
    'data-i18n': 'home.openCollection',
    text: 'Open collection',
  });
  heroExploreBtn.append(btnDot, heroExploreLabel);
  plaqueMain.append(titleGroup, heroExploreBtn);
  plaque.append(plaqueMeta, plaqueMain);
  heroFrame.append(viewport, plaque);

  const divider = el('img', 'sumi-ink-divider sumi-stage-divider', {
    src: SVG_ORNAMENTS.inkDivider,
    alt: '',
    'aria-hidden': 'true',
  });

  const spotlightSection = el('section', 'sumi-spotlight-section', { 'aria-labelledby': 'spotlight-heading' });
  const spotlightHeader = el('header', 'sumi-spotlight-header');
  const headingGroup = el('div', 'sumi-spotlight-heading-group');
  const headingDot = el('span', 'sumi-hanko-dot', { 'aria-hidden': 'true' });
  const spotlightHeading = el('h3', 'sumi-spotlight-heading', {
    id: 'spotlight-heading',
    'data-i18n': 'home.spotlight',
    text: 'Spotlight',
  });
  headingGroup.append(headingDot, spotlightHeading);
  const spotlightStatus = el('span', 'sumi-spotlight-status', { id: 'spotlight-status' });
  spotlightHeader.append(headingGroup, spotlightStatus);

  const spotlightStrip = el('div', 'sumi-spotlight-strip', { id: 'spotlight-strip', role: 'list' });
  const spotlightEmpty = el('p', 'sumi-empty sumi-spotlight-empty', {
    id: 'spotlight-empty',
    'data-i18n': 'media.empty',
    hidden: true,
    text: 'No items to show.',
  });
  spotlightSection.append(spotlightHeader, spotlightStrip, spotlightEmpty);

  heroStage.append(heroFrame, divider, spotlightSection);
  layout.append(railWrap, heroStage);
  root.replaceChildren?.(layout);

  return {
    pillarRail,
    pillarIndicator,
    pillarList,
    pillarEmpty,
    heroStage,
    heroFrame,
    plateA,
    plateB,
    heroKanji,
    heroCrest,
    heroKicker,
    heroCount,
    heroTitle,
    heroExploreBtn,
    heroExploreLabel,
    spotlightSection,
    spotlightHeading,
    spotlightStatus,
    spotlightStrip,
    spotlightEmpty,
  };
}

/**
 * Crée et pilote la scène d’accueil Emakimono dans `#home-stage`.
 */
export function createHomeStage({
  root = null,
  doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  win = typeof window !== 'undefined' ? window : null,
  t: initialT = (key) => key,
  settings: initialSettings = DEFAULT_SETTINGS,
  audio = null,
  inkCanvas = null,
  loadLevel = null,
  onSelectChannel = null,
  onSaveLastChannel = null,
  onOpenChannel = null,
  onOpenElement = null,
  onEditElement = null,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  wheelCooldownMs = DEFAULT_WHEEL_COOLDOWN_MS,
  maxSpotlightCards = DEFAULT_MAX_SPOTLIGHT,
  now = () => Date.now(),
  setTimeoutFn = (...args) => globalThis.setTimeout(...args),
  clearTimeoutFn = (id) => globalThis.clearTimeout(id),
} = {}) {
  const stageRoot = root ?? doc?.getElementById?.('home-stage') ?? null;
  if (!stageRoot || !doc) {
    return {
      setChannels: () => null,
      selectIndex: () => null,
      getActiveChannel: () => null,
      getActiveOrigin: () => ({ x: 640, y: 360, color: CATEGORY_ASSETS.default.accent }),
      setSettings: () => {},
      setTranslator: () => {},
      setInteractive: () => {},
      invalidateCache: () => {},
      focusActive: () => {},
      handleKey: () => false,
      handlePad: () => false,
      destroy: () => {},
    };
  }

  const dom = buildStageDom(stageRoot, doc);

  let translate = typeof initialT === 'function' ? initialT : (key) => key;
  let settings = normalizeSettings(initialSettings);
  let channels = [];
  let activeIndex = 0;
  let activeChannel = null;
  let lastSavedId = null;
  let focusZone = 'pillars';
  let spotlightIndex = 0;
  let spotlightCards = [];
  let pillarButtons = [];
  let sectionMarkers = [];
  let spotlightButtons = [];
  let interactive = true;
  let destroyed = false;
  let syncingFocus = false;

  let activePlateLayer = 'a';
  let currentHeroSrc = null;

  const spotlightCache = new Map();
  let spotlightTimer = null;
  let spotlightRun = 0;
  let parallaxTimer = null;
  let lastWheelAt = -Infinity;

  function clearSpotlightTimer() {
    if (spotlightTimer !== null) {
      clearTimeoutFn(spotlightTimer);
      spotlightTimer = null;
    }
  }

  function clearParallaxTimer() {
    if (parallaxTimer !== null) {
      clearTimeoutFn(parallaxTimer);
      parallaxTimer = null;
    }
  }

  function applyParallax(normX, normY) {
    const offset = computeParallaxOffset(normX, normY, settings.motion);
    const rootStyle = stageRoot.style;
    if (!rootStyle || typeof rootStyle.setProperty !== 'function') return;
    rootStyle.setProperty('--sumi-px', `${offset.bgX}px`);
    rootStyle.setProperty('--sumi-py', `${offset.bgY}px`);
    rootStyle.setProperty('--sumi-hero-x', `${offset.heroX}px`);
    rootStyle.setProperty('--sumi-hero-y', `${offset.heroY}px`);
    rootStyle.setProperty('--sumi-frame-x', `${offset.frameX}px`);
    rootStyle.setProperty('--sumi-frame-y', `${offset.frameY}px`);
  }

  function kickNavigationParallax(normX, normY) {
    if (settings.motion === 'reduced') {
      applyParallax(0, 0);
      return;
    }
    applyParallax(normX, normY);
    clearParallaxTimer();
    parallaxTimer = setTimeoutFn(() => {
      parallaxTimer = null;
      if (!destroyed) applyParallax(0, 0);
    }, PARALLAX_SETTLE_MS);
  }

  function updatePillarIndicator() {
    const indicator = dom.pillarIndicator;
    if (!indicator) return;
    if (channels.length === 0 || !pillarButtons[activeIndex]) {
      indicator.hidden = true;
      return;
    }
    indicator.hidden = false;
    const btn = pillarButtons[activeIndex];
    const hasMetrics = Number.isFinite(btn.offsetHeight) && btn.offsetHeight > 0;
    let y = activeIndex * 56;
    if (hasMetrics) {
      const btnTop = Number(btn.offsetTop) || 0;
      const listOffset = dom.pillarList && btn.offsetParent === dom.pillarList
        ? (Number(dom.pillarList.offsetTop) || 0)
        : 0;
      y = btnTop + listOffset;
    }
    const h = hasMetrics ? btn.offsetHeight : 48;
    indicator.style?.setProperty?.('--indicator-y', `${y}px`);
    indicator.style?.setProperty?.('--indicator-h', `${h}px`);
  }

  function updateFocusStyles() {
    pillarButtons.forEach((btn, idx) => {
      const isActive = idx === activeIndex;
      const dist = Math.abs(idx - activeIndex);
      const depth = dist === 0 ? '0' : dist === 1 ? '1' : dist === 2 ? '2' : 'far';
      btn.setAttribute('data-depth', depth);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.classList?.toggle('is-active', isActive);
      const isFocused = isActive && focusZone === 'pillars';
      btn.classList?.toggle('is-focused', isFocused);
      btn.classList?.toggle('sumi-card-focus', isFocused);
    });

    spotlightButtons.forEach((btn, idx) => {
      const isFocused = focusZone === 'spotlight' && idx === spotlightIndex;
      btn.classList?.toggle('is-focused', isFocused);
      btn.classList?.toggle('sumi-card-focus', isFocused);
    });

    stageRoot.setAttribute?.('data-focus-zone', focusZone);
  }

  function formatCardMeta(card) {
    if (card.kind === 'group') {
      return formatCount(translate, 'home.itemCountOne', 'home.itemCount', card.count);
    }
    const el = card.element;
    if (el?.unavailable) {
      return translate('media.unavailable');
    }
    const artist = typeof el?.infos?.artist === 'string' && el.infos.artist.trim()
      ? el.infos.artist.trim()
      : null;
    const year = Number.isFinite(el?.infos?.year) ? String(Math.trunc(el.infos.year)) : null;
    const kindKey = el?.kind ? `kind.${el.kind}` : null;
    const kindRaw = kindKey ? translate(kindKey) : null;
    const kindLabel = kindRaw && kindRaw !== kindKey ? kindRaw : (el?.kind ?? '');

    if (artist && year) return `${artist} · ${year}`;
    if (artist) return artist;
    if (year && kindLabel) return `${year} · ${kindLabel}`;
    if (year) return year;
    return kindLabel || card.meta || '';
  }

  function updateHeroCount(channel) {
    if (!dom.heroCount) return;
    if (!channel) {
      dom.heroCount.textContent = '';
      return;
    }
    if (typeof channel.count === 'number') {
      dom.heroCount.textContent = formatCount(translate, 'home.itemCountOne', 'home.itemCount', channel.count);
      return;
    }
    const cached = spotlightCache.get(channel.id);
    if (cached && Number.isFinite(cached.total)) {
      dom.heroCount.textContent = formatCount(translate, 'home.itemCountOne', 'home.itemCount', cached.total);
      return;
    }
    dom.heroCount.textContent = `${channel.index} / ${channels.length}`;
  }

  function renderHero(channel) {
    const asset = channel ? channel.asset : CATEGORY_ASSETS.default;
    const kanji = channel ? channel.kanji : '〇〇';

    if (dom.heroKanji) dom.heroKanji.textContent = kanji;
    if (dom.heroCrest) dom.heroCrest.src = asset.crest;

    if (dom.heroTitle) {
      if (channel) {
        dom.heroTitle.removeAttribute?.('data-i18n');
        dom.heroTitle.textContent = channel.name;
      } else {
        dom.heroTitle.setAttribute?.('data-i18n', 'home.explore');
        dom.heroTitle.textContent = translate('home.explore');
      }
    }

    if (dom.heroExploreBtn) {
      dom.heroExploreBtn.disabled = !channel;
    }

    updateHeroCount(channel);

    const plateA = dom.plateA;
    const plateB = dom.plateB;
    if (!plateA || !plateB) return;

    const nextSrc = asset.hero;
    const altText = channel ? channel.name : 'Sumi Pastel';

    if (!currentHeroSrc) {
      plateA.src = nextSrc;
      plateA.alt = altText;
      plateA.classList?.add('is-active');
      plateB.classList?.remove('is-active');
      activePlateLayer = 'a';
      currentHeroSrc = nextSrc;
      return;
    }

    if (nextSrc !== currentHeroSrc) {
      const incoming = activePlateLayer === 'a' ? plateB : plateA;
      const outgoing = activePlateLayer === 'a' ? plateA : plateB;
      incoming.src = nextSrc;
      incoming.alt = altText;
      incoming.classList?.add('is-active');
      outgoing.classList?.remove('is-active');
      activePlateLayer = activePlateLayer === 'a' ? 'b' : 'a';
      currentHeroSrc = nextSrc;
      return;
    }

    const currentPlate = activePlateLayer === 'a' ? plateA : plateB;
    currentPlate.alt = altText;
  }

  function renderSpotlightCards(cards, { loading = false, channel = activeChannel } = {}) {
    spotlightCards = Array.isArray(cards) ? cards : [];
    spotlightButtons = [];
    dom.spotlightStrip?.replaceChildren?.();

    if (dom.spotlightSection) {
      dom.spotlightSection.setAttribute?.('data-loading', String(Boolean(loading)));
    }
    dom.spotlightStrip?.setAttribute?.('aria-busy', String(Boolean(loading)));

    if (loading) {
      if (dom.spotlightStatus) dom.spotlightStatus.textContent = translate('media.loading');
      if (dom.spotlightEmpty) dom.spotlightEmpty.hidden = true;
      updateFocusStyles();
      return;
    }

    if (dom.spotlightStatus) {
      dom.spotlightStatus.textContent = '';
    }

    if (spotlightCards.length === 0) {
      if (dom.spotlightEmpty) {
        dom.spotlightEmpty.textContent = translate('media.empty');
        dom.spotlightEmpty.hidden = false;
      }
      if (focusZone === 'spotlight') {
        focusZone = 'pillars';
      }
      spotlightIndex = 0;
      updateFocusStyles();
      return;
    }

    if (dom.spotlightEmpty) dom.spotlightEmpty.hidden = true;
    spotlightIndex = Math.max(0, Math.min(spotlightIndex, spotlightCards.length - 1));

    const crestSrc = channel?.asset?.crest ?? CATEGORY_ASSETS.default.crest;

    spotlightCards.forEach((card, idx) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'sumi-spotlight-card sumi-glass';
      btn.setAttribute('data-spotlight-index', String(idx));
      btn.setAttribute('data-card-kind', card.kind);
      btn.setAttribute('role', 'listitem');
      if (card.kind === 'element' && card.element?.unavailable) {
        btn.setAttribute('data-unavailable', 'true');
      }

      const media = doc.createElement('div');
      media.className = 'sumi-spotlight-media';

      const fallback = doc.createElement('div');
      fallback.className = 'sumi-spotlight-fallback';
      const mono = doc.createElement('span');
      mono.className = 'sumi-spotlight-monogram';
      mono.textContent = buildMonogram(card.name);
      const crest = doc.createElement('img');
      crest.className = 'sumi-spotlight-crest';
      crest.src = crestSrc;
      crest.alt = '';
      crest.width = 24;
      crest.height = 24;
      fallback.append(mono, crest);

      if (card.kind === 'element' && card.image) {
        fallback.hidden = true;
        const poster = doc.createElement('img');
        poster.className = 'sumi-spotlight-poster';
        poster.src = card.image;
        poster.alt = card.name;
        poster.loading = 'lazy';
        poster.decoding = 'async';
        poster.addEventListener('error', () => {
          poster.hidden = true;
          fallback.hidden = false;
        });
        media.append(poster, fallback);
      } else {
        media.append(fallback);
      }

      const sheen = doc.createElement('span');
      sheen.className = 'sumi-spotlight-sheen';
      sheen.setAttribute('aria-hidden', 'true');
      media.append(sheen);

      const body = doc.createElement('div');
      body.className = 'sumi-spotlight-body';
      const title = doc.createElement('span');
      title.className = 'sumi-spotlight-title';
      title.textContent = card.name;
      const meta = doc.createElement('span');
      meta.className = 'sumi-spotlight-meta';
      meta.textContent = formatCardMeta(card);
      body.append(title, meta);

      btn.append(media, body);

      btn.addEventListener('focus', () => {
        if (destroyed || syncingFocus) return;
        focusZone = 'spotlight';
        spotlightIndex = idx;
        updateFocusStyles();
      });

      btn.addEventListener('click', () => {
        if (destroyed || !interactive) return;
        focusZone = 'spotlight';
        spotlightIndex = idx;
        updateFocusStyles();
        activateSpotlightCard(idx);
      });

      spotlightButtons.push(btn);
      dom.spotlightStrip?.append(btn);
    });

    updateFocusStyles();
  }

  function scheduleSpotlightLoad(channel) {
    spotlightRun += 1;
    clearSpotlightTimer();

    if (!channel || typeof loadLevel !== 'function') {
      renderSpotlightCards([], { loading: false, channel });
      return;
    }

    if (spotlightCache.has(channel.id)) {
      const cached = spotlightCache.get(channel.id);
      renderSpotlightCards(cached.cards, { loading: false, channel });
      updateHeroCount(channel);
      return;
    }

    const runId = spotlightRun;
    const targetChannel = channel;
    renderSpotlightCards([], { loading: true, channel: targetChannel });

    spotlightTimer = setTimeoutFn(async () => {
      spotlightTimer = null;
      if (destroyed || runId !== spotlightRun) return;
      try {
        const level = await loadLevel(targetChannel.id);
        if (destroyed || runId !== spotlightRun) return;
        const cards = extractSpotlightCards(level, maxSpotlightCards);
        const total = Number.isFinite(level?.total) ? level.total : cards.length;
        spotlightCache.set(targetChannel.id, { level, cards, total });
        if (activeChannel?.id === targetChannel.id) {
          renderSpotlightCards(cards, { loading: false, channel: targetChannel });
          updateHeroCount(targetChannel);
        }
      } catch {
        if (destroyed || runId !== spotlightRun) return;
        if (activeChannel?.id === targetChannel.id) {
          renderSpotlightCards([], { loading: false, channel: targetChannel });
        }
      }
    }, Math.max(0, debounceMs));
  }

  function triggerOriginRipple(targetEl, color) {
    if (!inkCanvas) return;
    const rect = typeof targetEl?.getBoundingClientRect === 'function' ? targetEl.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) {
      inkCanvas.triggerRipple(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, color);
      return;
    }
    const origin = getActiveOrigin();
    inkCanvas.triggerRipple(origin.x, origin.y, color ?? origin.color);
  }

  function getActiveOrigin() {
    const targetEl = focusZone === 'spotlight' && spotlightButtons[spotlightIndex]
      ? spotlightButtons[spotlightIndex]
      : (pillarButtons[activeIndex] ?? dom.heroExploreBtn ?? stageRoot);
    const rect = typeof targetEl?.getBoundingClientRect === 'function' ? targetEl.getBoundingClientRect() : null;
    const x = rect && Number.isFinite(rect.left) ? rect.left + (Number(rect.width) || 0) * 0.5 : (win?.innerWidth || 1280) * 0.5;
    const y = rect && Number.isFinite(rect.top) ? rect.top + (Number(rect.height) || 0) * 0.5 : (win?.innerHeight || 720) * 0.5;
    const color = activeChannel?.asset?.accent ?? CATEGORY_ASSETS.default.accent;
    return { x, y, color };
  }

  function focusElementSafely(el) {
    if (!el || typeof el.focus !== 'function') return;
    syncingFocus = true;
    try {
      el.focus({ preventScroll: false });
    } finally {
      syncingFocus = false;
    }
  }

  function focusActive() {
    if (destroyed) return;
    updatePillarIndicator();
    if (focusZone === 'spotlight' && spotlightButtons[spotlightIndex]) {
      focusElementSafely(spotlightButtons[spotlightIndex]);
    } else if (pillarButtons[activeIndex]) {
      focusElementSafely(pillarButtons[activeIndex]);
    } else {
      focusElementSafely(dom.heroExploreBtn);
    }
  }

  function openActiveChannel(group = null) {
    if (!activeChannel || destroyed) return;
    onOpenChannel?.(activeChannel, group);
  }

  function activateSpotlightCard(idx) {
    const card = spotlightCards[idx];
    if (!card || destroyed) return;
    if (card.kind === 'element') {
      onOpenElement?.(card.element);
    } else if (card.kind === 'group') {
      openActiveChannel(card.group);
    }
  }

  function editSpotlightCard(idx) {
    const card = spotlightCards[idx];
    if (!card || card.kind !== 'element' || destroyed) return false;
    onEditElement?.(card.element);
    return true;
  }

  function renderPillars() {
    pillarButtons = [];
    sectionMarkers = [];
    dom.pillarList?.replaceChildren?.();

    const hasChannels = channels.length > 0;
    if (dom.pillarEmpty) dom.pillarEmpty.hidden = hasChannels;
    if (dom.pillarRail) dom.pillarRail.hidden = !hasChannels;
    if (!hasChannels) {
      updatePillarIndicator();
      return;
    }

    const hasPages = channels.some((c) => !c.isList);
    const hasLists = channels.some((c) => c.isList);
    let renderedSection = null;

    channels.forEach((channel, idx) => {
      const sectionKey = channel.isList ? 'lists' : 'pages';
      if (hasPages && hasLists && sectionKey !== renderedSection) {
        renderedSection = sectionKey;
        const marker = doc.createElement('div');
        marker.className = 'sumi-pillar-section-label';
        marker.setAttribute('role', 'presentation');
        marker.setAttribute('data-section', sectionKey);
        marker.setAttribute('data-i18n', `home.${sectionKey}`);
        marker.textContent = translate(`home.${sectionKey}`);
        sectionMarkers.push({ el: marker, key: `home.${sectionKey}` });
        dom.pillarList?.append(marker);
      }

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'sumi-pillar-btn';
      btn.setAttribute('data-channel-id', channel.id);
      btn.setAttribute('data-channel-index', String(idx));
      btn.setAttribute('aria-pressed', String(idx === activeIndex));

      const kanji = doc.createElement('span');
      kanji.className = 'sumi-pillar-kanji';
      kanji.textContent = channel.kanji;

      const crest = doc.createElement('img');
      crest.className = 'sumi-pillar-crest';
      crest.src = channel.asset.crest;
      crest.alt = '';
      crest.width = 22;
      crest.height = 22;

      const title = doc.createElement('span');
      title.className = 'sumi-pillar-name';
      title.textContent = channel.name;

      btn.append(kanji, crest, title);

      if (typeof channel.count === 'number') {
        const countPill = doc.createElement('span');
        countPill.className = 'sumi-pillar-count';
        countPill.textContent = String(channel.count);
        btn.append(countPill);
      }

      const hanko = doc.createElement('span');
      hanko.className = 'sumi-pillar-hanko';
      hanko.setAttribute('aria-hidden', 'true');
      btn.append(hanko);

      btn.addEventListener('pointerenter', (event) => {
        if (destroyed || !interactive || event?.pointerType === 'touch') return;
        if (idx !== activeIndex || focusZone !== 'pillars') {
          focusZone = 'pillars';
          selectIndex(idx, { sound: 'move', ripple: false, save: true, focusDom: false });
        }
      });

      btn.addEventListener('focus', () => {
        if (destroyed || syncingFocus) return;
        focusZone = 'pillars';
        if (idx !== activeIndex) {
          selectIndex(idx, { sound: 'move', ripple: false, save: true, focusDom: false });
        } else {
          updateFocusStyles();
        }
      });

      btn.addEventListener('click', () => {
        if (destroyed || !interactive) return;
        focusZone = 'pillars';
        if (idx === activeIndex) {
          updateFocusStyles();
          openActiveChannel(null, btn);
        } else {
          selectIndex(idx, { sound: 'select', ripple: true, save: true, focusDom: true });
        }
      });

      pillarButtons.push(btn);
      dom.pillarList?.append(btn);
    });

    updateFocusStyles();
    updatePillarIndicator();
  }

  function selectIndex(nextIndex, {
    sound = 'move',
    ripple = true,
    save = true,
    focusDom = false,
    momentum = 0,
    notify = false,
    forceSpotlight = false,
  } = {}) {
    if (destroyed) return null;
    if (channels.length === 0) {
      activeIndex = 0;
      activeChannel = null;
      renderHero(null);
      renderSpotlightCards([], { loading: false, channel: null });
      updatePillarIndicator();
      updateFocusStyles();
      if (notify) onSelectChannel?.(null, 0);
      return null;
    }

    const targetIndex = stepIndex(nextIndex, 0, channels.length);
    const prevId = activeChannel?.id ?? null;
    activeIndex = targetIndex;
    activeChannel = channels[targetIndex];
    const changed = prevId !== activeChannel.id;

    if (changed && focusZone === 'spotlight') {
      focusZone = 'pillars';
      spotlightIndex = 0;
    }

    updateFocusStyles();
    updatePillarIndicator();
    pillarButtons[activeIndex]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    renderHero(activeChannel);

    if (changed || notify) {
      onSelectChannel?.(activeChannel, activeIndex);
    }

    if (save && activeChannel.id !== lastSavedId) {
      lastSavedId = activeChannel.id;
      onSaveLastChannel?.(activeChannel.id);
    }

    if (sound === 'select') {
      audio?.playSelect?.();
    } else if (sound === 'move' && changed) {
      audio?.playMove?.(activeIndex);
    }

    if (ripple && (changed || sound === 'select')) {
      triggerOriginRipple(pillarButtons[activeIndex], activeChannel.asset.accent);
    }

    if (momentum !== 0) {
      kickNavigationParallax(0, momentum > 0 ? 0.55 : -0.55);
    }

    if (focusDom) {
      focusElementSafely(pillarButtons[activeIndex]);
    }

    if (changed || forceSpotlight || !spotlightCache.has(activeChannel.id)) {
      scheduleSpotlightLoad(activeChannel);
    }

    return activeChannel;
  }

  function stepChannel(delta, opts = {}) {
    if (channels.length === 0) return null;
    const nextIdx = stepIndex(activeIndex, delta, channels.length);
    return selectIndex(nextIdx, {
      sound: 'move',
      ripple: true,
      save: true,
      focusDom: true,
      momentum: delta,
      ...opts,
    });
  }

  function enterSpotlight() {
    if (spotlightCards.length === 0) return false;
    focusZone = 'spotlight';
    spotlightIndex = 0;
    updateFocusStyles();
    audio?.playMove?.(activeIndex + 1);
    triggerOriginRipple(spotlightButtons[0], activeChannel?.asset?.accent);
    kickNavigationParallax(0.35, 0);
    focusElementSafely(spotlightButtons[0]);
    return true;
  }

  function returnToPillars({ step = 0, playBack = true } = {}) {
    focusZone = 'pillars';
    if (step !== 0) {
      stepChannel(step, { focusDom: true });
      return true;
    }
    updateFocusStyles();
    if (playBack) audio?.playBack?.();
    kickNavigationParallax(-0.25, 0);
    focusElementSafely(pillarButtons[activeIndex]);
    return true;
  }

  function stepSpotlight(delta) {
    if (spotlightCards.length === 0) return false;
    if (delta < 0 && spotlightIndex === 0) {
      return returnToPillars({ playBack: true });
    }
    const nextIdx = Math.max(0, Math.min(spotlightCards.length - 1, spotlightIndex + delta));
    if (nextIdx !== spotlightIndex) {
      spotlightIndex = nextIdx;
      updateFocusStyles();
      audio?.playMove?.(nextIdx);
      triggerOriginRipple(spotlightButtons[nextIdx], activeChannel?.asset?.accent);
      kickNavigationParallax(delta > 0 ? 0.35 : -0.35, 0);
      focusElementSafely(spotlightButtons[nextIdx]);
    }
    return true;
  }

  function setChannels(pages, lists, { preferredId = null, invalidate = false } = {}) {
    if (destroyed) return [];
    const prevId = activeChannel?.id ?? null;
    channels = buildHomeChannels(pages, lists);

    if (invalidate) {
      spotlightCache.clear();
    }

    if (channels.length === 0) {
      activeIndex = 0;
      activeChannel = null;
      renderPillars();
      selectIndex(0, { sound: 'none', ripple: false, save: false, notify: true });
      return channels;
    }

    const targetId = preferredId ?? prevId;
    const foundIdx = targetId ? channels.findIndex((c) => c.id === targetId) : -1;
    const nextIdx = foundIdx >= 0 ? foundIdx : Math.min(activeIndex, channels.length - 1);

    if (preferredId && foundIdx >= 0) {
      lastSavedId = channels[foundIdx].id;
    }

    activeIndex = nextIdx;
    activeChannel = null;
    renderPillars();
    selectIndex(nextIdx, {
      sound: 'none',
      ripple: false,
      save: false,
      notify: true,
      forceSpotlight: true,
    });
    return channels;
  }

  function handleKey(event) {
    if (destroyed || !interactive || channels.length === 0 || !event) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;

    const targetTag = event.target?.tagName?.toLowerCase?.();
    if (targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select' || event.target?.isContentEditable) {
      return false;
    }

    const rawKey = typeof event.key === 'string' ? event.key : '';
    const lowerKey = rawKey.toLowerCase();

    if (event.target && event.target === dom.heroExploreBtn && (rawKey === 'Enter' || rawKey === ' ')) {
      return false;
    }

    if (focusZone === 'spotlight') {
      if (rawKey === 'ArrowRight' || lowerKey === 'd') {
        event.preventDefault?.();
        return stepSpotlight(1);
      }
      if (rawKey === 'ArrowLeft' || lowerKey === 'a') {
        event.preventDefault?.();
        return stepSpotlight(-1);
      }
      if (rawKey === 'ArrowUp' || lowerKey === 'w') {
        event.preventDefault?.();
        return returnToPillars({ step: -1, playBack: false });
      }
      if (rawKey === 'ArrowDown' || lowerKey === 's') {
        event.preventDefault?.();
        return returnToPillars({ step: 1, playBack: false });
      }
      if (rawKey === 'Enter' || rawKey === ' ') {
        event.preventDefault?.();
        if (event.repeat) return true;
        activateSpotlightCard(spotlightIndex);
        return true;
      }
      if (lowerKey === 'e') {
        event.preventDefault?.();
        if (event.repeat) return true;
        return editSpotlightCard(spotlightIndex);
      }
      if (rawKey === 'Escape' || rawKey === 'Backspace') {
        event.preventDefault?.();
        if (event.repeat) return true;
        return returnToPillars({ playBack: true });
      }
      return false;
    }

    if (rawKey === 'ArrowDown' || lowerKey === 's') {
      event.preventDefault?.();
      stepChannel(1);
      return true;
    }
    if (rawKey === 'ArrowUp' || lowerKey === 'w') {
      event.preventDefault?.();
      stepChannel(-1);
      return true;
    }
    if (DIGIT_KEYS.has(rawKey)) {
      const idx = Number(rawKey) - 1;
      if (idx < channels.length) {
        event.preventDefault?.();
        selectIndex(idx, {
          sound: 'move',
          ripple: true,
          save: true,
          focusDom: true,
          momentum: idx >= activeIndex ? 1 : -1,
        });
        return true;
      }
      return false;
    }
    if (rawKey === 'Home') {
      event.preventDefault?.();
      selectIndex(0, { sound: 'move', ripple: true, save: true, focusDom: true, momentum: -1 });
      return true;
    }
    if (rawKey === 'End') {
      event.preventDefault?.();
      selectIndex(channels.length - 1, { sound: 'move', ripple: true, save: true, focusDom: true, momentum: 1 });
      return true;
    }
    if (rawKey === 'ArrowRight' || lowerKey === 'd') {
      if (spotlightCards.length > 0) {
        event.preventDefault?.();
        return enterSpotlight();
      }
      return false;
    }
    if (rawKey === 'Enter' || rawKey === ' ') {
      event.preventDefault?.();
      if (event.repeat) return true;
      openActiveChannel(null, pillarButtons[activeIndex]);
      return true;
    }

    return false;
  }

  function handlePad(button, repeat = false) {
    if (destroyed || !interactive || channels.length === 0 || !button) return false;

    if (focusZone === 'spotlight') {
      if (button === 'right') return stepSpotlight(1);
      if (button === 'left') return stepSpotlight(-1);
      if (button === 'up' || button === 'lb') return returnToPillars({ step: -1, playBack: false });
      if (button === 'down' || button === 'rb') return returnToPillars({ step: 1, playBack: false });
      if (button === 'a') {
        if (repeat) return false;
        activateSpotlightCard(spotlightIndex);
        return true;
      }
      if (button === 'x') {
        if (repeat) return false;
        return editSpotlightCard(spotlightIndex);
      }
      if (button === 'b') {
        if (repeat) return false;
        return returnToPillars({ playBack: true });
      }
      return false;
    }

    if (button === 'down' || button === 'rb') {
      stepChannel(1);
      return true;
    }
    if (button === 'up' || button === 'lb') {
      stepChannel(-1);
      return true;
    }
    if (button === 'right') {
      return enterSpotlight();
    }
    if (button === 'a') {
      if (repeat) return false;
      openActiveChannel(null, pillarButtons[activeIndex]);
      return true;
    }
    return false;
  }

  const handlePointerMove = (event) => {
    if (destroyed || !interactive || settings.motion === 'reduced') return;
    const rect = typeof stageRoot.getBoundingClientRect === 'function' ? stageRoot.getBoundingClientRect() : null;
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    clearParallaxTimer();
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    applyParallax(nx, ny);
  };

  const handlePointerLeave = () => {
    if (destroyed) return;
    clearParallaxTimer();
    applyParallax(0, 0);
  };

  const handleWheel = (event) => {
    if (destroyed || !interactive || channels.length <= 1 || !event) return;
    const absY = Math.abs(Number(event.deltaY) || 0);
    const absX = Math.abs(Number(event.deltaX) || 0);
    if (absY < 4 && absX < 4) return;
    const currentNow = now();
    if (currentNow - lastWheelAt < wheelCooldownMs) return;
    lastWheelAt = currentNow;
    const rawDelta = absY >= absX ? Number(event.deltaY) : Number(event.deltaX);
    event.preventDefault?.();
    if (focusZone === 'spotlight') {
      focusZone = 'pillars';
    }
    stepChannel(rawDelta > 0 ? 1 : -1, { focusDom: false });
  };

  const handleExploreClick = () => {
    if (destroyed || !interactive || !activeChannel) return;
    openActiveChannel(null, dom.heroExploreBtn);
  };

  stageRoot.addEventListener?.('pointermove', handlePointerMove, { passive: true });
  stageRoot.addEventListener?.('pointerleave', handlePointerLeave, { passive: true });
  stageRoot.addEventListener?.('wheel', handleWheel, { passive: false });
  dom.heroExploreBtn?.addEventListener?.('click', handleExploreClick);

  return {
    setChannels,
    selectIndex,
    getActiveChannel: () => activeChannel,
    getActiveOrigin,
    setSettings(next) {
      if (destroyed) return;
      settings = normalizeSettings(next);
      if (settings.motion === 'reduced') {
        clearParallaxTimer();
        applyParallax(0, 0);
      }
    },
    setTranslator(nextT) {
      if (destroyed) return;
      translate = typeof nextT === 'function' ? nextT : (key) => key;
      applyTranslations(stageRoot, translate);
      if (dom.heroKicker) dom.heroKicker.textContent = translate('home.spotlight');
      if (dom.spotlightHeading) dom.spotlightHeading.textContent = translate('home.spotlight');
      if (dom.heroExploreLabel) dom.heroExploreLabel.textContent = translate('home.openCollection');
      if (dom.pillarEmpty) dom.pillarEmpty.textContent = translate('home.emptyLibrary');
      for (const marker of sectionMarkers) {
        marker.el.textContent = translate(marker.key);
      }
      renderHero(activeChannel);
      if (spotlightCache.has(activeChannel?.id)) {
        renderSpotlightCards(spotlightCache.get(activeChannel.id).cards, { loading: false, channel: activeChannel });
      } else if (spotlightCards.length > 0) {
        renderSpotlightCards(spotlightCards, { loading: false, channel: activeChannel });
      } else if (dom.spotlightSection?.getAttribute?.('data-loading') === 'true') {
        if (dom.spotlightStatus) dom.spotlightStatus.textContent = translate('media.loading');
      } else if (dom.spotlightEmpty && !dom.spotlightEmpty.hidden) {
        dom.spotlightEmpty.textContent = translate('media.empty');
      }
    },
    setInteractive(nextInteractive) {
      if (destroyed) return;
      interactive = Boolean(nextInteractive);
      stageRoot.setAttribute?.('data-interactive', String(interactive));
      if (interactive) {
        updatePillarIndicator();
      }
    },
    invalidateCache(channelId = null, { reload = true } = {}) {
      if (destroyed) return;
      if (typeof channelId === 'string' && channelId) {
        spotlightCache.delete(channelId);
      } else {
        spotlightCache.clear();
      }
      if (reload && activeChannel && (!channelId || channelId === activeChannel.id)) {
        scheduleSpotlightLoad(activeChannel);
      }
    },
    focusActive,
    handleKey,
    handlePad,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearSpotlightTimer();
      clearParallaxTimer();
      spotlightCache.clear();
      stageRoot.removeEventListener?.('pointermove', handlePointerMove);
      stageRoot.removeEventListener?.('pointerleave', handlePointerLeave);
      stageRoot.removeEventListener?.('wheel', handleWheel);
      dom.heroExploreBtn?.removeEventListener?.('click', handleExploreClick);
      pillarButtons = [];
      sectionMarkers = [];
      spotlightButtons = [];
      spotlightCards = [];
      channels = [];
      activeChannel = null;
    },
  };
}
