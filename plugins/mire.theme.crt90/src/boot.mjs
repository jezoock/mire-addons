/**
 * Séquence d'allumage cathodique du thème CRT 90 :
 * - Phase 1 (`poweron`) : point lumineux puis balayage horizontal qui s'ouvre verticalement ;
 * - Phase 2 (`static`) : neige TV animée (`xorshift32`), barre de ronflette 50/60 Hz et déchirures de synchro ;
 * - Phase 3 (`lock`) : mire SMPTE 7 barres qui perce la neige et se stabilise ;
 * - Phase 4 (`reveal`) : fondu vers l'interface principale avec calage vertical bref.
 */

export const BOOT_PHASES = Object.freeze({
  POWERON: 'poweron',
  STATIC: 'static',
  LOCK: 'lock',
  REVEAL: 'reveal',
  DONE: 'done',
});

export const BOOT_TIMING = Object.freeze({
  poweronStart: 0,
  poweronEnd: 320,
  staticStart: 320,
  staticEnd: 1550,
  lockStart: 1550,
  lockEnd: 2150,
  revealStart: 2150,
  revealEnd: 2450,
  total: 2450,
});

const BUFFER_WIDTH = 320;
const BUFFER_HEIGHT = 180;

const SMPTE_TRINITRON_TOP = [
  [192, 192, 192],
  [192, 192, 0],
  [0, 192, 192],
  [0, 192, 0],
  [192, 0, 192],
  [192, 0, 0],
  [0, 0, 192],
];

const SMPTE_TRINITRON_MID = [
  [0, 0, 192],
  [12, 12, 16],
  [192, 0, 192],
  [12, 12, 16],
  [0, 192, 192],
  [12, 12, 16],
  [192, 192, 192],
];

const SMPTE_LUMA_STEPS = [225, 195, 165, 138, 108, 78, 52];

/** Détermine la phase courante et sa progression normalisée à partir d'un temps écoulé (ms). */
export function phaseAt(elapsedMs, timing = BOOT_TIMING) {
  const t = timing ?? BOOT_TIMING;
  const pEnd = t.poweronEnd ?? BOOT_TIMING.poweronEnd;
  const sEnd = t.staticEnd ?? BOOT_TIMING.staticEnd;
  const lEnd = t.lockEnd ?? BOOT_TIMING.lockEnd;
  const total = t.total ?? t.revealEnd ?? BOOT_TIMING.total;
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const overall = total > 0 ? Math.min(1, elapsed / total) : 1;

  if (elapsed < pEnd) {
    return {
      phase: BOOT_PHASES.POWERON,
      progress: pEnd > 0 ? elapsed / pEnd : 1,
      overall,
    };
  }
  if (elapsed < sEnd) {
    return {
      phase: BOOT_PHASES.STATIC,
      progress: (elapsed - pEnd) / Math.max(1, sEnd - pEnd),
      overall,
    };
  }
  if (elapsed < lEnd) {
    return {
      phase: BOOT_PHASES.LOCK,
      progress: (elapsed - sEnd) / Math.max(1, lEnd - sEnd),
      overall,
    };
  }
  if (elapsed < total) {
    return {
      phase: BOOT_PHASES.REVEAL,
      progress: (elapsed - lEnd) / Math.max(1, total - lEnd),
      overall,
    };
  }
  return { phase: BOOT_PHASES.DONE, progress: 1, overall: 1 };
}

/** Générateur `xorshift32` rapide pour animer le grain TV à 60 Hz sans allocation. */
function xorshift32(x) {
  let v = x | 0 || 0x13579bdf;
  v ^= v << 13;
  v ^= v >>> 17;
  v ^= v << 5;
  return v >>> 0;
}

/** Applique la teinte du tube phosphore actif à une luminance [0..255]. */
function tintChannel(luma, phosphor, out) {
  if (phosphor === 'green') {
    out[0] = (luma * 0.16) | 0;
    out[1] = luma;
    out[2] = (luma * 0.36) | 0;
  } else if (phosphor === 'amber') {
    out[0] = luma;
    out[1] = (luma * 0.62) | 0;
    out[2] = (luma * 0.1) | 0;
  } else {
    out[0] = (luma * 0.92) | 0;
    out[1] = (luma * 0.97) | 0;
    out[2] = Math.min(255, (luma * 1.06) | 0);
  }
}

/** Prépare un tampon RGBA 320×180 de la mire SMPTE adaptée au phosphore actif. */
function buildSmpteBuffer(phosphor) {
  const buf = new Uint8ClampedArray(BUFFER_WIDTH * BUFFER_HEIGHT * 4);
  const rgb = [0, 0, 0];

  for (let y = 0; y < BUFFER_HEIGHT; y += 1) {
    const isTop = y < 120;
    const isMid = y >= 120 && y < 134;
    const scanDim = y % 2 === 1 ? 0.92 : 1;

    for (let x = 0; x < BUFFER_WIDTH; x += 1) {
      const col = Math.min(6, Math.floor((x * 7) / BUFFER_WIDTH));
      if (phosphor === 'green' || phosphor === 'amber') {
        const luma = isTop
          ? SMPTE_LUMA_STEPS[col]
          : isMid
            ? col % 2 === 0
              ? SMPTE_LUMA_STEPS[6 - col]
              : 14
            : x < 160
              ? 185
              : x < 240
                ? 24
                : 72;
        tintChannel(luma, phosphor, rgb);
      } else if (isTop) {
        const bar = SMPTE_TRINITRON_TOP[col];
        rgb[0] = bar[0];
        rgb[1] = bar[1];
        rgb[2] = bar[2];
      } else if (isMid) {
        const bar = SMPTE_TRINITRON_MID[col];
        rgb[0] = bar[0];
        rgb[1] = bar[1];
        rgb[2] = bar[2];
      } else if (x < 56) {
        rgb[0] = 0;
        rgb[1] = 33;
        rgb[2] = 76;
      } else if (x < 112) {
        rgb[0] = 228;
        rgb[1] = 234;
        rgb[2] = 242;
      } else if (x < 168) {
        rgb[0] = 50;
        rgb[1] = 0;
        rgb[2] = 106;
      } else if (x < 224) {
        rgb[0] = 16;
        rgb[1] = 18;
        rgb[2] = 22;
      } else if (x < 252) {
        rgb[0] = 8;
        rgb[1] = 10;
        rgb[2] = 12;
      } else if (x < 280) {
        rgb[0] = 28;
        rgb[1] = 32;
        rgb[2] = 38;
      } else {
        rgb[0] = 14;
        rgb[1] = 16;
        rgb[2] = 20;
      }

      const idx = (y * BUFFER_WIDTH + x) * 4;
      buf[idx] = (rgb[0] * scanDim) | 0;
      buf[idx + 1] = (rgb[1] * scanDim) | 0;
      buf[idx + 2] = (rgb[2] * scanDim) | 0;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

/** Crée le contrôleur de séquence de démarrage cathodique. */
export function createBootSequence(options = {}) {
  const {
    overlay = null,
    canvas = null,
    screen = null,
    labelEl = null,
    signalEl = null,
    skipBtn = null,
    getPhosphor = () => 'trinitron',
    t = (k) => k,
    audio = null,
    onComplete = null,
    timing = BOOT_TIMING,
    now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    requestFrame = (cb) =>
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame(cb)
        : globalThis.setTimeout(() => cb(now()), 16),
    cancelFrame = (id) =>
      typeof globalThis.cancelAnimationFrame === 'function'
        ? globalThis.cancelAnimationFrame(id)
        : globalThis.clearTimeout(id),
  } = options;

  let active = false;
  let completed = false;
  let visible = true;
  let destroyed = false;
  let rafId = null;
  let elapsed = 0;
  let lastTick = null;
  let lastPhase = null;
  let frameCount = 0;
  let prngState = 0x1990f00d;
  let ctx = null;
  let imageData = null;
  const smpteCache = new Map();

  function setBodyState(stateName) {
    if (typeof document !== 'undefined' && document.body?.dataset) {
      document.body.dataset.bootState = stateName;
    }
  }

  function setSignalLevel(level) {
    if (!signalEl) return;
    if (signalEl.dataset) signalEl.dataset.level = String(level);
  }

  function getSmpte(phosphor) {
    const key = phosphor === 'green' || phosphor === 'amber' ? phosphor : 'trinitron';
    if (!smpteCache.has(key)) {
      smpteCache.set(key, buildSmpteBuffer(key));
    }
    return smpteCache.get(key);
  }

  function cancelScheduledFrame() {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  }

  /** Initialise le contexte Canvas 2D basse résolution (`320×180`, lissage coupé). */
  function initCanvas() {
    if (!canvas || typeof canvas.getContext !== 'function') {
      ctx = null;
      imageData = null;
      return;
    }
    canvas.width = BUFFER_WIDTH;
    canvas.height = BUFFER_HEIGHT;
    ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    imageData = typeof ctx.createImageData === 'function' ? ctx.createImageData(BUFFER_WIDTH, BUFFER_HEIGHT) : null;
  }

  /** Dessine la phase 1 : point central puis ligne cathodique qui s'ouvre verticalement. */
  function renderPowerOn(data, progress, phosphor) {
    const cx = BUFFER_WIDTH * 0.5;
    const cy = BUFFER_HEIGHT * 0.5;
    const hEase = Math.min(1, progress / 0.48);
    const halfW = 3 + (cx - 3) * (1 - Math.pow(1 - hEase, 3));
    const vEase = progress <= 0.45 ? 0 : Math.min(1, (progress - 0.45) / 0.4);
    const halfH = 1.4 + (cy - 1.4) * (1 - Math.pow(1 - vEase, 3));
    const bloom = progress > 0.78 ? (progress - 0.78) / 0.22 : 0;
    const rgb = [0, 0, 0];

    for (let y = 0; y < BUFFER_HEIGHT; y += 1) {
      const dy = Math.abs(y - cy);
      const inBand = dy <= halfH;
      const edgeFade = inBand ? Math.max(0, 1 - Math.pow(dy / Math.max(1, halfH), 4)) : Math.max(0, 1 - (dy - halfH) / 6);
      const scanMul = y % 2 === 0 ? 1 : 0.76;

      for (let x = 0; x < BUFFER_WIDTH; x += 1) {
        const dx = Math.abs(x - cx);
        let luma = 4;
        if (dx <= halfW && (inBand || dy <= halfH + 5)) {
          const xFalloff = 1 - Math.pow(dx / Math.max(1, halfW), 6) * 0.35;
          const core = vEase < 0.25 ? 255 : 155 + (1 - vEase) * 95 + bloom * 55;
          luma = Math.min(255, Math.max(4, core * edgeFade * xFalloff * scanMul));
        }
        tintChannel(luma | 0, phosphor, rgb);
        const idx = (y * BUFFER_WIDTH + x) * 4;
        data[idx] = rgb[0];
        data[idx + 1] = rgb[1];
        data[idx + 2] = rgb[2];
        data[idx + 3] = 255;
      }
    }
  }

  /** Dessine la phase 2 : neige TV (`xorshift32`), ronflette 50/60 Hz et déchirures horizontales. */
  function renderStatic(data, progress, phosphor) {
    const smpte = progress > 0.72 ? getSmpte(phosphor) : null;
    const smpteBlend = smpte ? ((progress - 0.72) / 0.28) * 0.26 : 0;
    const humY = (elapsed * 0.09) % BUFFER_HEIGHT;
    const rgb = [0, 0, 0];
    let rng = prngState;

    // 2 à 3 bandes aléatoires de déchirure de synchronisation horizontale par image.
    rng = xorshift32(rng);
    const tearBandA = rng % BUFFER_HEIGHT;
    rng = xorshift32(rng);
    const tearBandB = rng % BUFFER_HEIGHT;

    for (let y = 0; y < BUFFER_HEIGHT; y += 1) {
      const humDist = Math.abs(y - humY);
      const humWrap = Math.min(humDist, BUFFER_HEIGHT - humDist);
      const humWave = humWrap < 22 ? Math.cos((humWrap / 22) * Math.PI * 0.5) * -32 : 0;
      const inTear = Math.abs(y - tearBandA) < 4 || Math.abs(y - tearBandB) < 3;
      const tearBoost = inTear ? 38 : 0;
      const scanDim = y % 2 === 1 ? 0.88 : 1;

      for (let x = 0; x < BUFFER_WIDTH; x += 1) {
        rng = xorshift32(rng);
        const grain = rng & 0xff;
        const luma = Math.max(6, Math.min(255, (grain * 0.85 + 16 + humWave + tearBoost) * scanDim)) | 0;
        const idx = (y * BUFFER_WIDTH + x) * 4;

        if (phosphor === 'trinitron' && (rng & 0x7f) === 1 && grain > 175) {
          // Rares scintillements RVB dus aux sous-pixels du masque Trinitron sur neige intense.
          const pick = (rng >>> 8) % 3;
          rgb[0] = pick === 0 ? 235 : pick === 1 ? 75 : 245;
          rgb[1] = pick === 0 ? 245 : pick === 1 ? 245 : 95;
          rgb[2] = pick === 0 ? 255 : pick === 1 ? 255 : 210;
        } else {
          tintChannel(luma, phosphor, rgb);
        }

        if (smpte && smpteBlend > 0) {
          const sIdx = (y * BUFFER_WIDTH + ((x + (inTear ? 18 : 0)) % BUFFER_WIDTH)) * 4;
          const keep = 1 - smpteBlend;
          data[idx] = (rgb[0] * keep + smpte[sIdx] * smpteBlend) | 0;
          data[idx + 1] = (rgb[1] * keep + smpte[sIdx + 1] * smpteBlend) | 0;
          data[idx + 2] = (rgb[2] * keep + smpte[sIdx + 2] * smpteBlend) | 0;
        } else {
          data[idx] = rgb[0];
          data[idx + 1] = rgb[1];
          data[idx + 2] = rgb[2];
        }
        data[idx + 3] = 255;
      }
    }
    prngState = rng;
  }

  /** Dessine la phase 3/4 : mire SMPTE 7 barres qui se verrouille à travers la neige décroissante. */
  function renderLock(data, progress, phosphor, holdClean = false) {
    const smpte = getSmpte(phosphor);
    const snowWeight = holdClean ? 0.015 : Math.pow(1 - progress, 1.8) * 0.85;
    const maxJitter = holdClean ? 0 : Math.round(Math.pow(1 - progress, 2) * 26);
    const flashLine = !holdClean && progress < 0.14 ? 1 - progress / 0.14 : 0;
    const rgb = [0, 0, 0];
    let rng = prngState;

    for (let y = 0; y < BUFFER_HEIGHT; y += 1) {
      rng = xorshift32(rng);
      const jitter = maxJitter > 0 ? ((rng % (maxJitter * 2 + 1)) - maxJitter + BUFFER_WIDTH) % BUFFER_WIDTH : 0;
      const flashBoost = flashLine > 0 && Math.abs(y - BUFFER_HEIGHT * 0.5) < 3 ? flashLine * 140 : 0;

      for (let x = 0; x < BUFFER_WIDTH; x += 1) {
        const srcX = (x + jitter) % BUFFER_WIDTH;
        const srcIdx = (y * BUFFER_WIDTH + srcX) * 4;
        const dstIdx = (y * BUFFER_WIDTH + x) * 4;

        rng = xorshift32(rng);
        const luma = rng & 0xff;
        tintChannel(luma, phosphor, rgb);

        const keep = 1 - snowWeight;
        data[dstIdx] = Math.min(255, (smpte[srcIdx] * keep + rgb[0] * snowWeight + flashBoost) | 0);
        data[dstIdx + 1] = Math.min(255, (smpte[srcIdx + 1] * keep + rgb[1] * snowWeight + flashBoost) | 0);
        data[dstIdx + 2] = Math.min(255, (smpte[srcIdx + 2] * keep + rgb[2] * snowWeight + flashBoost) | 0);
        data[dstIdx + 3] = 255;
      }
    }
    prngState = rng;
  }

  /** Rend une image du canvas et met à jour l'OSD de démarrage selon la phase. */
  function renderFrame(snapshot) {
    const { phase, progress } = snapshot;
    const phosphor = getPhosphor?.() ?? 'trinitron';

    if (phase !== lastPhase) {
      lastPhase = phase;
      if (overlay?.dataset) overlay.dataset.phase = phase;
      if (phase === BOOT_PHASES.POWERON) {
        audio?.playPowerOn?.();
        setSignalLevel(0);
      } else if (phase === BOOT_PHASES.STATIC) {
        audio?.startStatic?.();
      } else if (phase === BOOT_PHASES.LOCK) {
        audio?.stopStatic?.(0.28);
        audio?.playSignalLock?.();
        if (labelEl) labelEl.textContent = t('boot.locked');
        setSignalLevel(5);
      } else if (phase === BOOT_PHASES.REVEAL) {
        overlay?.classList?.add('crt-boot--revealing');
        screen?.classList?.add('crt-screen--entering');
        setSignalLevel(5);
      }
    }

    if (phase === BOOT_PHASES.STATIC) {
      if (progress < 0.38) {
        if (labelEl) labelEl.textContent = t('boot.noSignal');
        setSignalLevel(frameCount % 8 < 3 ? 0 : 1);
      } else {
        if (labelEl) labelEl.textContent = t('boot.tuning');
        setSignalLevel(progress < 0.62 ? 2 : progress < 0.84 ? 3 : 4);
      }
    }

    if (ctx && imageData) {
      const { data } = imageData;
      if (phase === BOOT_PHASES.POWERON) renderPowerOn(data, progress, phosphor);
      else if (phase === BOOT_PHASES.STATIC) renderStatic(data, progress, phosphor);
      else if (phase === BOOT_PHASES.LOCK) renderLock(data, progress, phosphor, false);
      else if (phase === BOOT_PHASES.REVEAL) renderLock(data, 1, phosphor, true);
      ctx.putImageData(imageData, 0, 0);
    }
  }

  /** Termine la séquence, coupe la boucle RAF et notifie `onComplete` une seule fois. */
  function finish({ fadeSec = 0.12 } = {}) {
    if (completed) return;
    completed = true;
    active = false;
    cancelScheduledFrame();
    audio?.stopStatic?.(fadeSec);

    if (overlay) {
      overlay.classList?.remove('crt-boot--revealing');
      if (overlay.dataset) overlay.dataset.phase = BOOT_PHASES.DONE;
      overlay.hidden = true;
      overlay.setAttribute?.('aria-hidden', 'true');
    }
    screen?.classList?.remove('crt-screen--entering');
    setBodyState(BOOT_PHASES.DONE);
    onComplete?.();
  }

  function scheduleNext() {
    if (!active || completed || !visible || destroyed) return;
    rafId = requestFrame(onTick);
  }

  function onTick(timestamp) {
    rafId = null;
    if (!active || completed || !visible || destroyed) return;

    const current = typeof timestamp === 'number' ? timestamp : now();
    if (lastTick === null) {
      lastTick = current;
    } else if (current > lastTick) {
      elapsed += current - lastTick;
      lastTick = current;
    }
    frameCount += 1;

    const snapshot = phaseAt(elapsed, timing);
    if (snapshot.phase === BOOT_PHASES.DONE) {
      finish({ fadeSec: 0.15 });
      return;
    }

    renderFrame(snapshot);
    scheduleNext();
  }

  function onSkipClick(event) {
    event?.stopPropagation?.();
    audio?.unlock?.();
    skip();
  }

  if (skipBtn && typeof skipBtn.addEventListener === 'function') {
    skipBtn.addEventListener('click', onSkipClick);
  }

  /** Démarre la séquence ou passe immédiatement à l'état terminé si désactivée / mouvement réduit. */
  function start({ enabled = true, reducedMotion = false } = {}) {
    if (destroyed) return;
    cancelScheduledFrame();
    completed = false;
    elapsed = 0;
    lastTick = null;
    lastPhase = null;
    frameCount = 0;

    if (!enabled || reducedMotion) {
      finish({ fadeSec: 0.05 });
      return;
    }

    active = true;
    setBodyState('booting');
    if (overlay) {
      overlay.classList?.remove('crt-boot--revealing');
      overlay.hidden = false;
      overlay.setAttribute?.('aria-hidden', 'false');
      if (overlay.dataset) overlay.dataset.phase = BOOT_PHASES.POWERON;
    }
    screen?.classList?.remove('crt-screen--entering');
    initCanvas();

    lastTick = now();
    renderFrame(phaseAt(0, timing));
    scheduleNext();
  }

  /** Interrompt immédiatement le boot (touche, clic, manette). */
  function skip() {
    if (destroyed || completed) return;
    finish({ fadeSec: 0.08 });
  }

  /** Suspend le RAF lorsque le thème est masqué (`view.changed`) et reprend sans saut de phase. */
  function setVisible(nextVisible) {
    const next = Boolean(nextVisible);
    if (next === visible) return;
    visible = next;
    if (!active || completed || destroyed) return;

    if (!visible) {
      cancelScheduledFrame();
      lastTick = null;
    } else if (rafId === null) {
      lastTick = now();
      scheduleNext();
    }
  }

  function isActive() {
    return active && !completed && !destroyed;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    active = false;
    cancelScheduledFrame();
    audio?.stopStatic?.(0.05);
    if (skipBtn && typeof skipBtn.removeEventListener === 'function') {
      skipBtn.removeEventListener('click', onSkipClick);
    }
  }

  return {
    start,
    skip,
    setVisible,
    isActive,
    destroy,
  };
}
