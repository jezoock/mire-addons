/**
 * Moteur cinétique de transition Sumi Pastel sur #transition-canvas :
 * - « Entaille d’encre & Éclosion aquarelle » entre Accueil et Navigateur média ;
 * - « Voile Shoji directionnel » pour les sous-groupes, le fil d’Ariane et le mode Galerie/Défilement ;
 * - gestion stricte des modes calm/reduced, prefers-reduced-motion, réentrance et visibilité.
 */
import { createSeededRandom } from './ink-canvas.mjs';

const MAX_DPR = 2;

const TRANSITION_PALETTES = Object.freeze({
  sakura: Object.freeze({
    paperVeil: 'rgba(250, 245, 239, 0.88)',
    washPrimary: '#f2b5c6',
    washSecondary: '#b8ddd4',
    ink: '#17161e',
    inkSoft: 'rgba(23, 22, 30, 0.42)',
    cyber: '#2a9cb4',
  }),
  celadon: Object.freeze({
    paperVeil: 'rgba(242, 247, 245, 0.88)',
    washPrimary: '#a6d9c9',
    washSecondary: '#b4d2ec',
    ink: '#131d1b',
    inkSoft: 'rgba(19, 29, 27, 0.42)',
    cyber: '#1f8d85',
  }),
  crepuscule: Object.freeze({
    paperVeil: 'rgba(20, 19, 32, 0.90)',
    washPrimary: '#cab2f2',
    washSecondary: '#9adce8',
    ink: '#e6c686',
    inkSoft: 'rgba(230, 198, 134, 0.45)',
    cyber: '#8be2f0',
  }),
});

const BRUSH_SPLATTERS = (() => {
  const rand = createSeededRandom(0x42525553);
  return Array.from({ length: 18 }, (_, i) => ({
    t: 0.08 + (i / 18) * 0.84 + (rand() - 0.5) * 0.04,
    offset: (rand() - 0.5) * 2.2,
    radius: 1.5 + rand() * 4.4,
    alpha: 0.35 + rand() * 0.55,
  }));
})();

function round4(v) {
  const rounded = Math.round(v * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

/** Borne une valeur numérique dans `[0, 1]` de façon sûre. */
export function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/** Lissage exponentiel rapide à la sortie (`0 -> 0`, `1 -> 1`). */
export function easeOutExpo(t) {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  return 1 - Math.pow(2, -10 * x);
}

/** Lissage quintique symétrique (`0 -> 0`, `0.5 -> 0.5`, `1 -> 1`). */
export function easeInOutQuint(t) {
  const x = clamp01(t);
  return x < 0.5
    ? 16 * x * x * x * x * x
    : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

/** Lissage dynamique avec léger rebond calligraphique à l’arrivée (`0 -> 0`, `1 -> 1`). */
export function easeOutBack(t) {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Calcule l’état géométrique et DOM d’une frame d’entaille d’encre & éclosion aquarelle.
 */
export function computeBrushSlashFrame(progress, width, height, origin = null, direction = 'in') {
  const p = clamp01(progress);
  const w = Number.isFinite(width) && width > 0 ? width : 1280;
  const h = Number.isFinite(height) && height > 0 ? height : 720;
  const ox = Number.isFinite(origin?.x) ? origin.x : w * 0.5;
  const oy = Number.isFinite(origin?.y) ? origin.y : h * 0.5;
  const dir = direction === 'out' ? 'out' : 'in';
  const pastMidpoint = p >= 0.46;

  const slashProgress = round4(easeOutExpo(clamp01(p / 0.72)));
  const envelope = Math.sin(p * Math.PI);
  const baseThick = Math.max(18, Math.min(w, h) * 0.085);
  const ribbonThickness = round4(baseThick * Math.pow(Math.max(0, envelope), 0.72));
  const splatterSpread = round4(easeOutExpo(clamp01((p - 0.12) / 0.65)) * Math.min(w, h) * 0.09);

  const maxDist = Math.max(
    Math.hypot(ox, oy),
    Math.hypot(w - ox, oy),
    Math.hypot(ox, h - oy),
    Math.hypot(w - ox, h - oy),
  );
  const bloomEase = easeOutExpo(clamp01(p / 0.86));
  const bloomRadius = round4(Math.max(24, maxDist * 1.12 * bloomEase));
  const bloomAlpha = round4(Math.sin(clamp01(p / 0.96) * Math.PI) * 0.78);

  const sparkWindow = Math.sin(clamp01((p - 0.06) / 0.74) * Math.PI);
  const cyberIntensity = round4(Math.max(0, sparkWindow));
  const veilAlpha = round4(Math.pow(Math.max(0, envelope), 1.35) * 0.72);

  const sign = dir === 'in' ? 1 : -1;
  let outOpacity = 0;
  let outScale = 1;
  let outShiftX = 0;
  let inOpacity = 0;
  let inScale = 1;
  let inShiftX = 0;

  if (!pastMidpoint) {
    const outT = easeInOutQuint(clamp01(p / 0.46));
    outOpacity = round4(1 - outT);
    outScale = round4(dir === 'in' ? 1 - 0.045 * outT : 1 + 0.035 * outT);
    outShiftX = round4(-38 * sign * outT);
  } else {
    const inT = easeOutExpo(clamp01((p - 0.46) / 0.54));
    const scaleT = easeOutBack(clamp01((p - 0.46) / 0.54));
    inOpacity = round4(inT);
    inScale = round4(1 + (1 - scaleT) * (dir === 'in' ? -0.03 : 0.03));
    inShiftX = round4(42 * sign * (1 - inT));
  }

  return {
    progress: p,
    direction: dir,
    origin: { x: ox, y: oy },
    pastMidpoint,
    slashProgress,
    ribbonThickness,
    splatterSpread,
    bloomRadius,
    bloomAlpha,
    cyberIntensity,
    veilAlpha,
    outScale,
    outShiftX,
    outOpacity,
    inScale,
    inShiftX,
    inOpacity,
  };
}

/**
 * Calcule l’état d’une frame de balayage directionnel Shoji (`forward` | `back` | `layout`).
 */
export function computeShojiSlideFrame(progress, direction = 'forward') {
  const p = clamp01(progress);
  const dir = direction === 'back' || direction === 'layout' ? direction : 'forward';
  const pastMidpoint = p >= 0.45;
  const eased = easeInOutQuint(p);
  const envelope = Math.sin(p * Math.PI);

  const axis = dir === 'layout' ? 'y' : 'x';
  const veilPos = dir === 'forward'
    ? round4(1.18 - 1.36 * eased)
    : round4(-0.18 + 1.36 * eased);

  const inkEdgeWidth = round4(6 + 18 * Math.pow(Math.max(0, envelope), 0.75));
  const trailAlpha = round4(Math.pow(Math.max(0, envelope), 0.85) * 0.76);

  let outShiftX = 0;
  let outShiftY = 0;
  let outOpacity = 0;
  let inShiftX = 0;
  let inShiftY = 0;
  let inOpacity = 0;

  const sign = dir === 'forward' ? -1 : 1;
  if (!pastMidpoint) {
    const outT = easeInOutQuint(clamp01(p / 0.45));
    outOpacity = round4(1 - outT);
    if (axis === 'x') {
      outShiftX = round4(36 * sign * outT);
    } else {
      outShiftY = round4(-18 * outT);
    }
  } else {
    const inT = easeOutExpo(clamp01((p - 0.45) / 0.55));
    inOpacity = round4(inT);
    if (axis === 'x') {
      inShiftX = round4(-36 * sign * (1 - inT));
    } else {
      inShiftY = round4(18 * (1 - inT));
    }
  }

  return {
    progress: p,
    direction: dir,
    axis,
    pastMidpoint,
    veilPos,
    veilWidth: 0.44,
    inkEdgeWidth,
    trailAlpha,
    outShiftX,
    outShiftY,
    outOpacity,
    inShiftX,
    inShiftY,
    inOpacity,
  };
}

function hexToRgba(color, alpha) {
  if (typeof color !== 'string') return null;
  const clean = color.trim();
  const match = /^#([0-9a-f]{6})$/i.exec(clean);
  if (!match) return clean || null;
  const num = parseInt(match[1], 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function setDomProp(el, prop, value) {
  if (!el?.style) return;
  if (typeof el.style.setProperty === 'function') {
    el.style.setProperty(prop, String(value));
  } else {
    el.style[prop] = String(value);
  }
}

function clearDomStyles(el) {
  if (!el?.style) return;
  for (const prop of ['opacity', 'transform', 'will-change']) {
    if (typeof el.style.removeProperty === 'function') {
      el.style.removeProperty(prop);
    } else if (typeof el.style.setProperty === 'function') {
      el.style.setProperty(prop, '');
    } else {
      el.style[prop] = '';
    }
  }
}

function quadPoint(p0, p1, p2, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}

function quadTangent(p0, p1, p2, t) {
  return {
    x: 2 * (1 - t) * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
    y: 2 * (1 - t) * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
  };
}

/**
 * Crée et pilote le moteur de transition sur `#transition-canvas`.
 */
export function createTransitionEngine({
  canvas = null,
  win = typeof window !== 'undefined' ? window : null,
  matchMedia = null,
  now = null,
  onSound = null,
} = {}) {
  const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const getNow = typeof now === 'function'
    ? now
    : () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
  const requestFrame = win && typeof win.requestAnimationFrame === 'function'
    ? (cb) => win.requestAnimationFrame(cb)
    : (cb) => setTimeout(() => cb(getNow()), 16);
  const cancelFrame = win && typeof win.cancelAnimationFrame === 'function'
    ? (id) => win.cancelAnimationFrame(id)
    : (id) => clearTimeout(id);

  const mm = typeof matchMedia === 'function'
    ? matchMedia
    : (win && typeof win.matchMedia === 'function' ? (q) => win.matchMedia(q) : null);
  const reducedQuery = mm ? mm('(prefers-reduced-motion: reduce)') : null;

  const state = {
    paper: 'sakura',
    motion: 'dynamic',
    cyberFx: true,
    inkTexture: true,
    reducedMedia: Boolean(reducedQuery?.matches),
    visible: true,
    destroyed: false,
    width: Math.max(320, Number(canvas?.clientWidth || win?.innerWidth || canvas?.width || 1280)),
    height: Math.max(200, Number(canvas?.clientHeight || win?.innerHeight || canvas?.height || 720)),
    dpr: 1,
    rafId: null,
    active: null,
  };

  function isReduced() {
    return state.motion === 'reduced' || state.reducedMedia;
  }

  function syncCanvasSize() {
    if (!canvas) return;
    const measuredW = Number(canvas.clientWidth) || Number(canvas.getBoundingClientRect?.().width) || Number(win?.innerWidth) || state.width;
    const measuredH = Number(canvas.clientHeight) || Number(canvas.getBoundingClientRect?.().height) || Number(win?.innerHeight) || state.height;
    state.width = Math.max(1, measuredW);
    state.height = Math.max(1, measuredH);
    state.dpr = Math.min(MAX_DPR, Math.max(1, Number(win?.devicePixelRatio) || 1));
    canvas.width = Math.round(state.width * state.dpr);
    canvas.height = Math.round(state.height * state.dpr);
  }

  function clearCanvas() {
    if (!ctx) return;
    ctx.save();
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    }
    ctx.clearRect(0, 0, state.width, state.height);
    ctx.restore();
  }

  function resolveDuration(kind) {
    if (isReduced()) return 0;
    const calm = state.motion === 'calm';
    if (kind === 'in') return calm ? 340 : 560;
    if (kind === 'out') return calm ? 300 : 480;
    return calm ? 240 : 380;
  }

  function applyDomFrame(job, frame) {
    const outEl = job.outgoingEl;
    const inEl = job.incomingEl;

    if (!frame.pastMidpoint) {
      if (outEl) {
        const scale = frame.outScale ?? 1;
        const shiftX = frame.outShiftX ?? 0;
        const shiftY = frame.outShiftY ?? 0;
        setDomProp(outEl, 'opacity', frame.outOpacity);
        setDomProp(outEl, 'transform', `translate3d(${shiftX}px, ${shiftY}px, 0) scale(${scale})`);
      }
      return;
    }

    if (!job.midpointFired) {
      job.midpointFired = true;
      job.onMidpoint?.();
      if (outEl && outEl !== inEl) {
        clearDomStyles(outEl);
      }
    }

    if (inEl) {
      const scale = frame.inScale ?? 1;
      const shiftX = frame.inShiftX ?? 0;
      const shiftY = frame.inShiftY ?? 0;
      setDomProp(inEl, 'opacity', frame.inOpacity);
      setDomProp(inEl, 'transform', `translate3d(${shiftX}px, ${shiftY}px, 0) scale(${scale})`);
    }
  }

  function drawBrushSlash(frame, job) {
    if (!ctx) return;
    const w = state.width;
    const h = state.height;
    const palette = TRANSITION_PALETTES[job.paper] ?? TRANSITION_PALETTES.sakura;
    const accent = job.accentColor || palette.washPrimary;
    const calmScale = state.motion === 'calm' ? 0.78 : 1;

    ctx.save();
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    }
    ctx.clearRect(0, 0, w, h);

    // 1. Voile aquarelle translucide sur papier washi
    if (frame.veilAlpha > 0.005) {
      ctx.save();
      ctx.globalAlpha = frame.veilAlpha * calmScale;
      ctx.fillStyle = palette.paperVeil;
      if (typeof ctx.fillRect === 'function') {
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(w, 0);
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Éclosion radiale d'aquarelle pastel depuis l'origine active
    if (frame.bloomAlpha > 0.01 && frame.bloomRadius > 2) {
      const { x, y } = frame.origin;
      const primaryFill = hexToRgba(accent, frame.bloomAlpha * 0.42 * calmScale) || palette.washPrimary;
      const secondaryFill = hexToRgba(palette.washSecondary, frame.bloomAlpha * 0.28 * calmScale) || palette.washSecondary;

      ctx.save();
      if (typeof ctx.createRadialGradient === 'function') {
        const grad = ctx.createRadialGradient(x, y, 0, x, y, frame.bloomRadius);
        grad.addColorStop(0, primaryFill);
        grad.addColorStop(0.55, secondaryFill);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = primaryFill;
      }
      ctx.beginPath();
      ctx.arc(x, y, frame.bloomRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Entaille calligraphique multi-poils à l'encre de Chine
    if (frame.ribbonThickness > 0.8 && frame.slashProgress > 0.01) {
      const isOut = frame.direction === 'out';
      const p0 = isOut ? { x: w * 1.08, y: h * 0.88 } : { x: -w * 0.08, y: h * 0.84 };
      const p1 = { x: frame.origin.x * 0.5 + w * 0.25, y: h * 0.42 };
      const p2 = isOut ? { x: -w * 0.08, y: h * 0.14 } : { x: w * 1.08, y: h * 0.16 };

      const headT = Math.min(1, frame.slashProgress * 1.08);
      const tailT = Math.max(0, (frame.progress - 0.28) * 1.15);
      const steps = 16;

      if (headT > tailT + 0.01) {
        const bristles = state.motion === 'calm'
          ? [{ offset: 0, widthMul: 1, alpha: 0.72 }]
          : [
              { offset: 0, widthMul: 1, alpha: 0.86 },
              { offset: -0.45, widthMul: 0.36, alpha: 0.52 },
              { offset: 0.48, widthMul: 0.32, alpha: 0.48 },
              { offset: -0.82, widthMul: 0.16, alpha: 0.34 },
              { offset: 0.85, widthMul: 0.14, alpha: 0.30 },
            ];

        for (const bristle of bristles) {
          ctx.save();
          ctx.strokeStyle = palette.ink;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.globalAlpha = bristle.alpha * calmScale * (1 - Math.max(0, (frame.progress - 0.72) / 0.28));
          ctx.lineWidth = Math.max(1.2, frame.ribbonThickness * bristle.widthMul);
          ctx.beginPath();

          for (let i = 0; i <= steps; i += 1) {
            const st = tailT + ((headT - tailT) * i) / steps;
            const pt = quadPoint(p0, p1, p2, st);
            const tan = quadTangent(p0, p1, p2, st);
            const mag = Math.hypot(tan.x, tan.y) || 1;
            const nx = -tan.y / mag;
            const ny = tan.x / mag;
            const shift = bristle.offset * frame.ribbonThickness * 0.45;
            const px = pt.x + nx * shift;
            const py = pt.y + ny * shift;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Gouttelettes d'encre projetées le long de la courbe
        if (state.inkTexture && frame.splatterSpread > 0.5) {
          ctx.save();
          ctx.fillStyle = palette.ink;
          for (const drop of BRUSH_SPLATTERS) {
            if (drop.t > headT || drop.t < tailT) continue;
            const pt = quadPoint(p0, p1, p2, drop.t);
            const tan = quadTangent(p0, p1, p2, drop.t);
            const mag = Math.hypot(tan.x, tan.y) || 1;
            const nx = -tan.y / mag;
            const ny = tan.x / mag;
            const dx = pt.x + nx * drop.offset * frame.splatterSpread;
            const dy = pt.y + ny * drop.offset * frame.splatterSpread;
            ctx.globalAlpha = drop.alpha * calmScale * (1 - frame.progress * 0.65);
            ctx.beginPath();
            ctx.arc(dx, dy, drop.radius, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Étincelles cyber le long de la trajectoire
        if (state.cyberFx && frame.cyberIntensity > 0.05) {
          ctx.save();
          ctx.strokeStyle = palette.cyber;
          ctx.fillStyle = palette.cyber;
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = frame.cyberIntensity * 0.78 * calmScale;
          for (let i = 0; i < 6; i += 1) {
            const st = Math.max(0.05, Math.min(0.95, headT - i * 0.09));
            if (st < tailT) continue;
            const pt = quadPoint(p0, p1, p2, st);
            const s = 6 + (i % 3) * 3;
            ctx.beginPath();
            ctx.moveTo(pt.x - s, pt.y);
            ctx.lineTo(pt.x + s, pt.y);
            ctx.moveTo(pt.x, pt.y - s);
            ctx.lineTo(pt.x, pt.y + s);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }

    ctx.restore();
  }

  function drawShojiSweep(frame, job) {
    if (!ctx) return;
    const w = state.width;
    const h = state.height;
    const palette = TRANSITION_PALETTES[job.paper] ?? TRANSITION_PALETTES.sakura;
    const accent = job.accentColor || palette.washPrimary;
    const calmScale = state.motion === 'calm' ? 0.8 : 1;

    ctx.save();
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    }
    ctx.clearRect(0, 0, w, h);

    if (frame.trailAlpha <= 0.005) {
      ctx.restore();
      return;
    }

    const span = frame.axis === 'x' ? w * frame.veilWidth : h * frame.veilWidth;
    const center = (frame.axis === 'x' ? w : h) * frame.veilPos;
    const start = center - span * 0.5;
    const end = center + span * 0.5;

    ctx.save();
    ctx.globalAlpha = frame.trailAlpha * calmScale;
    const pastelFill = hexToRgba(accent, 0.34) || palette.washPrimary;

    if (typeof ctx.createLinearGradient === 'function') {
      const grad = frame.axis === 'x'
        ? ctx.createLinearGradient(start, 0, end, 0)
        : ctx.createLinearGradient(0, start, 0, end);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(0.28, pastelFill);
      grad.addColorStop(0.55, palette.paperVeil);
      grad.addColorStop(0.84, pastelFill);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = palette.paperVeil;
    }

    if (typeof ctx.fillRect === 'function') {
      if (frame.axis === 'x') ctx.fillRect(start, 0, span, h);
      else ctx.fillRect(0, start, w, span);
    } else {
      ctx.beginPath();
      if (frame.axis === 'x') {
        ctx.moveTo(start, 0);
        ctx.lineTo(end, 0);
        ctx.lineTo(end, h);
        ctx.lineTo(start, h);
      } else {
        ctx.moveTo(0, start);
        ctx.lineTo(w, start);
        ctx.lineTo(w, end);
        ctx.lineTo(0, end);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Bordure calligraphique d'encre glissante sur le front du Shoji
    const edgePos = frame.direction === 'forward' ? start + span * 0.22 : end - span * 0.22;
    ctx.strokeStyle = palette.inkSoft;
    ctx.lineWidth = frame.inkEdgeWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (frame.axis === 'x') {
      ctx.moveTo(edgePos, -12);
      ctx.quadraticCurveTo(edgePos + (frame.direction === 'forward' ? -18 : 18), h * 0.5, edgePos, h + 12);
    } else {
      ctx.moveTo(-12, edgePos);
      ctx.quadraticCurveTo(w * 0.5, edgePos + 16, w + 12, edgePos);
    }
    ctx.stroke();

    if (state.cyberFx) {
      ctx.strokeStyle = palette.cyber;
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = frame.trailAlpha * 0.65;
      ctx.beginPath();
      if (frame.axis === 'x') {
        ctx.moveTo(center, 0);
        ctx.lineTo(center, h);
      } else {
        ctx.moveTo(0, center);
        ctx.lineTo(w, center);
      }
      ctx.stroke();
    }

    ctx.restore();
    ctx.restore();
  }

  function finishJob(job, { fireComplete = true } = {}) {
    if (!job) return;
    if (state.rafId !== null) {
      cancelFrame(state.rafId);
      state.rafId = null;
    }
    if (!job.midpointFired) {
      job.midpointFired = true;
      job.onMidpoint?.();
    }
    clearDomStyles(job.outgoingEl);
    clearDomStyles(job.incomingEl);
    clearCanvas();
    if (state.active === job) {
      state.active = null;
    }
    if (fireComplete && !job.completed) {
      job.completed = true;
      job.onComplete?.();
    }
    job.resolve?.({ cancelled: !fireComplete });
  }

  function startTransition(kind, opts = {}) {
    if (state.destroyed) {
      opts.onMidpoint?.();
      opts.onComplete?.();
      return Promise.resolve({ cancelled: true });
    }

    // Annule proprement toute transition déjà en cours (sans laisser le DOM ou midpoint bloqués)
    if (state.active) {
      finishJob(state.active, { fireComplete: false });
    }

    const duration = resolveDuration(kind);
    const direction = kind === 'shoji'
      ? (opts.direction === 'back' || opts.direction === 'layout' ? opts.direction : 'forward')
      : (kind === 'out' ? 'out' : 'in');

    if (typeof onSound === 'function') {
      onSound(kind === 'shoji' ? 'shoji' : 'slash', direction);
    }

    // Mode réduit ou fenêtre masquée -> bascule instantanée 0ms
    if (duration <= 0 || !state.visible) {
      clearCanvas();
      clearDomStyles(opts.outgoingEl);
      clearDomStyles(opts.incomingEl);
      opts.onMidpoint?.();
      opts.onComplete?.();
      return Promise.resolve({ cancelled: false });
    }

    syncCanvasSize();

    return new Promise((resolve) => {
      const job = {
        kind,
        direction,
        duration,
        startTime: getNow(),
        origin: opts.origin ?? null,
        accentColor: opts.accentColor ?? null,
        paper: opts.paper || state.paper,
        outgoingEl: opts.outgoingEl ?? null,
        incomingEl: opts.incomingEl ?? null,
        onMidpoint: opts.onMidpoint ?? null,
        onComplete: opts.onComplete ?? null,
        midpointFired: false,
        completed: false,
        resolve,
      };
      state.active = job;

      const tick = (ts) => {
        state.rafId = null;
        if (state.destroyed || state.active !== job) return;

        const nowTs = Number.isFinite(ts) ? ts : getNow();
        const elapsed = Math.max(0, nowTs - job.startTime);
        const progress = clamp01(elapsed / job.duration);

        const frame = job.kind === 'shoji'
          ? computeShojiSlideFrame(progress, job.direction)
          : computeBrushSlashFrame(progress, state.width, state.height, job.origin, job.direction);

        applyDomFrame(job, frame);
        if (job.kind === 'shoji') {
          drawShojiSweep(frame, job);
        } else {
          drawBrushSlash(frame, job);
        }

        if (progress >= 1 || isReduced() || !state.visible) {
          finishJob(job, { fireComplete: true });
          return;
        }
        state.rafId = requestFrame(tick);
      };

      // Rend la première frame immédiatement puis planifie la boucle RAF
      tick(job.startTime);
    });
  }

  const handleResize = () => {
    if (state.destroyed) return;
    syncCanvasSize();
  };

  const handleReducedChange = (ev) => {
    if (state.destroyed) return;
    state.reducedMedia = Boolean(ev?.matches);
    if (isReduced() && state.active) {
      finishJob(state.active, { fireComplete: true });
    }
  };

  syncCanvasSize();
  win?.addEventListener?.('resize', handleResize);
  reducedQuery?.addEventListener?.('change', handleReducedChange);

  return {
    runMenuToMedia(opts = {}) {
      return startTransition('in', opts);
    },

    runMediaToMenu(opts = {}) {
      return startTransition('out', opts);
    },

    runShojiSweep(opts = {}) {
      return startTransition('shoji', opts);
    },

    setSettings(next = {}) {
      if (state.destroyed || !next || typeof next !== 'object') return;
      if (typeof next.paper === 'string' && Object.hasOwn(TRANSITION_PALETTES, next.paper)) {
        state.paper = next.paper;
      }
      if (next.motion === 'dynamic' || next.motion === 'calm' || next.motion === 'reduced') {
        state.motion = next.motion;
      }
      if (typeof next.cyberFx === 'boolean') {
        state.cyberFx = next.cyberFx;
      }
      if (typeof next.inkTexture === 'boolean') {
        state.inkTexture = next.inkTexture;
      }
      if (isReduced() && state.active) {
        finishJob(state.active, { fireComplete: true });
      }
    },

    setVisible(nextVisible) {
      if (state.destroyed) return;
      const visible = Boolean(nextVisible);
      state.visible = visible;
      if (!visible && state.active) {
        finishJob(state.active, { fireComplete: true });
      } else if (!visible) {
        clearCanvas();
      } else {
        syncCanvasSize();
      }
    },

    isRunning() {
      return Boolean(state.active);
    },

    cancel() {
      if (state.active) {
        finishJob(state.active, { fireComplete: false });
      } else {
        clearCanvas();
      }
    },

    destroy() {
      if (state.destroyed) return;
      if (state.active) {
        finishJob(state.active, { fireComplete: false });
      } else {
        clearCanvas();
      }
      state.destroyed = true;
      win?.removeEventListener?.('resize', handleResize);
      reducedQuery?.removeEventListener?.('change', handleReducedChange);
    },
  };
}
