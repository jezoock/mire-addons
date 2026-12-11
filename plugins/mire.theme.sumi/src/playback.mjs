/**
 * Ruban de lecture zen-cyber flottant (#playback-dock) de Sumi Pastel :
 * télémétrie en direct, égaliseur à vagues d’encre 5 barres, barre de
 * progression cliquable, commandes complètes de transport et volume,
 * et horloge locale 1 Hz active uniquement lors d’une lecture visible.
 */
import { describeThemeError } from './bridge.mjs';

const SEEK_STEP_SECONDS = 10;
const VOLUME_STEP = 0.1;
const TICK_INTERVAL_MS = 1000;

/**
 * Formate une durée en secondes finies et non négatives vers `MM:SS` (< 1h)
 * ou `HH:MM:SS` (>= 1h). Retourne `'00:00'` si la valeur est invalide ou négative.
 */
export function formatTimecode(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    const hh = String(hours).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Calcule le pourcentage d’avancement dans `[0, 100]` arrondi à 2 décimales
 * (`0` si la durée est invalide ou `<= 0`).
 */
export function computeProgressPercent(position, duration) {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  if (typeof position !== 'number' || !Number.isFinite(position) || position <= 0) {
    return 0;
  }
  const raw = (position / duration) * 100;
  const clamped = Math.max(0, Math.min(100, raw));
  const rounded = Math.round(clamped * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Borne un volume sur `[0, 1]` arrondi à 2 décimales (repli `1` si invalide).
 */
export function clampVolume(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  const clamped = Math.max(0, Math.min(1, value));
  const rounded = Math.round(clamped * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Retourne le pourcentage entier `0..100` correspondant au volume normalisé.
 */
export function formatVolumePercent(value) {
  return Math.round(clampVolume(value) * 100);
}

function normalizePlaybackState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawKind = typeof src.kind === 'string' ? src.kind.trim().toLowerCase() : null;
  const kind = rawKind === 'video' || rawKind === 'music' ? rawKind : null;
  const playing = kind !== null && Boolean(src.playing);
  const duration = typeof src.duration === 'number' && Number.isFinite(src.duration) && src.duration > 0
    ? src.duration
    : null;
  let position = typeof src.position === 'number' && Number.isFinite(src.position) && src.position >= 0
    ? src.position
    : 0;
  if (duration !== null) {
    position = Math.min(duration, position);
  }
  const volume = clampVolume(src.volume);
  const title = typeof src.title === 'string' && src.title.trim() ? src.title.trim() : null;
  return { kind, playing, position, duration, volume, title };
}

function buildDockDom(root, doc) {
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

  // Bloc gauche : égaliseur à vagues d'encre 5 barres + badge + titre + timecode
  const eq = el('div', 'sumi-pb-eq', { 'aria-hidden': 'true' });
  for (let i = 0; i < 5; i += 1) {
    eq.append(el('span', 'sumi-pb-eq-bar', { 'data-bar': String(i) }));
  }

  const info = el('div', 'sumi-pb-info');
  const metaRow = el('div', 'sumi-pb-meta-row');
  const kindBadge = el('span', 'sumi-pb-kind', { id: 'playback-kind', text: 'Nothing playing' });
  const timecode = el('span', 'sumi-pb-time', { id: 'playback-timecode', text: '00:00' });
  metaRow.append(kindBadge, timecode);
  const title = el('strong', 'sumi-pb-title', { id: 'playback-title', text: 'Nothing playing' });
  info.append(metaRow, title);

  const identity = el('div', 'sumi-pb-identity');
  identity.append(eq, info);

  // Barre de progression interactive
  const progressWrap = el('div', 'sumi-pb-progress-wrap');
  const progressBar = el('div', 'sumi-pb-progress-track', {
    id: 'playback-progress-bar',
    role: 'slider',
    tabindex: '-1',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-valuenow': '0',
    'aria-disabled': 'true',
  });
  const progressFill = el('span', 'sumi-pb-progress-fill', { id: 'playback-progress-fill' });
  progressBar.append(progressFill);
  progressWrap.append(progressBar);

  // Commandes complètes de transport
  const makeBtn = (id, cmd, glyph, extraClass = '') => {
    const btn = el('button', `sumi-btn sumi-pb-btn${extraClass ? ` ${extraClass}` : ''}`, {
      id,
      type: 'button',
      'data-pb-cmd': cmd,
    });
    const icon = el('span', 'sumi-pb-btn-glyph', { 'aria-hidden': 'true', text: glyph });
    btn.append(icon);
    return { btn, icon };
  };

  const prev = makeBtn('pb-prev', 'previous', '\u23EE\uFE0E');
  const seekBack = makeBtn('pb-seek-back', 'seek-back', '-10');
  const toggle = makeBtn('pb-toggle', 'toggle', '\u25B6\uFE0E', 'sumi-btn-primary sumi-pb-btn-toggle');
  const seekForward = makeBtn('pb-seek-fwd', 'seek-forward', '+10');
  const next = makeBtn('pb-next', 'next', '\u23ED\uFE0E');
  const stop = makeBtn('pb-stop', 'stop', '\u25A0');

  const controls = el('div', 'sumi-pb-controls', { role: 'group' });
  controls.append(prev.btn, seekBack.btn, toggle.btn, seekForward.btn, next.btn, stop.btn);

  // Commandes de volume
  const volDown = makeBtn('pb-vol-down', 'volume-down', '−', 'sumi-pb-vol-btn');
  const volValue = el('span', 'sumi-pb-vol-value', { id: 'playback-volume-text', text: '100%' });
  const volUp = makeBtn('pb-vol-up', 'volume-up', '+', 'sumi-pb-vol-btn');
  const volumeGroup = el('div', 'sumi-pb-volume', { role: 'group' });
  volumeGroup.append(volDown.btn, volValue, volUp.btn);

  const actions = el('div', 'sumi-pb-actions');
  actions.append(controls, volumeGroup);

  root.replaceChildren?.(identity, progressWrap, actions);

  return {
    eq,
    kindBadge,
    timecode,
    title,
    progressWrap,
    progressBar,
    progressFill,
    controls,
    volumeGroup,
    volValue,
    buttons: {
      previous: prev.btn,
      seekBack: seekBack.btn,
      toggle: toggle.btn,
      toggleGlyph: toggle.icon,
      seekForward: seekForward.btn,
      next: next.btn,
      stop: stop.btn,
      volumeDown: volDown.btn,
      volumeUp: volUp.btn,
    },
  };
}

/**
 * Crée et pilote le ruban de lecture flottant dans `#playback-dock`.
 */
export function createPlaybackDock({
  root = null,
  doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  t: initialT = (key) => key,
  audio = null,
  onControl = null,
  onReportError = null,
  setIntervalFn = (...args) => globalThis.setInterval(...args),
  clearIntervalFn = (id) => globalThis.clearInterval(id),
} = {}) {
  const dockRoot = root ?? doc?.getElementById?.('playback-dock') ?? null;
  if (!dockRoot || !doc) {
    return {
      setState: () => {},
      setVisible: () => {},
      setTranslator: () => {},
      toggle: () => Promise.resolve(false),
      control: () => Promise.resolve(false),
      getState: () => ({
        kind: null,
        playing: false,
        position: 0,
        duration: null,
        volume: 1,
        title: null,
        visible: true,
      }),
      destroy: () => {},
    };
  }

  const dom = buildDockDom(dockRoot, doc);
  let translate = typeof initialT === 'function' ? initialT : (key) => key;
  let state = normalizePlaybackState(null);
  let visible = true;
  let destroyed = false;
  let tickerId = null;

  function reportErrorSafely(err) {
    if (!err) return;
    const msg = describeThemeError(err, translate);
    if (msg === null) return;
    onReportError?.(err);
  }

  function updateProgressDom() {
    const pct = computeProgressPercent(state.position, state.duration);
    const pctCss = `${pct}%`;
    dockRoot.style?.setProperty?.('--sumi-pb-progress', pctCss);
    dom.progressBar?.style?.setProperty?.('--sumi-pb-progress', pctCss);
    dom.progressFill?.style?.setProperty?.('--sumi-pb-progress', pctCss);

    const hasDuration = state.kind !== null && state.duration !== null && state.duration > 0;
    const indeterminate = state.kind !== null && !hasDuration && state.playing;
    dom.progressBar?.setAttribute('aria-valuenow', String(Math.round(pct)));
    dom.progressBar?.setAttribute('aria-disabled', String(!hasDuration));
    dom.progressBar?.setAttribute('data-indeterminate', String(indeterminate));
    dom.progressBar?.setAttribute('tabindex', hasDuration ? '0' : '-1');

    if (dom.timecode) {
      if (state.kind === null) {
        dom.timecode.textContent = '00:00';
      } else if (hasDuration) {
        dom.timecode.textContent = `${formatTimecode(state.position)} / ${formatTimecode(state.duration)}`;
      } else {
        dom.timecode.textContent = formatTimecode(state.position);
      }
    }
  }

  function applyButtonMeta(btn, label) {
    if (!btn) return;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }

  function render() {
    if (destroyed) return;
    const isIdle = state.kind === null;

    dockRoot.setAttribute('data-playing', String(state.playing));
    dockRoot.setAttribute('data-kind', state.kind ?? 'idle');
    dockRoot.setAttribute('data-visible', String(visible));

    if (dom.kindBadge) {
      const kindKey = isIdle ? 'playback.standby' : `playback.${state.kind}`;
      dom.kindBadge.textContent = translate(kindKey);
    }

    if (dom.title) {
      if (isIdle) {
        dom.title.textContent = translate('playback.standby');
      } else {
        dom.title.textContent = state.title || translate(`playback.${state.kind}`);
      }
    }

    const volPct = formatVolumePercent(state.volume);
    if (dom.volValue) {
      dom.volValue.textContent = `${volPct}%`;
      const volLabel = translate('playback.volume', { level: volPct });
      dom.volValue.setAttribute('aria-label', volLabel);
      dom.volValue.setAttribute('title', volLabel);
    }

    applyButtonMeta(dom.buttons.previous, translate('playback.previous'));
    applyButtonMeta(dom.buttons.seekBack, translate('playback.seekBack'));
    applyButtonMeta(dom.buttons.toggle, translate(state.playing ? 'playback.pause' : 'playback.play'));
    applyButtonMeta(dom.buttons.seekForward, translate('playback.seekForward'));
    applyButtonMeta(dom.buttons.next, translate('playback.next'));
    applyButtonMeta(dom.buttons.stop, translate('playback.stop'));
    applyButtonMeta(dom.buttons.volumeDown, translate('playback.volumeDown'));
    applyButtonMeta(dom.buttons.volumeUp, translate('playback.volumeUp'));

    if (dom.buttons.toggleGlyph) {
      dom.buttons.toggleGlyph.textContent = state.playing ? '\u23F8\uFE0E' : '\u25B6\uFE0E';
    }

    dom.progressBar?.setAttribute('aria-label', translate('playback.nowPlaying'));

    for (const btn of [
      dom.buttons.previous,
      dom.buttons.seekBack,
      dom.buttons.toggle,
      dom.buttons.seekForward,
      dom.buttons.next,
      dom.buttons.stop,
      dom.buttons.volumeDown,
      dom.buttons.volumeUp,
    ]) {
      if (btn) {
        btn.disabled = isIdle;
        if (isIdle) {
          btn.setAttribute?.('disabled', '');
        } else {
          btn.removeAttribute?.('disabled');
        }
        btn.setAttribute?.('aria-disabled', String(isIdle));
      }
    }

    updateProgressDom();
  }

  function stopTicker() {
    if (tickerId !== null) {
      clearIntervalFn(tickerId);
      tickerId = null;
    }
  }

  function onTick() {
    if (destroyed || !visible || !state.playing || state.kind === null) {
      stopTicker();
      return;
    }
    const nextPos = state.position + 1;
    state.position = state.duration !== null ? Math.min(state.duration, nextPos) : nextPos;
    updateProgressDom();
  }

  function syncTicker() {
    const shouldTick = !destroyed && visible && state.playing && state.kind !== null;
    if (shouldTick && tickerId === null) {
      tickerId = setIntervalFn(onTick, TICK_INTERVAL_MS);
    } else if (!shouldTick) {
      stopTicker();
    }
  }

  async function control(command, value) {
    if (destroyed || state.kind === null || typeof onControl !== 'function') {
      return false;
    }
    audio?.playToggle?.();
    try {
      const ok = value === undefined
        ? await onControl(command)
        : await onControl(command, value);
      return Boolean(ok);
    } catch (err) {
      reportErrorSafely(err);
      return false;
    }
  }

  function toggle() {
    return control('toggle');
  }

  const onPrevClick = () => {
    void control('previous');
  };
  const onSeekBackClick = () => {
    void control('seek', -SEEK_STEP_SECONDS);
  };
  const onToggleClick = () => {
    void toggle();
  };
  const onSeekFwdClick = () => {
    void control('seek', SEEK_STEP_SECONDS);
  };
  const onNextClick = () => {
    void control('next');
  };
  const onStopClick = () => {
    void control('stop');
  };
  const onVolDownClick = () => {
    void control('volume', clampVolume(state.volume - VOLUME_STEP));
  };
  const onVolUpClick = () => {
    void control('volume', clampVolume(state.volume + VOLUME_STEP));
  };

  const onProgressClick = (event) => {
    if (destroyed || state.kind === null || !(state.duration > 0)) return;
    const rect = dom.progressBar?.getBoundingClientRect?.();
    if (!rect || !(rect.width > 0)) return;
    const clientX = Number(event?.clientX);
    if (!Number.isFinite(clientX)) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetPos = ratio * state.duration;
    const delta = Math.round((targetPos - state.position) * 100) / 100;
    void control('seek', delta);
  };

  const onProgressKeydown = (event) => {
    if (destroyed || state.kind === null || !(state.duration > 0) || !event) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault?.();
      void control('seek', -SEEK_STEP_SECONDS);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault?.();
      void control('seek', SEEK_STEP_SECONDS);
    }
  };

  dom.buttons.previous?.addEventListener?.('click', onPrevClick);
  dom.buttons.seekBack?.addEventListener?.('click', onSeekBackClick);
  dom.buttons.toggle?.addEventListener?.('click', onToggleClick);
  dom.buttons.seekForward?.addEventListener?.('click', onSeekFwdClick);
  dom.buttons.next?.addEventListener?.('click', onNextClick);
  dom.buttons.stop?.addEventListener?.('click', onStopClick);
  dom.buttons.volumeDown?.addEventListener?.('click', onVolDownClick);
  dom.buttons.volumeUp?.addEventListener?.('click', onVolUpClick);
  dom.progressBar?.addEventListener?.('click', onProgressClick);
  dom.progressBar?.addEventListener?.('keydown', onProgressKeydown);

  render();

  return {
    setState(playbackState) {
      if (destroyed) return;
      state = normalizePlaybackState(playbackState);
      render();
      syncTicker();
    },

    setVisible(nextVisible) {
      if (destroyed) return;
      visible = Boolean(nextVisible);
      dockRoot.setAttribute('data-visible', String(visible));
      syncTicker();
    },

    setTranslator(nextT) {
      if (destroyed) return;
      translate = typeof nextT === 'function' ? nextT : (key) => key;
      render();
    },

    toggle,
    control,

    getState() {
      return { ...state, visible };
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopTicker();
      dom.buttons.previous?.removeEventListener?.('click', onPrevClick);
      dom.buttons.seekBack?.removeEventListener?.('click', onSeekBackClick);
      dom.buttons.toggle?.removeEventListener?.('click', onToggleClick);
      dom.buttons.seekForward?.removeEventListener?.('click', onSeekFwdClick);
      dom.buttons.next?.removeEventListener?.('click', onNextClick);
      dom.buttons.stop?.removeEventListener?.('click', onStopClick);
      dom.buttons.volumeDown?.removeEventListener?.('click', onVolDownClick);
      dom.buttons.volumeUp?.removeEventListener?.('click', onVolUpClick);
      dom.progressBar?.removeEventListener?.('click', onProgressClick);
      dom.progressBar?.removeEventListener?.('keydown', onProgressKeydown);
    },
  };
}
