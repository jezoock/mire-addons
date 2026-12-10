/**
 * Moteur sonore procédural zen-cyber de Sumi Pastel via Web Audio API :
 * koto pincé sur gamme pentatonique japonaise (Yo), carillon furin,
 * bambou shishi-odoshi, trait de pinceau sur papier et clics de pierre à encre.
 */

export const PENTATONIC_FREQS = Object.freeze([
  293.66, // Ré4
  329.63, // Mi4
  392.0,  // Sol4
  440.0,  // La4
  493.88, // Si4
  587.33, // Ré5
  659.25, // Mi5
  783.99, // Sol5
]);

const DEFAULT_SAMPLE_RATE = 44100;
const BRUSH_NOISE_SEC = 0.36;

/** Retourne la fréquence de la gamme pentatonique correspondant à `step` par bouclage sûr. */
export function computeNoteFrequency(step = 0) {
  const len = PENTATONIC_FREQS.length;
  const n = Number.isFinite(step) ? Math.trunc(step) : 0;
  const index = ((n % len) + len) % len;
  return PENTATONIC_FREQS[index];
}

function nextNoiseSample(seedRef) {
  let x = seedRef.value | 0 || 0x4b4f544f;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  seedRef.value = x;
  return (x >>> 0) / 0x80000000 - 1;
}

function disconnectNodes(...nodes) {
  for (const node of nodes) {
    if (!node || typeof node.disconnect !== 'function') continue;
    try {
      node.disconnect();
    } catch {
      // Nœud déjà déconnecté lors de la libération.
    }
  }
}

/** Crée le synthétiseur sonore procédural zen-cyber sans aucune ressource externe. */
export function createSoundEngine({
  AudioContextCtor,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  const Ctor = AudioContextCtor !== undefined
    ? AudioContextCtor
    : (win?.AudioContext || win?.webkitAudioContext || globalThis.AudioContext || globalThis.webkitAudioContext || null);

  let enabled = true;
  let visible = true;
  let cyberFx = true;
  let unlocked = false;
  let destroyed = false;
  let failed = false;
  let ctx = null;
  let masterGain = null;
  let noiseBuffer = null;

  function isActive() {
    return enabled && visible && !destroyed;
  }

  function ensureContext() {
    if (destroyed || failed || !Ctor) return null;
    if (!ctx) {
      try {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        const now = ctx.currentTime || 0;
        masterGain.gain.setValueAtTime(isActive() ? 1 : 0, now);
        masterGain.connect(ctx.destination);
      } catch {
        failed = true;
        ctx = null;
        masterGain = null;
        return null;
      }
    }
    if (unlocked && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      Promise.resolve(ctx.resume()).catch(() => {});
    }
    return ctx;
  }

  function syncMasterGain() {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime || 0;
    const target = isActive() ? 1 : 0;
    masterGain.gain.cancelScheduledValues?.(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value ?? (target ? 0 : 1), now);
    masterGain.gain.linearRampToValueAtTime(target, now + 0.025);
  }

  function preparePlayback() {
    if (!unlocked || !isActive()) return null;
    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return null;
    return audioCtx;
  }

  function playTone({
    type = 'sine',
    startFreq,
    endFreq = startFreq,
    startOffset = 0,
    attack = 0.005,
    duration = 0.16,
    peak = 0.06,
    filterType = null,
    filterStartFreq = null,
    filterEndFreq = null,
    filterQ = 1.4,
  }) {
    const audioCtx = preparePlayback();
    if (!audioCtx || !masterGain) return;

    const now = (audioCtx.currentTime || 0) + startOffset;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = type;
    const safeStart = Math.max(20, startFreq);
    const safeEnd = Math.max(20, endFreq);
    osc.frequency.setValueAtTime(safeStart, now);
    if (safeEnd !== safeStart) {
      osc.frequency.exponentialRampToValueAtTime(safeEnd, now + duration);
    }

    const attackTime = Math.min(attack, duration * 0.35);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + attackTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    let filter = null;
    if (filterType && filterStartFreq) {
      filter = audioCtx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.setValueAtTime(filterQ, now);
      filter.frequency.setValueAtTime(Math.max(40, filterStartFreq), now);
      if (filterEndFreq && filterEndFreq !== filterStartFreq) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, filterEndFreq), now + duration);
      }
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    gain.connect(masterGain);
    osc.onended = () => disconnectNodes(osc, filter, gain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function ensureNoiseBuffer(audioCtx) {
    if (noiseBuffer) return noiseBuffer;
    const sampleRate = audioCtx.sampleRate || DEFAULT_SAMPLE_RATE;
    const length = Math.max(1, Math.floor(sampleRate * BRUSH_NOISE_SEC));
    noiseBuffer = audioCtx.createBuffer(1, length, sampleRate);
    const channel = noiseBuffer.getChannelData(0);
    const seedRef = { value: 0x53554d49 };
    for (let i = 0; i < length; i += 1) {
      channel[i] = nextNoiseSample(seedRef);
    }
    return noiseBuffer;
  }

  return {
    unlock() {
      if (destroyed || failed || !Ctor) return;
      unlocked = true;
      if (isActive()) {
        ensureContext();
      }
    },

    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      syncMasterGain();
    },

    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      syncMasterGain();
    },

    setCyberFx(nextCyberFx) {
      cyberFx = Boolean(nextCyberFx);
    },

    isActive,

    /** Pincement de koto sur la gamme pentatonique japonaise lors de la navigation. */
    playMove(step = 0) {
      const freq = computeNoteFrequency(step);
      playTone({
        type: 'triangle',
        startFreq: freq,
        duration: 0.22,
        attack: 0.004,
        peak: 0.07,
        filterType: 'lowpass',
        filterStartFreq: freq * 4.5,
        filterEndFreq: freq * 1.3,
        filterQ: 1.8,
      });
      playTone({
        type: 'sine',
        startFreq: freq * 2,
        duration: 0.13,
        attack: 0.003,
        peak: 0.024,
      });
    },

    /** Carillon cristallin furin à la quinte harmonique pour la validation. */
    playSelect() {
      playTone({
        type: 'sine',
        startFreq: 783.99,
        duration: 0.32,
        attack: 0.005,
        peak: 0.062,
      });
      playTone({
        type: 'sine',
        startFreq: 1174.66,
        startOffset: 0.035,
        duration: 0.38,
        attack: 0.006,
        peak: 0.052,
      });
    },

    /** Frappe feutrée de bambou shishi-odoshi pour le retour en arrière. */
    playBack() {
      playTone({
        type: 'sine',
        startFreq: 520,
        endFreq: 260,
        duration: 0.095,
        attack: 0.003,
        peak: 0.075,
        filterType: 'bandpass',
        filterStartFreq: 580,
        filterQ: 2.2,
      });
    },

    /** Trait de pinceau sur papier washi accompagné d’une fine lueur cyber optionnelle. */
    playSlash(direction = 'in') {
      const audioCtx = preparePlayback();
      if (!audioCtx || !masterGain) return;

      const isIn = direction !== 'out';
      const now = audioCtx.currentTime || 0;
      const duration = 0.22;

      const source = audioCtx.createBufferSource();
      source.buffer = ensureNoiseBuffer(audioCtx);

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(1.9, now);
      filter.frequency.setValueAtTime(isIn ? 640 : 2400, now);
      filter.frequency.exponentialRampToValueAtTime(isIn ? 2500 : 580, now + duration);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.068, now + 0.022);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      source.onended = () => disconnectNodes(source, filter, gain);
      source.start(now);
      source.stop(now + duration + 0.02);

      if (cyberFx) {
        playTone({
          type: 'sine',
          startFreq: isIn ? 1174.66 : 1760,
          endFreq: isIn ? 1760 : 1174.66,
          startOffset: 0.02,
          duration: 0.18,
          attack: 0.015,
          peak: 0.02,
        });
      }
    },

    /** Accord cérémoniel chaleureux à l’ouverture d’une collection ou d’un média. */
    playOpen() {
      playTone({
        type: 'triangle',
        startFreq: 293.66,
        duration: 0.36,
        attack: 0.008,
        peak: 0.055,
        filterType: 'lowpass',
        filterStartFreq: 1400,
        filterEndFreq: 680,
      });
      playTone({
        type: 'sine',
        startFreq: 440.0,
        startOffset: 0.045,
        duration: 0.38,
        attack: 0.008,
        peak: 0.048,
      });
      playTone({
        type: 'sine',
        startFreq: 587.33,
        startOffset: 0.09,
        duration: 0.42,
        attack: 0.008,
        peak: 0.045,
      });
      playTone({
        type: 'sine',
        startFreq: 1318.51,
        startOffset: 0.12,
        duration: 0.28,
        attack: 0.012,
        peak: 0.018,
      });
    },

    /** Clic minimal de pierre à encre lors d’un basculement de filtre ou d’état. */
    playToggle() {
      playTone({
        type: 'triangle',
        startFreq: 987.77,
        endFreq: 523.25,
        duration: 0.048,
        attack: 0.002,
        peak: 0.055,
        filterType: 'bandpass',
        filterStartFreq: 1100,
        filterQ: 2.0,
      });
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (ctx && typeof ctx.close === 'function') {
        Promise.resolve(ctx.close()).catch(() => {});
      }
      ctx = null;
      masterGain = null;
      noiseBuffer = null;
    },
  };
}
