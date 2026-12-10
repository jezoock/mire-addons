/**
 * Point d'entrée du thème CRT 90 : poignée de main immédiate avec Mire (API v2),
 * démarrage cathodique, carrousel 3D filaire, transition zoom caméra, navigateur média VHS,
 * platine magnétoscope Hi-Fi et recherche rapide Télétexte.
 */
import { createCrtAudio } from './audio.mjs';
import { BOOT_PHASES, createBootSequence } from './boot.mjs';
import { createCarousel3D } from './carousel.mjs';
import { createMediaView } from './media-view.mjs';
import { connect, ThemeApiError } from './mire-theme-client.mjs';
import { createPlaybackDeck } from './playback.mjs';
import { createSearchOverlay } from './search.mjs';
import { applySettings, DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { t, useLanguage } from './texts.mjs';
import { createZoomTransition } from './transition.mjs';

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock', 'AltGraph']);
const LAST_CHANNEL_KEY = 'crt90.lastChannel';

const state = {
  client: null,
  visible: true,
  reducedMotion: false,
  settings: { ...DEFAULT_SETTINGS },
  channels: [],
  activeIndex: 0,
  statusTimer: null,
  clockTimer: null,
};

const els = {
  screen: document.getElementById('crt-screen'),
  warpCanvas: document.getElementById('crt-warp-canvas'),
  bootOverlay: document.getElementById('crt-boot'),
  bootCanvas: document.getElementById('crt-boot-canvas'),
  bootLabel: document.getElementById('crt-boot-label'),
  bootSignal: document.getElementById('crt-boot-signal'),
  bootSkip: document.getElementById('crt-boot-skip'),
  btnQuickSearch: document.getElementById('crt-btn-quick-search'),
  osdChannel: document.getElementById('crt-osd-channel'),
  osdItems: document.getElementById('crt-osd-items'),
  clock: document.getElementById('crt-osd-clock'),
  clockHh: document.getElementById('crt-osd-clock-hh'),
  clockMm: document.getElementById('crt-osd-clock-mm'),
  home: document.getElementById('crt-home'),
  carouselStage: document.getElementById('crt-carousel-stage'),
  carouselCanvas: document.getElementById('crt-carousel-canvas'),
  carouselPrev: document.getElementById('crt-carousel-prev'),
  carouselNext: document.getElementById('crt-carousel-next'),
  carouselOsd: document.getElementById('crt-carousel-osd'),
  carouselOpen: document.getElementById('crt-carousel-open'),
  carouselNum: document.getElementById('crt-carousel-num'),
  carouselName: document.getElementById('crt-carousel-name'),
  carouselMeta: document.getElementById('crt-carousel-meta'),
  carouselDots: document.getElementById('crt-carousel-dots'),
  carouselEmpty: document.getElementById('crt-carousel-empty'),
  media: document.getElementById('crt-media'),
  mediaBack: document.getElementById('crt-media-back'),
  mediaCrumbs: document.getElementById('crt-media-crumbs'),
  mediaCount: document.getElementById('crt-media-count'),
  mediaGrid: document.getElementById('crt-media-grid'),
  mediaEmpty: document.getElementById('crt-media-empty'),
  mediaMore: document.getElementById('crt-media-more-indicator'),
  detailTag: document.getElementById('crt-detail-tag'),
  detailVisual: document.getElementById('crt-detail-visual'),
  detailTitle: document.getElementById('crt-detail-title'),
  detailChips: document.getElementById('crt-detail-chips'),
  detailOverview: document.getElementById('crt-detail-overview'),
  detailOpen: document.getElementById('crt-detail-open'),
  detailEdit: document.getElementById('crt-detail-edit'),
  mediaHint: document.getElementById('crt-media-hint'),
  vcrRoot: document.getElementById('crt-osd-bottom'),
  vcrMode: document.getElementById('crt-vcr-mode'),
  vcrState: document.getElementById('crt-vcr-state'),
  vcrCounter: document.getElementById('crt-vcr-counter'),
  vcrDuration: document.getElementById('crt-vcr-duration'),
  vcrTitle: document.getElementById('crt-vcr-title'),
  vcrProgressFill: document.getElementById('crt-vcr-progress-fill'),
  vcrVol: document.getElementById('crt-vcr-vol'),
  vcrPrev: document.getElementById('crt-vcr-prev'),
  vcrRew: document.getElementById('crt-vcr-rew'),
  vcrToggle: document.getElementById('crt-vcr-toggle'),
  vcrFwd: document.getElementById('crt-vcr-fwd'),
  vcrNext: document.getElementById('crt-vcr-next'),
  vcrStop: document.getElementById('crt-vcr-stop'),
  vcrVolDown: document.getElementById('crt-vcr-vol-down'),
  vcrVolUp: document.getElementById('crt-vcr-vol-up'),
  searchOverlay: document.getElementById('crt-search-overlay'),
  searchInput: document.getElementById('crt-search-input'),
  searchCount: document.getElementById('crt-search-count'),
  searchResults: document.getElementById('crt-search-results'),
  searchEmpty: document.getElementById('crt-search-empty'),
  searchClose: document.getElementById('crt-search-close'),
  searchNative: document.getElementById('crt-search-native'),
  status: document.getElementById('crt-status'),
};

const audio = createCrtAudio({ enabled: DEFAULT_SETTINGS.sound });

/** Mémorise la dernière chaîne sélectionnée dans le stockage persistant de Mire. */
function persistLastChannel(channelId) {
  if (!state.client || !channelId) return;
  void state.client.storage.set(LAST_CHANNEL_KEY, channelId).catch(() => {});
}

const carousel = createCarousel3D({
  canvas: els.carouselCanvas,
  stageEl: els.carouselStage,
  osdEl: els.carouselOsd,
  nameEl: els.carouselName,
  numEl: els.carouselNum,
  metaEl: els.carouselMeta,
  prevBtn: els.carouselPrev,
  nextBtn: els.carouselNext,
  dotsEl: els.carouselDots,
  getPhosphor: () => state.settings.phosphor,
  t,
  onChange: (channel, index) => {
    state.activeIndex = index;
    renderOsd();
    audio.playChannelTick();
    persistLastChannel(channel?.id);
  },
  onActivate: (channel, index) => {
    audio.unlock();
    if (channel) openChannelWithZoom(channel, index);
  },
});

const transition = createZoomTransition({
  canvas: els.warpCanvas,
  homeEl: els.home,
  mediaEl: els.media,
  carousel,
  audio,
  getPhosphor: () => state.settings.phosphor,
  getReducedMotion: () => state.reducedMotion,
});

const mediaView = createMediaView({
  rootEl: els.media,
  backBtn: els.mediaBack,
  crumbsEl: els.mediaCrumbs,
  countEl: els.mediaCount,
  gridEl: els.mediaGrid,
  emptyEl: els.mediaEmpty,
  moreEl: els.mediaMore,
  detailTagEl: els.detailTag,
  detailVisualEl: els.detailVisual,
  detailTitleEl: els.detailTitle,
  detailChipsEl: els.detailChips,
  detailOverviewEl: els.detailOverview,
  detailOpenBtn: els.detailOpen,
  detailEditBtn: els.detailEdit,
  detailHintEl: els.mediaHint,
  client: {
    pages: {
      level: (...args) => state.client?.pages.level(...args),
    },
    elements: {
      open: (...args) => state.client?.elements.open(...args),
      edit: (...args) => state.client?.elements.edit(...args),
    },
  },
  audio,
  t,
  onStatus: showStatus,
  onReportError: reportApiError,
  onExitToHome: exitToHomeWithZoom,
});

const playbackDeck = createPlaybackDeck({
  rootEl: els.vcrRoot,
  modeEl: els.vcrMode,
  stateEl: els.vcrState,
  counterEl: els.vcrCounter,
  durationEl: els.vcrDuration,
  titleEl: els.vcrTitle,
  progressFillEl: els.vcrProgressFill,
  volTextEl: els.vcrVol,
  prevBtn: els.vcrPrev,
  rewBtn: els.vcrRew,
  toggleBtn: els.vcrToggle,
  fwdBtn: els.vcrFwd,
  nextBtn: els.vcrNext,
  stopBtn: els.vcrStop,
  volDownBtn: els.vcrVolDown,
  volUpBtn: els.vcrVolUp,
  client: {
    playback: {
      state: () => state.client?.playback.state(),
      control: (...args) => state.client?.playback.control(...args),
    },
  },
  audio,
  t,
  onReportError: reportApiError,
});

const searchOverlay = createSearchOverlay({
  overlayEl: els.searchOverlay,
  inputEl: els.searchInput,
  countEl: els.searchCount,
  resultsEl: els.searchResults,
  emptyEl: els.searchEmpty,
  closeBtn: els.searchClose,
  nativeSearchBtn: els.searchNative,
  client: {
    search: (...args) => state.client?.search(...args),
    elements: {
      open: (...args) => state.client?.elements.open(...args),
    },
    screens: {
      open: (...args) => state.client?.screens.open(...args),
    },
  },
  audio,
  t,
  onStatus: showStatus,
  onReportError: reportApiError,
  onAfterOpenElement: () => {
    searchOverlay.close({ silent: true });
  },
});

const bootSeq = createBootSequence({
  overlay: els.bootOverlay,
  canvas: els.bootCanvas,
  screen: els.screen,
  labelEl: els.bootLabel,
  signalEl: els.bootSignal,
  skipBtn: els.bootSkip,
  getPhosphor: () => state.settings.phosphor,
  t,
  audio,
  onComplete: () => {
    if (!state.visible || els.home?.hidden || searchOverlay.isOpen()) return;
    if (document.activeElement === els.bootSkip || document.activeElement === document.body) {
      els.carouselOpen?.focus();
    }
  },
});

/** Formate le numéro de chaîne sur 2 chiffres pour l'affichage OSD. */
function formatChannelNumber(index) {
  return String(index + 1).padStart(2, '0');
}

/** Met en veille la boucle RAF du carrousel quand l'accueil est masqué hors transition. */
function syncCarouselVisibility() {
  const homeVisible = state.visible && (transition.isActive() || Boolean(els.home && !els.home.hidden));
  carousel.setVisible(homeVisible);
}

/** Met à jour l'horloge OSD HH:MM (le séparateur clignote via CSS). */
function renderClock() {
  if (!els.clockHh || !els.clockMm) return;
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  if (els.clockHh.textContent !== hh) els.clockHh.textContent = hh;
  if (els.clockMm.textContent !== mm) els.clockMm.textContent = mm;
  els.clock?.setAttribute('aria-label', `${hh}:${mm}`);
}

function startClock() {
  renderClock();
  if (state.clockTimer) return;
  state.clockTimer = setInterval(renderClock, 1000);
}

function stopClock() {
  if (!state.clockTimer) return;
  clearInterval(state.clockTimer);
  state.clockTimer = null;
}

/** Affiche un message d'état temporaire sans bloquer l'interface. */
function showStatus(message) {
  if (!els.status) return;
  if (state.statusTimer) clearTimeout(state.statusTimer);
  els.status.textContent = message;
  if (!message) return;
  state.statusTimer = setTimeout(() => {
    if (els.status) els.status.textContent = '';
  }, 3000);
}

/** Traduit une erreur de l'API Mire en message clair tout en ignorant le bruit `inactive`. */
function reportApiError(err) {
  if (err?.code === 'inactive') {
    showStatus('');
    return;
  }
  if (err instanceof ThemeApiError && err.code === 'not-found') {
    showStatus(t('status.notFound'));
    return;
  }
  showStatus(t('status.failed'));
}

/** Met à jour tous les libellés statiques et contrôleurs localisés. */
function applyTranslations() {
  document.title = t('title');
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.getAttribute('data-i18n');
    if (key) node.textContent = t(key);
  }
  for (const node of document.querySelectorAll('[data-i18n-aria]')) {
    const key = node.getAttribute('data-i18n-aria');
    if (key) node.setAttribute('aria-label', t(key));
  }
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    const key = node.getAttribute('data-i18n-placeholder');
    if (key) node.setAttribute('placeholder', t(key));
  }
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    const key = node.getAttribute('data-i18n-title');
    if (key) node.setAttribute('title', t(key));
  }
  carousel.refresh();
  mediaView.refreshTexts();
  playbackDeck.refreshTexts();
  searchOverlay.refreshTexts();
  renderOsd();
}

/** Met à jour l'OSD supérieur selon la chaîne sélectionnée. */
function renderOsd() {
  if (els.osdChannel) {
    els.osdChannel.textContent = t('osd.channel', { channel: formatChannelNumber(state.activeIndex) });
  }
  if (els.osdItems) {
    els.osdItems.textContent = t('osd.items', { count: state.channels.length });
  }
  const activeChannel = state.channels[state.activeIndex];
  if (els.carouselOpen && activeChannel) {
    els.carouselOpen.setAttribute('aria-label', t('carousel.openChannel', { name: activeChannel.name }));
  }
}

/** Construit la liste des chaînes en conservant `icon` pour l'association aux maillages 3D. */
function buildChannels(pages, lists) {
  const pageChannels = (pages ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    icon: p.icon ?? null,
    kind: 'page',
  }));
  const listChannels = (lists ?? []).map((l) => ({
    id: `list:${l.id}`,
    name: l.name,
    icon: 'list',
    kind: 'list',
    count: l.count,
  }));
  return [...pageChannels, ...listChannels];
}

/** Met à jour le carrousel 3D avec la liste des chaînes et restaure éventuellement une chaîne cible. */
function renderChannels(preferredId) {
  const empty = state.channels.length === 0;
  if (els.carouselEmpty) els.carouselEmpty.hidden = !empty;
  carousel.setChannels(state.channels, preferredId);
  state.activeIndex = carousel.getActiveIndex();
  renderOsd();
}

/** Charge la chaîne choisie en parallèle de la plongée caméra 3D. */
function openChannelWithZoom(channel, index = state.activeIndex) {
  if (!state.client || !channel || transition.isActive() || mediaView.isOpen()) return;
  audio.unlock();
  audio.playSelect();
  persistLastChannel(channel.id);

  void mediaView.openChannel(channel, index);
  transition.zoomIn({
    onMidpoint: () => {
      if (els.media) els.media.hidden = false;
    },
    onComplete: () => {
      syncCarouselVisibility();
      if (!searchOverlay.isOpen()) {
        mediaView.focusCurrent();
      }
    },
  });
}

/** Quitte le navigateur média en reculant dans le tunnel 3D vers la même chaîne du carrousel. */
function exitToHomeWithZoom() {
  if (transition.isActive()) return;
  mediaView.close();
  if (els.home) els.home.hidden = false;
  syncCarouselVisibility();

  transition.zoomOut({
    onMidpoint: () => {
      if (els.media) els.media.hidden = true;
    },
    onComplete: () => {
      syncCarouselVisibility();
      if (!searchOverlay.isOpen()) {
        els.carouselOpen?.focus();
      }
    },
  });
}

/** Exécute une action Mire v2 en signalant proprement les refus (`no-input`, `inactive`, etc.). */
async function invokeAction(fn) {
  if (!state.client) return;
  try {
    await fn();
  } catch (err) {
    reportApiError(err);
  }
}

/** Traite les entrées de navigation sur le carrousel 3D d'accueil. */
function handleHomeDirection(dir) {
  if (transition.isActive() || mediaView.isOpen() || searchOverlay.isOpen()) return;
  if (dir === 'left' || dir === 'up') {
    carousel.step(-1, { source: 'input' });
  } else if (dir === 'right' || dir === 'down') {
    carousel.step(1, { source: 'input' });
  } else if (dir === 'ok') {
    const ch = carousel.getActiveChannel();
    if (ch) openChannelWithZoom(ch, carousel.getActiveIndex());
  }
}

/** Saute directement vers une chaîne via les touches 1–9 (télécommande TV). */
function jumpToChannelNumber(digit) {
  if (transition.isActive() || mediaView.isOpen() || searchOverlay.isOpen()) return;
  const idx = digit - 1;
  if (idx >= 0 && idx < state.channels.length) {
    carousel.select(idx, { source: 'digit' });
  }
}

/** Traduit une touche clavier en action pour le navigateur média, ou `null`. */
function mapMediaKeyAction(event) {
  const key = event.key;
  if (key === 'ArrowLeft') return 'left';
  if (key === 'ArrowRight') return 'right';
  if (key === 'ArrowUp') return 'up';
  if (key === 'ArrowDown') return 'down';
  if (key === 'Home') return 'home';
  if (key === 'End') return 'end';
  if (key === 'PageUp') return 'pageUp';
  if (key === 'PageDown') return 'pageDown';
  if (key === 'Escape' || key === 'Backspace') return 'back';
  if (key.toLowerCase() === 'e') return 'edit';
  if (key === 'Enter' || key === ' ') {
    const btn = event.target?.closest?.('button');
    const isCard = Boolean(btn?.classList?.contains('crt-card'));
    if (!btn || isCard) return 'activate';
  }
  return null;
}

/** Traduit un bouton manette Mire en action pour le navigateur média. */
function mapMediaPadAction(button) {
  switch (button) {
    case 'left':
      return 'left';
    case 'right':
      return 'right';
    case 'up':
      return 'up';
    case 'down':
      return 'down';
    case 'a':
      return 'activate';
    case 'b':
      return 'back';
    case 'x':
      return 'edit';
    case 'lb':
    case 'lt':
      return 'pageUp';
    case 'rb':
    case 'rt':
      return 'pageDown';
    default:
      return null;
  }
}

/** Vérifie si un raccourci clavier appartient au cœur de Mire (à ne jamais intercepter). */
function isCoreShortcut(event) {
  if (event.key === 'F11' || event.key === 'F12') return true;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'e') return true;
  return false;
}

function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function wireDomInteractions() {
  document.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

  els.bootOverlay?.addEventListener('click', (event) => {
    event.stopPropagation();
    audio.unlock();
    if (bootSeq.isActive()) bootSeq.skip();
  });

  els.btnQuickSearch?.addEventListener('click', () => {
    audio.unlock();
    if (bootSeq.isActive() || transition.isActive()) return;
    searchOverlay.open();
  });

  els.carouselOpen?.addEventListener('click', () => {
    audio.unlock();
    const ch = carousel.getActiveChannel();
    if (ch) openChannelWithZoom(ch, carousel.getActiveIndex());
  });

  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', () => {
      audio.unlock();
      audio.playSelect();
      const screen = btn.getAttribute('data-screen');
      if (screen) void invokeAction(() => state.client?.screens.open(screen));
    });
  }

  document.addEventListener('keydown', (event) => {
    audio.unlock();
    if (isCoreShortcut(event)) return;

    // Toute touche non-modificatrice passe le boot et consomme l'événement pour éviter un clic fantôme.
    if (bootSeq.isActive()) {
      if (MODIFIER_KEYS.has(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      bootSeq.skip();
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (transition.isActive()) {
      event.preventDefault();
      return;
    }

    if (event.key === 'MediaPlayPause') {
      event.preventDefault();
      void playbackDeck.control('toggle');
      return;
    }

    if (searchOverlay.isOpen()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        searchOverlay.handleAction('close');
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        searchOverlay.handleAction('down');
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        searchOverlay.handleAction('up');
      } else if (event.key === 'Enter') {
        if (event.target !== els.searchClose && event.target !== els.searchNative) {
          event.preventDefault();
          searchOverlay.handleAction('activate');
        }
      }
      return;
    }

    if (event.key === '/' && !isEditableTarget(event.target)) {
      event.preventDefault();
      searchOverlay.open();
      return;
    }

    if (mediaView.isOpen()) {
      const action = mapMediaKeyAction(event);
      if (action && mediaView.handleAction(action)) {
        event.preventDefault();
      }
      return;
    }

    const lower = event.key.toLowerCase();
    if (event.key === 'ArrowLeft' || lower === 'a') {
      event.preventDefault();
      handleHomeDirection('left');
    } else if (event.key === 'ArrowRight' || lower === 'd') {
      event.preventDefault();
      handleHomeDirection('right');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      handleHomeDirection('up');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      handleHomeDirection('down');
    } else if (event.key === 'Enter' || event.key === ' ') {
      const btn = event.target?.closest?.('button');
      const isOtherButton = Boolean(btn && btn !== els.carouselOpen);
      if (!isOtherButton) {
        event.preventDefault();
        handleHomeDirection('ok');
      }
    } else if (/^[1-9]$/.test(event.key)) {
      jumpToChannelNumber(Number(event.key));
    }
  });
}

/** Recharge les chaînes (pages + listes) et actualise le navigateur média s'il est ouvert. */
async function refreshLibrary() {
  if (!state.client) return;
  const [pages, lists] = await Promise.all([state.client.pages.list(), state.client.lists.list()]);
  state.channels = buildChannels(pages, lists);
  renderChannels();

  if (mediaView.isOpen()) {
    const currentId = mediaView.getState().channel?.id;
    const nextIdx = currentId ? state.channels.findIndex((c) => c.id === currentId) : -1;
    if (nextIdx >= 0) {
      await mediaView.refreshCurrentLevel(state.channels[nextIdx], nextIdx);
    } else {
      exitToHomeWithZoom();
    }
  }
}

/** Recharge les réglages du thème et applique les attributs visuels et audio correspondants. */
async function refreshSettings() {
  if (!state.client) return;
  const raw = await state.client.settings.get();
  state.settings = applySettings(document.documentElement, normalizeSettings(raw));
  audio.setEnabled(state.settings.sound);
  carousel.refresh();
}

/** Initialise la connexion Mire v2 dès la première image, puis déclenche le boot CRT. */
async function boot() {
  document.body.dataset.bootState = 'pending';
  applySettings(document.documentElement, DEFAULT_SETTINGS);
  useLanguage(document.documentElement.lang || 'en');
  applyTranslations();
  startClock();
  wireDomInteractions();
  showStatus(t('status.connecting'));

  try {
    const client = await connect();
    state.client = client;

    const infoPromise = client.app.info();
    const settingsPromise = client.settings.get();
    const pagesPromise = client.pages.list();
    const listsPromise = client.lists.list();
    const playbackPromise = client.playback.state();
    const savedChannelPromise = client.storage.get(LAST_CHANNEL_KEY).catch(() => null);

    const [info, rawSettings] = await Promise.all([infoPromise, settingsPromise]);
    const lang = useLanguage(info.language);
    document.documentElement.lang = lang;
    state.settings = applySettings(document.documentElement, normalizeSettings(rawSettings));
    audio.setEnabled(state.settings.sound);
    applyTranslations();

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    state.reducedMotion = Boolean(motionQuery?.matches);
    carousel.setReducedMotion(state.reducedMotion);
    motionQuery?.addEventListener?.('change', (ev) => {
      state.reducedMotion = Boolean(ev.matches);
      carousel.setReducedMotion(state.reducedMotion);
    });
    bootSeq.start({ enabled: state.settings.bootStatic, reducedMotion: state.reducedMotion });

    const [pages, lists, playback, savedChannel] = await Promise.all([
      pagesPromise,
      listsPromise,
      playbackPromise,
      savedChannelPromise,
    ]);
    state.channels = buildChannels(pages, lists);
    renderChannels(typeof savedChannel === 'string' ? savedChannel : undefined);
    playbackDeck.update(playback);
    playbackDeck.setVisible(state.visible);
    syncCarouselVisibility();
    showStatus('');

    client.on('pages.changed', () => void refreshLibrary());
    client.on('lists.changed', () => void refreshLibrary());
    client.on('language.changed', () => {
      void (async () => {
        const nextInfo = await client.app.info();
        document.documentElement.lang = useLanguage(nextInfo.language);
        applyTranslations();
        await refreshLibrary();
      })();
    });
    client.on('playback.changed', () => {
      void playbackDeck.refresh();
    });
    client.on('view.changed', (view) => {
      state.visible = Boolean(view?.visible);
      document.body.dataset.visible = String(state.visible);
      bootSeq.setVisible(state.visible);
      audio.setVisible(state.visible);
      transition.setVisible(state.visible);
      playbackDeck.setVisible(state.visible);
      syncCarouselVisibility();
      if (state.visible) {
        startClock();
        void refreshSettings();
        void playbackDeck.refresh();
        if (searchOverlay.isOpen()) {
          els.searchInput?.focus();
        } else if (mediaView.isOpen()) {
          mediaView.focusCurrent();
        }
      } else {
        stopClock();
      }
    });
    client.on('input', (input) => {
      audio.unlock();
      if (bootSeq.isActive()) {
        bootSeq.skip();
        return;
      }
      if (transition.isActive()) return;

      if (input.device === 'key' && input.key === 'MediaPlayPause') {
        void playbackDeck.control('toggle');
        return;
      }

      if (searchOverlay.isOpen()) {
        if (input.device === 'pad') {
          if (input.button === 'up') searchOverlay.handleAction('up');
          else if (input.button === 'down') searchOverlay.handleAction('down');
          else if (input.button === 'a') searchOverlay.handleAction('activate');
          else if (input.button === 'b' || input.button === 'y') searchOverlay.handleAction('close');
        } else if (input.device === 'key') {
          if (input.key === 'Escape') searchOverlay.handleAction('close');
          else if (input.key === 'ArrowUp') searchOverlay.handleAction('up');
          else if (input.key === 'ArrowDown') searchOverlay.handleAction('down');
          else if (input.key === 'Enter') searchOverlay.handleAction('activate');
        }
        return;
      }

      if ((input.device === 'pad' && input.button === 'y') || (input.device === 'key' && input.key === '/')) {
        searchOverlay.open();
        return;
      }

      if (mediaView.isOpen()) {
        if (input.device === 'pad') {
          const action = mapMediaPadAction(input.button);
          if (action) mediaView.handleAction(action);
        } else if (input.device === 'key') {
          const action = mapMediaKeyAction({ key: String(input.key || ''), target: null });
          if (action) mediaView.handleAction(action);
        }
        return;
      }

      if (input.device === 'pad') {
        if (input.button === 'left' || input.button === 'lb') handleHomeDirection('left');
        else if (input.button === 'right' || input.button === 'rb') handleHomeDirection('right');
        else if (input.button === 'up') handleHomeDirection('up');
        else if (input.button === 'down') handleHomeDirection('down');
        else if (input.button === 'a') handleHomeDirection('ok');
      } else if (input.device === 'key') {
        const lower = String(input.key || '').toLowerCase();
        if (input.key === 'ArrowLeft' || lower === 'a') handleHomeDirection('left');
        else if (input.key === 'ArrowRight' || lower === 'd') handleHomeDirection('right');
        else if (input.key === 'Enter' || input.key === ' ') handleHomeDirection('ok');
        else if (/^[1-9]$/.test(input.key)) jumpToChannelNumber(Number(input.key));
      }
    });

    document.body.dataset.visible = 'true';
    document.body.dataset.ready = 'true';
  } catch (err) {
    bootSeq.skip();
    document.body.dataset.bootState = BOOT_PHASES.DONE;
    reportApiError(err);
    document.body.dataset.ready = 'false';
  }
}

void boot();
