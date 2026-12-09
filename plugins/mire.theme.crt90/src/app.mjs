/**
 * Point d'entrée du thème CRT 90 : poignée de main immédiate avec Mire (API v2),
 * chargement initial, abonnements aux événements et aperçu des chaînes dans le socle PR 1.
 */
import { connect, ThemeApiError } from './mire-theme-client.mjs';
import { applySettings, DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { t, useLanguage } from './texts.mjs';

const state = {
  client: null,
  visible: true,
  settings: { ...DEFAULT_SETTINGS },
  channels: [],
  activeIndex: 0,
  playback: { kind: null, playing: false, position: 0, duration: null, volume: 1, title: null },
  statusTimer: null,
};

const els = {
  osdChannel: document.getElementById('crt-osd-channel'),
  osdItems: document.getElementById('crt-osd-items'),
  home: document.getElementById('crt-home'),
  channelList: document.getElementById('crt-channel-list'),
  carouselEmpty: document.getElementById('crt-carousel-empty'),
  media: document.getElementById('crt-media'),
  mediaBack: document.getElementById('crt-media-back'),
  mediaTitle: document.getElementById('crt-media-title'),
  mediaCount: document.getElementById('crt-media-count'),
  mediaList: document.getElementById('crt-media-list'),
  mediaEmpty: document.getElementById('crt-media-empty'),
  vcrState: document.getElementById('crt-vcr-state'),
  vcrTitle: document.getElementById('crt-vcr-title'),
  vcrToggle: document.getElementById('crt-vcr-toggle'),
  status: document.getElementById('crt-status'),
};

/** Formate le numéro de chaîne sur 2 chiffres pour l'affichage OSD. */
function formatChannelNumber(index) {
  return String(index + 1).padStart(2, '0');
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

/** Traduit une erreur de l'API Mire en message clair pour l'utilisateur. */
function reportApiError(err) {
  if (!(err instanceof ThemeApiError)) {
    showStatus(t('status.failed'));
    return;
  }
  if (err.code === 'not-found') showStatus(t('status.notFound'));
  else if (err.code === 'inactive' || err.code === 'no-input') showStatus(t('status.failed'));
  else showStatus(t('status.failed'));
}

/** Met à jour tous les libellés statiques marqués `data-i18n`. */
function applyTranslations() {
  document.title = t('title');
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.getAttribute('data-i18n');
    if (key) node.textContent = t(key);
  }
  renderOsd();
  renderPlayback();
}

/** Met à jour l'OSD supérieur selon la chaîne sélectionnée. */
function renderOsd() {
  if (els.osdChannel) {
    els.osdChannel.textContent = t('osd.channel', { channel: formatChannelNumber(state.activeIndex) });
  }
  if (els.osdItems) {
    els.osdItems.textContent = t('osd.items', { count: state.channels.length });
  }
}

/** Met à jour la barre magnétoscope inférieure selon l'état de lecture. */
function renderPlayback() {
  const pb = state.playback;
  if (els.vcrState) {
    if (!pb.kind) els.vcrState.textContent = t('vcr.idle');
    else els.vcrState.textContent = pb.playing ? t('vcr.play') : t('vcr.pause');
  }
  if (els.vcrTitle) {
    els.vcrTitle.textContent = pb.title || '—';
  }
  if (els.vcrToggle) {
    els.vcrToggle.textContent = pb.playing ? t('vcr.pause') : t('vcr.play');
  }
}

/** Construit la liste des chaînes depuis les pages et les listes personnelles de Mire. */
function buildChannels(pages, lists) {
  const pageChannels = (pages ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    kind: 'page',
  }));
  const listChannels = (lists ?? []).map((l) => ({
    id: `list:${l.id}`,
    name: l.name,
    kind: 'list',
    count: l.count,
  }));
  return [...pageChannels, ...listChannels];
}

/** Met à jour la sélection active dans la liste des chaînes. */
function selectChannel(index) {
  if (state.channels.length === 0) return;
  const max = state.channels.length - 1;
  state.activeIndex = Math.max(0, Math.min(max, index));
  const cards = els.channelList?.querySelectorAll('.crt-channel-card') ?? [];
  cards.forEach((card, i) => {
    card.setAttribute('aria-selected', String(i === state.activeIndex));
  });
  renderOsd();
}

/** Affiche la liste des chaînes disponibles sur l'écran d'accueil. */
function renderChannels() {
  if (!els.channelList) return;
  els.channelList.replaceChildren();
  const empty = state.channels.length === 0;
  if (els.carouselEmpty) els.carouselEmpty.hidden = !empty;
  if (empty) {
    state.activeIndex = 0;
    renderOsd();
    return;
  }
  if (state.activeIndex >= state.channels.length) state.activeIndex = 0;

  state.channels.forEach((ch, index) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'crt-channel-card';
    btn.setAttribute('aria-selected', String(index === state.activeIndex));

    const num = document.createElement('span');
    num.className = 'crt-channel-num';
    num.textContent = t('osd.channel', { channel: formatChannelNumber(index) });

    const name = document.createElement('span');
    name.className = 'crt-channel-name';
    name.textContent = ch.name;

    btn.append(num, name);
    if (typeof ch.count === 'number') {
      const meta = document.createElement('span');
      meta.className = 'crt-channel-meta';
      meta.textContent = t('media.groupCount', { count: ch.count });
      btn.append(meta);
    }

    btn.addEventListener('click', () => {
      selectChannel(index);
      void openChannel(ch);
    });
    li.append(btn);
    els.channelList.append(li);
  });
  renderOsd();
}

/** Ouvre le premier niveau d'une chaîne pour le socle PR 1. */
async function openChannel(channel, groupRef = null) {
  if (!state.client || !els.media || !els.home) return;
  els.home.hidden = true;
  els.media.hidden = false;
  if (els.mediaTitle) els.mediaTitle.textContent = channel.name;
  if (els.mediaCount) els.mediaCount.textContent = t('media.loading');
  if (els.mediaList) els.mediaList.replaceChildren();
  if (els.mediaEmpty) els.mediaEmpty.hidden = true;

  try {
    const level = await state.client.pages.level(channel.id, groupRef);
    if (!level) {
      if (els.mediaEmpty) els.mediaEmpty.hidden = false;
      if (els.mediaCount) els.mediaCount.textContent = '';
      return;
    }
    if (els.mediaCount) els.mediaCount.textContent = t('media.groupCount', { count: level.total });
    renderMediaLevel(channel, level);
  } catch (err) {
    reportApiError(err);
  }
}

/** Affiche les regroupements ou éléments retournés par `pages.level`. */
function renderMediaLevel(channel, level) {
  if (!els.mediaList) return;
  els.mediaList.replaceChildren();
  const entries = level.kind === 'groups' ? level.groups : level.elements;
  if (els.mediaEmpty) els.mediaEmpty.hidden = entries.length > 0;

  for (const entry of entries) {
    const li = document.createElement('li');
    const card = document.createElement('div');
    card.className = 'crt-media-item';

    const title = document.createElement('span');
    title.className = 'crt-media-name';
    title.textContent = entry.name;
    card.append(title);

    if (level.kind === 'groups') {
      const meta = document.createElement('span');
      meta.className = 'crt-media-meta';
      meta.textContent = t('media.groupCount', { count: entry.count });
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'crt-btn';
      openBtn.textContent = t('media.play');
      openBtn.addEventListener('click', () => void openChannel(channel, entry.ref));
      card.append(meta, openBtn);
    } else {
      const meta = document.createElement('span');
      meta.className = 'crt-media-meta';
      meta.textContent = entry.unavailable ? t('media.unavailable') : t(`kind.${entry.kind}`);

      const actions = document.createElement('div');
      actions.className = 'crt-media-actions';
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'crt-btn';
      playBtn.textContent = t('media.play');
      playBtn.disabled = Boolean(entry.unavailable);
      playBtn.addEventListener('click', () => void invokeAction(() => state.client.elements.open(entry.id)));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'crt-btn';
      editBtn.textContent = t('media.edit');
      editBtn.addEventListener('click', () => void invokeAction(() => state.client.elements.edit(entry.id)));

      actions.append(playBtn, editBtn);
      card.append(meta, actions);
    }
    li.append(card);
    els.mediaList.append(li);
  }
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

/** Revient à la liste des chaînes. */
function returnHome() {
  if (els.media) els.media.hidden = true;
  if (els.home) els.home.hidden = false;
  const active = els.channelList?.querySelectorAll('.crt-channel-card')[state.activeIndex];
  active?.focus();
}

/** Traite les entrées clavier et manette sans jamais bloquer les raccourcis réservés de Mire. */
function handleDirection(dir) {
  if (els.media && !els.media.hidden) {
    if (dir === 'back') returnHome();
    return;
  }
  if (dir === 'left' || dir === 'up') {
    const next = state.channels.length ? (state.activeIndex - 1 + state.channels.length) % state.channels.length : 0;
    selectChannel(next);
  } else if (dir === 'right' || dir === 'down') {
    const next = state.channels.length ? (state.activeIndex + 1) % state.channels.length : 0;
    selectChannel(next);
  } else if (dir === 'ok') {
    const ch = state.channels[state.activeIndex];
    if (ch) void openChannel(ch);
  }
}

/** Vérifie si un raccourci clavier appartient au cœur de Mire (à ne jamais intercepter). */
function isCoreShortcut(event) {
  if (event.key === 'F11' || event.key === 'F12') return true;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'e') return true;
  return false;
}

function wireDomInteractions() {
  els.mediaBack?.addEventListener('click', returnHome);

  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', () => {
      const screen = btn.getAttribute('data-screen');
      if (screen) void invokeAction(() => state.client?.screens.open(screen));
    });
  }

  for (const btn of document.querySelectorAll('[data-playback]')) {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-playback');
      if (cmd) void invokeAction(() => state.client?.playback.control(cmd));
    });
  }

  document.addEventListener('keydown', (event) => {
    if (isCoreShortcut(event)) return;
    if (event.key === 'ArrowLeft') handleDirection('left');
    else if (event.key === 'ArrowRight') handleDirection('right');
    else if (event.key === 'ArrowUp') handleDirection('up');
    else if (event.key === 'ArrowDown') handleDirection('down');
    else if (event.key === 'Escape' || event.key === 'Backspace') {
      if (els.media && !els.media.hidden) returnHome();
    }
  });
}

/** Recharge les chaînes (pages + listes) depuis Mire. */
async function refreshLibrary() {
  if (!state.client) return;
  const [pages, lists] = await Promise.all([state.client.pages.list(), state.client.lists.list()]);
  state.channels = buildChannels(pages, lists);
  renderChannels();
}

/** Recharge les réglages du thème et applique les attributs CSS correspondants. */
async function refreshSettings() {
  if (!state.client) return;
  const raw = await state.client.settings.get();
  state.settings = applySettings(document.documentElement, normalizeSettings(raw));
}

/** Initialise la connexion Mire v2 dès la première image pour éviter le mode secours. */
async function boot() {
  applySettings(document.documentElement, DEFAULT_SETTINGS);
  useLanguage(document.documentElement.lang || 'en');
  applyTranslations();
  wireDomInteractions();
  showStatus(t('status.connecting'));

  try {
    const client = await connect();
    state.client = client;

    const [info, rawSettings, pages, lists, playback] = await Promise.all([
      client.app.info(),
      client.settings.get(),
      client.pages.list(),
      client.lists.list(),
      client.playback.state(),
    ]);

    const lang = useLanguage(info.language);
    document.documentElement.lang = lang;
    state.settings = applySettings(document.documentElement, normalizeSettings(rawSettings));
    state.channels = buildChannels(pages, lists);
    state.playback = playback;

    applyTranslations();
    renderChannels();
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
      void (async () => {
        state.playback = await client.playback.state();
        renderPlayback();
      })();
    });
    client.on('view.changed', (view) => {
      state.visible = Boolean(view?.visible);
      document.body.dataset.visible = String(state.visible);
      if (state.visible) {
        void refreshSettings();
        void client.playback.state().then((pb) => {
          state.playback = pb;
          renderPlayback();
        });
      }
    });
    client.on('input', (input) => {
      if (input.device === 'pad') {
        if (input.button === 'left' || input.button === 'lb') handleDirection('left');
        else if (input.button === 'right' || input.button === 'rb') handleDirection('right');
        else if (input.button === 'up') handleDirection('up');
        else if (input.button === 'down') handleDirection('down');
        else if (input.button === 'a') handleDirection('ok');
        else if (input.button === 'b') handleDirection('back');
      } else if (input.device === 'key') {
        if (input.key === 'ArrowLeft') handleDirection('left');
        else if (input.key === 'ArrowRight') handleDirection('right');
        else if (input.key === 'Enter') handleDirection('ok');
        else if (input.key === 'Escape') handleDirection('back');
      }
    });

    document.body.dataset.visible = 'true';
    document.body.dataset.ready = 'true';
  } catch (err) {
    reportApiError(err);
    document.body.dataset.ready = 'false';
  }
}

void boot();
