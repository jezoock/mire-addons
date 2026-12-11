/**
 * Point d’entrée du thème Sumi Pastel : poignée de main v2 avec Mire,
 * coque éditoriale Emakimono, canevas aquarelle/encre, moteur audio zen-cyber,
 * moteur cinétique de transitions, scène d’accueil, navigateur média complet,
 * ruban de lecture flottant, recherche calligraphique et tiroir de tags.
 */
import {
  CATEGORY_ASSETS,
  resolvePaperBackground,
} from './assets.mjs';
import { createSoundEngine } from './audio.mjs';
import { connectMire, describeThemeError } from './bridge.mjs';
import { buildHomeChannels, createHomeStage } from './home-stage.mjs';
import { createInkCanvas } from './ink-canvas.mjs';
import { createMediaView } from './media-view.mjs';
import { createPlaybackDock } from './playback.mjs';
import { createSearchOverlay } from './search.mjs';
import { applySettings, DEFAULT_SETTINGS } from './settings.mjs';
import { createTagsDrawer } from './tags.mjs';
import { applyTranslations, createTranslator } from './texts.mjs';
import { createTransitionEngine } from './transition.mjs';

const STORAGE_LAST_CHANNEL = 'sumi.lastChannel';
const STORAGE_MEDIA_LAYOUT = 'sumi.mediaLayout';

const state = {
  mire: null,
  t: createTranslator('en'),
  settings: { ...DEFAULT_SETTINGS },
  pages: [],
  lists: [],
  tags: [],
  activeChannelId: null,
  playback: null,
  connected: false,
  visible: true,
  viewMode: 'home',
  mediaLayout: 'gallery',
  homeInteractive: true,
  activePaperLayer: 'a',
  currentPaper: null,
  clockTimer: null,
  toastTimer: null,
};

let inkCanvas = null;
let soundEngine = null;
let transitionEngine = null;
let homeStage = null;
let mediaView = null;
let playbackDock = null;
let searchOverlay = null;
let tagsDrawer = null;
let switchingOverlay = false;

function byId(id) {
  return document.getElementById(id);
}

function isCoreShortcut(event) {
  if (!event) return false;
  if (event.key === 'F11' || event.key === 'F12') return true;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && String(event.key || '').toLowerCase() === 'e') {
    return true;
  }
  return false;
}

function isEditableTarget(target) {
  const tag = target?.tagName?.toLowerCase?.();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);
}

function showToast(message, durationMs = 3600) {
  const toast = byId('sumi-toast');
  if (!toast) return;
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  if (!message) {
    toast.hidden = true;
    toast.textContent = '';
    return;
  }
  toast.textContent = message;
  toast.hidden = false;
  if (durationMs > 0) {
    state.toastTimer = setTimeout(() => {
      toast.hidden = true;
      toast.textContent = '';
      state.toastTimer = null;
    }, durationMs);
  }
}

function reportThemeError(err) {
  const message = describeThemeError(err, state.t);
  if (message) showToast(message);
}

function renderClock() {
  const clockEl = byId('sumi-clock');
  if (!clockEl) return;
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const text = `${hh}:${mm}`;
  if (clockEl.textContent !== text) {
    clockEl.textContent = text;
  }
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

function syncPaperBackdrop(paper) {
  const nextPaper = paper || DEFAULT_SETTINGS.paper;
  if (state.currentPaper === nextPaper) return;
  const src = resolvePaperBackground(nextPaper);
  const imgA = byId('paper-bg-a');
  const imgB = byId('paper-bg-b');
  if (!imgA || !imgB) return;

  if (!state.currentPaper) {
    imgA.src = src;
    imgA.classList.add('is-active');
    imgB.classList.remove('is-active');
    state.activePaperLayer = 'a';
    state.currentPaper = nextPaper;
    return;
  }

  const incoming = state.activePaperLayer === 'a' ? imgB : imgA;
  const outgoing = state.activePaperLayer === 'a' ? imgA : imgB;
  incoming.src = src;
  incoming.classList.add('is-active');
  outgoing.classList.remove('is-active');
  state.activePaperLayer = state.activePaperLayer === 'a' ? 'b' : 'a';
  state.currentPaper = nextPaper;
}

function applyCategoryVariables(asset) {
  const rootStyle = document.documentElement?.style;
  if (!rootStyle || typeof rootStyle.setProperty !== 'function') return;
  rootStyle.setProperty('--sumi-cat-accent', asset.accent);
  rootStyle.setProperty('--sumi-cat-soft', asset.accentSoft);
  rootStyle.setProperty('--sumi-cat-dark', asset.accentDark);
  rootStyle.setProperty('--sumi-cat-glow', asset.cyberGlow);
}

function triggerElementRipple(el, color) {
  if (!inkCanvas) return;
  const rect = typeof el?.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  if (rect && rect.width > 0 && rect.height > 0) {
    inkCanvas.triggerRipple(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, color);
  } else {
    inkCanvas.triggerRipple(undefined, undefined, color);
  }
}

function renderStatus() {
  const dot = byId('status-dot');
  const text = byId('status-text');
  if (dot) dot.setAttribute('data-state', state.connected ? 'ready' : 'connecting');
  if (text) {
    const key = state.connected ? 'status.ready' : 'status.connecting';
    text.setAttribute('data-i18n', key);
    text.textContent = state.t(key);
  }
}

function syncInteractiveLayers() {
  const searchOpen = Boolean(searchOverlay?.isOpen());
  const tagsOpen = Boolean(tagsDrawer?.isOpen());
  const modalOpen = searchOpen || tagsOpen;
  state.homeInteractive = state.viewMode === 'home' && !modalOpen;

  homeStage?.setInteractive(state.visible && state.homeInteractive);
  mediaView?.setVisible(state.visible);
  mediaView?.setInteractive(state.visible && state.viewMode === 'media' && !modalOpen);
  searchOverlay?.setVisible(state.visible);
  tagsDrawer?.setVisible(state.visible);
  playbackDock?.setVisible(state.visible);
}

function handleOverlayClosed() {
  syncInteractiveLayers();
  if (switchingOverlay || !state.visible) return;
  if (searchOverlay?.isOpen() || tagsDrawer?.isOpen()) return;
  if (state.viewMode === 'media') {
    mediaView?.focusActive();
  } else {
    homeStage?.focusActive();
  }
}

function openSearchOverlay() {
  if (!searchOverlay) return;
  if (tagsDrawer?.isOpen()) {
    switchingOverlay = true;
    try {
      tagsDrawer.close({ silent: true });
    } finally {
      switchingOverlay = false;
    }
  }
  searchOverlay.open();
  syncInteractiveLayers();
}

function toggleSearchOverlay() {
  if (!searchOverlay) return;
  if (searchOverlay.isOpen()) {
    searchOverlay.close();
  } else {
    openSearchOverlay();
  }
}

function openTagsDrawer() {
  if (!tagsDrawer) return;
  if (searchOverlay?.isOpen()) {
    switchingOverlay = true;
    try {
      searchOverlay.close({ silent: true });
    } finally {
      switchingOverlay = false;
    }
  }
  tagsDrawer.open();
  syncInteractiveLayers();
  if (state.mire && state.tags.length === 0) {
    void state.mire.tags.list()
      .then((tags) => {
        state.tags = Array.isArray(tags) ? tags : [];
        tagsDrawer?.setTags(state.tags);
      })
      .catch((err) => reportThemeError(err));
  }
}

function toggleTagsDrawer() {
  if (!tagsDrawer) return;
  if (tagsDrawer.isOpen()) {
    tagsDrawer.close();
  } else {
    openTagsDrawer();
  }
}

function applyAllTranslations() {
  applyTranslations(document, state.t);
  renderStatus();
  playbackDock?.setTranslator(state.t);
  searchOverlay?.setTranslator(state.t);
  tagsDrawer?.setTranslator(state.t);
  homeStage?.setTranslator(state.t);
  mediaView?.setTranslator(state.t);
}

function applyAllSettings(raw) {
  state.settings = applySettings(document.documentElement, raw);
  syncPaperBackdrop(state.settings.paper);
  inkCanvas?.setSettings(state.settings);
  soundEngine?.setEnabled(state.settings.sound);
  soundEngine?.setCyberFx(state.settings.cyberFx);
  transitionEngine?.setSettings(state.settings);
  homeStage?.setSettings(state.settings);
  mediaView?.setSettings(state.settings);
}

async function openCoreScreen(screen, triggerEl = null) {
  soundEngine?.unlock();
  soundEngine?.playSelect();
  triggerElementRipple(triggerEl, state.settings.paper === 'crepuscule' ? '#e6c686' : '#d94f47');
  if (!state.mire || !screen) return;
  showToast(null);
  try {
    await state.mire.screens.open(screen);
  } catch (err) {
    reportThemeError(err);
  }
}

async function openElementAction(element) {
  if (!element?.id) return;
  soundEngine?.unlock();
  soundEngine?.playOpen();
  if (state.viewMode === 'home' && !searchOverlay?.isOpen() && !tagsDrawer?.isOpen()) {
    const origin = homeStage?.getActiveOrigin();
    if (origin) inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
  }
  if (!state.mire) return;
  showToast(null);
  try {
    await state.mire.elements.open(element.id);
  } catch (err) {
    reportThemeError(err);
  }
}

async function editElementAction(element) {
  if (!element?.id) return;
  soundEngine?.unlock();
  soundEngine?.playSelect();
  if (state.viewMode === 'home' && !searchOverlay?.isOpen() && !tagsDrawer?.isOpen()) {
    const origin = homeStage?.getActiveOrigin();
    if (origin) inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
  }
  if (!state.mire) return;
  showToast(null);
  try {
    await state.mire.elements.edit(element.id);
  } catch (err) {
    reportThemeError(err);
  }
}

function enterMediaView(channel, initialGroup = null) {
  if (!channel) return;
  const homeEl = byId('home-stage');
  const mediaEl = byId('media-view');
  const asset = channel.asset ?? CATEGORY_ASSETS.default;
  const origin = homeStage?.getActiveOrigin();

  state.homeInteractive = false;
  homeStage?.setInteractive(false);
  mediaView?.setInteractive(false);

  applyCategoryVariables(asset);
  inkCanvas?.setCategoryTint(asset.accent);
  soundEngine?.unlock();
  soundEngine?.playSlash('in');
  if (origin) {
    inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
  }

  const swapToMedia = () => {
    state.viewMode = 'media';
    if (homeEl) homeEl.hidden = true;
    if (mediaEl) mediaEl.hidden = false;
    syncInteractiveLayers();
    void mediaView?.openChannel(channel, initialGroup);
  };

  if (transitionEngine) {
    void transitionEngine.runMenuToMedia({
      origin,
      accentColor: asset.accent,
      paper: state.settings.paper,
      outgoingEl: homeEl,
      incomingEl: mediaEl,
      onMidpoint: swapToMedia,
      onComplete: () => {
        syncInteractiveLayers();
      },
    });
  } else {
    swapToMedia();
  }
}

function exitMediaView({ animate = true } = {}) {
  if (state.viewMode !== 'media') return;
  const homeEl = byId('home-stage');
  const mediaEl = byId('media-view');
  const activeChannel = homeStage?.getActiveChannel();
  const origin = homeStage?.getActiveOrigin();
  const accentColor = activeChannel?.asset?.accent ?? CATEGORY_ASSETS.default.accent;

  mediaView?.setInteractive(false);

  const swapToHome = () => {
    state.viewMode = 'home';
    mediaView?.close();
    if (mediaEl) mediaEl.hidden = true;
    if (homeEl) homeEl.hidden = false;
    syncInteractiveLayers();
  };

  const finalizeHome = () => {
    if (state.viewMode === 'home' && state.visible && !searchOverlay?.isOpen() && !tagsDrawer?.isOpen()) {
      homeStage?.focusActive();
    }
  };

  if (animate && transitionEngine) {
    soundEngine?.unlock();
    soundEngine?.playSlash('out');
    void transitionEngine.runMediaToMenu({
      origin,
      accentColor,
      paper: state.settings.paper,
      outgoingEl: mediaEl,
      incomingEl: homeEl,
      onMidpoint: swapToHome,
      onComplete: finalizeHome,
    });
  } else {
    swapToHome();
    finalizeHome();
  }
}

async function syncActiveMediaView() {
  if (state.viewMode !== 'media' || !mediaView) return;
  const activeId = mediaView.getState().channelId;
  const channels = buildHomeChannels(state.pages, state.lists);
  const found = activeId ? channels.find((ch) => ch.id === activeId) : null;
  if (!found) {
    exitMediaView({ animate: state.visible });
    return;
  }
  applyCategoryVariables(found.asset);
  inkCanvas?.setCategoryTint(found.asset.accent);
  await mediaView.refresh(found);
}

let librarySyncRun = 0;
let playbackSyncRun = 0;
let pendingLibraryRefresh = null;
let needsLanguageRefresh = false;
let needsSpotlightInvalidation = false;

async function syncAllState({ includeLastChannel = false, invalidateSpotlight = false } = {}) {
  if (!state.mire) return;
  const libRun = ++librarySyncRun;
  const pbRun = ++playbackSyncRun;
  if (invalidateSpotlight) needsSpotlightInvalidation = true;
  const doInvalidate = needsSpotlightInvalidation;

  const [rawSettings, info, pages, lists, tags, playback, lastChannelId, storedLayout] = await Promise.all([
    state.mire.settings.get(),
    state.mire.app.info(),
    state.mire.pages.list(),
    state.mire.lists.list(),
    state.mire.tags.list().catch(() => state.tags),
    state.mire.playback.state(),
    includeLastChannel
      ? state.mire.storage.get(STORAGE_LAST_CHANNEL).catch(() => null)
      : Promise.resolve(null),
    includeLastChannel
      ? state.mire.storage.get(STORAGE_MEDIA_LAYOUT).catch(() => null)
      : Promise.resolve(null),
  ]);

  applyAllSettings(rawSettings);
  if (includeLastChannel && (storedLayout === 'gallery' || storedLayout === 'scroll')) {
    state.mediaLayout = storedLayout;
    mediaView?.setLayout(storedLayout, { animate: false });
  }

  if (pbRun === playbackSyncRun) {
    state.playback = playback;
    playbackDock?.setState(state.playback);
  }

  if (libRun !== librarySyncRun) return;

  needsLanguageRefresh = false;
  if (doInvalidate) {
    needsSpotlightInvalidation = false;
  }

  state.t = createTranslator(info?.language);
  document.documentElement.lang = state.t.lang;
  state.pages = Array.isArray(pages) ? pages : [];
  state.lists = Array.isArray(lists) ? lists : [];
  state.tags = Array.isArray(tags) ? tags : [];

  if (doInvalidate) {
    homeStage?.invalidateCache(null, { reload: false });
  }
  applyAllTranslations();
  tagsDrawer?.setTags(state.tags);

  const preferredId = includeLastChannel && typeof lastChannelId === 'string' && lastChannelId
    ? lastChannelId
    : null;
  homeStage?.setChannels(state.pages, state.lists, { preferredId });
}

async function refreshLibrary({ includeLanguage = false, invalidateSpotlight = true } = {}) {
  if (!state.mire) return;
  if (includeLanguage) needsLanguageRefresh = true;
  if (invalidateSpotlight) needsSpotlightInvalidation = true;
  const syncLang = needsLanguageRefresh;
  const doInvalidate = needsSpotlightInvalidation;
  const runId = ++librarySyncRun;
  const [info, pages, lists, tags] = await Promise.all([
    syncLang ? state.mire.app.info() : Promise.resolve(null),
    state.mire.pages.list(),
    state.mire.lists.list(),
    state.mire.tags.list().catch(() => state.tags),
  ]);
  if (runId !== librarySyncRun) return;

  if (syncLang && info) {
    state.t = createTranslator(info?.language);
    document.documentElement.lang = state.t.lang;
    needsLanguageRefresh = false;
  }
  state.pages = Array.isArray(pages) ? pages : [];
  state.lists = Array.isArray(lists) ? lists : [];
  state.tags = Array.isArray(tags) ? tags : [];

  if (doInvalidate) {
    homeStage?.invalidateCache(null, { reload: false });
    needsSpotlightInvalidation = false;
  }
  if (syncLang) {
    applyAllTranslations();
  }
  tagsDrawer?.setTags(state.tags);
  homeStage?.setChannels(state.pages, state.lists);
  if (state.viewMode === 'media') {
    await syncActiveMediaView();
  }
}

function scheduleLibraryRefresh({ includeLanguage = false, invalidateSpotlight = true } = {}) {
  if (includeLanguage) needsLanguageRefresh = true;
  if (invalidateSpotlight) needsSpotlightInvalidation = true;
  if (!pendingLibraryRefresh) {
    const batch = {
      includeLanguage: needsLanguageRefresh,
      invalidateSpotlight: needsSpotlightInvalidation,
      promise: null,
    };
    batch.promise = Promise.resolve().then(async () => {
      if (pendingLibraryRefresh === batch) {
        pendingLibraryRefresh = null;
      }
      await refreshLibrary({
        includeLanguage: batch.includeLanguage,
        invalidateSpotlight: batch.invalidateSpotlight,
      });
    });
    pendingLibraryRefresh = batch;
  } else {
    if (includeLanguage) pendingLibraryRefresh.includeLanguage = true;
    if (invalidateSpotlight) pendingLibraryRefresh.invalidateSpotlight = true;
  }
  return pendingLibraryRefresh.promise;
}

async function refreshPlayback() {
  if (!state.mire) return;
  const runId = ++playbackSyncRun;
  const playback = await state.mire.playback.state();
  if (runId !== playbackSyncRun) return;
  state.playback = playback;
  playbackDock?.setState(state.playback);
}

function bindTopbarActions() {
  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', () => {
      const screen = btn.getAttribute('data-screen');
      if (screen) void openCoreScreen(screen, btn);
    });
  }

  const searchBtn = byId('btn-search');
  searchBtn?.addEventListener('click', () => {
    soundEngine?.unlock();
    soundEngine?.playToggle();
    triggerElementRipple(searchBtn, '#2a9cb4');
    toggleSearchOverlay();
  });

  const tagsBtn = byId('btn-tags');
  tagsBtn?.addEventListener('click', () => {
    soundEngine?.unlock();
    soundEngine?.playToggle();
    triggerElementRipple(tagsBtn, '#2a9cb4');
    toggleTagsDrawer();
  });
}

function bindGlobalInputs() {
  document.addEventListener('pointerdown', () => {
    soundEngine?.unlock();
  }, { passive: true });

  window.addEventListener('keydown', (event) => {
    soundEngine?.unlock();
    if (isCoreShortcut(event)) return;
    if (!state.visible) return;

    if (event.key === 'MediaPlayPause') {
      event.preventDefault();
      if (!event.repeat) void playbackDock?.toggle();
      return;
    }

    if (searchOverlay?.isOpen()) {
      searchOverlay.handleKey(event);
      return;
    }

    if (isEditableTarget(event.target)) return;

    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === '/') {
        event.preventDefault();
        if (!event.repeat) toggleSearchOverlay();
        return;
      }
      if (event.key === 't' || event.key === 'T') {
        event.preventDefault();
        if (!event.repeat) toggleTagsDrawer();
        return;
      }
    }

    if (tagsDrawer?.isOpen()) {
      tagsDrawer.handleKey(event);
      return;
    }

    if (event.target?.closest?.('.sumi-topbar, #playback-dock, #search-overlay, #tags-drawer')) {
      return;
    }

    if (state.viewMode === 'media') {
      mediaView?.handleKey(event);
    } else if (state.homeInteractive) {
      homeStage?.handleKey(event);
    }
  });
}

function createHomeController() {
  return createHomeStage({
    root: byId('home-stage'),
    doc: document,
    win: window,
    t: state.t,
    settings: state.settings,
    audio: soundEngine,
    inkCanvas,
    loadLevel: (channelId) => (state.mire ? state.mire.pages.level(channelId) : Promise.resolve(null)),
    onSaveLastChannel: (channelId) => {
      state.activeChannelId = channelId;
      if (!state.mire || !channelId) return;
      state.mire.storage.set(STORAGE_LAST_CHANNEL, channelId).catch(() => {});
    },
    onSelectChannel: (channel) => {
      const asset = channel?.asset ?? CATEGORY_ASSETS.default;
      state.activeChannelId = channel?.id ?? null;
      applyCategoryVariables(asset);
      inkCanvas?.setCategoryTint(asset.accent);
    },
    onOpenChannel: (channel, group = null) => {
      enterMediaView(channel, group);
    },
    onOpenElement: openElementAction,
    onEditElement: editElementAction,
  });
}

function createMediaController() {
  return createMediaView({
    root: byId('media-view'),
    doc: document,
    win: window,
    t: state.t,
    settings: state.settings,
    layout: state.mediaLayout,
    audio: soundEngine,
    inkCanvas,
    transition: transitionEngine,
    loadLevel: (channelId, groupRef = null, cursor = null) => (
      state.mire ? state.mire.pages.level(channelId, groupRef, cursor) : Promise.resolve(null)
    ),
    onOpenElement: openElementAction,
    onEditElement: editElementAction,
    onExitHome: () => {
      exitMediaView({ animate: true });
    },
    onSaveLayout: (nextLayout) => {
      state.mediaLayout = nextLayout === 'scroll' ? 'scroll' : 'gallery';
      if (!state.mire) return;
      state.mire.storage.set(STORAGE_MEDIA_LAYOUT, state.mediaLayout).catch(() => {});
    },
    onReportError: reportThemeError,
  });
}

function createPlaybackController() {
  return createPlaybackDock({
    root: byId('playback-dock'),
    doc: document,
    t: state.t,
    audio: soundEngine,
    onControl: (command, value) => (
      state.mire ? state.mire.playback.control(command, value) : Promise.resolve(false)
    ),
    onReportError: reportThemeError,
  });
}

function createSearchController() {
  return createSearchOverlay({
    root: byId('search-overlay'),
    doc: document,
    t: state.t,
    audio: soundEngine,
    inkCanvas,
    onSearch: (query, opts) => (
      state.mire ? state.mire.search(query, opts) : Promise.resolve({ query, total: 0, groups: [] })
    ),
    onOpenElement: openElementAction,
    onEditElement: editElementAction,
    onOpenCoreSearch: () => {
      void openCoreScreen('search', byId('search-core-btn'));
    },
    onClose: handleOverlayClosed,
    onReportError: reportThemeError,
  });
}

function createTagsController() {
  return createTagsDrawer({
    root: byId('tags-drawer'),
    doc: document,
    t: state.t,
    audio: soundEngine,
    inkCanvas,
    onSearchTag: (tag) => (
      state.mire ? state.mire.search(tag.name, { limit: 60 }) : Promise.resolve({ query: tag.name, total: 0, groups: [] })
    ),
    onOpenElement: openElementAction,
    onEditElement: editElementAction,
    onClose: handleOverlayClosed,
    onReportError: reportThemeError,
  });
}

async function start() {
  inkCanvas = createInkCanvas({ canvas: byId('ink-canvas') });
  soundEngine = createSoundEngine();
  transitionEngine = createTransitionEngine({ canvas: byId('transition-canvas') });
  homeStage = createHomeController();
  mediaView = createMediaController();
  playbackDock = createPlaybackController();
  searchOverlay = createSearchController();
  tagsDrawer = createTagsController();

  syncInteractiveLayers();
  applyAllSettings(DEFAULT_SETTINGS);
  applyAllTranslations();
  homeStage.setChannels([], []);
  playbackDock.setState(null);
  startClock();
  inkCanvas.start();
  bindTopbarActions();
  bindGlobalInputs();

  try {
    const mire = await connectMire();
    state.mire = mire;
    state.connected = true;

    mire.on('view.changed', async (view) => {
      const visible = Boolean(view?.visible);
      state.visible = visible;
      document.body.dataset.visible = String(visible);
      inkCanvas?.setVisible(visible);
      soundEngine?.setVisible(visible);
      transitionEngine?.setVisible(visible);
      syncInteractiveLayers();
      if (visible) {
        startClock();
        await syncAllState({ invalidateSpotlight: true });
        syncInteractiveLayers();
        if (searchOverlay?.isOpen()) {
          searchOverlay.open();
        } else if (tagsDrawer?.isOpen()) {
          tagsDrawer.open();
        } else if (state.viewMode === 'media') {
          await syncActiveMediaView();
          mediaView?.focusActive();
        } else {
          homeStage?.focusActive();
        }
      } else {
        stopClock();
      }
    });
    mire.on('language.changed', () => {
      void scheduleLibraryRefresh({ includeLanguage: true, invalidateSpotlight: true });
    });
    mire.on('pages.changed', () => {
      void scheduleLibraryRefresh({ invalidateSpotlight: true });
    });
    mire.on('lists.changed', () => {
      void scheduleLibraryRefresh({ invalidateSpotlight: true });
    });
    mire.on('playback.changed', () => {
      void refreshPlayback();
    });
    mire.on('input', (input) => {
      soundEngine?.unlock();
      if (!state.visible || !input) return;
      if (input.device === 'pad') {
        if (input.button === 'y') {
          if (!input.repeat) toggleSearchOverlay();
          return;
        }
        if (searchOverlay?.isOpen()) {
          searchOverlay.handlePad(input.button, Boolean(input.repeat));
          return;
        }
        if (tagsDrawer?.isOpen()) {
          tagsDrawer.handlePad(input.button, Boolean(input.repeat));
          return;
        }
        if (state.viewMode === 'media') {
          mediaView?.handlePad(input.button, Boolean(input.repeat));
        } else if (state.homeInteractive) {
          homeStage?.handlePad(input.button, Boolean(input.repeat));
        }
      } else if (input.device === 'key') {
        if (isCoreShortcut({ key: input.key })) return;
        if (input.key === 'MediaPlayPause') {
          void playbackDock?.toggle();
          return;
        }
        const ev = { key: input.key, repeat: false, preventDefault() {} };
        if (searchOverlay?.isOpen()) {
          searchOverlay.handleKey(ev);
          return;
        }
        if (input.key === '/') {
          toggleSearchOverlay();
          return;
        }
        if (input.key === 't' || input.key === 'T') {
          toggleTagsDrawer();
          return;
        }
        if (tagsDrawer?.isOpen()) {
          tagsDrawer.handleKey(ev);
          return;
        }
        if (state.viewMode === 'media') {
          mediaView?.handleKey(ev);
        } else if (state.homeInteractive) {
          homeStage?.handleKey(ev);
        }
      }
    });

    await syncAllState({ includeLastChannel: true });
    renderStatus();
  } catch (err) {
    state.connected = false;
    renderStatus();
    reportThemeError(err);
  }
}

void start();
