/**
 * Contrôleur du carrousel 3D filaire pour la page d'accueil CRT 90 :
 * - gestion pure de l'anneau 3D (`wrapIndex`, `shortestAngleDelta`, `ringSlotPosition`, `hitTestChannel`) ;
 * - animation fluide à ressort angulaire, mise en veille RAF automatique hors vue (`setVisible`) ;
 * - rendu du nom OSD, points d'index, boutons précédent/suivant, molette souris et clic direct sur les maillages 3D ;
 * - point d'accroche `setExternalRenderState` pour le futur zoom caméra PR 4.
 */
import { drawFloorHalo, drawHorizonGrid, drawWireframeMesh, getVectorPalette } from './engine3d.mjs';
import { getMeshForChannel } from './meshes.mjs';

const TWO_PI = Math.PI * 2;
const WHEEL_COOLDOWN_MS = 160;

/** Ramène un indice quelconque dans `[0, count - 1]` par bouclage circulaire. */
export function wrapIndex(index, count) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const n = Math.trunc(index);
  return ((n % count) + count) % count;
}

/** Retourne l'écart angulaire le plus court de `current` vers `target` dans `[-π, π]`. */
export function shortestAngleDelta(current, target) {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return 0;
  let diff = (((target - current) % TWO_PI) + TWO_PI) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  return diff;
}

/** Calcule la position 3D et la proéminence d'un emplacement sur l'anneau du carrousel. */
export function ringSlotPosition(index, currentAngle, count, layout = {}) {
  const safeCount = Math.max(1, Number.isFinite(count) && count > 0 ? count : 1);
  const step = TWO_PI / safeCount;
  const angle = shortestAngleDelta(0, index * step - currentAngle);

  const radiusX = layout.radiusX ?? 3.45;
  const radiusZ = layout.radiusZ ?? 2.45;
  const centerZ = layout.centerZ ?? 0.35;
  const baseY = layout.baseY ?? -0.08;
  const liftY = layout.liftY ?? 0.62;

  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const x = radiusX * sinA;
  const z = centerZ - radiusZ * cosA;
  const y = baseY + (1 - cosA) * liftY;
  const prominence = Math.pow(Math.max(0, (cosA + 1) * 0.5), 1.35);

  return { x, y, z, angle, prominence };
}

/** Retourne l'indice de la chaîne la plus proche devant la caméra sous `(x, y)`, sinon `-1`. */
export function hitTestChannel(x, y, hits) {
  if (!Array.isArray(hits) || hits.length === 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
    return -1;
  }

  let bestIndex = -1;
  let bestDepth = Infinity;
  let bestDist = Infinity;
  const pad = 12;

  for (const hit of hits) {
    if (!hit) continue;
    const inBox =
      x >= hit.minX - pad &&
      x <= hit.maxX + pad &&
      y >= hit.minY - pad &&
      y <= hit.maxY + pad;
    const dist = Math.hypot(x - hit.cx, y - hit.cy);
    const inCircle = dist <= Math.max(hit.radius ?? 0, 28) * 1.08;
    if (!inBox && !inCircle) continue;

    const depth = Number.isFinite(hit.depth) ? hit.depth : Infinity;
    if (depth < bestDepth - 0.001 || (Math.abs(depth - bestDepth) <= 0.001 && dist < bestDist)) {
      bestDepth = depth;
      bestDist = dist;
      bestIndex = hit.index;
    }
  }

  return bestIndex;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function formatNum(index) {
  return String(index + 1).padStart(2, '0');
}

/** Crée le contrôleur interactif du carrousel 3D filaire. */
export function createCarousel3D(options = {}) {
  const {
    canvas = null,
    stageEl = null,
    osdEl = null,
    nameEl = null,
    numEl = null,
    metaEl = null,
    prevBtn = null,
    nextBtn = null,
    dotsEl = null,
    getPhosphor = () => 'trinitron',
    t = (k) => k,
    onChange = null,
    onActivate = null,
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

  let channels = [];
  let activeIndex = 0;
  let angle = 0;
  let targetAngle = 0;
  let visible = true;
  let reducedMotion = false;
  let destroyed = false;
  let rafId = null;
  let lastTick = null;
  let idleTime = 0;
  let hoveredIndex = -1;
  let lastWheelAt = 0;
  let lastHits = [];
  let externalState = null;
  let resizeObserver = null;
  let dotButtons = [];

  const viewport = {
    width: 800,
    height: 450,
    dpr: 1,
    cx: 400,
    cy: 176,
  };

  function cancelScheduledFrame() {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  }

  function needsContinuousLoop() {
    if (!visible || destroyed) return false;
    if (externalState) return true;
    if (!reducedMotion) return true;
    return Math.abs(shortestAngleDelta(angle, targetAngle)) >= 0.0005;
  }

  function scheduleNext() {
    if (rafId !== null || !needsContinuousLoop()) return;
    rafId = requestFrame(onTick);
  }

  function measureCanvas() {
    const target = stageEl ?? canvas;
    const rect = typeof target?.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
    const rawW = rect?.width || target?.clientWidth || canvas?.width || 800;
    const rawH = rect?.height || target?.clientHeight || canvas?.height || 450;
    const width = Math.max(1, rawW);
    const height = Math.max(1, rawH);
    const rawDpr = typeof globalThis.window !== 'undefined' ? globalThis.window.devicePixelRatio || 1 : 1;
    const dpr = clamp(rawDpr, 1, 2);

    viewport.width = width;
    viewport.height = height;
    viewport.dpr = dpr;
    viewport.cx = width * 0.5;
    viewport.cy = height * 0.39;

    if (canvas) {
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
    }
  }

  function updateDotSelection() {
    dotButtons.forEach((btn, idx) => {
      const isActive = idx === activeIndex;
      btn.setAttribute?.('aria-selected', String(isActive));
      if (btn.dataset) btn.dataset.active = String(isActive);
    });
  }

  function rebuildDots() {
    dotButtons = [];
    if (!dotsEl || typeof document === 'undefined') return;
    dotsEl.replaceChildren();
    if (channels.length <= 1) return;

    channels.forEach((ch, idx) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'crt-carousel-dot';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-label', `${formatNum(idx)} ${ch.name}`);
      dot.addEventListener('click', (event) => {
        event.stopPropagation();
        select(idx, { source: 'dot' });
      });
      dotButtons.push(dot);
      dotsEl.append(dot);
    });
    updateDotSelection();
  }

  function updateOsd() {
    const hasChannels = channels.length > 0;
    if (prevBtn) prevBtn.hidden = channels.length <= 1;
    if (nextBtn) nextBtn.hidden = channels.length <= 1;
    if (osdEl) osdEl.hidden = !hasChannels;

    if (!hasChannels) {
      if (numEl) numEl.textContent = '--';
      if (nameEl) nameEl.textContent = '';
      if (metaEl) metaEl.textContent = '';
      updateDotSelection();
      return;
    }

    const ch = channels[activeIndex];
    const numStr = formatNum(activeIndex);
    if (numEl) numEl.textContent = t('carousel.channelTag', { channel: numStr });
    if (nameEl) nameEl.textContent = ch.name;

    if (metaEl) {
      const parts = [ch.kind === 'list' ? t('carousel.channelTypeList') : t('carousel.channelTypePage')];
      if (typeof ch.count === 'number') {
        parts.push(t('media.groupCount', { count: ch.count }));
      }
      parts.push(t('media.position', { current: activeIndex + 1, total: channels.length }));
      metaEl.textContent = parts.join(' · ');
    }

    dotButtons.forEach((dot, idx) => {
      const item = channels[idx];
      if (item) dot.setAttribute?.('aria-label', `${formatNum(idx)} ${item.name}`);
    });
    updateDotSelection();
  }

  function computeTargetAngle(index) {
    if (channels.length <= 1) return 0;
    return index * (TWO_PI / channels.length);
  }

  /** Dessine une image déterministe du carrousel 3D à l'instant `nowMs`. */
  function renderFrame(nowMs = now()) {
    if (destroyed) return [];
    const currentMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : now();
    const dt = lastTick === null ? 0 : clamp((currentMs - lastTick) / 1000, 0, 0.05);
    lastTick = currentMs;

    const delta = shortestAngleDelta(angle, targetAngle);
    if (reducedMotion || Math.abs(delta) < 0.0005 || dt === 0) {
      if (reducedMotion || Math.abs(delta) < 0.0005) angle = targetAngle;
    } else {
      angle = shortestAngleDelta(0, angle + delta * (1 - Math.exp(-12 * dt)));
    }
    if (!reducedMotion) {
      idleTime += dt;
    }

    const ctx = typeof canvas?.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) {
      lastHits = [];
      return lastHits;
    }

    const palette = getVectorPalette(getPhosphor?.() ?? 'trinitron');
    const ext = externalState ?? {};
    const baseFov = Math.max(220, Math.min(viewport.width * 0.56, viewport.height * 0.96));
    const camera = {
      x: 0,
      y: 0.5 + (ext.cameraYOffset ?? 0),
      z: -5.6 + (ext.cameraZOffset ?? 0),
      yaw: 0,
      pitch: 0.135,
      fov: baseFov + (ext.fovBoost ?? 0),
      near: 0.25,
    };

    ctx.save?.();
    ctx.setTransform?.(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.clearRect?.(0, 0, viewport.width, viewport.height);

    // Grille horizon perspective des années 90 qui réagit à la rotation et au zoom.
    drawHorizonGrid(ctx, camera, viewport, palette, {
      scrollZ: idleTime * 0.48 + (ext.gridSpeedBoost ?? 0),
      yawOffset: angle * 1.35,
      intensity: ext.gridIntensity ?? 1,
      floorY: -1.35,
    });

    const hits = [];
    if (channels.length > 0) {
      const slots = channels.map((ch, idx) => ({
        ch,
        idx,
        slot: ringSlotPosition(idx, angle, channels.length),
      }));

      // Tri du peintre du fond vers l'avant pour superposer fidèlement les icônes.
      slots.sort((a, b) => b.slot.z - a.slot.z);

      for (const item of slots) {
        const { ch, idx, slot } = item;
        const isActive = idx === activeIndex;

        if (isActive) {
          const haloAlpha = clamp(1 - Math.abs(shortestAngleDelta(angle, targetAngle)) * 0.5, 0.35, 1);
          drawFloorHalo(ctx, [slot.x, -1.35, slot.z], 1.18, camera, viewport, palette, haloAlpha);
        }

        const mesh = getMeshForChannel(ch);
        const spin = reducedMotion
          ? 0.44 + (isActive ? 0 : idx * 0.22)
          : isActive
            ? idleTime * 0.72
            : idleTime * 0.32 + idx * 0.7;
        const bob = reducedMotion ? 0 : Math.sin(idleTime * 2.1 + idx * 1.15) * (isActive ? 0.065 : 0.035);
        const tiltX = isActive
          ? 0.16 + (reducedMotion ? 0 : Math.sin(idleTime * 1.15) * 0.045)
          : 0.12;
        const baseScale = isActive
          ? 1.02 * (ext.activeScaleBoost ?? 1)
          : 0.4 + 0.3 * slot.prominence;
        const hoverScale = hoveredIndex === idx && !isActive ? 1.12 : 1;
        const alpha = isActive
          ? 1
          : clamp((0.22 + 0.62 * slot.prominence) * (ext.hideOthersAlpha ?? 1), 0, 1);
        const lineWidth = isActive ? 1.85 : 0.95 + 0.45 * slot.prominence;

        const box = drawWireframeMesh(
          ctx,
          mesh,
          {
            rx: tiltX,
            ry: spin,
            rz: 0,
            scale: baseScale * hoverScale,
            tx: slot.x,
            ty: slot.y + bob,
            tz: slot.z,
          },
          camera,
          viewport,
          palette,
          {
            active: isActive,
            alpha,
            lineWidth,
            glow: isActive || slot.prominence > 0.35,
            chroma: isActive,
          },
        );

        if (box) {
          hits.push({ index: idx, ...box });
        }
      }
    }

    ctx.restore?.();
    lastHits = hits;
    return hits;
  }

  function onTick(timestamp) {
    rafId = null;
    if (destroyed || !visible) return;
    renderFrame(timestamp);
    scheduleNext();
  }

  function updateCanvasHover(x, y) {
    const hit = hitTestChannel(x, y, lastHits);
    hoveredIndex = hit;
    if (canvas?.dataset) {
      canvas.dataset.hover = hit >= 0 ? 'true' : 'false';
    }
    return hit;
  }

  function pointerCoords(event) {
    if (!canvas || typeof canvas.getBoundingClientRect !== 'function') {
      return { x: event.offsetX ?? 0, y: event.offsetY ?? 0 };
    }
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  function onCanvasMove(event) {
    if (destroyed || !channels.length) return;
    const { x, y } = pointerCoords(event);
    updateCanvasHover(x, y);
  }

  function onCanvasLeave() {
    hoveredIndex = -1;
    if (canvas?.dataset) canvas.dataset.hover = 'false';
  }

  function onCanvasClick(event) {
    if (destroyed || !channels.length) return;
    const { x, y } = pointerCoords(event);
    const hit = hitTestChannel(x, y, lastHits);
    if (hit < 0) return;
    if (hit === activeIndex) {
      onActivate?.(channels[activeIndex], activeIndex);
    } else {
      select(hit, { source: 'pointer' });
    }
  }

  function onPrevClick(event) {
    event?.stopPropagation?.();
    step(-1, { source: 'button' });
  }

  function onNextClick(event) {
    event?.stopPropagation?.();
    step(1, { source: 'button' });
  }

  function onWheel(event) {
    if (destroyed || channels.length <= 1) return;
    const raw = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!raw) return;
    event.preventDefault?.();
    const current = now();
    if (current - lastWheelAt < WHEEL_COOLDOWN_MS) return;
    lastWheelAt = current;
    step(raw > 0 ? 1 : -1, { source: 'wheel' });
  }

  function onWindowResize() {
    measureCanvas();
    if (visible) renderFrame(now());
  }

  function bindEvents() {
    canvas?.addEventListener?.('pointermove', onCanvasMove);
    canvas?.addEventListener?.('pointerleave', onCanvasLeave);
    canvas?.addEventListener?.('click', onCanvasClick);
    prevBtn?.addEventListener?.('click', onPrevClick);
    nextBtn?.addEventListener?.('click', onNextClick);
    stageEl?.addEventListener?.('wheel', onWheel, { passive: false });

    const target = stageEl ?? canvas;
    if (target && typeof globalThis.ResizeObserver === 'function') {
      resizeObserver = new globalThis.ResizeObserver(() => {
        measureCanvas();
        if (visible) renderFrame(now());
      });
      resizeObserver.observe(target);
    } else if (typeof globalThis.window !== 'undefined') {
      globalThis.window.addEventListener?.('resize', onWindowResize);
    }
  }

  function unbindEvents() {
    canvas?.removeEventListener?.('pointermove', onCanvasMove);
    canvas?.removeEventListener?.('pointerleave', onCanvasLeave);
    canvas?.removeEventListener?.('click', onCanvasClick);
    prevBtn?.removeEventListener?.('click', onPrevClick);
    nextBtn?.removeEventListener?.('click', onNextClick);
    stageEl?.removeEventListener?.('wheel', onWheel);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else if (typeof globalThis.window !== 'undefined') {
      globalThis.window.removeEventListener?.('resize', onWindowResize);
    }
  }

  /** Met à jour la liste des chaînes tout en conservant la chaîne active si elle existe encore. */
  function setChannels(nextChannels, preferredId) {
    const wasEmpty = channels.length === 0;
    const keepId = preferredId !== undefined ? preferredId : channels[activeIndex]?.id ?? null;
    channels = Array.isArray(nextChannels) ? [...nextChannels] : [];

    if (channels.length === 0) {
      activeIndex = 0;
      angle = 0;
      targetAngle = 0;
      hoveredIndex = -1;
      rebuildDots();
      updateOsd();
      if (visible) renderFrame(now());
      return;
    }

    const found = keepId ? channels.findIndex((c) => c.id === keepId) : -1;
    activeIndex = found >= 0 ? found : 0;
    targetAngle = computeTargetAngle(activeIndex);
    if (wasEmpty || found >= 0 || reducedMotion || channels.length <= 1) {
      angle = targetAngle;
    }

    rebuildDots();
    updateOsd();
    if (visible) {
      renderFrame(now());
      scheduleNext();
    }
  }

  /** Sélectionne une chaîne par son indice (bouclé sur l'anneau). */
  function select(index, { instant = false, silent = false, source = 'api' } = {}) {
    if (destroyed || channels.length === 0) return -1;
    const nextIdx = wrapIndex(index, channels.length);
    const changed = nextIdx !== activeIndex;
    activeIndex = nextIdx;
    targetAngle = computeTargetAngle(activeIndex);
    if (instant || reducedMotion) {
      angle = targetAngle;
    }
    updateOsd();
    if (visible) {
      renderFrame(now());
      scheduleNext();
    }
    if (changed && !silent) {
      onChange?.(channels[activeIndex], activeIndex, { source });
    }
    return activeIndex;
  }

  /** Décale la sélection sur l'anneau (sens horaire ou anti-horaire). */
  function step(delta, opts = {}) {
    if (destroyed || channels.length === 0) return -1;
    return select(activeIndex + delta, opts);
  }

  function getActiveIndex() {
    return activeIndex;
  }

  function getActiveChannel() {
    return channels[activeIndex] ?? null;
  }

  /** Met en pause la boucle RAF quand l'écran est caché et reprend proprement à l'affichage. */
  function setVisible(nextVisible) {
    const next = Boolean(nextVisible);
    if (next === visible) return;
    visible = next;
    if (!visible) {
      cancelScheduledFrame();
      lastTick = null;
    } else if (!destroyed) {
      lastTick = now();
      measureCanvas();
      renderFrame(lastTick);
      scheduleNext();
    }
  }

  function setReducedMotion(nextReduced) {
    reducedMotion = Boolean(nextReduced);
    if (reducedMotion) {
      angle = targetAngle;
      cancelScheduledFrame();
    }
    if (visible && !destroyed) {
      renderFrame(now());
      scheduleNext();
    }
  }

  /** Injecte des paramètres caméra/échelle temporaires pour les transitions externes (PR 4). */
  function setExternalRenderState(override) {
    externalState = override && typeof override === 'object' ? { ...override } : null;
    if (visible && !destroyed) {
      renderFrame(now());
      scheduleNext();
    }
  }

  /** Rafraîchit les textes OSD et redessine immédiatement (ex. changement de langue ou phosphore). */
  function refresh() {
    updateOsd();
    if (visible && !destroyed) {
      renderFrame(now());
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelScheduledFrame();
    unbindEvents();
    lastHits = [];
  }

  measureCanvas();
  bindEvents();
  updateOsd();
  if (visible) {
    renderFrame(now());
    scheduleNext();
  }

  return {
    setChannels,
    select,
    step,
    getActiveIndex,
    getActiveChannel,
    setVisible,
    setReducedMotion,
    setExternalRenderState,
    refresh,
    renderFrame,
    destroy,
  };
}
