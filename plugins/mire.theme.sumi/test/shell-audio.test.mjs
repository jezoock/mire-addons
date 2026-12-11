import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeNoteFrequency, createSoundEngine, PENTATONIC_FREQS } from '../dist/audio.mjs';
import {
  computeParticleStep,
  createInkCanvas,
  createSeededRandom,
  PAPER_CANVAS_PALETTES,
} from '../dist/ink-canvas.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(path.dirname(HERE), 'dist');

function makeMockCanvas({ clientWidth = 1280, clientHeight = 720 } = {}) {
  const drawOps = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save: () => drawOps.push({ op: 'save' }),
    restore: () => drawOps.push({ op: 'restore' }),
    setTransform: (a, b, c, d, e, f) => drawOps.push({ op: 'setTransform', a, b, c, d, e, f }),
    clearRect: (x, y, w, h) => drawOps.push({ op: 'clearRect', x, y, w, h }),
    translate: (x, y) => drawOps.push({ op: 'translate', x, y }),
    rotate: (a) => drawOps.push({ op: 'rotate', a }),
    beginPath: () => drawOps.push({ op: 'beginPath' }),
    closePath: () => drawOps.push({ op: 'closePath' }),
    moveTo: (x, y) => drawOps.push({ op: 'moveTo', x, y }),
    lineTo: (x, y) => drawOps.push({ op: 'lineTo', x, y }),
    quadraticCurveTo: (cx, cy, x, y) => drawOps.push({ op: 'quadraticCurveTo', cx, cy, x, y }),
    bezierCurveTo: (c1x, c1y, c2x, c2y, x, y) => drawOps.push({ op: 'bezierCurveTo', c1x, c1y, c2x, c2y, x, y }),
    arc: (x, y, r, s, e) => drawOps.push({ op: 'arc', x, y, r, s, e }),
    fill() {
      drawOps.push({ op: 'fill', fillStyle: this.fillStyle });
    },
    stroke() {
      drawOps.push({ op: 'stroke', strokeStyle: this.strokeStyle, lineWidth: this.lineWidth });
    },
    createRadialGradient: () => ({
      stops: [],
      addColorStop(offset, color) {
        this.stops.push([offset, color]);
      },
    }),
  };

  return {
    clientWidth,
    clientHeight,
    width: clientWidth,
    height: clientHeight,
    getBoundingClientRect: () => ({ width: clientWidth, height: clientHeight, left: 0, top: 0 }),
    getContext: (kind) => (kind === '2d' ? ctx : null),
    ctx,
    drawOps,
  };
}

function makeFakeEnv({ dpr = 1, reducedMatches = false } = {}) {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  const winListeners = new Map();
  const mediaListeners = new Set();

  const mediaQuery = {
    matches: reducedMatches,
    addEventListener(type, fn) {
      if (type === 'change') mediaListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') mediaListeners.delete(fn);
    },
    dispatchChange(nextMatches) {
      this.matches = Boolean(nextMatches);
      for (const fn of mediaListeners) fn({ matches: this.matches });
    },
  };

  const win = {
    devicePixelRatio: dpr,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame(cb) {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    matchMedia: () => mediaQuery,
  };

  return {
    win,
    mediaQuery,
    now: () => time,
    setTime(v) {
      time = v;
    },
    pendingCount: () => pending.size,
    listenerCount: (type) => winListeners.get(type)?.size ?? 0,
    mediaListenerCount: () => mediaListeners.size,
    stepTo(nextMs) {
      time = nextMs;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, cb] of entries) cb(time);
    },
    dispatchResize(newW, newH) {
      win.innerWidth = newW;
      win.innerHeight = newH;
      for (const fn of winListeners.get('resize') ?? []) fn();
    },
  };
}

function makeAudioParam(initial = 0) {
  const calls = [];
  return {
    value: initial,
    calls,
    setValueAtTime(v, t) {
      this.value = v;
      calls.push({ op: 'set', v, t });
    },
    linearRampToValueAtTime(v, t) {
      this.value = v;
      calls.push({ op: 'linear', v, t });
    },
    exponentialRampToValueAtTime(v, t) {
      this.value = v;
      calls.push({ op: 'exp', v, t });
    },
    cancelScheduledValues(t) {
      calls.push({ op: 'cancel', t });
    },
  };
}

function makeMockAudioContextClass() {
  const instances = [];

  class MockAudioContext {
    constructor() {
      this.currentTime = 5;
      this.sampleRate = 44100;
      this.state = 'suspended';
      this.destination = { kind: 'destination' };
      this.resumed = 0;
      this.closed = 0;
      this.nodes = { gains: [], oscillators: [], filters: [], buffers: [], sources: [] };
      instances.push(this);
    }
    resume() {
      this.resumed += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    close() {
      this.closed += 1;
      this.state = 'closed';
      return Promise.resolve();
    }
    createGain() {
      const node = {
        kind: 'gain',
        gain: makeAudioParam(1),
        connections: [],
        connect(target) {
          this.connections.push(target);
        },
        disconnect() {},
      };
      this.nodes.gains.push(node);
      return node;
    }
    createOscillator() {
      const node = {
        kind: 'oscillator',
        type: 'sine',
        frequency: makeAudioParam(440),
        connections: [],
        startedAt: null,
        stoppedAt: null,
        onended: null,
        connect(target) {
          this.connections.push(target);
        },
        disconnect() {},
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t = 0) {
          this.stoppedAt = t;
        },
      };
      this.nodes.oscillators.push(node);
      return node;
    }
    createBiquadFilter() {
      const node = {
        kind: 'filter',
        type: 'lowpass',
        frequency: makeAudioParam(350),
        Q: makeAudioParam(1),
        connections: [],
        connect(target) {
          this.connections.push(target);
        },
        disconnect() {},
      };
      this.nodes.filters.push(node);
      return node;
    }
    createBuffer(channels, length, sampleRate) {
      const chData = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (idx) => chData[idx],
      };
      this.nodes.buffers.push(buf);
      return buf;
    }
    createBufferSource() {
      const node = {
        kind: 'bufferSource',
        buffer: null,
        connections: [],
        startedAt: null,
        stoppedAt: null,
        onended: null,
        connect(target) {
          this.connections.push(target);
        },
        disconnect() {},
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t = 0) {
          this.stoppedAt = t;
        },
      };
      this.nodes.sources.push(node);
      return node;
    }
  }

  return { MockAudioContext, instances };
}

describe('canevas ambiant aquarelle & encre (ink-canvas.mjs)', () => {
  it('définit les palettes des 3 papiers et un PRNG déterministe', () => {
    assert.deepEqual(Object.keys(PAPER_CANVAS_PALETTES), ['sakura', 'celadon', 'crepuscule']);
    assert.equal(PAPER_CANVAS_PALETTES.sakura.motif, 'petal');
    assert.equal(PAPER_CANVAS_PALETTES.celadon.motif, 'leaf');
    assert.equal(PAPER_CANVAS_PALETTES.crepuscule.motif, 'kintsugi');
    for (const pal of Object.values(PAPER_CANVAS_PALETTES)) {
      assert.ok(pal.blooms.length >= 3);
      assert.ok(pal.motifColors.length >= 3);
      assert.ok(pal.inkTones.length >= 2);
      assert.equal(typeof pal.cyberColor, 'string');
    }

    const r1 = createSeededRandom(12345);
    const r2 = createSeededRandom(12345);
    const r3 = createSeededRandom(0);
    const seq1 = Array.from({ length: 8 }, () => r1());
    const seq2 = Array.from({ length: 8 }, () => r2());
    assert.deepEqual(seq1, seq2);
    for (const v of [...seq1, r3(), r3()]) {
      assert.ok(v >= 0 && v < 1);
    }
  });

  it('computeParticleStep avance sans muter, applique l’ondulation et boucle aux 4 bords', () => {
    const base = Object.freeze({
      x: 100,
      y: 200,
      vx: 20,
      vy: 10,
      angle: 0.2,
      spin: 1,
      phase: 0.4,
      swaySpeed: 2,
      swayAmp: 15,
      margin: 20,
    });
    const stepped = computeParticleStep(base, 0.5, 800, 600, 1);
    assert.notEqual(stepped, base);
    assert.equal(base.x, 100);
    assert.ok(stepped.x > 110);
    assert.ok(stepped.y > 205);
    assert.equal(stepped.angle, 0.7);
    assert.equal(stepped.phase, 1.4);

    // Dépassements aux 4 bords (gauche, droite, haut, bas)
    const wrapRight = computeParticleStep({ ...base, x: 818, vx: 30, swayAmp: 0 }, 0.5, 800, 600, 1);
    assert.ok(wrapRight.x >= -20 && wrapRight.x < 0);

    const wrapLeft = computeParticleStep({ ...base, x: -18, vx: -30, swayAmp: 0 }, 0.5, 800, 600, 1);
    assert.ok(wrapLeft.x <= 820 && wrapLeft.x > 800);

    const wrapBottom = computeParticleStep({ ...base, y: 618, vy: 30, swayAmp: 0 }, 0.5, 800, 600, 1);
    assert.ok(wrapBottom.y >= -20 && wrapBottom.y < 0);

    const wrapTop = computeParticleStep({ ...base, y: -18, vy: -30, swayAmp: 0 }, 0.5, 800, 600, 1);
    assert.ok(wrapTop.y <= 620 && wrapTop.y > 600);
  });

  it('gère DPR plafonné à 2, visibilité sans pic dt, modes reduced/calm, cyberFx et ripples', () => {
    // Tolérant sans canvas
    const emptyInk = createInkCanvas({ canvas: null });
    emptyInk.start();
    emptyInk.setVisible(false);
    emptyInk.triggerRipple(10, 10, '#d94f47');
    emptyInk.destroy();

    const canvas = makeMockCanvas({ clientWidth: 1000, clientHeight: 500 });
    const env = makeFakeEnv({ dpr: 3, reducedMatches: false });
    const ink = createInkCanvas({
      canvas,
      win: env.win,
      matchMedia: env.win.matchMedia,
      now: env.now,
    });

    // DPR plafonné à 2
    assert.equal(canvas.width, 2000);
    assert.equal(canvas.height, 1000);

    ink.start();
    assert.equal(env.pendingCount(), 1);
    assert.ok(canvas.drawOps.some((op) => op.op === 'clearRect'));

    // `cyberFx: true` trace des repères cyber ; `cyberFx: false` les supprime
    canvas.drawOps.length = 0;
    ink.setSettings({ paper: 'celadon', cyberFx: true, inkTexture: true });
    const cyberColor = PAPER_CANVAS_PALETTES.celadon.cyberColor;
    assert.ok(canvas.drawOps.some((op) => op.op === 'stroke' && op.strokeStyle === cyberColor));

    canvas.drawOps.length = 0;
    ink.setSettings({ paper: 'celadon', cyberFx: false });
    assert.equal(canvas.drawOps.some((op) => op.op === 'stroke' && op.strokeStyle === cyberColor), false);

    // Visibilité false coupe immédiatement RAF ; reprise sans pic dt après 60s
    ink.setVisible(false);
    assert.equal(env.pendingCount(), 0);
    env.setTime(60000);
    canvas.drawOps.length = 0;
    ink.setVisible(true);
    assert.equal(env.pendingCount(), 1);
    const motifBefore = canvas.drawOps.find((op) => op.op === 'translate');
    assert.ok(motifBefore);

    // Même si le timestamp RAF saute de 5 secondes au réveil, dt est plafonné à <= 0.05s (déplacement < 4 px)
    canvas.drawOps.length = 0;
    env.stepTo(65000);
    const motifAfter = canvas.drawOps.find((op) => op.op === 'translate');
    assert.ok(motifAfter);
    const delta = Math.hypot(motifAfter.x - motifBefore.x, motifAfter.y - motifBefore.y);
    assert.ok(delta < 4, `Déplacement attendu <= 4 px sous plafond dt=0.05s, reçu ${delta}`);

    // `triggerRipple` ajoute une onde concentrique
    ink.setSettings({ paper: 'crepuscule', cyberFx: true });
    ink.triggerRipple(320, 240, '#e6c686');
    assert.equal(ink.getState().activeRippleCount, 1);
    canvas.drawOps.length = 0;
    env.stepTo(65020);
    assert.ok(canvas.drawOps.some((op) => op.op === 'stroke' && op.strokeStyle.includes('230, 198, 134')));

    // Mode `calm` réduit de moitié les motifs et ralentit la vitesse à 0.45
    ink.setSettings({ motion: 'calm' });
    assert.equal(ink.getState().activeMotifCount, 11);
    assert.equal(ink.getState().speedScale, 0.45);

    // Mode `reduced` rend une frame statique sans aucune boucle RAF
    ink.setSettings({ motion: 'reduced' });
    assert.equal(ink.getState().reduced, true);
    assert.equal(env.pendingCount(), 0);

    // Réactivation dynamique via prefers-reduced-motion
    ink.setSettings({ motion: 'dynamic' });
    assert.equal(env.pendingCount(), 1);
    env.mediaQuery.dispatchChange(true);
    assert.equal(ink.getState().reduced, true);
    assert.equal(env.pendingCount(), 0);

    env.mediaQuery.dispatchChange(false);
    assert.equal(env.pendingCount(), 1);

    // Resize sans multiplication récursive du DPR
    canvas.clientWidth = 800;
    canvas.clientHeight = 400;
    env.dispatchResize(800, 400);
    assert.equal(canvas.width, 1600);
    assert.equal(canvas.height, 800);

    ink.setCategoryTint('#2a9cb4');
    assert.equal(ink.getState().categoryTint, '#2a9cb4');

    ink.destroy();
    assert.equal(env.pendingCount(), 0);
    assert.equal(env.listenerCount('resize'), 0);
    assert.equal(env.mediaListenerCount(), 0);
  });

  it('démarre en frame unique si prefers-reduced-motion est actif dès l’initialisation', () => {
    const canvas = makeMockCanvas();
    const env = makeFakeEnv({ reducedMatches: true });
    const ink = createInkCanvas({
      canvas,
      win: env.win,
      matchMedia: env.win.matchMedia,
      now: env.now,
    });
    ink.start();
    assert.equal(env.pendingCount(), 0);
    assert.ok(canvas.drawOps.some((op) => op.op === 'clearRect'));
    ink.destroy();
  });
});

describe('moteur sonore procédural zen-cyber (audio.mjs)', () => {
  it('résout les hauteurs pentatoniques avec bouclage positif et négatif', () => {
    assert.equal(PENTATONIC_FREQS.length, 8);
    assert.equal(computeNoteFrequency(0), PENTATONIC_FREQS[0]);
    assert.equal(computeNoteFrequency(8), PENTATONIC_FREQS[0]);
    assert.equal(computeNoteFrequency(-1), PENTATONIC_FREQS[7]);
    assert.equal(computeNoteFrequency(-9), PENTATONIC_FREQS[7]);
    assert.equal(computeNoteFrequency(Number.NaN), PENTATONIC_FREQS[0]);
  });

  it('reste totalement sûr sans AudioContext ou si le constructeur lève une erreur', () => {
    for (const ctor of [
      null,
      class ThrowingCtx {
        constructor() {
          throw new Error('autoplay blocked');
        }
      },
    ]) {
      const sound = createSoundEngine({ AudioContextCtor: ctor });
      sound.unlock();
      sound.playMove(2);
      sound.playSelect();
      sound.playBack();
      sound.playSlash('in');
      sound.playOpen();
      sound.playToggle();
      sound.setEnabled(false);
      sound.setVisible(false);
      sound.destroy();
      assert.equal(sound.isActive(), false);
    }
  });

  it('crée AudioContext paresseusement lors d’un cue après unlock si le son était désactivé au unlock', () => {
    const { MockAudioContext, instances } = makeMockAudioContextClass();
    const sound = createSoundEngine({ AudioContextCtor: MockAudioContext });
    sound.setEnabled(false);
    sound.unlock();
    assert.equal(instances.length, 0);

    sound.setEnabled(true);
    sound.playMove(1);
    assert.equal(instances.length, 1);
    assert.equal(instances[0].nodes.oscillators[0].frequency.calls[0].v, PENTATONIC_FREQS[1]);
    sound.destroy();
  });

  it('initialise paresseusement AudioContext, joue les 6 timbres et coupe via GainNode', () => {
    const { MockAudioContext, instances } = makeMockAudioContextClass();
    const sound = createSoundEngine({ AudioContextCtor: MockAudioContext });

    // Aucune instance avant le déblocage utilisateur
    assert.equal(instances.length, 0);
    sound.playMove(0);
    assert.equal(instances.length, 0);

    // Déblocage paresseux + reprise si suspendu
    sound.unlock();
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(ctx.resumed, 1);
    const masterGain = ctx.nodes.gains[0];

    // 1. playMove (koto triangle + harmonique sine + passe-bas)
    sound.playMove(2);
    assert.equal(ctx.nodes.oscillators[0].type, 'triangle');
    assert.equal(ctx.nodes.oscillators[0].frequency.calls[0].v, PENTATONIC_FREQS[2]);
    assert.equal(ctx.nodes.oscillators[1].frequency.calls[0].v, PENTATONIC_FREQS[2] * 2);
    assert.equal(ctx.nodes.filters[0].type, 'lowpass');

    // 2. playSelect (carillon furin + quinte)
    const oscAfterMove = ctx.nodes.oscillators.length;
    sound.playSelect();
    assert.equal(ctx.nodes.oscillators.length, oscAfterMove + 2);

    // 3. playBack (bambou shishi-odoshi)
    const filtersBeforeBack = ctx.nodes.filters.length;
    sound.playBack();
    assert.equal(ctx.nodes.filters[filtersBeforeBack].type, 'bandpass');

    // 4. playSlash avec et sans cyberFx (bruit filtré papier + lueur cyber optionnelle)
    sound.setCyberFx(true);
    const sourcesBeforeSlash = ctx.nodes.sources.length;
    const oscBeforeSlashCyber = ctx.nodes.oscillators.length;
    sound.playSlash('in');
    assert.equal(ctx.nodes.buffers.length, 1);
    assert.equal(ctx.nodes.sources.length, sourcesBeforeSlash + 1);
    assert.equal(ctx.nodes.oscillators.length, oscBeforeSlashCyber + 1);

    sound.setCyberFx(false);
    const oscBeforeSlashDry = ctx.nodes.oscillators.length;
    sound.playSlash('out');
    assert.equal(ctx.nodes.sources.length, sourcesBeforeSlash + 2);
    assert.equal(ctx.nodes.oscillators.length, oscBeforeSlashDry);

    // 5. playOpen (triade cérémonielle + shimmer)
    const oscBeforeOpen = ctx.nodes.oscillators.length;
    sound.playOpen();
    assert.equal(ctx.nodes.oscillators.length, oscBeforeOpen + 4);

    // 6. playToggle (pierre à encre)
    const oscBeforeToggle = ctx.nodes.oscillators.length;
    sound.playToggle();
    assert.equal(ctx.nodes.oscillators.length, oscBeforeToggle + 1);

    // Coupure douce via masterGain et silence complet lorsque désactivé ou masqué
    const totalOscBeforeMute = ctx.nodes.oscillators.length;
    sound.setEnabled(false);
    assert.equal(sound.isActive(), false);
    assert.equal(masterGain.gain.value, 0);
    sound.playSelect();
    assert.equal(ctx.nodes.oscillators.length, totalOscBeforeMute);

    sound.setEnabled(true);
    assert.equal(sound.isActive(), true);
    assert.equal(masterGain.gain.value, 1);

    sound.setVisible(false);
    assert.equal(sound.isActive(), false);
    assert.equal(masterGain.gain.value, 0);
    sound.playOpen();
    assert.equal(ctx.nodes.oscillators.length, totalOscBeforeMute);

    sound.setVisible(true);
    assert.equal(sound.isActive(), true);
    assert.equal(masterGain.gain.value, 1);

    sound.destroy();
    assert.equal(sound.isActive(), false);
    assert.equal(ctx.closed, 1);
    sound.playToggle();
    assert.equal(ctx.nodes.oscillators.length, totalOscBeforeMute);
  });
});

describe('coque HTML Emakimono et système de design CSS (dist/)', () => {
  it('index.html déclare toutes les couches, points de montage et aucune violation CSP', () => {
    const html = readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');

    for (const needle of [
      'data-paper="sakura"',
      'class="sumi-backdrop"',
      'id="paper-bg-a"',
      'id="paper-bg-b"',
      'class="sumi-wash-aura"',
      'class="sumi-cyber-grid"',
      'class="sumi-paper-vignette"',
      'id="ink-canvas"',
      'class="sumi-app-shell"',
      'class="sumi-topbar',
      'hanko-seal.svg',
      'id="status-dot"',
      'id="status-text"',
      'id="sumi-clock"',
      'id="btn-search"',
      'data-action="search"',
      'data-action="tags"',
      'data-screen="explorer"',
      'data-screen="centre"',
      'data-screen="settings"',
      'id="sumi-toast"',
      'role="status"',
      'aria-live="polite"',
      'id="sumi-viewport"',
      'id="home-stage"',
      'id="pillar-rail"',
      'id="pillar-ink-indicator"',
      'brush-sash.svg',
      'brush-slash.svg',
      'ink-divider.svg',
      'corner-bracket.svg',
      'id="hero-kanji"',
      'id="hero-plate-a"',
      'id="hero-plate-b"',
      'id="hero-explore-btn"',
      'id="spotlight-strip"',
      'id="media-view"',
      'id="search-overlay"',
      'id="tags-drawer"',
      'id="playback-dock"',
      'id="transition-canvas"',
    ]) {
      assert.ok(html.includes(needle), `index.html doit contenir ${needle}`);
    }

    assert.equal(html.includes('data-screen="search"'), false);

    assert.equal(/<style\b/i.test(html), false);
    assert.equal(/\bstyle\s*=/i.test(html), false);
    assert.equal(/\bdata:/i.test(html), false);
    assert.equal(/\bblob:/i.test(html), false);
  });

  it('style.css couvre les 3 papiers, tous les réglages, les primitives et les variables catégorie', () => {
    const css = readFileSync(path.join(DIST_DIR, 'style.css'), 'utf8');

    for (const tokenOrRule of [
      "html[data-paper='sakura']",
      "html[data-paper='celadon']",
      "html[data-paper='crepuscule']",
      "html[data-ink-texture='false']",
      "html[data-cyber-fx='false']",
      "html[data-motion='reduced']",
      '@media (prefers-reduced-motion: reduce)',
      '--sumi-cat-accent',
      '--sumi-cat-soft',
      '--sumi-cat-dark',
      '--sumi-cat-glow',
      '.sumi-hero-frame',
      '.sumi-glass',
      '.sumi-btn',
      '.sumi-btn-primary',
      '.sumi-pill',
      '.sumi-card',
      '.sumi-card-focus',
      '.sumi-hanko-dot',
      '.sumi-ink-rule',
      '.sumi-corner-ornament',
      '.sumi-sr-only',
    ]) {
      assert.ok(css.includes(tokenOrRule), `style.css doit définir ${tokenOrRule}`);
    }

    assert.equal(/\bdata:/i.test(css), false);
    assert.equal(/\bblob:/i.test(css), false);
  });
});
