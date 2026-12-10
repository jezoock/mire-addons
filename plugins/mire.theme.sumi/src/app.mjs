/**
 * Point d’entrée du thème Sumi Pastel : poignée de main v2 avec Mire,
 * coque éditoriale Emakimono, canevas aquarelle/encre, moteur audio zen-cyber,
 * horloge vivante, fondu des papiers washi et scène d’accueil interactive.
 */
import {
  CATEGORY_ASSETS,
  resolvePaperBackground,
} from './assets.mjs';
import { createSoundEngine } from './audio.mjs';
import { connectMire, describeThemeError } from './bridge.mjs';
import { createHomeStage } from './home-stage.mjs';
import { createInkCanvas } from './ink-canvas.mjs';
import { applySettings, DEFAULT_SETTINGS } from './settings.mjs';
import { applyTranslations, createTranslator } from './texts.mjs';

const STORAGE_LAST_CHANNEL = 'sumi.lastChannel';

const state = {
  mire: null,
  t: createTranslator('en'),
  settings: { ...DEFAULT_SETTINGS },
  pages: [],
  lists: [],
  activeChannelId: null,
  playback: null,
  connected: false,
  visible: true,
  homeInteractive: true,
  activePaperLayer: 'a',
  currentPaper: null,
  clockTimer: null,
  toastTimer: null,
};

let inkCanvas = null;
let soundEngine = null;
let homeStage = null;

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

function renderPlayback() {
  const dockEl = byId('playback-dock');
  const titleEl = byId('playback-title');
  const stateEl = byId('playback-state-text');
  const fillEl = byId('playback-progress-fill');
  if (!titleEl) return;

  const pb = state.playback;
  if (!pb || !pb.kind) {
    dockEl?.setAttribute('data-playing', 'false');
    dockEl?.setAttribute('data-kind', 'idle');
    titleEl.setAttribute('data-i18n', 'playback.standby');
    titleEl.textContent = state.t('playback.standby');
    if (stateEl) stateEl.textContent = '';
    fillEl?.style?.setProperty('width', '0%');
    return;
  }

  dockEl?.setAttribute('data-playing', String(Boolean(pb.playing)));
  dockEl?.setAttribute('data-kind', pb.kind);
  titleEl.removeAttribute('data-i18n');
  const kindLabel = state.t(`playback.${pb.kind}`);
  titleEl.textContent = pb.title ? `${kindLabel} · ${pb.title}` : kindLabel;

  if (stateEl) {
    const statusLabel = pb.playing ? state.t('playback.play') : state.t('playback.pause');
    const volPct = Number.isFinite(pb.volume) ? Math.round(pb.volume * 100) : null;
    stateEl.textContent = volPct !== null
      ? `${statusLabel} · ${state.t('playback.volume', { level: volPct })}`
      : statusLabel;
  }

  if (fillEl?.style?.setProperty) {
    const ratio = pb.duration && pb.duration > 0
      ? Math.max(0, Math.min(100, (Number(pb.position || 0) / pb.duration) * 100))
      : (pb.playing ? 32 : 0);
    fillEl.style.setProperty('width', `${ratio.toFixed(1)}%`);
  }
}

function applyAllTranslations() {
  applyTranslations(document, state.t);
  renderStatus();
  renderPlayback();
  homeStage?.setTranslator(state.t);
}

function applyAllSettings(raw) {
  state.settings = applySettings(document.documentElement, raw);
  syncPaperBackdrop(state.settings.paper);
  inkCanvas?.setSettings(state.settings);
  soundEngine?.setEnabled(state.settings.sound);
  soundEngine?.setCyberFx(state.settings.cyberFx);
  homeStage?.setSettings(state.settings);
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
    const message = describeThemeError(err, state.t);
    if (message) showToast(message);
  }
}

function openSearchScreen() {
  return openCoreScreen('search', byId('btn-search'));
}

async function syncAllState({ includeLastChannel = false, invalidateSpotlight = false } = {}) {
  if (!state.mire) return;
  const [rawSettings, info, pages, lists, playback, lastChannelId] = await Promise.all([
    state.mire.settings.get(),
    state.mire.app.info(),
    state.mire.pages.list(),
    state.mire.lists.list(),
    state.mire.playback.state(),
    includeLastChannel
      ? state.mire.storage.get(STORAGE_LAST_CHANNEL).catch(() => null)
      : Promise.resolve(null),
  ]);

  applyAllSettings(rawSettings);
  state.t = createTranslator(info?.language);
  document.documentElement.lang = state.t.lang;
  state.pages = Array.isArray(pages) ? pages : [];
  state.lists = Array.isArray(lists) ? lists : [];
  state.playback = playback;

  if (invalidateSpotlight) {
    homeStage?.invalidateCache();
  }
  applyAllTranslations();

  const preferredId = includeLastChannel && typeof lastChannelId === 'string' && lastChannelId
    ? lastChannelId
    : null;
  homeStage?.setChannels(state.pages, state.lists, { preferredId });
}

async function refreshLanguage() {
  if (!state.mire) return;
  const [info, pages, lists] = await Promise.all([
    state.mire.app.info(),
    state.mire.pages.list(),
    state.mire.lists.list(),
  ]);
  state.t = createTranslator(info?.language);
  document.documentElement.lang = state.t.lang;
  state.pages = Array.isArray(pages) ? pages : [];
  state.lists = Array.isArray(lists) ? lists : [];
  homeStage?.invalidateCache();
  applyAllTranslations();
  homeStage?.setChannels(state.pages, state.lists);
}

async function refreshPages() {
  if (!state.mire) return;
  state.pages = await state.mire.pages.list();
  homeStage?.invalidateCache();
  homeStage?.setChannels(state.pages, state.lists);
}

async function refreshLists() {
  if (!state.mire) return;
  state.lists = await state.mire.lists.list();
  homeStage?.invalidateCache();
  homeStage?.setChannels(state.pages, state.lists);
}

async function refreshPlayback() {
  if (!state.mire) return;
  state.playback = await state.mire.playback.state();
  renderPlayback();
}

function bindTopbarActions() {
  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', () => {
      const screen = btn.getAttribute('data-screen');
      if (screen) void openCoreScreen(screen, btn);
    });
  }

  const tagsBtn = byId('btn-tags');
  tagsBtn?.addEventListener('click', async () => {
    soundEngine?.unlock();
    soundEngine?.playToggle();
    triggerElementRipple(tagsBtn, '#2a9cb4');
    if (!state.mire) {
      showToast(state.t('tags.empty'));
      return;
    }
    try {
      const tags = await state.mire.tags.list();
      const count = Array.isArray(tags) ? tags.length : 0;
      const summary = count > 0
        ? `${state.t('tags.title')} · ${tags.slice(0, 4).map((tag) => tag.name).join(' · ')}`
        : state.t('tags.empty');
      showToast(summary);
    } catch (err) {
      const message = describeThemeError(err, state.t);
      if (message) showToast(message);
    }
  });
}

function bindGlobalInputs() {
  document.addEventListener('pointerdown', () => {
    soundEngine?.unlock();
  }, { passive: true });

  window.addEventListener('keydown', (event) => {
    soundEngine?.unlock();
    if (isCoreShortcut(event)) return;
    if (isEditableTarget(event.target)) return;

    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '/') {
      event.preventDefault();
      void openSearchScreen();
      return;
    }

    if (event.target?.closest?.('.sumi-topbar, #media-view, #search-overlay, #tags-drawer')) {
      return;
    }

    if (state.visible && state.homeInteractive) {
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
      if (!channel) return;
      soundEngine?.unlock();
      soundEngine?.playSlash('in');
      const origin = homeStage?.getActiveOrigin();
      if (origin) {
        inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
      }
      // Point d’accroche prêt pour l’ouverture du navigateur média SUMI-05
      const label = group ? `${channel.name} · ${group.name}` : channel.name;
      showToast(`${state.t('home.openCollection')} · ${label}`, 2200);
    },
    onOpenElement: async (element) => {
      if (!element?.id) return;
      soundEngine?.unlock();
      soundEngine?.playOpen();
      const origin = homeStage?.getActiveOrigin();
      if (origin) {
        inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
      }
      if (!state.mire) return;
      showToast(null);
      try {
        await state.mire.elements.open(element.id);
      } catch (err) {
        const message = describeThemeError(err, state.t);
        if (message) showToast(message);
      }
    },
    onEditElement: async (element) => {
      if (!element?.id) return;
      soundEngine?.unlock();
      soundEngine?.playSelect();
      const origin = homeStage?.getActiveOrigin();
      if (origin) {
        inkCanvas?.triggerRipple(origin.x, origin.y, origin.color);
      }
      if (!state.mire) return;
      showToast(null);
      try {
        await state.mire.elements.edit(element.id);
      } catch (err) {
        const message = describeThemeError(err, state.t);
        if (message) showToast(message);
      }
    },
  });
}

async function start() {
  inkCanvas = createInkCanvas({ canvas: byId('ink-canvas') });
  soundEngine = createSoundEngine();
  homeStage = createHomeController();

  applyAllSettings(DEFAULT_SETTINGS);
  applyAllTranslations();
  homeStage.setChannels([], []);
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
      homeStage?.setInteractive(visible && state.homeInteractive);
      if (visible) {
        startClock();
        await syncAllState({ invalidateSpotlight: true });
      } else {
        stopClock();
      }
    });
    mire.on('language.changed', () => {
      void refreshLanguage();
    });
    mire.on('pages.changed', () => {
      void refreshPages();
    });
    mire.on('lists.changed', () => {
      void refreshLists();
    });
    mire.on('playback.changed', () => {
      void refreshPlayback();
    });
    mire.on('input', (input) => {
      soundEngine?.unlock();
      if (!state.visible || !state.homeInteractive || !input) return;
      if (input.device === 'pad') {
        homeStage?.handlePad(input.button, Boolean(input.repeat));
      } else if (input.device === 'key') {
        if (isCoreShortcut({ key: input.key })) return;
        if (input.key === '/') {
          void openSearchScreen();
          return;
        }
        homeStage?.handleKey({ key: input.key, repeat: false, preventDefault() {} });
      }
    });

    await syncAllState({ includeLastChannel: true });
    renderStatus();
  } catch (err) {
    state.connected = false;
    renderStatus();
    const message = describeThemeError(err, state.t);
    if (message) showToast(message);
  }
}

void start();
