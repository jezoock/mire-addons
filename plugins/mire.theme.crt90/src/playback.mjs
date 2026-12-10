/**
 * Platine magnétoscope Hi-Fi rétro (VCR) pour le thème CRT 90 :
 * - aides pures testables (`formatTapeCounter`, `playbackProgressPercent`, `formatVolumeLevel`, `clampVolume`) ;
 * - contrôleur `createPlaybackDeck` synchronisé sur `ThemePlaybackState` et `playback.changed` ;
 * - compteur temporel 1 Hz actif uniquement lorsque `playing && visible` (0 % CPU en veille).
 */

/** Formate une durée en secondes finies et positives vers `HH:MM:SS` (`00:00:00` sinon). */
export function formatTapeCounter(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '00:00:00';
  }
  const total = Math.floor(seconds);
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/** Retourne l'avancement en pourcentage dans `[0, 100]` (`0` si durée absente ou nulle). */
export function playbackProgressPercent(position, duration) {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  if (typeof position !== 'number' || !Number.isFinite(position) || position <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, (position / duration) * 100));
}

/** Convertit un volume `[0, 1]` en paliers entiers `0..10` pour l'afficheur rétro. */
export function formatVolumeLevel(volume) {
  if (typeof volume !== 'number' || !Number.isFinite(volume)) return 0;
  const clamped = Math.max(0, Math.min(1, volume));
  return Math.round(clamped * 10);
}

/** Borne un volume sur `[0, 1]` arrondi à 2 décimales pour éviter les dérives flottantes. */
export function clampVolume(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 100) / 100;
}

function normalizePlaybackState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const kind = src.kind === 'video' || src.kind === 'music' ? src.kind : null;
  const playing = Boolean(kind && src.playing);
  const position =
    typeof src.position === 'number' && Number.isFinite(src.position) && src.position >= 0 ? src.position : 0;
  const duration =
    typeof src.duration === 'number' && Number.isFinite(src.duration) && src.duration > 0 ? src.duration : null;
  const volume =
    typeof src.volume === 'number' && Number.isFinite(src.volume) ? clampVolume(src.volume) : 1;
  const title = typeof src.title === 'string' && src.title.trim() ? src.title.trim() : null;

  return { kind, playing, position, duration, volume, title };
}

function setBtnTooltip(btn, label) {
  if (!btn) return;
  btn.setAttribute?.('aria-label', label);
  btn.setAttribute?.('title', label);
}

/** Crée le contrôleur de platine VCR Hi-Fi dans le bandeau inférieur du CRT. */
export function createPlaybackDeck(options = {}) {
  const {
    rootEl = null,
    modeEl = null,
    stateEl = null,
    counterEl = null,
    durationEl = null,
    titleEl = null,
    progressFillEl = null,
    volTextEl = null,
    prevBtn = null,
    rewBtn = null,
    toggleBtn = null,
    fwdBtn = null,
    nextBtn = null,
    stopBtn = null,
    volDownBtn = null,
    volUpBtn = null,
    client = null,
    audio = null,
    t = (k) => k,
    onReportError = null,
    setIntervalFn = (...args) => globalThis.setInterval(...args),
    clearIntervalFn = (id) => globalThis.clearInterval(id),
  } = options;

  let state = normalizePlaybackState(null);
  let visible = true;
  let destroyed = false;
  let tickerId = null;

  const buttons = [prevBtn, rewBtn, toggleBtn, fwdBtn, nextBtn, stopBtn, volDownBtn, volUpBtn];

  function clearTicker() {
    if (tickerId !== null) {
      clearIntervalFn(tickerId);
      tickerId = null;
    }
  }

  /** Démarre ou coupe le compteur 1 s selon `playing && visible`. */
  function syncTicker() {
    const shouldTick = !destroyed && visible && state.kind !== null && state.playing;
    if (!shouldTick) {
      clearTicker();
      return;
    }
    if (tickerId === null) {
      tickerId = setIntervalFn(onTick, 1000);
    }
  }

  function renderTimeAndProgress() {
    if (counterEl) {
      counterEl.textContent = formatTapeCounter(state.kind ? state.position : 0);
    }
    if (durationEl) {
      if (state.kind && state.duration !== null) {
        durationEl.textContent = `/ ${formatTapeCounter(state.duration)}`;
        durationEl.hidden = false;
      } else {
        durationEl.textContent = '';
        durationEl.hidden = true;
      }
    }
    if (progressFillEl?.style?.setProperty) {
      const pct = state.kind ? playbackProgressPercent(state.position, state.duration) : 0;
      const formatted = `${Number(pct.toFixed(2))}%`;
      progressFillEl.style.setProperty('--vcr-progress', formatted);
    }
  }

  function render() {
    const active = state.kind !== null;
    if (rootEl?.dataset) {
      rootEl.dataset.active = active ? 'true' : 'false';
      rootEl.dataset.playing = state.playing ? 'true' : 'false';
      rootEl.dataset.kind = state.kind || 'none';
    }

    if (modeEl) {
      if (state.kind === 'video') modeEl.textContent = t('vcr.video');
      else if (state.kind === 'music') modeEl.textContent = t('vcr.audio');
      else modeEl.textContent = t('osd.spMode');
    }

    if (stateEl) {
      if (!active) stateEl.textContent = t('vcr.idle');
      else stateEl.textContent = state.playing ? `${t('vcr.play')} ▶` : `${t('vcr.pause')} ❚❚`;
      if (stateEl.dataset) {
        stateEl.dataset.playing = String(Boolean(active && state.playing));
      }
    }

    if (titleEl) {
      titleEl.textContent = active && state.title ? state.title : '—';
    }

    renderTimeAndProgress();

    if (volTextEl) {
      const pct = Math.round(state.volume * 100);
      volTextEl.textContent = t('vcr.volume', { level: pct });
      if (volTextEl.dataset) {
        volTextEl.dataset.level = String(formatVolumeLevel(state.volume));
      }
    }

    for (const btn of buttons) {
      if (btn) btn.disabled = !active;
    }

    if (toggleBtn) {
      toggleBtn.textContent = state.playing ? '❚❚' : '▶';
      if (toggleBtn.dataset) {
        toggleBtn.dataset.playing = String(Boolean(active && state.playing));
      }
      setBtnTooltip(toggleBtn, state.playing ? t('vcr.pause') : t('vcr.play'));
    }
    setBtnTooltip(prevBtn, t('vcr.prev'));
    setBtnTooltip(rewBtn, t('vcr.rew'));
    setBtnTooltip(fwdBtn, t('vcr.fwd'));
    setBtnTooltip(nextBtn, t('vcr.next'));
    setBtnTooltip(stopBtn, t('vcr.stop'));
    setBtnTooltip(volDownBtn, t('vcr.volDown'));
    setBtnTooltip(volUpBtn, t('vcr.volUp'));
  }

  function onTick() {
    if (destroyed || !visible || !state.kind || !state.playing) {
      clearTicker();
      return;
    }
    const nextPos = state.position + 1;
    state.position = state.duration !== null ? Math.min(state.duration, nextPos) : nextPos;
    renderTimeAndProgress();
  }

  /** Applique un nouvel état `ThemePlaybackState` et resynchronise le compteur. */
  function update(nextState) {
    if (destroyed) return getState();
    state = normalizePlaybackState(nextState);
    render();
    syncTicker();
    return getState();
  }

  /** Interroge `client.playback.state()` et met à jour l'affichage de la platine. */
  async function refresh() {
    if (destroyed || !client?.playback?.state) return null;
    try {
      const next = await client.playback.state();
      if (destroyed) return null;
      return update(next);
    } catch (err) {
      if (err?.code === 'inactive') return null;
      onReportError?.(err);
      return null;
    }
  }

  /** Envoie une commande de transport ou de volume à Mire. */
  async function control(command, value) {
    if (destroyed || !client?.playback?.control) return false;
    try {
      const ok = value === undefined
        ? await client.playback.control(command)
        : await client.playback.control(command, value);
      return ok !== false;
    } catch (err) {
      if (err?.code === 'inactive') return false;
      onReportError?.(err);
      return false;
    }
  }

  function setVisible(nextVisible) {
    const next = Boolean(nextVisible);
    if (next === visible) return;
    visible = next;
    syncTicker();
  }

  function refreshTexts() {
    if (destroyed) return;
    render();
  }

  function getState() {
    return { ...state };
  }

  function handleTransportClick(command, valueFn = null, feedback = 'tick') {
    return () => {
      if (destroyed || !state.kind) return;
      audio?.unlock?.();
      if (feedback === 'select') audio?.playSelect?.();
      else audio?.playChannelTick?.();
      const val = typeof valueFn === 'function' ? valueFn() : undefined;
      void control(command, val);
    };
  }

  const onPrevClick = handleTransportClick('previous');
  const onRewClick = handleTransportClick('seek', () => -10);
  const onToggleClick = handleTransportClick('toggle', null, 'select');
  const onFwdClick = handleTransportClick('seek', () => 10);
  const onNextClick = handleTransportClick('next');
  const onStopClick = handleTransportClick('stop', null, 'select');
  const onVolDownClick = handleTransportClick('volume', () => clampVolume(state.volume - 0.1));
  const onVolUpClick = handleTransportClick('volume', () => clampVolume(state.volume + 0.1));

  prevBtn?.addEventListener?.('click', onPrevClick);
  rewBtn?.addEventListener?.('click', onRewClick);
  toggleBtn?.addEventListener?.('click', onToggleClick);
  fwdBtn?.addEventListener?.('click', onFwdClick);
  nextBtn?.addEventListener?.('click', onNextClick);
  stopBtn?.addEventListener?.('click', onStopClick);
  volDownBtn?.addEventListener?.('click', onVolDownClick);
  volUpBtn?.addEventListener?.('click', onVolUpClick);

  render();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTicker();
    prevBtn?.removeEventListener?.('click', onPrevClick);
    rewBtn?.removeEventListener?.('click', onRewClick);
    toggleBtn?.removeEventListener?.('click', onToggleClick);
    fwdBtn?.removeEventListener?.('click', onFwdClick);
    nextBtn?.removeEventListener?.('click', onNextClick);
    stopBtn?.removeEventListener?.('click', onStopClick);
    volDownBtn?.removeEventListener?.('click', onVolDownClick);
    volUpBtn?.removeEventListener?.('click', onVolUpClick);
  }

  return {
    update,
    refresh,
    control,
    setVisible,
    refreshTexts,
    getState,
    destroy,
  };
}
