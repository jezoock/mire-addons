/**
 * Transition caméra 3D à travers l'icône filaire du carrousel et tunnel vectoriel CRT 90s :
 * - calculs purs de progression et d'interpolation (`easeInOutCubic`, `easeInExpo`, `computeZoomState`) ;
 * - rendu Canvas 2D d'anneaux tunnel et de lignes de vitesse synchronisés au carrousel 3D ;
 * - gestion sûre des réentrées via jeton monotone, respect de `prefers-reduced-motion` et veille hors écran.
 */
import { getVectorPalette } from './engine3d.mjs';

export const ZOOM_DURATION_IN = 520;
export const ZOOM_DURATION_OUT = 440;

const MIDPOINT_IN = 0.72;
const MIDPOINT_OUT = 0.38;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/** Courbe cubique douce à l'entrée et à la sortie sur `[0, 1]`. */
export function easeInOutCubic(t) {
  const p = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

/** Accélération exponentielle sur `[0, 1]` pour l'effet de plongée dans le tube. */
export function easeInExpo(t) {
  const p = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return Math.pow(2, 10 * p - 10);
}

/**
 * Calcule l'état synchronisé caméra 3D + tunnel vectoriel + apparition du navigateur média
 * pour `direction` (`'in'` ou `'out'`) et `progress` dans `[0, 1]`.
 */
export function computeZoomState(direction, progress) {
  const p = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  const isOut = direction === 'out';

  if (!isOut) {
    const cubic = easeInOutCubic(p);
    const expo = easeInExpo(p);
    const plunge = 0.62 * cubic + 0.38 * expo;
    const midpointReached = p >= MIDPOINT_IN;
    const revealP = midpointReached ? clamp((p - MIDPOINT_IN) / (1 - MIDPOINT_IN), 0, 1) : 0;
    const revealEase = easeInOutCubic(revealP);

    const tunnelIntensity =
      p <= MIDPOINT_IN
        ? easeInOutCubic(p / MIDPOINT_IN)
        : Math.max(0, 1 - easeInOutCubic((p - MIDPOINT_IN) / (1 - MIDPOINT_IN)));

    const flashAlpha =
      p > 0.42 && p < 1
        ? Math.pow(Math.sin(((p - 0.42) / 0.58) * Math.PI), 1.6) * 0.58
        : 0;

    return {
      cameraZOffset: 5.4 * plunge,
      fovBoost: 240 * (0.5 * cubic + 0.5 * expo),
      activeScaleBoost: 1 + 2.4 * (0.45 * cubic + 0.55 * expo),
      hideOthersAlpha: clamp(1 - p * 2.1, 0, 1),
      gridSpeedBoost: 6.5 * (0.4 * cubic + 0.6 * expo),
      tunnelIntensity,
      flashAlpha,
      mediaScale: 0.88 + 0.12 * revealEase,
      mediaOpacity: midpointReached ? revealEase : 0,
      midpointReached,
    };
  }

  const pull = easeInOutCubic(1 - p);
  const midpointReached = p >= MIDPOINT_OUT;
  const hideP = clamp(p / MIDPOINT_OUT, 0, 1);
  const hideEase = easeInOutCubic(hideP);

  const tunnelIntensity =
    p <= MIDPOINT_OUT
      ? easeInOutCubic(p / MIDPOINT_OUT)
      : Math.max(0, 1 - easeInOutCubic((p - MIDPOINT_OUT) / (1 - MIDPOINT_OUT)));

  const flashAlpha =
    p > 0.08 && p < 0.76
      ? Math.pow(Math.sin(((p - 0.08) / 0.68) * Math.PI), 1.6) * 0.44
      : 0;

  return {
    cameraZOffset: 5.4 * pull,
    fovBoost: 240 * pull,
    activeScaleBoost: 1 + 2.4 * pull,
    hideOthersAlpha: clamp((p - 0.35) / 0.65, 0, 1),
    gridSpeedBoost: 4.2 * pull,
    tunnelIntensity,
    flashAlpha,
    mediaScale: midpointReached ? 0.88 : 1 - 0.12 * hideEase,
    mediaOpacity: midpointReached ? 0 : 1 - hideEase,
    midpointReached,
  };
}

/** Trace un polygone régulier centré en `(cx, cy)` pour évoquer les cadres vectoriels 90s. */
function traceTunnelPolygon(ctx, cx, cy, rx, ry, sides, rotation) {
  ctx.beginPath();
  for (let i = 0; i <= sides; i += 1) {
    const a = rotation + (i / sides) * Math.PI * 2;
    const x = cx + Math.cos(a) * rx;
    const y = cy + Math.sin(a) * ry;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

/** Crée le contrôleur de zoom caméra 3D entre l'accueil et le navigateur média. */
export function createZoomTransition(options = {}) {
  const {
    canvas = null,
    homeEl = null,
    mediaEl = null,
    carousel = null,
    audio = null,
    getPhosphor = () => 'trinitron',
    getReducedMotion = () => false,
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

  let visible = true;
  let destroyed = false;
  let token = 0;
  let rafId = null;
  let activeRun = null;

  const viewport = {
    width: 960,
    height: 540,
    dpr: 1,
  };

  function cancelScheduledFrame() {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  }

  function clearMediaStyle() {
    if (!mediaEl) return;
    if (mediaEl.style) {
      mediaEl.style.opacity = '';
      mediaEl.style.transform = '';
    }
    mediaEl.removeAttribute?.('style');
    mediaEl.classList?.remove('crt-media--entering', 'crt-media--exiting');
  }

  function applyMediaTransform(state) {
    if (!mediaEl?.style) return;
    mediaEl.style.opacity = state.mediaOpacity.toFixed(3);
    mediaEl.style.transform = `scale(${state.mediaScale.toFixed(4)})`;
  }

  function measureCanvas() {
    const parent = canvas?.parentElement;
    const rect = typeof canvas?.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
    const parentRect = typeof parent?.getBoundingClientRect === 'function' ? parent.getBoundingClientRect() : null;
    const width = Math.max(1, rect?.width || parentRect?.width || canvas?.clientWidth || canvas?.width || 960);
    const height = Math.max(1, rect?.height || parentRect?.height || canvas?.clientHeight || canvas?.height || 540);
    const rawDpr = typeof globalThis.window !== 'undefined' ? globalThis.window.devicePixelRatio || 1 : 1;
    const dpr = clamp(rawDpr, 1, 2);

    viewport.width = width;
    viewport.height = height;
    viewport.dpr = dpr;

    if (canvas) {
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
    }
  }

  function clearCanvas() {
    const ctx = typeof canvas?.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return;
    ctx.save?.();
    ctx.setTransform?.(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.clearRect?.(0, 0, viewport.width, viewport.height);
    ctx.restore?.();
  }

  /** Dessine les anneaux du tunnel vectoriel, les stries de vitesse et le halo de phosphore. */
  function drawWarpCanvas(state, direction, progress) {
    const ctx = typeof canvas?.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return;

    const { width, height, dpr } = viewport;
    const cx = width * 0.5;
    const cy = height * 0.42;
    const maxRadius = Math.hypot(width, height) * 0.62;
    const palette = getVectorPalette(getPhosphor?.() ?? 'trinitron');

    ctx.save?.();
    ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect?.(0, 0, width, height);

    if (state.tunnelIntensity > 0.01) {
      const ringCount = 9;
      const travel = direction === 'out' ? -progress * 2.6 : progress * 3.1;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let i = 0; i < ringCount; i += 1) {
        const phase = (((i / ringCount) + travel) % 1 + 1) % 1;
        const depth = Math.pow(phase, 2.05);
        const rx = Math.max(12, maxRadius * depth);
        const ry = Math.max(8, maxRadius * depth * 0.64);
        const ringAlpha = state.tunnelIntensity * Math.sin(phase * Math.PI) * 0.72;
        if (ringAlpha <= 0.015) continue;

        const rot = (direction === 'out' ? -1 : 1) * progress * 0.22 + i * 0.04;

        if (state.tunnelIntensity > 0.22) {
          ctx.lineWidth = 1.1 + depth * 1.4;
          ctx.globalAlpha = ringAlpha * 0.42;
          traceTunnelPolygon(ctx, cx - 2.2, cy, rx, ry, 8, rot);
          ctx.strokeStyle = palette.chromaR;
          ctx.stroke();

          traceTunnelPolygon(ctx, cx + 2.2, cy, rx, ry, 8, rot);
          ctx.strokeStyle = palette.chromaB;
          ctx.stroke();
        }

        traceTunnelPolygon(ctx, cx, cy, rx, ry, 8, rot);
        ctx.strokeStyle = i % 2 === 0 ? palette.primary : palette.accent;
        ctx.lineWidth = 1.2 + depth * 2.2;
        ctx.globalAlpha = ringAlpha;
        ctx.stroke();
      }

      // Lignes radiales de vitesse façon hyperespace CRT 1990.
      const rayCount = 24;
      for (let i = 0; i < rayCount; i += 1) {
        const a = (i / rayCount) * Math.PI * 2 + progress * 0.14;
        const inner = maxRadius * (0.08 + ((i * 7) % 5) * 0.03);
        const outer = maxRadius * (0.48 + 0.52 * state.tunnelIntensity);
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);

        ctx.beginPath();
        ctx.moveTo(cx + cosA * inner, cy + sinA * inner * 0.76);
        ctx.lineTo(cx + cosA * outer, cy + sinA * outer * 0.88);
        ctx.strokeStyle = i % 4 === 0 ? palette.accent : palette.primary;
        ctx.lineWidth = i % 4 === 0 ? 1.6 : 1.0;
        ctx.globalAlpha = state.tunnelIntensity * (i % 4 === 0 ? 0.52 : 0.34);
        ctx.stroke();
      }
    }

    if (state.flashAlpha > 0.01) {
      if (typeof ctx.createRadialGradient === 'function') {
        const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxRadius * 0.9);
        grad.addColorStop(0, palette.core ?? '#ffffff');
        grad.addColorStop(0.28, palette.glow);
        grad.addColorStop(0.65, palette.accentGlow ?? palette.glow);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = state.flashAlpha;
        ctx.fillStyle = grad;
        ctx.fillRect?.(0, 0, width, height);
      } else {
        ctx.globalAlpha = state.flashAlpha * 0.45;
        ctx.fillStyle = palette.glow;
        ctx.fillRect?.(0, 0, width, height);
      }
    }

    ctx.restore?.();
  }

  /** Termine la transition en cours et remet les éléments DOM et le carrousel au propre. */
  function finalizeRun(run, { fireCallbacks = true } = {}) {
    if (!run || run.finished) return;
    run.finished = true;
    cancelScheduledFrame();
    if (activeRun === run) activeRun = null;

    carousel?.setExternalRenderState?.(null);
    clearCanvas();
    if (canvas) canvas.hidden = true;

    if (run.direction === 'in') {
      if (mediaEl) mediaEl.hidden = false;
      clearMediaStyle();
      if (fireCallbacks && !run.midpointFired) {
        run.midpointFired = true;
        run.onMidpoint?.();
      }
      if (homeEl) homeEl.hidden = true;
    } else {
      if (mediaEl) mediaEl.hidden = true;
      clearMediaStyle();
      if (homeEl) homeEl.hidden = false;
      if (fireCallbacks && !run.midpointFired) {
        run.midpointFired = true;
        run.onMidpoint?.();
      }
    }

    if (fireCallbacks && run.token === token && !destroyed) {
      run.onComplete?.();
    }
  }

  function stepFrame(timestamp) {
    rafId = null;
    const run = activeRun;
    if (!run || destroyed || !visible || run.token !== token) return;

    const current = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : now();
    if (run.lastTick === null) {
      run.lastTick = current;
    } else if (current > run.lastTick) {
      run.elapsed += current - run.lastTick;
      run.lastTick = current;
    }

    const progress = run.duration > 0 ? clamp(run.elapsed / run.duration, 0, 1) : 1;
    const state = computeZoomState(run.direction, progress);

    carousel?.setExternalRenderState?.(state);
    drawWarpCanvas(state, run.direction, progress);

    if (run.direction === 'in') {
      if (state.midpointReached) {
        if (!run.midpointFired) {
          run.midpointFired = true;
          if (mediaEl) {
            mediaEl.hidden = false;
            mediaEl.classList?.remove('crt-media--exiting');
            mediaEl.classList?.add('crt-media--entering');
          }
          run.onMidpoint?.();
          if (run.token !== token || destroyed || !activeRun) return;
        }
        applyMediaTransform(state);
      }
    } else {
      if (!state.midpointReached && mediaEl && !mediaEl.hidden) {
        applyMediaTransform(state);
      }
      if (state.midpointReached && !run.midpointFired) {
        run.midpointFired = true;
        if (mediaEl) mediaEl.hidden = true;
        clearMediaStyle();
        run.onMidpoint?.();
        if (run.token !== token || destroyed || !activeRun) return;
      }
    }

    if (progress >= 1) {
      finalizeRun(run, { fireCallbacks: true });
      return;
    }

    rafId = requestFrame(stepFrame);
  }

  function startTransition(direction, { onMidpoint = null, onComplete = null } = {}) {
    if (destroyed) return;
    const myToken = ++token;
    cancelScheduledFrame();
    activeRun = null;

    if (getReducedMotion?.()) {
      carousel?.setExternalRenderState?.(null);
      clearCanvas();
      if (canvas) canvas.hidden = true;
      clearMediaStyle();

      if (direction === 'in') {
        if (mediaEl) mediaEl.hidden = false;
        onMidpoint?.();
        if (myToken !== token || destroyed) return;
        if (homeEl) homeEl.hidden = true;
      } else {
        if (mediaEl) mediaEl.hidden = true;
        if (homeEl) homeEl.hidden = false;
        onMidpoint?.();
        if (myToken !== token || destroyed) return;
      }
      onComplete?.();
      return;
    }

    audio?.playZoom?.(direction);

    const run = {
      token: myToken,
      direction,
      duration: direction === 'out' ? ZOOM_DURATION_OUT : ZOOM_DURATION_IN,
      elapsed: 0,
      lastTick: now(),
      midpointFired: false,
      finished: false,
      onMidpoint,
      onComplete,
    };
    activeRun = run;

    if (canvas) canvas.hidden = false;
    measureCanvas();

    if (homeEl) homeEl.hidden = false;
    if (direction === 'out' && mediaEl && !mediaEl.hidden) {
      mediaEl.classList?.remove('crt-media--entering');
      mediaEl.classList?.add('crt-media--exiting');
    }

    carousel?.setVisible?.(true);
    const initialState = computeZoomState(direction, 0);
    carousel?.setExternalRenderState?.(initialState);
    drawWarpCanvas(initialState, direction, 0);

    if (visible) {
      rafId = requestFrame(stepFrame);
    } else {
      finalizeRun(run, { fireCallbacks: true });
    }
  }

  /** Plonge la caméra à travers l'icône sélectionnée puis révèle le navigateur média. */
  function zoomIn(callbacks) {
    startTransition('in', callbacks);
  }

  /** Ramène la caméra depuis le navigateur média vers l'anneau 3D des chaînes. */
  function zoomOut(callbacks) {
    startTransition('out', callbacks);
  }

  /** Nettoie proprement toute transition en cours si l'écran est masqué par Mire. */
  function setVisible(nextVisible) {
    const next = Boolean(nextVisible);
    if (next === visible) return;
    visible = next;
    if (!visible && activeRun) {
      finalizeRun(activeRun, { fireCallbacks: true });
    }
  }

  function isActive() {
    return Boolean(activeRun && !destroyed);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    ++token;
    cancelScheduledFrame();
    activeRun = null;
    carousel?.setExternalRenderState?.(null);
    clearCanvas();
    if (canvas) canvas.hidden = true;
    clearMediaStyle();
  }

  return {
    zoomIn,
    zoomOut,
    setVisible,
    isActive,
    destroy,
  };
}
