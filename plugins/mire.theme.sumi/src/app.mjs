/**
 * Point d’entrée du thème Sumi Pastel : poignée de main v2 avec Mire,
 * coque éditoriale Emakimono, canevas aquarelle/encre, moteur audio zen-cyber,
 * horloge vivante, fondu des papiers washi et scène d’aperçu des collections.
 */
import {
  CATEGORY_ASSETS,
  formatKanjiIndex,
  resolveCategoryAsset,
  resolvePaperBackground,
} from './assets.mjs';
import { createSoundEngine } from './audio.mjs';
import { connectMire, describeThemeError } from './bridge.mjs';
import { createInkCanvas } from './ink-canvas.mjs';
import { applySettings, DEFAULT_SETTINGS } from './settings.mjs';
import { applyTranslations, createTranslator } from './texts.mjs';

const state = {
  mire: null,
  t: createTranslator('en'),
  settings: { ...DEFAULT_SETTINGS },
  pages: [],
  lists: [],
  channels: [],
  activeChannelId: null,
  activeIndex: 0,
  playback: null,
  connected: false,
  visible: true,
  activePaperLayer: 'a',
  currentPaper: null,
  clockTimer: null,
  toastTimer: null,
};

let inkCanvas = null;
let soundEngine = null;

function byId(id) {
  return document.getElementById(id);
}

function isCoreShortcut(event) {
  if (event.key === 'F11' || event.key === 'F12') return true;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && String(event.key || '').toLowerCase() === 'e') {
    return true;
  }
  return false;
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

function renderMeta() {
  const paperChip = byId('chip-paper');
  const motionChip = byId('chip-motion');
  const langChip = byId('chip-lang');
  if (paperChip) paperChip.textContent = state.settings.paper;
  if (motionChip) motionChip.textContent = state.settings.motion;
  if (langChip) langChip.textContent = state.t.lang;
}

function buildChannels() {
  const pageChannels = (state.pages ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    icon: p.icon ?? null,
    kind: 'page',
    count: null,
  }));
  const listChannels = (state.lists ?? []).map((l) => ({
    id: `list:${l.id}`,
    name: l.name,
    icon: 'list',
    kind: 'list',
    count: l.count ?? 0,
  }));
  state.channels = [...pageChannels, ...listChannels];
}

function renderStagePreview() {
  const hasChannels = state.channels.length > 0;
  let index = 0;
  let channel = null;

  if (hasChannels) {
    const foundIdx = state.activeChannelId
      ? state.channels.findIndex((c) => c.id === state.activeChannelId)
      : -1;
    index = foundIdx >= 0 ? foundIdx : Math.min(state.activeIndex, state.channels.length - 1);
    channel = state.channels[index];
    state.activeIndex = index;
    state.activeChannelId = channel.id;
  } else {
    state.activeIndex = 0;
    state.activeChannelId = null;
  }

  const asset = channel ? resolveCategoryAsset(channel) : CATEGORY_ASSETS.default;
  const kanji = formatKanjiIndex(index + 1);

  applyCategoryVariables(asset);
  inkCanvas?.setCategoryTint(asset.accent);

  const kanjiEl = byId('stage-kanji');
  const crestEl = byId('stage-crest');
  const titleEl = byId('stage-title');
  const countEl = byId('stage-count');
  const heroImg = byId('stage-hero-img');
  const plateLabel = byId('stage-plate-label');
  const plateCat = byId('stage-plate-category');

  if (kanjiEl) kanjiEl.textContent = kanji;
  if (crestEl) crestEl.src = asset.crest;
  if (heroImg) {
    heroImg.src = asset.hero;
    heroImg.alt = channel ? channel.name : 'Sumi Pastel';
  }
  if (titleEl) {
    if (channel) {
      titleEl.removeAttribute('data-i18n');
      titleEl.textContent = channel.name;
    } else {
      titleEl.setAttribute('data-i18n', 'home.explore');
      titleEl.textContent = state.t('home.explore');
    }
  }
  if (countEl) {
    if (channel && typeof channel.count === 'number') {
      countEl.textContent = state.t('home.itemCount', { count: channel.count });
    } else if (hasChannels) {
      countEl.textContent = `${index + 1} / ${state.channels.length}`;
    } else {
      countEl.textContent = '';
    }
  }
  if (plateLabel) {
    plateLabel.textContent = channel ? `${kanji} · ${channel.name}` : `${kanji} · Sumi Pastel`;
  }
  if (plateCat) {
    plateCat.textContent = asset.id;
  }

  for (const pill of document.querySelectorAll('.sumi-channel-pill')) {
    const isActive = Boolean(channel && pill.getAttribute('data-channel-id') === channel.id);
    pill.classList.toggle('is-active', isActive);
    pill.setAttribute('aria-pressed', String(isActive));
  }
}

function activatePreviewChannel(channel, globalIndex, { sound = 'move', rippleEl = null } = {}) {
  const changed = state.activeChannelId !== channel.id;
  state.activeChannelId = channel.id;
  state.activeIndex = globalIndex;
  const asset = resolveCategoryAsset(channel);
  renderStagePreview();

  if (sound === 'select') {
    soundEngine?.playSelect();
  } else if (sound === 'move' && changed) {
    soundEngine?.playMove(globalIndex);
  }
  if (rippleEl) {
    triggerElementRipple(rippleEl, asset.accent);
  }
}

function renderCollection(listId, countId, emptyId, items, offsetIndex, isList = false) {
  const listEl = byId(listId);
  const countEl = byId(countId);
  const emptyEl = byId(emptyId);
  if (!listEl || !countEl || !emptyEl) return;

  countEl.textContent = String(items.length);
  listEl.replaceChildren();
  if (items.length === 0) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  items.forEach((rawItem, localIdx) => {
    const globalIndex = offsetIndex + localIdx;
    const channel = isList
      ? { id: `list:${rawItem.id}`, name: rawItem.name, icon: 'list', kind: 'list', count: rawItem.count ?? 0 }
      : { id: rawItem.id, name: rawItem.name, icon: rawItem.icon ?? null, kind: 'page', count: null };

    const asset = resolveCategoryAsset(channel);
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sumi-channel-pill';
    btn.setAttribute('data-channel-id', channel.id);
    btn.setAttribute('aria-pressed', String(state.activeChannelId === channel.id));

    const crest = document.createElement('img');
    crest.className = 'sumi-channel-crest';
    crest.src = asset.crest;
    crest.alt = '';
    crest.width = 18;
    crest.height = 18;

    const label = document.createElement('span');
    label.textContent = channel.name;

    btn.append(crest, label);

    btn.addEventListener('pointerenter', () => {
      activatePreviewChannel(channel, globalIndex, { sound: 'move' });
    });
    btn.addEventListener('focus', () => {
      activatePreviewChannel(channel, globalIndex, { sound: 'move' });
    });
    btn.addEventListener('click', () => {
      soundEngine?.unlock();
      activatePreviewChannel(channel, globalIndex, { sound: 'select', rippleEl: btn });
    });

    li.append(btn);
    listEl.append(li);
  });
}

function renderLibraries() {
  buildChannels();
  renderCollection('pages-list', 'pages-count', 'pages-empty', state.pages, 0, false);
  renderCollection('lists-list', 'lists-count', 'lists-empty', state.lists, state.pages.length, true);
  renderStagePreview();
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

function renderAll() {
  applyTranslations(document, state.t);
  renderStatus();
  renderMeta();
  renderLibraries();
  renderPlayback();
}

function applyAllSettings(raw) {
  state.settings = applySettings(document.documentElement, raw);
  syncPaperBackdrop(state.settings.paper);
  inkCanvas?.setSettings(state.settings);
  soundEngine?.setEnabled(state.settings.sound);
  soundEngine?.setCyberFx(state.settings.cyberFx);
  renderMeta();
}

async function refreshSettings() {
  if (!state.mire) return;
  const raw = await state.mire.settings.get();
  applyAllSettings(raw);
}

async function refreshLanguage() {
  if (!state.mire) return;
  const info = await state.mire.app.info();
  state.t = createTranslator(info?.language);
  document.documentElement.lang = state.t.lang;
  renderAll();
}

async function refreshPages() {
  if (!state.mire) return;
  state.pages = await state.mire.pages.list();
  renderLibraries();
}

async function refreshLists() {
  if (!state.mire) return;
  state.lists = await state.mire.lists.list();
  renderLibraries();
}

async function refreshPlayback() {
  if (!state.mire) return;
  state.playback = await state.mire.playback.state();
  renderPlayback();
}

function bindTopbarActions() {
  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', async () => {
      soundEngine?.unlock();
      soundEngine?.playSelect();
      triggerElementRipple(btn, state.settings.paper === 'crepuscule' ? '#e6c686' : '#d94f47');
      if (!state.mire) return;
      const screen = btn.getAttribute('data-screen');
      if (!screen) return;
      showToast(null);
      try {
        await state.mire.screens.open(screen);
      } catch (err) {
        const message = describeThemeError(err, state.t);
        if (message) showToast(message);
      }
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

  document.addEventListener('keydown', (event) => {
    soundEngine?.unlock();
    if (isCoreShortcut(event)) return;
  });
}

async function start() {
  inkCanvas = createInkCanvas({ canvas: byId('ink-canvas') });
  soundEngine = createSoundEngine();

  applyAllSettings(DEFAULT_SETTINGS);
  renderAll();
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
      if (visible) {
        startClock();
        await Promise.all([
          refreshSettings(),
          refreshLanguage(),
          refreshPages(),
          refreshLists(),
          refreshPlayback(),
        ]);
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
    mire.on('input', () => {
      soundEngine?.unlock();
    });

    await Promise.all([
      refreshSettings(),
      refreshLanguage(),
      refreshPages(),
      refreshLists(),
      refreshPlayback(),
    ]);
    renderStatus();
  } catch (err) {
    state.connected = false;
    renderStatus();
    const message = describeThemeError(err, state.t);
    if (message) showToast(message);
  }
}

void start();
