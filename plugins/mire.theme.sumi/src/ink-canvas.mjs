/**
 * Toile ambiante vivante de Sumi Pastel : lavis d’aquarelle dérivants,
 * pétales / feuilles de bambou / éclats kintsugi, gouttelettes d’encre de Chine,
 * ondes interactives et repères cyber discrets (désactivables et sobres en CPU).
 */

export const PAPER_CANVAS_PALETTES = Object.freeze({
  sakura: Object.freeze({
    motif: 'petal',
    blooms: Object.freeze([
      'rgba(242, 181, 198, 0.28)',
      'rgba(184, 221, 212, 0.24)',
      'rgba(199, 203, 232, 0.24)',
    ]),
    motifColors: Object.freeze([
      'rgba(242, 169, 192, 0.68)',
      'rgba(248, 202, 216, 0.74)',
      'rgba(217, 79, 71, 0.30)',
    ]),
    inkTones: Object.freeze([
      'rgba(23, 22, 30, 0.16)',
      'rgba(84, 79, 97, 0.12)',
    ]),
    cyberColor: 'rgba(42, 156, 180, 0.44)',
    rippleStroke: 'rgba(217, 79, 71, 0.38)',
  }),
  celadon: Object.freeze({
    motif: 'leaf',
    blooms: Object.freeze([
      'rgba(166, 217, 201, 0.28)',
      'rgba(180, 210, 236, 0.25)',
      'rgba(245, 196, 174, 0.20)',
    ]),
    motifColors: Object.freeze([
      'rgba(69, 140, 120, 0.50)',
      'rgba(118, 178, 154, 0.56)',
      'rgba(31, 141, 133, 0.44)',
    ]),
    inkTones: Object.freeze([
      'rgba(19, 29, 27, 0.16)',
      'rgba(69, 90, 86, 0.12)',
    ]),
    cyberColor: 'rgba(31, 141, 133, 0.44)',
    rippleStroke: 'rgba(31, 141, 133, 0.38)',
  }),
  crepuscule: Object.freeze({
    motif: 'kintsugi',
    blooms: Object.freeze([
      'rgba(202, 178, 242, 0.20)',
      'rgba(242, 172, 196, 0.16)',
      'rgba(154, 220, 232, 0.18)',
    ]),
    motifColors: Object.freeze([
      'rgba(230, 198, 134, 0.70)',
      'rgba(246, 222, 168, 0.58)',
      'rgba(139, 226, 240, 0.46)',
    ]),
    inkTones: Object.freeze([
      'rgba(245, 239, 251, 0.14)',
      'rgba(186, 178, 207, 0.12)',
    ]),
    cyberColor: 'rgba(139, 226, 240, 0.48)',
    rippleStroke: 'rgba(230, 198, 134, 0.44)',
  }),
});

const MAX_DT_SEC = 0.05;
const CALM_SPEED_SCALE = 0.45;
const MAX_DPR = 2;
const MAX_RIPPLES = 12;

/** Générateur pseudo-aléatoire déterministe `xorshift32` retournant un flottant dans `[0, 1)`. */
export function createSeededRandom(seed = 0x53554d49) {
  let state = (Number(seed) | 0) || 0x53554d49;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

/**
 * Fait avancer une particule d’un pas `dt` avec dérive douce, ondulation sinusoïdale
 * et bouclage continu sur les bords du canevas (fonction pure).
 */
export function computeParticleStep(particle, dt, width, height, speedScale = 1) {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const scale = Number.isFinite(speedScale) && speedScale >= 0 ? speedScale : 1;
  const w = Number.isFinite(width) && width > 0 ? width : 1;
  const h = Number.isFinite(height) && height > 0 ? height : 1;
  const margin = Number.isFinite(particle.margin) ? particle.margin : Math.max(12, (particle.size || 8) * 2);

  const step = safeDt * scale;
  const phase = (particle.phase || 0) + (particle.swaySpeed || 0) * step;
  const swayX = Math.sin(phase) * (particle.swayAmp || 0) * step;
  const swayY = Math.cos(phase * 0.7) * (particle.swayAmp || 0) * 0.25 * step;

  let x = particle.x + (particle.vx || 0) * step + swayX;
  let y = particle.y + (particle.vy || 0) * step + swayY;
  const angle = (particle.angle || 0) + (particle.spin || 0) * step;

  const minX = -margin;
  const maxX = w + margin;
  const spanX = maxX - minX;
  if (x < minX) x = maxX - ((minX - x) % spanX);
  else if (x > maxX) x = minX + ((x - maxX) % spanX);

  const minY = -margin;
  const maxY = h + margin;
  const spanY = maxY - minY;
  if (y < minY) y = maxY - ((minY - y) % spanY);
  else if (y > maxY) y = minY + ((y - maxY) % spanY);

  return { ...particle, x, y, angle, phase };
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

function createParticles(width, height, rand) {
  const blooms = Array.from({ length: 5 }, (_, i) => ({
    x: (0.14 + 0.18 * i + rand() * 0.08) * width,
    y: (0.2 + rand() * 0.65) * height,
    vx: (rand() - 0.5) * 8,
    vy: (rand() - 0.5) * 6,
    radius: Math.max(width, height) * (0.22 + rand() * 0.14),
    margin: Math.max(width, height) * 0.36,
    phase: rand() * Math.PI * 2,
    swaySpeed: 0.22 + rand() * 0.18,
    swayAmp: 6,
    angle: 0,
    spin: 0,
    paletteIdx: i,
  }));

  const motifs = Array.from({ length: 22 }, (_, i) => ({
    x: rand() * width,
    y: rand() * height,
    vx: 10 + rand() * 14,
    vy: 14 + rand() * 16,
    size: 6 + rand() * 8,
    margin: 28,
    angle: rand() * Math.PI * 2,
    spin: (rand() - 0.5) * 0.9,
    phase: rand() * Math.PI * 2,
    swaySpeed: 0.9 + rand() * 1.1,
    swayAmp: 12 + rand() * 14,
    alpha: 0.5 + rand() * 0.4,
    paletteIdx: i,
  }));

  const inkMotes = Array.from({ length: 18 }, (_, i) => ({
    x: rand() * width,
    y: rand() * height,
    vx: (rand() - 0.5) * 7,
    vy: 4 + rand() * 8,
    size: 1.4 + rand() * 2.4,
    margin: 16,
    angle: 0,
    spin: 0,
    phase: rand() * Math.PI * 2,
    swaySpeed: 0.6 + rand() * 0.8,
    swayAmp: 4 + rand() * 6,
    paletteIdx: i,
  }));

  const cyberNodes = Array.from({ length: 12 }, (_, i) => ({
    x: rand() * width,
    y: rand() * height,
    vx: (rand() - 0.5) * 10,
    vy: (rand() - 0.5) * 8,
    size: 5 + rand() * 5,
    margin: 20,
    angle: rand() * Math.PI,
    spin: (rand() - 0.5) * 0.35,
    phase: rand() * Math.PI * 2,
    swaySpeed: 0.7 + rand() * 0.7,
    swayAmp: 5,
    index: i,
  }));

  return { blooms, motifs, inkMotes, cyberNodes };
}

/** Crée et pilote le canevas ambiant d’aquarelle, d’encre et de repères cyber. */
export function createInkCanvas({
  canvas = null,
  win = typeof window !== 'undefined' ? window : null,
  matchMedia = null,
  now = null,
} = {}) {
  const noop = {
    start() {},
    stop() {},
    setVisible() {},
    setSettings() {},
    setCategoryTint() {},
    triggerRipple() {},
    renderFrame() {},
    destroy() {},
    getState: () => ({
      running: false,
      visible: false,
      reduced: true,
      speedScale: 0,
      activeMotifCount: 0,
      activeRippleCount: 0,
      paper: 'sakura',
      cyberFx: false,
      inkTexture: false,
    }),
  };

  if (!canvas || typeof canvas.getContext !== 'function') {
    return noop;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return noop;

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
    running: false,
    visible: true,
    destroyed: false,
    paper: 'sakura',
    motion: 'dynamic',
    inkTexture: true,
    cyberFx: true,
    reducedMedia: Boolean(reducedQuery?.matches),
    categoryTint: null,
    width: Math.max(320, Number(canvas.clientWidth || win?.innerWidth || canvas.width || 1280)),
    height: Math.max(200, Number(canvas.clientHeight || win?.innerHeight || canvas.height || 720)),
    dpr: 1,
    rafId: null,
    lastTs: null,
    ripples: [],
  };

  const rand = createSeededRandom(0x53554d49);
  const particles = createParticles(state.width, state.height, rand);

  function isReduced() {
    return state.motion === 'reduced' || state.reducedMedia;
  }

  function currentSpeedScale() {
    if (isReduced()) return 0;
    return state.motion === 'calm' ? CALM_SPEED_SCALE : 1;
  }

  function currentCount(list) {
    return state.motion === 'calm' ? Math.max(1, Math.floor(list.length / 2)) : list.length;
  }

  function syncCanvasSize() {
    const measuredW = Number(canvas.clientWidth) || Number(canvas.getBoundingClientRect?.().width) || Number(win?.innerWidth) || state.width;
    const measuredH = Number(canvas.clientHeight) || Number(canvas.getBoundingClientRect?.().height) || Number(win?.innerHeight) || state.height;
    state.width = Math.max(1, measuredW);
    state.height = Math.max(1, measuredH);
    state.dpr = Math.min(MAX_DPR, Math.max(1, Number(win?.devicePixelRatio) || 1));
    canvas.width = Math.round(state.width * state.dpr);
    canvas.height = Math.round(state.height * state.dpr);
  }

  function clearLoop() {
    if (state.rafId !== null) {
      cancelFrame(state.rafId);
      state.rafId = null;
    }
    state.lastTs = null;
  }

  function drawBloom(bloom, palette, index) {
    const isCategoryTinted = index === 0 && Boolean(state.categoryTint);
    const fill = isCategoryTinted
      ? (hexToRgba(state.categoryTint, state.paper === 'crepuscule' ? 0.22 : 0.26) || palette.blooms[0])
      : palette.blooms[bloom.paletteIdx % palette.blooms.length];

    if (typeof ctx.createRadialGradient === 'function') {
      const grad = ctx.createRadialGradient(bloom.x, bloom.y, 0, bloom.x, bloom.y, bloom.radius);
      grad.addColorStop(0, fill);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = fill;
    }
    ctx.beginPath();
    ctx.arc(bloom.x, bloom.y, bloom.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawMotif(item, palette) {
    const color = palette.motifColors[item.paletteIdx % palette.motifColors.length];
    const s = item.size;
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle);
    ctx.fillStyle = color;
    ctx.beginPath();

    if (palette.motif === 'petal') {
      ctx.moveTo(0, -s);
      ctx.bezierCurveTo(s * 0.72, -s * 0.45, s * 0.65, s * 0.65, 0, s * 0.9);
      ctx.bezierCurveTo(-s * 0.65, s * 0.65, -s * 0.72, -s * 0.45, 0, -s);
      ctx.fill();
    } else if (palette.motif === 'leaf') {
      ctx.moveTo(0, -s * 1.15);
      ctx.quadraticCurveTo(s * 0.56, 0, 0, s * 1.15);
      ctx.quadraticCurveTo(-s * 0.56, 0, 0, -s * 1.15);
      ctx.fill();
    } else {
      // Éclat géométrique de feuille d'or kintsugi
      ctx.moveTo(0, -s * 0.8);
      ctx.lineTo(s * 0.7, -s * 0.12);
      ctx.lineTo(s * 0.28, s * 0.75);
      ctx.lineTo(-s * 0.62, s * 0.18);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function drawInkMote(mote, palette) {
    ctx.fillStyle = palette.inkTones[mote.paletteIdx % palette.inkTones.length];
    ctx.beginPath();
    ctx.arc(mote.x, mote.y, mote.size, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawCyberNode(node, palette) {
    const s = node.size;
    ctx.save();
    ctx.translate(node.x, node.y);
    ctx.rotate(node.angle);
    ctx.strokeStyle = palette.cyberColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-s, 0);
    ctx.lineTo(s, 0);
    ctx.moveTo(0, -s);
    ctx.lineTo(0, s);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.cyberColor;
    ctx.fill();
    ctx.restore();
  }

  function drawRipples(palette, dt) {
    if (state.ripples.length === 0) return;
    const next = [];
    for (const ripple of state.ripples) {
      const age = ripple.age + dt;
      const t = Math.min(1, age / ripple.duration);
      if (t >= 1) continue;
      const radius = 12 + (ripple.maxRadius - 12) * (1 - (1 - t) * (1 - t));
      const alpha = Math.max(0, (1 - t) * 0.55);
      const stroke = ripple.color ? (hexToRgba(ripple.color, alpha) || palette.rippleStroke) : palette.rippleStroke;

      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(ripple.x, ripple.y, radius, 0, Math.PI * 2);
      ctx.stroke();

      if (radius > 22) {
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(ripple.x, ripple.y, radius * 0.68, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      next.push({ ...ripple, age });
    }
    state.ripples = next;
  }

  function renderFrame(dt = 0) {
    if (state.destroyed) return;
    const palette = PAPER_CANVAS_PALETTES[state.paper] ?? PAPER_CANVAS_PALETTES.sakura;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(MAX_DT_SEC, dt) : 0;
    const speedScale = currentSpeedScale();

    if (safeDt > 0 && speedScale > 0) {
      for (let i = 0; i < particles.blooms.length; i += 1) {
        particles.blooms[i] = computeParticleStep(particles.blooms[i], safeDt, state.width, state.height, speedScale);
      }
      const motifCount = currentCount(particles.motifs);
      for (let i = 0; i < motifCount; i += 1) {
        particles.motifs[i] = computeParticleStep(particles.motifs[i], safeDt, state.width, state.height, speedScale);
      }
      const inkCount = currentCount(particles.inkMotes);
      for (let i = 0; i < inkCount; i += 1) {
        particles.inkMotes[i] = computeParticleStep(particles.inkMotes[i], safeDt, state.width, state.height, speedScale);
      }
      if (state.cyberFx) {
        const cyberCount = currentCount(particles.cyberNodes);
        for (let i = 0; i < cyberCount; i += 1) {
          particles.cyberNodes[i] = computeParticleStep(particles.cyberNodes[i], safeDt, state.width, state.height, speedScale);
        }
      }
    }

    ctx.save();
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    }
    ctx.clearRect(0, 0, state.width, state.height);

    for (let i = 0; i < particles.blooms.length; i += 1) {
      drawBloom(particles.blooms[i], palette, i);
    }

    const motifCount = currentCount(particles.motifs);
    for (let i = 0; i < motifCount; i += 1) {
      drawMotif(particles.motifs[i], palette);
    }

    if (state.inkTexture) {
      const inkCount = currentCount(particles.inkMotes);
      for (let i = 0; i < inkCount; i += 1) {
        drawInkMote(particles.inkMotes[i], palette);
      }
    }

    if (state.cyberFx) {
      const cyberCount = currentCount(particles.cyberNodes);
      for (let i = 0; i < cyberCount; i += 1) {
        drawCyberNode(particles.cyberNodes[i], palette);
      }
    }

    drawRipples(palette, safeDt);
    ctx.restore();
  }

  function scheduleLoop() {
    if (state.destroyed || !state.running || !state.visible || isReduced() || state.rafId !== null) return;
    state.lastTs = getNow();
    const tick = (ts) => {
      state.rafId = null;
      if (state.destroyed || !state.running || !state.visible || isReduced()) return;
      const currentTs = Number.isFinite(ts) ? ts : getNow();
      const rawDt = state.lastTs === null ? 0 : (currentTs - state.lastTs) / 1000;
      state.lastTs = currentTs;
      const clampedDt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(MAX_DT_SEC, rawDt) : 0;
      renderFrame(clampedDt);
      if (state.running && state.visible && !isReduced() && !state.destroyed) {
        state.rafId = requestFrame(tick);
      }
    };
    state.rafId = requestFrame(tick);
  }

  const handleResize = () => {
    if (state.destroyed) return;
    syncCanvasSize();
    if (state.visible) renderFrame(0);
  };

  const handleReducedChange = (ev) => {
    if (state.destroyed) return;
    state.reducedMedia = Boolean(ev?.matches);
    if (isReduced()) {
      clearLoop();
      if (state.visible) renderFrame(0);
    } else if (state.running && state.visible) {
      scheduleLoop();
    }
  };

  syncCanvasSize();
  win?.addEventListener?.('resize', handleResize);
  reducedQuery?.addEventListener?.('change', handleReducedChange);

  return {
    start() {
      if (state.destroyed) return;
      state.running = true;
      syncCanvasSize();
      if (!state.visible) return;
      renderFrame(0);
      if (!isReduced()) {
        scheduleLoop();
      }
    },

    stop() {
      state.running = false;
      clearLoop();
    },

    setVisible(nextVisible) {
      if (state.destroyed) return;
      const visible = Boolean(nextVisible);
      if (state.visible === visible) return;
      state.visible = visible;
      if (!visible) {
        clearLoop();
        return;
      }
      state.lastTs = getNow();
      syncCanvasSize();
      if (state.running) {
        renderFrame(0);
        if (!isReduced()) scheduleLoop();
      }
    },

    setSettings(next = {}) {
      if (state.destroyed || !next || typeof next !== 'object') return;
      if (typeof next.paper === 'string' && Object.hasOwn(PAPER_CANVAS_PALETTES, next.paper)) {
        state.paper = next.paper;
      }
      if (next.motion === 'dynamic' || next.motion === 'calm' || next.motion === 'reduced') {
        state.motion = next.motion;
      }
      if (typeof next.inkTexture === 'boolean') {
        state.inkTexture = next.inkTexture;
      }
      if (typeof next.cyberFx === 'boolean') {
        state.cyberFx = next.cyberFx;
      }

      if (isReduced()) {
        clearLoop();
        if (state.running && state.visible) renderFrame(0);
      } else if (state.running && state.visible) {
        renderFrame(0);
        scheduleLoop();
      }
    },

    setCategoryTint(color) {
      if (state.destroyed) return;
      state.categoryTint = typeof color === 'string' && color.trim() ? color.trim() : null;
      if (state.visible && isReduced()) {
        renderFrame(0);
      }
    },

    triggerRipple(x, y, color = null) {
      if (state.destroyed) return;
      const rx = Number.isFinite(x) ? x : state.width * 0.5;
      const ry = Number.isFinite(y) ? y : state.height * 0.5;
      if (state.ripples.length >= MAX_RIPPLES) {
        state.ripples.shift();
      }
      state.ripples.push({
        x: rx,
        y: ry,
        color: typeof color === 'string' ? color : state.categoryTint,
        maxRadius: 120,
        duration: 1.05,
        age: isReduced() ? 0.24 : 0,
      });
      if (state.visible && isReduced()) {
        renderFrame(0);
      }
    },

    renderFrame,

    destroy() {
      if (state.destroyed) return;
      clearLoop();
      state.running = false;
      state.destroyed = true;
      state.ripples = [];
      win?.removeEventListener?.('resize', handleResize);
      reducedQuery?.removeEventListener?.('change', handleReducedChange);
    },

    getState() {
      return {
        running: state.running,
        visible: state.visible,
        reduced: isReduced(),
        speedScale: currentSpeedScale(),
        activeMotifCount: currentCount(particles.motifs),
        activeRippleCount: state.ripples.length,
        paper: state.paper,
        cyberFx: state.cyberFx,
        inkTexture: state.inkTexture,
        categoryTint: state.categoryTint,
      };
    },
  };
}
