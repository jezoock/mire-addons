/**
 * Point d’entrée du thème Sumi Pastel : poignée de main v2 avec Mire,
 * chargement des réglages, des traductions, des pages, des listes et de la lecture.
 */
import { connectMire, describeThemeError } from './bridge.mjs';
import { applySettings, DEFAULT_SETTINGS } from './settings.mjs';
import { applyTranslations, createTranslator } from './texts.mjs';

const state = {
  mire: null,
  t: createTranslator('en'),
  settings: { ...DEFAULT_SETTINGS },
  pages: [],
  lists: [],
  playback: null,
  connected: false,
};

function byId(id) {
  return document.getElementById(id);
}

function showFeedback(message) {
  const banner = byId('feedback-banner');
  if (!banner) return;
  if (!message) {
    banner.hidden = true;
    banner.textContent = '';
    return;
  }
  banner.textContent = message;
  banner.hidden = false;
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

function renderCollection(listId, countId, emptyId, items) {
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
  for (const item of items) {
    const li = document.createElement('li');
    li.textContent = item.name;
    listEl.append(li);
  }
}

function renderPlayback() {
  const titleEl = byId('playback-title');
  if (!titleEl) return;
  const pb = state.playback;
  if (!pb || !pb.kind) {
    titleEl.setAttribute('data-i18n', 'playback.standby');
    titleEl.textContent = state.t('playback.standby');
    return;
  }
  titleEl.removeAttribute('data-i18n');
  const kindLabel = state.t(`playback.${pb.kind}`);
  titleEl.textContent = pb.title ? `${kindLabel} · ${pb.title}` : kindLabel;
}

function renderAll() {
  applyTranslations(document, state.t);
  renderStatus();
  renderMeta();
  renderCollection('pages-list', 'pages-count', 'pages-empty', state.pages);
  renderCollection('lists-list', 'lists-count', 'lists-empty', state.lists);
  renderPlayback();
}

async function refreshSettings() {
  if (!state.mire) return;
  const raw = await state.mire.settings.get();
  state.settings = applySettings(document.documentElement, raw);
  renderMeta();
}

async function refreshLanguage() {
  if (!state.mire) return;
  const info = await state.mire.app.info();
  state.t = createTranslator(info?.language);
  renderAll();
}

async function refreshPages() {
  if (!state.mire) return;
  state.pages = await state.mire.pages.list();
  renderCollection('pages-list', 'pages-count', 'pages-empty', state.pages);
}

async function refreshLists() {
  if (!state.mire) return;
  state.lists = await state.mire.lists.list();
  renderCollection('lists-list', 'lists-count', 'lists-empty', state.lists);
}

async function refreshPlayback() {
  if (!state.mire) return;
  state.playback = await state.mire.playback.state();
  renderPlayback();
}

function bindCoreScreenButtons() {
  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', async () => {
      if (!state.mire) return;
      const screen = btn.getAttribute('data-screen');
      if (!screen) return;
      showFeedback(null);
      try {
        await state.mire.screens.open(screen);
      } catch (err) {
        const message = describeThemeError(err, state.t);
        if (message) showFeedback(message);
      }
    });
  }
}

async function start() {
  state.settings = applySettings(document.documentElement, DEFAULT_SETTINGS);
  renderAll();
  bindCoreScreenButtons();

  try {
    const mire = await connectMire();
    state.mire = mire;
    state.connected = true;

    mire.on('view.changed', async (view) => {
      if (view?.visible) {
        await Promise.all([
          refreshSettings(),
          refreshLanguage(),
          refreshPages(),
          refreshLists(),
          refreshPlayback(),
        ]);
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
    if (message) showFeedback(message);
  }
}

void start();
