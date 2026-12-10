import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCrtAudio } from '../dist/audio.mjs';
import { BOOT_PHASES, BOOT_TIMING, createBootSequence, phaseAt } from '../dist/boot.mjs';

/** Crée une fausse classe DOM `classList` pour les tests Node sans navigateur. */
function makeClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (n) => set.has(n),
    _set: set,
  };
}

/** Crée un faux Canvas 2D minimal vérifiant `imageSmoothingEnabled` et `putImageData`. */
function makeFakeCanvas() {
  const puts = [];
  const ctx = {
    imageSmoothingEnabled: true,
    createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (img, x, y) => puts.push({ width: img.width, height: img.height, x, y, sample: img.data.slice(0, 16) }),
  };
  return {
    width: 0,
    height: 0,
    getContext: (kind) => (kind === '2d' ? ctx : null),
    ctx,
    puts,
  };
}

/** Crée un faux élément DOM compatible avec `createBootSequence`. */
function makeFakeEl() {
  const attrs = new Map();
  const listeners = new Map();
  return {
    hidden: false,
    textContent: '',
    dataset: {},
    classList: makeClassList(),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    _listeners: listeners,
  };
}

/** Crée un mock d'horloge et de `requestAnimationFrame` pilotable manuellement. */
function makeFakeScheduler() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    get time() {
      return time;
    },
    set time(v) {
      time = v;
    },
    now: () => time,
    requestFrame: (cb) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      pending.delete(id);
    },
    pendingCount: () => pending.size,
    stepTo: (nextMs) => {
      time = nextMs;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, cb] of entries) cb(time);
    },
  };
}

/** Enregistre les appels de AudioParam Web Audio. */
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

/** Fabrique une classe mock `AudioContext` traçant chaque nœud créé. */
function makeMockAudioContextClass() {
  const instances = [];

  class MockAudioContext {
    constructor() {
      this.currentTime = 10;
      this.sampleRate = 44100;
      this.state = 'suspended';
      this.destination = { kind: 'destination' };
      this.resumed = 0;
      this.closed = 0;
      this.nodes = { gains: [], oscillators: [], sources: [], filters: [], buffers: [] };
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
        disconnected: false,
        connect(target) {
          this.connections.push(target);
        },
        disconnect() {
          this.disconnected = true;
        },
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
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      const buf = {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (idx) => data[idx],
      };
      this.nodes.buffers.push(buf);
      return buf;
    }
    createBufferSource() {
      const node = {
        kind: 'bufferSource',
        buffer: null,
        loop: false,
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

describe('mire.theme.crt90 — phases du boot cathodique (phaseAt)', () => {
  it('calcule les phases et progressions sur toutes les bornes temporelles', () => {
    assert.deepEqual(phaseAt(0), { phase: BOOT_PHASES.POWERON, progress: 0, overall: 0 });
    assert.deepEqual(phaseAt(160), {
      phase: BOOT_PHASES.POWERON,
      progress: 0.5,
      overall: 160 / BOOT_TIMING.total,
    });

    const at320 = phaseAt(320);
    assert.equal(at320.phase, BOOT_PHASES.STATIC);
    assert.equal(at320.progress, 0);

    const at900 = phaseAt(900);
    assert.equal(at900.phase, BOOT_PHASES.STATIC);
    assert.ok(at900.progress > 0.45 && at900.progress < 0.5);

    const at1550 = phaseAt(1550);
    assert.equal(at1550.phase, BOOT_PHASES.LOCK);
    assert.equal(at1550.progress, 0);

    const at1850 = phaseAt(1850);
    assert.equal(at1850.phase, BOOT_PHASES.LOCK);
    assert.equal(at1850.progress, 0.5);

    const at2150 = phaseAt(2150);
    assert.equal(at2150.phase, BOOT_PHASES.REVEAL);
    assert.equal(at2150.progress, 0);

    assert.deepEqual(phaseAt(2450), { phase: BOOT_PHASES.DONE, progress: 1, overall: 1 });
    assert.deepEqual(phaseAt(5000), { phase: BOOT_PHASES.DONE, progress: 1, overall: 1 });
    assert.deepEqual(phaseAt(-100), { phase: BOOT_PHASES.POWERON, progress: 0, overall: 0 });
  });
});

describe('mire.theme.crt90 — séquence de démarrage TV (createBootSequence)', () => {
  function makeStubAudio() {
    const calls = [];
    return {
      calls,
      unlock: () => calls.push('unlock'),
      playPowerOn: () => calls.push('powerOn'),
      startStatic: () => calls.push('startStatic'),
      stopStatic: (fade) => calls.push(['stopStatic', fade]),
      playSignalLock: () => calls.push('signalLock'),
    };
  }

  it('progresse normalement de poweron jusqu’à done en pilotant canvas, OSD et audio', () => {
    const overlay = makeFakeEl();
    const screen = makeFakeEl();
    const labelEl = makeFakeEl();
    const signalEl = makeFakeEl();
    const skipBtn = makeFakeEl();
    const canvas = makeFakeCanvas();
    const scheduler = makeFakeScheduler();
    const audio = makeStubAudio();
    let completeCount = 0;

    const boot = createBootSequence({
      overlay,
      canvas,
      screen,
      labelEl,
      signalEl,
      skipBtn,
      getPhosphor: () => 'trinitron',
      t: (k) => k,
      audio,
      onComplete: () => {
        completeCount += 1;
      },
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    boot.start({ enabled: true, reducedMotion: false });
    assert.equal(boot.isActive(), true);
    assert.equal(overlay.hidden, false);
    assert.equal(overlay.getAttribute('aria-hidden'), 'false');
    assert.equal(overlay.dataset.phase, BOOT_PHASES.POWERON);
    assert.equal(canvas.width, 320);
    assert.equal(canvas.height, 180);
    assert.equal(canvas.ctx.imageSmoothingEnabled, false);
    assert.ok(audio.calls.includes('powerOn'));

    scheduler.stepTo(100);
    scheduler.stepTo(400);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.STATIC);
    assert.equal(labelEl.textContent, 'boot.noSignal');
    assert.ok(audio.calls.includes('startStatic'));

    scheduler.stepTo(1000);
    assert.equal(labelEl.textContent, 'boot.tuning');
    assert.ok(Number(signalEl.dataset.level) >= 2);

    scheduler.stepTo(1650);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.LOCK);
    assert.equal(labelEl.textContent, 'boot.locked');
    assert.equal(signalEl.dataset.level, '5');
    assert.ok(audio.calls.includes('signalLock'));
    assert.ok(audio.calls.some((c) => Array.isArray(c) && c[0] === 'stopStatic'));

    scheduler.stepTo(2200);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.REVEAL);
    assert.equal(overlay.classList.contains('crt-boot--revealing'), true);
    assert.equal(screen.classList.contains('crt-screen--entering'), true);

    scheduler.stepTo(2500);
    assert.equal(boot.isActive(), false);
    assert.equal(overlay.hidden, true);
    assert.equal(overlay.getAttribute('aria-hidden'), 'true');
    assert.equal(overlay.dataset.phase, BOOT_PHASES.DONE);
    assert.equal(screen.classList.contains('crt-screen--entering'), false);
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(completeCount, 1);
    assert.ok(canvas.puts.length >= 5);
  });

  it('termine instantanément quand enabled=false ou reducedMotion=true', () => {
    for (const opts of [
      { enabled: false, reducedMotion: false },
      { enabled: true, reducedMotion: true },
    ]) {
      const overlay = makeFakeEl();
      const scheduler = makeFakeScheduler();
      const audio = makeStubAudio();
      let done = 0;

      const boot = createBootSequence({
        overlay,
        audio,
        onComplete: () => {
          done += 1;
        },
        now: scheduler.now,
        requestFrame: scheduler.requestFrame,
        cancelFrame: scheduler.cancelFrame,
      });

      boot.start(opts);
      assert.equal(boot.isActive(), false);
      assert.equal(overlay.hidden, true);
      assert.equal(overlay.getAttribute('aria-hidden'), 'true');
      assert.equal(scheduler.pendingCount(), 0);
      assert.equal(done, 1);
      assert.equal(audio.calls.includes('powerOn'), false);
      assert.equal(audio.calls.includes('startStatic'), false);
    }
  });

  it('skip() en pleine neige coupe l’audio static et n’appelle onComplete qu’une fois', () => {
    const overlay = makeFakeEl();
    const scheduler = makeFakeScheduler();
    const audio = makeStubAudio();
    let done = 0;

    const boot = createBootSequence({
      overlay,
      canvas: makeFakeCanvas(),
      audio,
      onComplete: () => {
        done += 1;
      },
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    boot.start({ enabled: true, reducedMotion: false });
    scheduler.stepTo(50);
    scheduler.stepTo(500);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.STATIC);

    boot.skip();
    boot.skip();

    assert.equal(boot.isActive(), false);
    assert.equal(overlay.hidden, true);
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(done, 1);
    assert.ok(audio.calls.some((c) => Array.isArray(c) && c[0] === 'stopStatic'));
  });

  it('setVisible(false/true) fige la progression sans sauter de phase', () => {
    const overlay = makeFakeEl();
    const scheduler = makeFakeScheduler();
    const audio = makeStubAudio();
    let done = 0;

    const boot = createBootSequence({
      overlay,
      canvas: makeFakeCanvas(),
      getPhosphor: () => 'green',
      audio,
      onComplete: () => {
        done += 1;
      },
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    boot.start({ enabled: true, reducedMotion: false });
    scheduler.stepTo(0);
    scheduler.stepTo(600);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.STATIC);
    assert.equal(scheduler.pendingCount(), 1);

    boot.setVisible(false);
    assert.equal(scheduler.pendingCount(), 0);

    // Le temps s'écoule pendant que la vue est cachée : ne doit pas faire sauter le boot.
    scheduler.time = 10600;
    boot.setVisible(true);
    assert.equal(scheduler.pendingCount(), 1);
    scheduler.stepTo(10616);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.STATIC);
    assert.equal(done, 0);

    // Avance des 1900 ms restantes : doit atteindre DONE proprement.
    scheduler.stepTo(12600);
    assert.equal(overlay.dataset.phase, BOOT_PHASES.DONE);
    assert.equal(done, 1);
  });
});

describe('mire.theme.crt90 — moteur audio procédural Web Audio (createCrtAudio)', () => {
  it('reste totalement inoffensif sans AudioContext disponible', () => {
    const audio = createCrtAudio({ AudioContextClass: null, enabled: true });
    audio.unlock();
    audio.playPowerOn();
    audio.startStatic();
    audio.stopStatic(0.2);
    audio.playSignalLock();
    audio.playChannelTick();
    audio.playSelect();
    audio.playBack();
    audio.playZoom('in');
    audio.playZoom('out');
    audio.setEnabled(false);
    audio.setVisible(false);
    audio.destroy();
  });

  it('construit toute la chaîne Web Audio et respecte setEnabled / setVisible', () => {
    const { MockAudioContext, instances } = makeMockAudioContextClass();
    const audio = createCrtAudio({ AudioContextClass: MockAudioContext, enabled: true });

    // Initialisation paresseuse : aucun AudioContext tant qu'aucun son ni unlock n'est demandé.
    assert.equal(instances.length, 0);

    audio.unlock();
    assert.equal(instances.length, 1);
    const ctx = instances[0];
    assert.equal(ctx.resumed, 1);

    audio.playPowerOn();
    assert.equal(ctx.nodes.oscillators.length, 3);
    const highWhine = ctx.nodes.oscillators[2];
    assert.equal(highWhine.frequency.calls[0].v, 14200);

    // Vérifie la chaîne de neige : buffer bruit blanc + filtre passe-bande 1400 Hz + LFO 50 Hz.
    audio.startStatic();
    audio.startStatic(); // Idempotent : ne doit pas doubler la source.
    assert.equal(ctx.nodes.buffers.length, 1);
    assert.equal(ctx.nodes.sources.length, 1);
    assert.equal(ctx.nodes.sources[0].loop, true);
    const staticFilter = ctx.nodes.filters[ctx.nodes.filters.length - 1];
    assert.equal(staticFilter.type, 'bandpass');
    assert.equal(staticFilter.frequency.calls[0].v, 1400);
    const lfoOsc = ctx.nodes.oscillators[ctx.nodes.oscillators.length - 1];
    assert.equal(lfoOsc.frequency.calls[0].v, 50);

    audio.stopStatic(0.3);
    assert.ok(ctx.nodes.sources[0].stoppedAt > ctx.currentTime);
    const staticGain = ctx.nodes.gains.find((g) => g.gain.calls.some((c) => c.op === 'linear' && c.v === 0));
    assert.ok(staticGain, 'stopStatic doit ramper le gain linéairement vers 0');

    const oscBefore = ctx.nodes.oscillators.length;
    audio.playSignalLock();
    audio.playChannelTick();
    audio.playSelect();
    audio.playBack();
    audio.playZoom('in');
    audio.playZoom('out');
    assert.ok(ctx.nodes.oscillators.length >= oscBefore + 7);

    // Coupe immédiate quand désactivé ou caché.
    audio.startStatic();
    const sourcesBeforeMute = ctx.nodes.sources.length;
    audio.setEnabled(false);
    const masterGain = ctx.nodes.gains[0];
    assert.equal(masterGain.gain.value, 0);
    audio.playSelect();
    assert.equal(ctx.nodes.sources.length, sourcesBeforeMute);

    audio.setEnabled(true);
    assert.equal(masterGain.gain.value, 1);
    audio.setVisible(false);
    assert.equal(masterGain.gain.value, 0);

    audio.destroy();
    assert.equal(ctx.closed, 1);
  });
});
