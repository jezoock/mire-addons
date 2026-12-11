/**
 * Navigateur média Emakimono complet de Sumi Pastel (#media-view) :
 * - modes « Galerie d’exposition » (grille multi-colonnes) et « Rouleau calligraphique » (liste large) ;
 * - panneau éditorial de détails synchronisé à l’élément ou au regroupement ciblé ;
 * - pagination paresseuse incrémentale sans reconstruction des cartes existantes ;
 * - piles de sous-groupes avec fil d’Ariane cliquable, transitions Shoji et restauration exacte via fillTo ;
 * - 3 modalités d’entrée (clavier, manette, souris/molette) et conformité CSP stricte.
 */
import { CATEGORY_ASSETS, formatKanjiIndex } from './assets.mjs';
import { describeThemeError, isSafeImageUrl } from './bridge.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { formatCount } from './texts.mjs';

const DEFAULT_PREFETCH_THRESHOLD = 16;
const DEFAULT_SCROLL_THRESHOLD_PX = 260;
const DEFAULT_GALLERY_COLUMNS = 4;
const VALID_KINDS = new Set(['file', 'site', 'game', 'program', 'stream']);
const DURATION_STRING_RE = /^(?=.*\d)(?:\d+\s*h(?:\s*\d+\s*m)?|\d+\s*m(?:\s*\d+\s*s)?|\d+\s*s)$/i;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function pad2(value) {
  const num = Number(value);
  if (Number.isFinite(num) && num >= 0) {
    return String(Math.trunc(num)).padStart(2, '0');
  }
  const clean = String(value ?? '').trim();
  return /^\d$/.test(clean) ? `0${clean}` : clean;
}

function buildMonogram(name) {
  if (typeof name !== 'string' || !name.trim()) return '✦';
  const clean = name.replace(/\s*[(\[]\d{4}[)\]]\s*$/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const a = Array.from(words[0])[0] ?? '';
    const b = Array.from(words[1])[0] ?? '';
    return `${a}${b}`.toUpperCase() || '✦';
  }
  const chars = Array.from(words[0] || clean);
  return chars.slice(0, 2).join('').toUpperCase() || '✦';
}

function normalizeStringList(value) {
  if (Array.isArray(value)) {
    const out = [];
    const seen = new Set();
    for (const entry of value) {
      if (typeof entry !== 'string') continue;
      const clean = entry.trim();
      if (!clean) continue;
      const low = clean.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      out.push(clean);
    }
    return out;
  }
  if (typeof value === 'string') {
    const out = [];
    const seen = new Set();
    for (const part of value.split(/[,;/]+/)) {
      const clean = part.trim();
      if (!clean) continue;
      const low = clean.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      out.push(clean);
    }
    return out;
  }
  return [];
}

function formatCardIndex(index) {
  const oneBased = index + 1;
  if (oneBased >= 1 && oneBased <= 99) {
    return formatKanjiIndex(oneBased);
  }
  return String(Math.max(1, oneBased)).padStart(3, '0');
}

/**
 * Indique s’il convient de précharger la tranche suivante à l’approche de la fin de liste.
 */
export function needsMoreItems(focusedIndex, itemCount, hasNext, threshold = DEFAULT_PREFETCH_THRESHOLD) {
  if (!hasNext) return false;
  const count = Number.isFinite(itemCount) ? Math.trunc(itemCount) : 0;
  if (count <= 0) return false;
  const idx = Number.isFinite(focusedIndex) ? Math.max(0, Math.trunc(focusedIndex)) : 0;
  const thr = Number.isFinite(threshold) && threshold >= 0 ? Math.trunc(threshold) : DEFAULT_PREFETCH_THRESHOLD;
  return count - 1 - idx <= thr;
}

/**
 * Déplace l’indice focalisé dans une disposition `'gallery'` (grille) ou `'scroll'` (bande 1 colonne),
 * strictement borné dans `[0, count - 1]`.
 */
export function moveIndexInLayout(index, direction, count, columns = DEFAULT_GALLERY_COLUMNS, layout = 'gallery') {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const total = Math.trunc(count);
  if (total <= 0) return 0;

  const cur = clamp(Number.isFinite(index) ? Math.trunc(index) : 0, 0, total - 1);
  const isScroll = layout === 'scroll';
  const cols = isScroll ? 1 : Math.max(1, Number.isFinite(columns) ? Math.trunc(columns) : DEFAULT_GALLERY_COLUMNS);
  const pageStep = isScroll ? 6 : cols * 3;

  switch (direction) {
    case 'left':
      return clamp(cur - 1, 0, total - 1);
    case 'right':
      return clamp(cur + 1, 0, total - 1);
    case 'up':
      return clamp(cur - cols, 0, total - 1);
    case 'down':
      return clamp(cur + cols, 0, total - 1);
    case 'home':
      return 0;
    case 'end':
      return total - 1;
    case 'pageUp':
      return clamp(cur - pageStep, 0, total - 1);
    case 'pageDown':
      return clamp(cur + pageStep, 0, total - 1);
    default:
      return cur;
  }
}

/**
 * Formate une durée (en secondes, ou chaîne déjà formatée) vers `1h 42m`, `48m` ou `4m 18s`.
 * Retourne `null` pour toute valeur invalide ou non positive.
 */
export function formatDuration(secondsOrMinutes) {
  let num = null;
  if (typeof secondsOrMinutes === 'number') {
    num = secondsOrMinutes;
  } else if (typeof secondsOrMinutes === 'string') {
    const trimmed = secondsOrMinutes.trim();
    if (!trimmed) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      num = Number(trimmed);
    } else if (DURATION_STRING_RE.test(trimmed)) {
      const nums = trimmed.match(/\d+/g)?.map(Number) ?? [];
      return nums.some((n) => n > 0) ? trimmed : null;
    } else {
      return null;
    }
  } else {
    return null;
  }

  if (!Number.isFinite(num) || num <= 0) return null;
  const totalSeconds = Math.round(num);
  if (totalSeconds <= 0) return null;

  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${secs}s`;
}

/**
 * Extrait de manière défensive toutes les métadonnées d’un `ThemeElement`,
 * en validant strictement `poster`, `background` et `logo` via `isSafeImageUrl`.
 */
export function extractElementMetadata(element, t = (k) => k) {
  const translate = typeof t === 'function' ? t : (k) => k;
  if (!element || typeof element !== 'object') {
    return {
      id: '',
      name: '',
      kind: '',
      kindLabel: '',
      poster: null,
      background: null,
      logo: null,
      year: null,
      durationText: null,
      seasonEpisode: null,
      artist: null,
      album: null,
      rating: null,
      genres: [],
      tags: [],
      overview: '',
      unavailable: false,
      monogram: '✦',
    };
  }

  const id = element.id !== undefined && element.id !== null ? String(element.id).trim() : '';
  const name = typeof element.name === 'string' && element.name.trim() ? element.name.trim() : id;
  const kind = typeof element.kind === 'string' ? element.kind.trim() : '';

  let kindLabel = '';
  if (kind) {
    const key = `kind.${kind}`;
    const resolved = VALID_KINDS.has(kind) ? translate(key) : '';
    kindLabel = resolved && resolved !== key ? resolved : kind;
  }

  const images = element.images && typeof element.images === 'object' ? element.images : {};
  const poster = isSafeImageUrl(images.poster) ? images.poster.trim() : null;
  const background = isSafeImageUrl(images.background) ? images.background.trim() : null;
  const logo = isSafeImageUrl(images.logo) ? images.logo.trim() : null;

  const infos = element.infos && typeof element.infos === 'object' && !Array.isArray(element.infos)
    ? element.infos
    : {};

  let year = null;
  if (typeof infos.year === 'number' && Number.isFinite(infos.year) && infos.year > 0) {
    year = String(Math.trunc(infos.year));
  } else if (typeof infos.year === 'string' && infos.year.trim()) {
    year = infos.year.trim();
  }

  const durationText = formatDuration(infos.duration);

  const hasSeason =
    (typeof infos.season === 'number' && Number.isFinite(infos.season) && infos.season >= 0) ||
    (typeof infos.season === 'string' && infos.season.trim() !== '');
  const hasEpisode =
    (typeof infos.episode === 'number' && Number.isFinite(infos.episode) && infos.episode >= 0) ||
    (typeof infos.episode === 'string' && infos.episode.trim() !== '');

  let seasonEpisode = null;
  if (hasSeason && hasEpisode) {
    const s = pad2(infos.season);
    const e = pad2(infos.episode);
    const formatted = translate('media.seasonEpisode', { season: s, episode: e });
    seasonEpisode = formatted && formatted !== 'media.seasonEpisode' ? formatted : `S${s} E${e}`;
  } else if (hasSeason) {
    seasonEpisode = `S${pad2(infos.season)}`;
  } else if (hasEpisode) {
    seasonEpisode = `E${pad2(infos.episode)}`;
  }

  const artist = typeof infos.artist === 'string' && infos.artist.trim() ? infos.artist.trim() : null;
  const album = typeof infos.album === 'string' && infos.album.trim() ? infos.album.trim() : null;

  let rating = null;
  if (typeof infos.rating === 'number' && Number.isFinite(infos.rating) && infos.rating > 0) {
    rating = Number.isInteger(infos.rating) ? String(infos.rating) : infos.rating.toFixed(1);
  } else if (typeof infos.rating === 'string' && infos.rating.trim()) {
    rating = infos.rating.trim();
  }

  const genres = normalizeStringList(infos.genres ?? infos.genre);
  const tags = normalizeStringList(element.tags);
  const overview = typeof infos.overview === 'string' && infos.overview.trim()
    ? infos.overview.trim()
    : (typeof infos.description === 'string' && infos.description.trim() ? infos.description.trim() : '');

  return {
    id,
    name,
    kind,
    kindLabel,
    poster,
    background,
    logo,
    year,
    durationText,
    seasonEpisode,
    artist,
    album,
    rating,
    genres,
    tags,
    overview,
    unavailable: element.unavailable === true,
    monogram: buildMonogram(name),
  };
}

function buildMediaDom(root, doc) {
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

  // Toile d'ambiance floutée en fondu croisé
  const ambient = el('div', 'sumi-media-ambient', { 'aria-hidden': 'true' });
  const ambientPlateA = el('img', 'sumi-media-ambient-img is-active', {
    id: 'media-ambient-a',
    src: CATEGORY_ASSETS.default.hero,
    alt: '',
    decoding: 'async',
  });
  const ambientPlateB = el('img', 'sumi-media-ambient-img', {
    id: 'media-ambient-b',
    src: CATEGORY_ASSETS.default.hero,
    alt: '',
    decoding: 'async',
  });
  const ambientScrim = el('div', 'sumi-media-ambient-scrim');
  ambient.append(ambientPlateA, ambientPlateB, ambientScrim);

  // En-tête calligraphique + fil d'Ariane + commutateur de vue
  const header = el('header', 'sumi-media-header sumi-glass');
  const headerLeft = el('div', 'sumi-media-header-left');
  const backBtn = el('button', 'sumi-btn sumi-pill sumi-media-back', {
    id: 'media-back-btn',
    type: 'button',
    text: 'Back',
  });
  const titleCluster = el('div', 'sumi-media-title-cluster');
  const crest = el('img', 'sumi-crest-icon sumi-media-crest', {
    id: 'media-crest',
    src: CATEGORY_ASSETS.default.crest,
    alt: '',
    width: 30,
    height: 30,
  });
  const kanji = el('span', 'sumi-media-kanji', { id: 'media-kanji', text: '〇一' });
  const titleMeta = el('div', 'sumi-media-title-meta');
  const titleRow = el('div', 'sumi-media-title-row');
  const title = el('h2', 'sumi-media-title', { id: 'media-title', text: '' });
  const count = el('span', 'sumi-media-count', { id: 'media-count', text: '' });
  titleRow.append(title, count);

  const crumbs = el('nav', 'sumi-crumbs', { id: 'media-crumbs', 'aria-label': 'All items' });
  titleMeta.append(titleRow, crumbs);
  titleCluster.append(crest, kanji, titleMeta);
  headerLeft.append(backBtn, titleCluster);

  const layoutToggle = el('div', 'sumi-layout-toggle', { role: 'group' });
  const btnGallery = el('button', 'sumi-btn sumi-pill sumi-layout-btn is-active', {
    id: 'media-layout-gallery',
    type: 'button',
    'data-layout': 'gallery',
    'aria-pressed': 'true',
    text: 'Gallery view',
  });
  const btnScroll = el('button', 'sumi-btn sumi-pill sumi-layout-btn', {
    id: 'media-layout-scroll',
    type: 'button',
    'data-layout': 'scroll',
    'aria-pressed': 'false',
    text: 'Scroll view',
  });
  layoutToggle.append(btnGallery, btnScroll);
  header.append(headerLeft, layoutToggle);

  // Espace de travail scindé : collection à gauche + panneau de détails à droite
  const workspace = el('div', 'sumi-media-workspace');
  const listWrap = el('div', 'sumi-media-list-wrap');
  const itemsGrid = el('div', 'sumi-media-grid', {
    id: 'media-items',
    'data-layout': 'gallery',
    role: 'listbox',
  });
  const emptyEl = el('p', 'sumi-empty sumi-media-empty', {
    id: 'media-empty',
    hidden: true,
    text: 'No items to show.',
  });
  const loadMoreEl = el('div', 'sumi-media-more', {
    id: 'media-load-more',
    hidden: true,
    text: 'Load more',
  });
  listWrap.append(itemsGrid, emptyEl, loadMoreEl);

  // Panneau éditorial de détails (droite)
  const detailPanel = el('aside', 'sumi-detail-panel sumi-glass', { id: 'media-detail-panel' });
  const detailPosterWrap = el('div', 'sumi-detail-poster-wrap');
  const detailPoster = el('img', 'sumi-detail-poster', {
    id: 'media-detail-poster',
    alt: '',
    loading: 'lazy',
    decoding: 'async',
    hidden: true,
  });
  const detailFallback = el('div', 'sumi-detail-fallback', { id: 'media-detail-fallback' });
  const detailMonogram = el('span', 'sumi-detail-monogram', { id: 'media-detail-monogram', text: '✦' });
  const detailCrest = el('img', 'sumi-detail-crest sumi-crest-icon', {
    id: 'media-detail-crest',
    src: CATEGORY_ASSETS.default.crest,
    alt: '',
    width: 34,
    height: 34,
  });
  detailFallback.append(detailMonogram, detailCrest);
  detailPosterWrap.append(detailPoster, detailFallback);

  detailPoster.addEventListener('error', () => {
    if (detailPoster.hidden) return;
    detailPoster.hidden = true;
    detailFallback.hidden = false;
  });

  const detailBody = el('div', 'sumi-detail-body');
  const detailHead = el('div', 'sumi-detail-head');
  const detailLogo = el('img', 'sumi-detail-logo', {
    id: 'media-detail-logo',
    alt: '',
    decoding: 'async',
    hidden: true,
  });
  const detailTitle = el('h3', 'sumi-detail-title', { id: 'media-detail-title', text: '' });
  detailHead.append(detailLogo, detailTitle);

  detailLogo.addEventListener('error', () => {
    if (detailLogo.hidden) return;
    detailLogo.hidden = true;
    detailTitle.hidden = false;
  });

  const detailBadges = el('div', 'sumi-detail-badges', { id: 'media-detail-badges' });
  const detailChips = el('div', 'sumi-detail-chips', { id: 'media-detail-chips' });
  const detailOverview = el('p', 'sumi-detail-overview', { id: 'media-detail-overview', text: '' });

  const detailActions = el('div', 'sumi-detail-actions');
  const detailOpenBtn = el('button', 'sumi-btn sumi-btn-primary', {
    id: 'media-detail-open',
    type: 'button',
    text: 'Open',
  });
  const detailEditBtn = el('button', 'sumi-btn', {
    id: 'media-detail-edit',
    type: 'button',
    text: 'Edit details',
  });
  detailActions.append(detailOpenBtn, detailEditBtn);

  detailBody.append(detailHead, detailBadges, detailChips, detailOverview, detailActions);
  detailPanel.append(detailPosterWrap, detailBody);

  workspace.append(listWrap, detailPanel);
  root.replaceChildren?.(ambient, header, workspace);

  return {
    ambient,
    ambientPlateA,
    ambientPlateB,
    header,
    backBtn,
    crest,
    kanji,
    title,
    count,
    crumbs,
    layoutToggle,
    btnGallery,
    btnScroll,
    workspace,
    listWrap,
    itemsGrid,
    emptyEl,
    loadMoreEl,
    detailPanel,
    detailPoster,
    detailFallback,
    detailMonogram,
    detailCrest,
    detailLogo,
    detailTitle,
    detailBadges,
    detailChips,
    detailOverview,
    detailOpenBtn,
    detailEditBtn,
  };
}

/**
 * Crée et pilote le navigateur média Emakimono dans `#media-view`.
 */
export function createMediaView({
  root = null,
  doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  win = typeof window !== 'undefined' ? window : null,
  t: initialT = (key) => key,
  settings: initialSettings = DEFAULT_SETTINGS,
  layout: initialLayout = 'gallery',
  audio = null,
  inkCanvas = null,
  transition = null,
  loadLevel = null,
  onOpenElement = null,
  onEditElement = null,
  onExitHome = null,
  onSaveLayout = null,
  onReportError = null,
  prefetchThreshold = DEFAULT_PREFETCH_THRESHOLD,
  scrollThresholdPx = DEFAULT_SCROLL_THRESHOLD_PX,
  columns = DEFAULT_GALLERY_COLUMNS,
  now = () => Date.now(),
} = {}) {
  const viewRoot = root ?? doc?.getElementById?.('media-view') ?? null;
  if (!viewRoot || !doc) {
    return {
      openChannel: () => Promise.resolve(null),
      refresh: () => Promise.resolve(null),
      close: () => {},
      setLayout: () => {},
      setSettings: () => {},
      setTranslator: () => {},
      setVisible: () => {},
      setInteractive: () => {},
      focusActive: () => {},
      getState: () => ({
        open: false,
        visible: true,
        interactive: false,
        loading: false,
        loadingMore: false,
        channelId: null,
        groupRef: null,
        trail: [],
        layout: 'gallery',
        itemCount: 0,
        total: 0,
        hasNext: false,
        focusedIndex: 0,
        focusedItem: null,
      }),
      handleKey: () => false,
      handlePad: () => false,
      destroy: () => {},
    };
  }

  const dom = buildMediaDom(viewRoot, doc);

  let translate = typeof initialT === 'function' ? initialT : (key) => key;
  let settings = normalizeSettings(initialSettings);
  let layout = initialLayout === 'scroll' ? 'scroll' : 'gallery';
  let visible = true;
  let interactive = true;
  let open = false;
  let destroyed = false;

  let channel = null;
  let trail = [];
  let items = [];
  let cardEls = [];
  let total = 0;
  let nextCursor = null;
  let focusedIndex = 0;
  let loading = false;
  let loadingMore = false;
  let runCounter = 0;
  let syncingFocus = false;
  let pointerSelectOnlyIdx = -1;
  let lastActivateAt = -Infinity;

  let ambientActiveLayer = 'a';
  let currentAmbientSrc = null;

  function currentGroupRef() {
    return trail.length > 0 ? trail[trail.length - 1].ref : null;
  }

  function channelAccent() {
    return channel?.asset?.accent ?? CATEGORY_ASSETS.default.accent;
  }

  function channelHero() {
    return channel?.asset?.hero ?? CATEGORY_ASSETS.default.hero;
  }

  function channelCrest() {
    return channel?.asset?.crest ?? CATEGORY_ASSETS.default.crest;
  }

  function reportErrorSafely(err) {
    if (!err) return;
    const msg = describeThemeError(err, translate);
    if (msg === null) return;
    onReportError?.(err);
  }

  function syncLayoutDom() {
    dom.itemsGrid?.setAttribute('data-layout', layout);
    const isGallery = layout === 'gallery';
    dom.btnGallery?.classList?.toggle('is-active', isGallery);
    dom.btnScroll?.classList?.toggle('is-active', !isGallery);
    dom.btnGallery?.setAttribute('aria-pressed', String(isGallery));
    dom.btnScroll?.setAttribute('aria-pressed', String(!isGallery));
  }

  function updateAmbientBackdrop(item = items[focusedIndex] ?? null) {
    const hero = channelHero();
    let targetSrc = hero;
    if (item?.kind === 'element' && item.meta) {
      targetSrc = item.meta.background || item.meta.poster || hero;
    }
    if (!isSafeImageUrl(targetSrc)) {
      targetSrc = hero;
    }

    const plateA = dom.ambientPlateA;
    const plateB = dom.ambientPlateB;
    if (!plateA || !plateB) return;

    if (!currentAmbientSrc) {
      plateA.src = targetSrc;
      plateA.classList?.add('is-active');
      plateB.classList?.remove('is-active');
      ambientActiveLayer = 'a';
      currentAmbientSrc = targetSrc;
      return;
    }

    if (targetSrc !== currentAmbientSrc) {
      const incoming = ambientActiveLayer === 'a' ? plateB : plateA;
      const outgoing = ambientActiveLayer === 'a' ? plateA : plateB;
      incoming.src = targetSrc;
      incoming.classList?.add('is-active');
      outgoing.classList?.remove('is-active');
      ambientActiveLayer = ambientActiveLayer === 'a' ? 'b' : 'a';
      currentAmbientSrc = targetSrc;
    }
  }

  function updateHeader() {
    if (dom.backBtn) {
      const backLabel = translate('nav.back');
      dom.backBtn.textContent = backLabel;
      dom.backBtn.setAttribute('aria-label', backLabel);
    }
    if (dom.btnGallery) dom.btnGallery.textContent = translate('media.viewGallery');
    if (dom.btnScroll) dom.btnScroll.textContent = translate('media.viewScroll');

    if (dom.crest) dom.crest.src = channelCrest();
    if (dom.kanji) dom.kanji.textContent = channel?.kanji ?? '〇〇';
    if (dom.title) dom.title.textContent = channel?.name ?? '';

    if (dom.count) {
      if (loading && items.length === 0) {
        dom.count.textContent = translate('media.loading');
      } else {
        const displayCount = Math.max(total, items.length);
        dom.count.textContent = formatCount(translate, 'home.itemCountOne', 'home.itemCount', displayCount);
      }
    }
  }

  function drawCrumbs() {
    if (!dom.crumbs) return;
    dom.crumbs.replaceChildren?.();
    dom.crumbs.setAttribute('aria-label', translate('media.root'));

    const atRoot = trail.length === 0;
    const rootCrumb = doc.createElement('button');
    rootCrumb.type = 'button';
    rootCrumb.className = `sumi-crumb-btn${atRoot ? ' is-current' : ''}`;
    rootCrumb.setAttribute('data-crumb-depth', '0');
    if (atRoot) rootCrumb.setAttribute('aria-current', 'page');
    rootCrumb.textContent = translate('media.root');
    rootCrumb.addEventListener('click', () => {
      if (destroyed || !interactive || !open || trail.length === 0) return;
      void jumpToCrumb(0);
    });
    dom.crumbs.append(rootCrumb);

    trail.forEach((crumb, idx) => {
      const sep = doc.createElement('span');
      sep.className = 'sumi-crumb-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '›';
      dom.crumbs.append(sep);

      const isCurrent = idx === trail.length - 1;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `sumi-crumb-btn${isCurrent ? ' is-current' : ''}`;
      btn.setAttribute('data-crumb-depth', String(idx + 1));
      if (isCurrent) btn.setAttribute('aria-current', 'page');
      btn.textContent = crumb.name;
      btn.addEventListener('click', () => {
        if (destroyed || !interactive || !open || isCurrent) return;
        void jumpToCrumb(idx + 1);
      });
      dom.crumbs.append(btn);
    });
  }

  function createBadge(text, className = 'sumi-badge') {
    const span = doc.createElement('span');
    span.className = className;
    span.textContent = text;
    return span;
  }

  function clearImageNode(img) {
    if (!img) return;
    img.hidden = true;
    img.removeAttribute?.('src');
    img.src = '';
  }

  function renderDetail(item) {
    dom.detailBadges?.replaceChildren?.();
    dom.detailChips?.replaceChildren?.();

    const crest = channelCrest();
    if (dom.detailCrest) dom.detailCrest.src = crest;

    if (!item) {
      clearImageNode(dom.detailPoster);
      if (dom.detailFallback) dom.detailFallback.hidden = false;
      if (dom.detailMonogram) dom.detailMonogram.textContent = '✦';
      clearImageNode(dom.detailLogo);
      if (dom.detailTitle) {
        dom.detailTitle.hidden = false;
        dom.detailTitle.textContent = channel?.name ?? '';
      }
      if (dom.detailOverview) {
        dom.detailOverview.textContent = loading ? translate('media.loading') : translate('media.empty');
      }
      if (dom.detailOpenBtn) {
        dom.detailOpenBtn.disabled = true;
        dom.detailOpenBtn.textContent = translate('media.open');
      }
      if (dom.detailEditBtn) {
        dom.detailEditBtn.hidden = true;
        dom.detailEditBtn.disabled = true;
      }
      updateAmbientBackdrop(null);
      return;
    }

    if (item.kind === 'group') {
      const grp = item.group;
      clearImageNode(dom.detailPoster);
      if (dom.detailFallback) dom.detailFallback.hidden = false;
      if (dom.detailMonogram) dom.detailMonogram.textContent = buildMonogram(grp.name);
      clearImageNode(dom.detailLogo);
      if (dom.detailTitle) {
        dom.detailTitle.hidden = false;
        dom.detailTitle.textContent = grp.name;
      }
      dom.detailBadges?.append(
        createBadge(translate('home.collections'), 'sumi-badge is-accent'),
        createBadge(formatCount(translate, 'home.itemCountOne', 'home.itemCount', grp.count), 'sumi-badge'),
      );
      if (dom.detailOverview) {
        dom.detailOverview.textContent = translate('home.openCollection');
      }
      if (dom.detailOpenBtn) {
        dom.detailOpenBtn.disabled = false;
        dom.detailOpenBtn.textContent = translate('home.explore');
      }
      if (dom.detailEditBtn) {
        dom.detailEditBtn.hidden = true;
        dom.detailEditBtn.disabled = true;
      }
      updateAmbientBackdrop(item);
      return;
    }

    const meta = extractElementMetadata(item.element, translate);
    item.meta = meta;

    const artUrl = meta.poster || meta.background;
    if (dom.detailMonogram) dom.detailMonogram.textContent = meta.monogram;
    if (dom.detailPoster && dom.detailFallback) {
      if (artUrl) {
        dom.detailFallback.hidden = true;
        dom.detailPoster.hidden = false;
        dom.detailPoster.alt = meta.name;
        dom.detailPoster.src = artUrl;
      } else {
        clearImageNode(dom.detailPoster);
        dom.detailFallback.hidden = false;
      }
    }

    // Logo éditorial si présent et sûr, sinon titre serif
    if (dom.detailLogo && dom.detailTitle) {
      if (meta.logo) {
        dom.detailTitle.hidden = true;
        dom.detailTitle.textContent = meta.name;
        dom.detailLogo.hidden = false;
        dom.detailLogo.alt = meta.name;
        dom.detailLogo.src = meta.logo;
      } else {
        clearImageNode(dom.detailLogo);
        dom.detailTitle.hidden = false;
        dom.detailTitle.textContent = meta.name;
      }
    }

    if (meta.kindLabel) dom.detailBadges?.append(createBadge(meta.kindLabel, 'sumi-badge is-accent'));
    if (meta.year) dom.detailBadges?.append(createBadge(meta.year));
    if (meta.durationText) dom.detailBadges?.append(createBadge(meta.durationText));
    if (meta.seasonEpisode) dom.detailBadges?.append(createBadge(meta.seasonEpisode, 'sumi-badge is-cyber'));
    if (meta.artist) dom.detailBadges?.append(createBadge(meta.artist));
    if (meta.album) dom.detailBadges?.append(createBadge(meta.album));
    if (meta.rating) dom.detailBadges?.append(createBadge(`★ ${meta.rating}`, 'sumi-badge is-gold'));
    if (meta.unavailable) dom.detailBadges?.append(createBadge(translate('media.unavailable'), 'sumi-badge is-unavailable'));

    for (const genre of meta.genres) {
      dom.detailChips?.append(createBadge(genre, 'sumi-chip is-genre'));
    }
    for (const tag of meta.tags) {
      dom.detailChips?.append(createBadge(tag, 'sumi-chip is-tag'));
    }

    if (dom.detailOverview) {
      dom.detailOverview.textContent = meta.overview || translate('media.overviewEmpty');
    }

    if (dom.detailOpenBtn) {
      dom.detailOpenBtn.disabled = false;
      dom.detailOpenBtn.textContent = translate('media.open');
    }
    if (dom.detailEditBtn) {
      dom.detailEditBtn.hidden = false;
      dom.detailEditBtn.disabled = false;
      dom.detailEditBtn.textContent = translate('media.edit');
    }

    updateAmbientBackdrop(item);
  }

  function buildCardMetaText(item) {
    if (item.kind === 'group') {
      return formatCount(translate, 'home.itemCountOne', 'home.itemCount', item.group.count);
    }
    const meta = item.meta;
    const parts = [];
    if (meta.unavailable) parts.push(translate('media.unavailable'));
    if (meta.artist) parts.push(meta.artist);
    if (meta.seasonEpisode) parts.push(meta.seasonEpisode);
    if (meta.year) parts.push(meta.year);
    if (meta.durationText) parts.push(meta.durationText);
    if (parts.length === 0 && meta.kindLabel) parts.push(meta.kindLabel);
    return parts.join(' · ');
  }

  function createItemCard(item, idx) {
    const isGroup = item.kind === 'group';
    const name = isGroup ? item.group.name : item.meta.name;
    const meta = isGroup ? null : item.meta;

    const card = doc.createElement('button');
    card.type = 'button';
    card.className = 'sumi-media-card sumi-glass';
    card.setAttribute('data-index', String(idx));
    card.setAttribute('data-item-kind', item.kind);
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', 'false');
    card.style?.setProperty?.('--card-i', String(idx % 12));
    if (meta?.unavailable) {
      card.setAttribute('data-unavailable', 'true');
    }

    const kanjiBadge = doc.createElement('span');
    kanjiBadge.className = 'sumi-media-card-kanji';
    kanjiBadge.setAttribute('aria-hidden', 'true');
    kanjiBadge.textContent = formatCardIndex(idx);

    const thumb = doc.createElement('div');
    thumb.className = 'sumi-media-thumb';

    const fallback = doc.createElement('div');
    fallback.className = 'sumi-media-fallback';
    const mono = doc.createElement('span');
    mono.className = 'sumi-media-monogram';
    mono.textContent = isGroup ? buildMonogram(name) : meta.monogram;
    const crest = doc.createElement('img');
    crest.className = 'sumi-media-card-crest sumi-crest-icon';
    crest.src = channelCrest();
    crest.alt = '';
    crest.width = 24;
    crest.height = 24;
    fallback.append(mono, crest);

    const artUrl = meta ? (meta.poster || meta.background) : null;
    if (artUrl) {
      fallback.hidden = true;
      const poster = doc.createElement('img');
      poster.className = 'sumi-media-poster';
      poster.src = artUrl;
      poster.alt = name;
      poster.loading = 'lazy';
      poster.decoding = 'async';
      poster.addEventListener('error', () => {
        poster.hidden = true;
        fallback.hidden = false;
      });
      thumb.append(poster, fallback);
    } else {
      thumb.append(fallback);
    }

    if (meta?.unavailable) {
      const unavail = doc.createElement('span');
      unavail.className = 'sumi-media-badge-unavailable';
      unavail.textContent = translate('media.unavailable');
      thumb.append(unavail);
    }

    const sheen = doc.createElement('span');
    sheen.className = 'sumi-media-sheen';
    sheen.setAttribute('aria-hidden', 'true');
    thumb.append(sheen);

    const body = doc.createElement('div');
    body.className = 'sumi-media-card-body';

    const titleEl = doc.createElement('span');
    titleEl.className = 'sumi-media-card-title';
    titleEl.textContent = name;

    const metaEl = doc.createElement('span');
    metaEl.className = 'sumi-media-card-meta';
    metaEl.textContent = buildCardMetaText(item);

    const tagsRow = doc.createElement('div');
    tagsRow.className = 'sumi-media-card-tags';
    if (meta) {
      const pills = [...meta.genres.slice(0, 2), ...meta.tags.slice(0, 2)].slice(0, 3);
      for (const pillText of pills) {
        const chip = doc.createElement('span');
        chip.className = 'sumi-media-card-tag';
        chip.textContent = pillText;
        tagsRow.append(chip);
      }
    } else {
      const grpChip = doc.createElement('span');
      grpChip.className = 'sumi-media-card-tag';
      grpChip.textContent = translate('home.collections');
      tagsRow.append(grpChip);
    }

    body.append(titleEl, metaEl, tagsRow);
    card.append(kanjiBadge, thumb, body);

    card.addEventListener('pointerdown', () => {
      if (destroyed || !interactive || !open) return;
      // Mémorise que le focus vient d'être déclenché par ce clic pour éviter d'ouvrir dès le premier clic.
      pointerSelectOnlyIdx = idx !== focusedIndex ? idx : -1;
    });

    card.addEventListener('pointercancel', () => {
      if (pointerSelectOnlyIdx === idx) pointerSelectOnlyIdx = -1;
    });

    card.addEventListener('blur', () => {
      if (pointerSelectOnlyIdx === idx) pointerSelectOnlyIdx = -1;
    });

    card.addEventListener('focus', () => {
      if (destroyed || syncingFocus || !open) return;
      if (idx !== focusedIndex) {
        selectIndex(idx, { scroll: false, focusDom: false, sound: 'move', prefetch: true });
      }
    });

    card.addEventListener('click', (event) => {
      if (destroyed || !interactive || !open) return;
      if (Number(event?.detail) >= 2) {
        pointerSelectOnlyIdx = -1;
        return;
      }
      if (pointerSelectOnlyIdx === idx) {
        pointerSelectOnlyIdx = -1;
        triggerCardRipple(card);
        return;
      }
      pointerSelectOnlyIdx = -1;
      if (idx !== focusedIndex) {
        selectIndex(idx, { scroll: true, focusDom: true, sound: 'move', ripple: true, prefetch: true });
        return;
      }
      lastActivateAt = now();
      void activateFocused();
    });

    card.addEventListener('dblclick', () => {
      if (destroyed || !interactive || !open) return;
      pointerSelectOnlyIdx = -1;
      const currentNow = now();
      if (currentNow - lastActivateAt < 350 && idx === focusedIndex) return;
      if (idx !== focusedIndex) {
        selectIndex(idx, { scroll: true, focusDom: true, sound: 'none', ripple: false, prefetch: true });
      }
      lastActivateAt = currentNow;
      void activateFocused();
    });

    return card;
  }

  function appendLevelItems(level) {
    if (!level || typeof level !== 'object') return 0;

    const newEntries = [];
    if (level.kind === 'groups' && Array.isArray(level.groups)) {
      for (const raw of level.groups) {
        if (!raw || typeof raw !== 'object' || raw.ref === undefined || raw.ref === null) continue;
        const ref = String(raw.ref).trim();
        if (!ref) continue;
        const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : ref;
        const count = Number.isFinite(raw.count) ? Math.max(0, Math.trunc(raw.count)) : 0;
        newEntries.push({
          kind: 'group',
          group: { ref, name, count },
        });
      }
    } else if (level.kind === 'elements' && Array.isArray(level.elements)) {
      for (const raw of level.elements) {
        if (!raw || typeof raw !== 'object' || raw.id === undefined || raw.id === null) continue;
        const id = String(raw.id).trim();
        if (!id) continue;
        const meta = extractElementMetadata(raw, translate);
        newEntries.push({
          kind: 'element',
          element: raw,
          meta,
        });
      }
    }

    const startIdx = items.length;
    for (let i = 0; i < newEntries.length; i += 1) {
      const idx = startIdx + i;
      const entry = newEntries[i];
      items.push(entry);
      const card = createItemCard(entry, idx);
      cardEls.push(card);
      dom.itemsGrid?.append(card);
    }

    total = Number.isFinite(level.total) ? Math.max(items.length, Math.trunc(level.total)) : items.length;
    nextCursor = typeof level.next === 'string' && level.next.length > 0 ? level.next : null;

    if (dom.emptyEl) dom.emptyEl.hidden = items.length > 0 || loading;
    updateHeader();
    return newEntries.length;
  }

  function triggerCardRipple(el) {
    if (!inkCanvas) return;
    const rect = typeof el?.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) {
      inkCanvas.triggerRipple(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, channelAccent());
    }
  }

  function focusElementSafely(el) {
    if (!el || typeof el.focus !== 'function') return;
    syncingFocus = true;
    try {
      el.focus({ preventScroll: true });
    } finally {
      syncingFocus = false;
    }
  }

  function selectIndex(nextIdx, {
    scroll = true,
    focusDom = false,
    sound = 'none',
    ripple = false,
    prefetch = false,
  } = {}) {
    if (destroyed) return;
    if (items.length === 0) {
      focusedIndex = 0;
      renderDetail(null);
      return;
    }

    const target = clamp(Math.trunc(nextIdx), 0, items.length - 1);
    const changed = target !== focusedIndex;

    const prevCard = cardEls[focusedIndex];
    if (prevCard && prevCard !== cardEls[target]) {
      prevCard.classList?.remove('is-focused', 'sumi-card-focus');
      prevCard.setAttribute?.('aria-selected', 'false');
    }

    focusedIndex = target;
    const nextCard = cardEls[target];
    if (nextCard) {
      nextCard.classList?.add('is-focused', 'sumi-card-focus');
      nextCard.setAttribute?.('aria-selected', 'true');
      if (scroll && typeof nextCard.scrollIntoView === 'function') {
        nextCard.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (focusDom) {
        focusElementSafely(nextCard);
      }
    }

    renderDetail(items[target]);

    if (sound === 'move' && changed) {
      audio?.playMove?.(target);
    }
    if (ripple && changed) {
      triggerCardRipple(nextCard);
    }

    if (prefetch && needsMoreItems(focusedIndex, items.length, Boolean(nextCursor), prefetchThreshold)) {
      void loadMore();
    }
  }

  function getGalleryColumns() {
    if (layout === 'scroll') return 1;
    if (cardEls.length >= 2) {
      const r0 = cardEls[0].getBoundingClientRect?.();
      if (r0 && r0.width > 0) {
        let count = 1;
        for (let i = 1; i < cardEls.length && i < 12; i += 1) {
          const ri = cardEls[i].getBoundingClientRect?.();
          if (ri && ri.width > 0 && Math.abs(ri.top - r0.top) <= 4 && ri.left > r0.left + 4) {
            count += 1;
          } else {
            break;
          }
        }
        if (count > 1) return count;
      }
    }
    const gridW = Number(dom.itemsGrid?.clientWidth) || Number(dom.itemsGrid?.getBoundingClientRect?.().width) || 0;
    if (gridW > 200) {
      return Math.max(1, Math.min(8, Math.floor((gridW + 16) / 195)));
    }
    return Math.max(1, Math.trunc(columns || DEFAULT_GALLERY_COLUMNS));
  }

  function resetLevelDom() {
    items = [];
    cardEls = [];
    total = 0;
    nextCursor = null;
    focusedIndex = 0;
    pointerSelectOnlyIdx = -1;
    if (dom.itemsGrid) {
      dom.itemsGrid.replaceChildren?.();
      dom.itemsGrid.setAttribute('aria-busy', String(Boolean(loading)));
    }
    if (dom.listWrap) dom.listWrap.scrollTop = 0;
    if (dom.emptyEl) dom.emptyEl.hidden = true;
    if (dom.loadMoreEl) dom.loadMoreEl.hidden = true;
  }

  async function loadMore() {
    if (destroyed || !open || !channel || typeof loadLevel !== 'function') return false;
    if (loading || loadingMore || !nextCursor) return false;

    const run = runCounter;
    const targetChannelId = channel.id;
    const groupRef = currentGroupRef();
    const cursor = nextCursor;

    loadingMore = true;
    if (dom.loadMoreEl) {
      dom.loadMoreEl.textContent = translate('media.loadMore');
      dom.loadMoreEl.hidden = false;
    }

    try {
      const level = await loadLevel(targetChannelId, groupRef, cursor);
      if (destroyed || !open || run !== runCounter) return false;
      loadingMore = false;
      if (dom.loadMoreEl) dom.loadMoreEl.hidden = true;
      if (!level) {
        nextCursor = null;
        return false;
      }
      const added = appendLevelItems(level);
      return added > 0;
    } catch (err) {
      if (destroyed || !open || run !== runCounter) return false;
      loadingMore = false;
      if (dom.loadMoreEl) dom.loadMoreEl.hidden = true;
      nextCursor = null;
      reportErrorSafely(err);
      return false;
    }
  }

  async function fillTo(targetIdx, expectedRun) {
    while (
      !destroyed &&
      open &&
      expectedRun === runCounter &&
      items.length <= targetIdx &&
      nextCursor !== null
    ) {
      const ok = await loadMore();
      if (!ok) break;
    }
  }

  function runShoji(direction, targetEl, onMidpoint) {
    if (transition?.runShojiSweep) {
      return transition.runShojiSweep({
        direction,
        accentColor: channelAccent(),
        paper: settings.paper,
        outgoingEl: targetEl,
        incomingEl: targetEl,
        onMidpoint,
      });
    }
    onMidpoint?.();
    return Promise.resolve();
  }

  async function loadLevelWithOptionalShoji({
    shojiDirection = null,
    restoreIndex = 0,
    restoreScrollTop = 0,
    focusCard = false,
  } = {}) {
    if (destroyed || !open || !channel) return null;
    const run = ++runCounter;
    const targetChannelId = channel.id;
    const groupRef = currentGroupRef();

    loading = true;
    loadingMore = false;

    const fetchPromise = typeof loadLevel === 'function'
      ? Promise.resolve().then(() => loadLevel(targetChannelId, groupRef, null))
      : Promise.resolve(null);

    let midpointReached = false;
    let settledLevel = null;
    let fetchError = null;
    let fetchDone = false;

    fetchPromise
      .then((lvl) => {
        fetchDone = true;
        settledLevel = lvl;
      })
      .catch((err) => {
        fetchDone = true;
        fetchError = err;
      });

    let resolveMidpoint = () => {};
    const midpointPromise = new Promise((resolve) => {
      resolveMidpoint = resolve;
    });

    const applyMidpoint = () => {
      midpointReached = true;
      resolveMidpoint();
      if (destroyed || !open || run !== runCounter) return;
      resetLevelDom();
      drawCrumbs();
      updateHeader();
      if (!fetchDone) {
        renderDetail(null);
      }
    };

    if (shojiDirection) {
      Promise.resolve(runShoji(shojiDirection, dom.workspace, applyMidpoint))
        .catch(() => {})
        .finally(() => {
          if (!midpointReached) applyMidpoint();
        });
    } else {
      applyMidpoint();
    }

    // Attend la fin de la requête réseau ET le point médian du Shoji (sans attendre onComplete)
    try {
      settledLevel = await fetchPromise;
      fetchDone = true;
    } catch (err) {
      fetchDone = true;
      fetchError = err;
    }

    if (!midpointReached) {
      await midpointPromise;
    }

    if (destroyed || !open || run !== runCounter) return null;

    loading = false;
    dom.itemsGrid?.setAttribute('aria-busy', 'false');

    if (fetchError) {
      if (dom.emptyEl) {
        dom.emptyEl.textContent = translate('media.empty');
        dom.emptyEl.hidden = false;
      }
      updateHeader();
      renderDetail(null);
      reportErrorSafely(fetchError);
      return null;
    }

    if (!settledLevel) {
      if (dom.emptyEl) {
        dom.emptyEl.textContent = translate('media.empty');
        dom.emptyEl.hidden = false;
      }
      updateHeader();
      renderDetail(null);
      return null;
    }

    appendLevelItems(settledLevel);

    if (restoreIndex > 0 && items.length <= restoreIndex && nextCursor !== null) {
      await fillTo(restoreIndex, run);
      if (destroyed || !open || run !== runCounter) return settledLevel;
    }

    if (items.length > 0) {
      const target = clamp(restoreIndex, 0, items.length - 1);
      selectIndex(target, { scroll: restoreScrollTop <= 0, focusDom: focusCard, sound: 'none' });
      if (restoreScrollTop > 0 && dom.listWrap) {
        dom.listWrap.scrollTop = restoreScrollTop;
      }
    } else {
      if (dom.emptyEl) {
        dom.emptyEl.textContent = translate('media.empty');
        dom.emptyEl.hidden = false;
      }
      renderDetail(null);
    }

    return settledLevel;
  }

  async function enterGroup(group) {
    if (destroyed || !open || !group?.ref) return;
    audio?.playSelect?.();
    const scrollTop = Number(dom.listWrap?.scrollTop) || 0;
    trail.push({
      ref: group.ref,
      name: group.name || group.ref,
      focusedIndex,
      scrollTop,
    });
    await loadLevelWithOptionalShoji({
      shojiDirection: 'forward',
      restoreIndex: 0,
      restoreScrollTop: 0,
      focusCard: true,
    });
  }

  async function goBack() {
    if (destroyed || !open) return;
    if (trail.length === 0) {
      audio?.playBack?.();
      onExitHome?.();
      return;
    }
    const popped = trail.pop();
    audio?.playBack?.();
    await loadLevelWithOptionalShoji({
      shojiDirection: 'back',
      restoreIndex: popped?.focusedIndex ?? 0,
      restoreScrollTop: popped?.scrollTop ?? 0,
      focusCard: true,
    });
  }

  async function jumpToCrumb(depth) {
    if (destroyed || !open) return;
    const safeDepth = Math.trunc(depth);
    if (!Number.isFinite(safeDepth) || safeDepth < 0 || safeDepth >= trail.length) return;
    const saved = trail[safeDepth];
    trail = trail.slice(0, safeDepth);
    audio?.playBack?.();
    await loadLevelWithOptionalShoji({
      shojiDirection: 'back',
      restoreIndex: saved?.focusedIndex ?? 0,
      restoreScrollTop: saved?.scrollTop ?? 0,
      focusCard: true,
    });
  }

  async function activateFocused() {
    if (destroyed || !open || items.length === 0) return false;
    const item = items[focusedIndex];
    if (!item) return false;

    if (item.kind === 'group') {
      await enterGroup(item.group);
      return true;
    }

    audio?.playOpen?.();
    triggerCardRipple(cardEls[focusedIndex]);
    if (typeof onOpenElement === 'function') {
      try {
        await onOpenElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  async function editFocused() {
    if (destroyed || !open || items.length === 0) return false;
    const item = items[focusedIndex];
    if (!item || item.kind !== 'element') return false;

    audio?.playSelect?.();
    triggerCardRipple(cardEls[focusedIndex]);
    if (typeof onEditElement === 'function') {
      try {
        await onEditElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  function setLayout(nextLayout, { animate = true } = {}) {
    if (destroyed) return;
    const normalized = nextLayout === 'scroll' ? 'scroll' : 'gallery';
    if (normalized === layout) return;
    layout = normalized;
    onSaveLayout?.(layout);

    if (animate && open && transition?.runShojiSweep) {
      void runShoji('layout', dom.listWrap, () => {
        if (!destroyed) syncLayoutDom();
      });
    } else {
      syncLayoutDom();
    }
  }

  function toggleLayout() {
    audio?.playToggle?.();
    setLayout(layout === 'gallery' ? 'scroll' : 'gallery', { animate: true });
    return true;
  }

  function moveFocus(direction) {
    if (items.length === 0) return false;
    const cols = getGalleryColumns();
    const nextIdx = moveIndexInLayout(focusedIndex, direction, items.length, cols, layout);
    if (nextIdx !== focusedIndex) {
      selectIndex(nextIdx, { scroll: true, focusDom: true, sound: 'move', ripple: true, prefetch: true });
    } else if (needsMoreItems(focusedIndex, items.length, Boolean(nextCursor), prefetchThreshold)) {
      void loadMore();
    }
    return true;
  }

  function handleKey(event) {
    if (destroyed || !interactive || !open || !event) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;

    const tag = event.target?.tagName?.toLowerCase?.();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) {
      return false;
    }

    const rawKey = typeof event.key === 'string' ? event.key : '';
    const lowerKey = rawKey.toLowerCase();

    const isHeaderOrDetailBtn =
      event.target &&
      (event.target === dom.backBtn ||
        event.target === dom.btnGallery ||
        event.target === dom.btnScroll ||
        event.target === dom.detailOpenBtn ||
        event.target === dom.detailEditBtn ||
        event.target.classList?.contains?.('sumi-crumb-btn'));
    if (isHeaderOrDetailBtn && (rawKey === 'Enter' || rawKey === ' ')) {
      return false;
    }

    if (rawKey === 'ArrowLeft' || lowerKey === 'a') {
      event.preventDefault?.();
      return moveFocus('left');
    }
    if (rawKey === 'ArrowRight' || lowerKey === 'd') {
      event.preventDefault?.();
      return moveFocus('right');
    }
    if (rawKey === 'ArrowUp' || lowerKey === 'w') {
      event.preventDefault?.();
      return moveFocus('up');
    }
    if (rawKey === 'ArrowDown' || lowerKey === 's') {
      event.preventDefault?.();
      return moveFocus('down');
    }
    if (rawKey === 'Home') {
      event.preventDefault?.();
      return moveFocus('home');
    }
    if (rawKey === 'End') {
      event.preventDefault?.();
      return moveFocus('end');
    }
    if (rawKey === 'PageUp') {
      event.preventDefault?.();
      return moveFocus('pageUp');
    }
    if (rawKey === 'PageDown') {
      event.preventDefault?.();
      return moveFocus('pageDown');
    }
    if (rawKey === 'Enter' || rawKey === ' ') {
      event.preventDefault?.();
      if (event.repeat) return true;
      void activateFocused();
      return true;
    }
    if (rawKey === 'Escape' || rawKey === 'Backspace') {
      event.preventDefault?.();
      if (event.repeat) return true;
      void goBack();
      return true;
    }
    if (lowerKey === 'e') {
      event.preventDefault?.();
      if (event.repeat) return true;
      void editFocused();
      return true;
    }
    if (lowerKey === 'l') {
      event.preventDefault?.();
      if (event.repeat) return true;
      return toggleLayout();
    }
    return false;
  }

  function handlePad(button, repeat = false) {
    if (destroyed || !interactive || !open || !button) return false;
    if (button === 'left') return moveFocus('left');
    if (button === 'right') return moveFocus('right');
    if (button === 'up') return moveFocus('up');
    if (button === 'down') return moveFocus('down');
    if (button === 'lt') return moveFocus('pageUp');
    if (button === 'rt') return moveFocus('pageDown');

    if (repeat) return false;

    if (button === 'a') {
      void activateFocused();
      return true;
    }
    if (button === 'b') {
      void goBack();
      return true;
    }
    if (button === 'x') {
      void editFocused();
      return true;
    }
    if (button === 'lb' || button === 'rb') {
      return toggleLayout();
    }
    return false;
  }

  const handleBackClick = () => {
    if (destroyed || !interactive || !open) return;
    void goBack();
  };

  const handleGalleryClick = () => {
    if (destroyed || !interactive || !open || layout === 'gallery') return;
    audio?.playToggle?.();
    setLayout('gallery', { animate: true });
  };

  const handleScrollLayoutClick = () => {
    if (destroyed || !interactive || !open || layout === 'scroll') return;
    audio?.playToggle?.();
    setLayout('scroll', { animate: true });
  };

  const handleOpenClick = () => {
    if (destroyed || !interactive || !open) return;
    void activateFocused();
  };

  const handleEditClick = () => {
    if (destroyed || !interactive || !open) return;
    void editFocused();
  };

  const handleListScroll = () => {
    if (destroyed || !open || !dom.listWrap) return;
    const scrollHeight = Number(dom.listWrap.scrollHeight) || 0;
    const scrollTop = Number(dom.listWrap.scrollTop) || 0;
    const clientHeight = Number(dom.listWrap.clientHeight) || 0;
    if (scrollHeight > 0 && scrollHeight - scrollTop - clientHeight <= scrollThresholdPx) {
      void loadMore();
    }
  };

  dom.backBtn?.addEventListener?.('click', handleBackClick);
  dom.btnGallery?.addEventListener?.('click', handleGalleryClick);
  dom.btnScroll?.addEventListener?.('click', handleScrollLayoutClick);
  dom.detailOpenBtn?.addEventListener?.('click', handleOpenClick);
  dom.detailEditBtn?.addEventListener?.('click', handleEditClick);
  dom.listWrap?.addEventListener?.('scroll', handleListScroll, { passive: true });

  syncLayoutDom();
  updateHeader();

  return {
    openChannel(nextChannel, initialGroup = null) {
      if (destroyed || !nextChannel) return Promise.resolve(null);
      channel = nextChannel;
      open = true;
      currentAmbientSrc = null;
      trail = initialGroup?.ref
        ? [{ ref: String(initialGroup.ref).trim(), name: initialGroup.name || initialGroup.ref, focusedIndex: 0, scrollTop: 0 }]
        : [];
      syncLayoutDom();
      return loadLevelWithOptionalShoji({
        shojiDirection: null,
        restoreIndex: 0,
        restoreScrollTop: 0,
        focusCard: true,
      });
    },

    refresh(nextChannel = null) {
      if (destroyed || !open || !channel) return Promise.resolve(null);
      if (nextChannel && nextChannel.id === channel.id) {
        channel = nextChannel;
      }
      const savedIndex = focusedIndex;
      const savedScrollTop = Number(dom.listWrap?.scrollTop) || 0;
      return loadLevelWithOptionalShoji({
        shojiDirection: null,
        restoreIndex: savedIndex,
        restoreScrollTop: savedScrollTop,
        focusCard: false,
      });
    },

    close() {
      if (destroyed) return;
      runCounter += 1;
      open = false;
      loading = false;
      loadingMore = false;
      trail = [];
      resetLevelDom();
      renderDetail(null);
    },

    setLayout,

    setSettings(next) {
      if (destroyed) return;
      settings = normalizeSettings(next);
    },

    setTranslator(nextT) {
      if (destroyed) return;
      translate = typeof nextT === 'function' ? nextT : (key) => key;
      updateHeader();
      drawCrumbs();
      if (dom.emptyEl && !dom.emptyEl.hidden) {
        dom.emptyEl.textContent = translate('media.empty');
      }
      if (dom.loadMoreEl && !dom.loadMoreEl.hidden) {
        dom.loadMoreEl.textContent = translate('media.loadMore');
      }
      items.forEach((item, idx) => {
        if (item.kind === 'element') {
          item.meta = extractElementMetadata(item.element, translate);
        }
        const card = cardEls[idx];
        if (!card) return;
        const metaEl = card.querySelector?.('.sumi-media-card-meta');
        if (metaEl) metaEl.textContent = buildCardMetaText(item);
        const unavail = card.querySelector?.('.sumi-media-badge-unavailable');
        if (unavail) unavail.textContent = translate('media.unavailable');
        if (item.kind === 'group') {
          const grpChip = card.querySelector?.('.sumi-media-card-tag');
          if (grpChip) grpChip.textContent = translate('home.collections');
        }
      });
      renderDetail(items[focusedIndex] ?? null);
    },

    setVisible(nextVisible) {
      if (destroyed) return;
      visible = Boolean(nextVisible);
      viewRoot.setAttribute?.('data-visible', String(visible));
    },

    setInteractive(nextInteractive) {
      if (destroyed) return;
      interactive = Boolean(nextInteractive);
      viewRoot.setAttribute?.('data-interactive', String(interactive));
    },

    focusActive() {
      if (destroyed || !open) return;
      if (cardEls[focusedIndex]) {
        focusElementSafely(cardEls[focusedIndex]);
      } else {
        focusElementSafely(dom.backBtn);
      }
    },

    getState() {
      return {
        open,
        visible,
        interactive,
        loading,
        loadingMore,
        channelId: channel?.id ?? null,
        groupRef: currentGroupRef(),
        trail: trail.map((entry) => ({ ...entry })),
        layout,
        itemCount: items.length,
        total,
        hasNext: nextCursor !== null && nextCursor !== undefined,
        focusedIndex,
        focusedItem: items[focusedIndex] ?? null,
      };
    },

    handleKey,
    handlePad,

    destroy() {
      if (destroyed) return;
      runCounter += 1;
      destroyed = true;
      open = false;
      dom.backBtn?.removeEventListener?.('click', handleBackClick);
      dom.btnGallery?.removeEventListener?.('click', handleGalleryClick);
      dom.btnScroll?.removeEventListener?.('click', handleScrollLayoutClick);
      dom.detailOpenBtn?.removeEventListener?.('click', handleOpenClick);
      dom.detailEditBtn?.removeEventListener?.('click', handleEditClick);
      dom.listWrap?.removeEventListener?.('scroll', handleListScroll);
      items = [];
      cardEls = [];
      trail = [];
      channel = null;
    },
  };
}
