/**
 * Point d'entrée du thème CRT 90 : poignée de main immédiate avec Mire (API v2),
 * séquence de démarrage cathodique, carrousel 3D filaire et OSD magnétoscope.
 */
import { createCrtAudio } from './audio.mjs';
import { BOOT_PHASES, createBootSequence } from './boot.mjs';
import { createCarousel3D } from './carousel.mjs';
import { connect, ThemeApiError } from './mire-theme-client.mjs';
import { applySettings, DEFAULT_SETTINGS, normalizeSettings } from './settings.mjs';
import { t, useLanguage } from './texts.mjs';

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock', 'AltGraph']);
const LAST_CHANNEL_KEY = 'crt90.lastChannel';

const state = {
  client: null,
  visible: true,
  settings: { ...DEFAULT_SETTINGS },
  channels: [],
  activeIndex: 0,
  playback: { kind: null, playing: false, position: 0, duration: null, volume: 1, title: null },
  statusTimer: null,
  clockTimer: null,
};

const els = {
  screen: document.getElementById('crt-screen'),
  bootOverlay: document.getElementById('crt-boot'),
  bootCanvas: document.getElementById('crt-boot-canvas'),
  bootLabel: document.getElementById('crt-boot-label'),
  bootSignal: document.getElementById('crt-boot-signal'),
  bootSkip: document.getElementById('crt-boot-skip'),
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
  mediaTitle: document.getElementById('crt-media-title'),
  mediaCount: document.getElementById('crt-media-count'),
  mediaList: document.getElementById('crt-media-list'),
  mediaEmpty: document.getElementById('crt-media-empty'),
  vcrState: document.getElementById('crt-vcr-state'),
  vcrTitle: document.getElementById('crt-vcr-title'),
  vcrToggle: document.getElementById('crt-vcr-toggle'),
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
  onActivate: (channel) => {
    audio.unlock();
    if (channel) void openChannel(channel);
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
    if (!state.visible || els.home?.hidden) return;
    if (document.activeElement === els.bootSkip || document.activeElement === document.body) {
      els.carouselOpen?.focus();
    }
  },
});

/** Formate le numéro de chaîne sur 2 chiffres pour l'affichage OSD. */
function formatChannelNumber(index) {
  return String(index + 1).padStart(2, '0');
}

/** Met en veille la boucle RAF du carrousel quand l'accueil ou le thème est masqué. */
function syncCarouselVisibility() {
  const homeVisible = state.visible && Boolean(els.home && !els.home.hidden);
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

/** Met à jour tous les libellés statiques marqués `data-i18n` et `data-i18n-aria`. */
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
  carousel.refresh();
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
  const activeChannel = state.channels[state.activeIndex];
  if (els.carouselOpen && activeChannel) {
    els.carouselOpen.setAttribute('aria-label', t('carousel.openChannel', { name: activeChannel.name }));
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
    els.vcrToggle.dataset.playing = String(Boolean(pb.kind && pb.playing));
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

/** Ouvre le premier niveau d'une chaîne. */
async function openChannel(channel, groupRef = null) {
  if (!state.client || !els.media || !els.home) return;
  audio.playSelect();
  els.home.hidden = true;
  els.media.hidden = false;
  syncCarouselVisibility();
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
      openBtn.addEventListener('click', () => {
        audio.unlock();
        void openChannel(channel, entry.ref);
      });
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
      playBtn.addEventListener('click', () => {
        audio.unlock();
        audio.playSelect();
        void invokeAction(() => state.client.elements.open(entry.id));
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'crt-btn';
      editBtn.textContent = t('media.edit');
      editBtn.addEventListener('click', () => {
        audio.unlock();
        audio.playSelect();
        void invokeAction(() => state.client.elements.edit(entry.id));
      });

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

/** Revient au carrousel 3D des chaînes. */
function returnHome() {
  audio.playBack();
  if (els.media) els.media.hidden = true;
  if (els.home) els.home.hidden = false;
  syncCarouselVisibility();
  els.carouselOpen?.focus();
}

/** Traite les entrées clavier et manette sans jamais bloquer les raccourcis réservés de Mire. */
function handleDirection(dir) {
  if (els.media && !els.media.hidden) {
    if (dir === 'back') returnHome();
    return;
  }
  if (dir === 'left' || dir === 'up') {
    carousel.step(-1, { source: 'input' });
  } else if (dir === 'right' || dir === 'down') {
    carousel.step(1, { source: 'input' });
  } else if (dir === 'ok') {
    const ch = carousel.getActiveChannel();
    if (ch) void openChannel(ch);
  }
}

/** Saute directement vers une chaîne via les touches 1–9 (télécommande TV). */
function jumpToChannelNumber(digit) {
  if (els.media && !els.media.hidden) return;
  const idx = digit - 1;
  if (idx >= 0 && idx < state.channels.length) {
    carousel.select(idx, { source: 'digit' });
  }
}

/** Vérifie si un raccourci clavier appartient au cœur de Mire (à ne jamais intercepter). */
function isCoreShortcut(event) {
  if (event.key === 'F11' || event.key === 'F12') return true;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'e') return true;
  return false;
}

function wireDomInteractions() {
  document.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

  els.bootOverlay?.addEventListener('click', (event) => {
    event.stopPropagation();
    audio.unlock();
    if (bootSeq.isActive()) bootSeq.skip();
  });

  els.carouselOpen?.addEventListener('click', () => {
    audio.unlock();
    const ch = carousel.getActiveChannel();
    if (ch) void openChannel(ch);
  });

  els.mediaBack?.addEventListener('click', () => {
    audio.unlock();
    returnHome();
  });

  for (const btn of document.querySelectorAll('[data-screen]')) {
    btn.addEventListener('click', () => {
      audio.unlock();
      audio.playSelect();
      const screen = btn.getAttribute('data-screen');
      if (screen) void invokeAction(() => state.client?.screens.open(screen));
    });
  }

  for (const btn of document.querySelectorAll('[data-playback]')) {
    btn.addEventListener('click', () => {
      audio.unlock();
      audio.playSelect();
      const cmd = btn.getAttribute('data-playback');
      if (cmd) void invokeAction(() => state.client?.playback.control(cmd));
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

    const lower = event.key.toLowerCase();
    if (event.key === 'ArrowLeft' || (lower === 'a' && (!els.media || els.media.hidden))) {
      event.preventDefault();
      handleDirection('left');
    } else if (event.key === 'ArrowRight' || (lower === 'd' && (!els.media || els.media.hidden))) {
      event.preventDefault();
      handleDirection('right');
    } else if (event.key === 'ArrowUp') {
      handleDirection('up');
    } else if (event.key === 'ArrowDown') {
      handleDirection('down');
    } else if ((event.key === 'Enter' || event.key === ' ') && (!els.media || els.media.hidden)) {
      const btn = event.target?.closest?.('button');
      const isOtherButton = Boolean(btn && btn !== els.carouselOpen);
      if (!isOtherButton) {
        event.preventDefault();
        handleDirection('ok');
      }
    } else if (/^[1-9]$/.test(event.key) && (!els.media || els.media.hidden)) {
      jumpToChannelNumber(Number(event.key));
    } else if (event.key === 'Escape' || event.key === 'Backspace') {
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
    const reducedMotion = Boolean(motionQuery?.matches);
    carousel.setReducedMotion(reducedMotion);
    motionQuery?.addEventListener?.('change', (ev) => carousel.setReducedMotion(Boolean(ev.matches)));
    bootSeq.start({ enabled: state.settings.bootStatic, reducedMotion });

    const [pages, lists, playback, savedChannel] = await Promise.all([
      pagesPromise,
      listsPromise,
      playbackPromise,
      savedChannelPromise,
    ]);
    state.channels = buildChannels(pages, lists);
    state.playback = playback;
    renderChannels(typeof savedChannel === 'string' ? savedChannel : undefined);
    renderPlayback();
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
      void (async () => {
        state.playback = await client.playback.state();
        renderPlayback();
      })();
    });
    client.on('view.changed', (view) => {
      state.visible = Boolean(view?.visible);
      document.body.dataset.visible = String(state.visible);
      bootSeq.setVisible(state.visible);
      audio.setVisible(state.visible);
      syncCarouselVisibility();
      if (state.visible) {
        startClock();
        void refreshSettings();
        void client.playback.state().then((pb) => {
          state.playback = pb;
          renderPlayback();
        });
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
      if (input.device === 'pad') {
        if (input.button === 'left' || input.button === 'lb') handleDirection('left');
        else if (input.button === 'right' || input.button === 'rb') handleDirection('right');
        else if (input.button === 'up') handleDirection('up');
        else if (input.button === 'down') handleDirection('down');
        else if (input.button === 'a') handleDirection('ok');
        else if (input.button === 'b') handleDirection('back');
      } else if (input.device === 'key') {
        const lower = String(input.key || '').toLowerCase();
        if (input.key === 'ArrowLeft' || lower === 'a') handleDirection('left');
        else if (input.key === 'ArrowRight' || lower === 'd') handleDirection('right');
        else if (input.key === 'Enter' || input.key === ' ') handleDirection('ok');
        else if (input.key === 'Escape' || input.key === 'Backspace') handleDirection('back');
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
