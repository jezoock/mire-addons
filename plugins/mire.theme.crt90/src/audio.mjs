/**
 * Synthétiseur Web Audio procédural pour le thème CRT 90 :
 * bruit de bobine de démagnétisation, neige analogique filtrée, carillon de calage
 * et clics mécaniques de magnétoscope, sans aucun fichier audio externe.
 */

const DEFAULT_SAMPLE_RATE = 44100;
const STATIC_DURATION_SEC = 1.5;

/** Générateur pseudo-aléatoire rapide pour produire un buffer de bruit blanc stable. */
function nextNoiseSample(state) {
  let x = state.seed | 0 || 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.seed = x;
  return (x >>> 0) / 0x80000000 - 1;
}

/** Déconnecte proprement un ensemble de nœuds Web Audio sans lever d'erreur. */
function disconnectNodes(...nodes) {
  for (const node of nodes) {
    if (!node || typeof node.disconnect !== 'function') continue;
    try {
      node.disconnect();
    } catch {
      // Ignoré : certains nœuds peuvent déjà être déconnectés lors de la fermeture.
    }
  }
}

/** Crée le moteur sonore procédural du téléviseur CRT. */
export function createCrtAudio(options = {}) {
  const AudioContextClass =
    options.AudioContextClass !== undefined
      ? options.AudioContextClass
      : globalThis.AudioContext || globalThis.webkitAudioContext || null;

  let enabled = options.enabled !== false;
  let visible = true;
  let destroyed = false;
  let ctx = null;
  let masterGain = null;
  let staticBuffer = null;
  let activeStatic = null;

  function isAudible() {
    return enabled && visible && !destroyed;
  }

  /** Initialise paresseusement l'AudioContext et le nœud de gain principal. */
  function ensureContext() {
    if (destroyed || !AudioContextClass) return null;
    if (!ctx) {
      ctx = new AudioContextClass();
      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(isAudible() ? 1 : 0, ctx.currentTime);
      masterGain.connect(ctx.destination);
    }
    return ctx;
  }

  /** Met à jour le gain principal et coupe la neige si le son devient muet. */
  function syncMasterGain() {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues?.(now);
    masterGain.gain.setValueAtTime(isAudible() ? 1 : 0, now);
    if (!isAudible()) stopStatic(0.02);
  }

  /** Débloque l'AudioContext dès le premier geste utilisateur (politique autoplay). */
  function unlock() {
    if (destroyed || !AudioContextClass) return;
    const audioCtx = ensureContext();
    if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      Promise.resolve(audioCtx.resume()).catch(() => {});
    }
  }

  function setEnabled(nextEnabled) {
    enabled = Boolean(nextEnabled);
    syncMasterGain();
  }

  function setVisible(nextVisible) {
    visible = Boolean(nextVisible);
    syncMasterGain();
  }

  /** Joue une note synthétique simple avec enveloppe propre et libération automatique. */
  function playTone({ type = 'sine', startFreq, endFreq, startOffset = 0, duration = 0.08, peak = 0.08, filterFreq = null }) {
    if (!isAudible()) return;
    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return;

    const now = audioCtx.currentTime + startOffset;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), now);
    if (endFreq && endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    let filter = null;
    if (filterFreq) {
      filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(filterFreq, now);
      filter.Q.setValueAtTime(1.4, now);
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

  /** Thump de démagnétisation CRT + léger souffle haute fréquence d'échauffement tube. */
  function playPowerOn() {
    if (!isAudible()) return;
    playTone({ type: 'sine', startFreq: 65, endFreq: 38, duration: 0.3, peak: 0.2 });
    playTone({ type: 'triangle', startFreq: 130, endFreq: 76, duration: 0.19, peak: 0.055 });
    // Légère composante aiguë inspirée du balayage 15 kHz, volontairement douce (<= 0.04).
    playTone({ type: 'sine', startFreq: 14200, endFreq: 14200, startOffset: 0.04, duration: 0.44, peak: 0.024 });
  }

  /** Démarre la boucle de neige analogique (bruit blanc passe-bande 1400 Hz + LFO 50 Hz). */
  function startStatic() {
    if (!isAudible() || activeStatic) return;
    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return;

    const sampleRate = audioCtx.sampleRate || DEFAULT_SAMPLE_RATE;
    if (!staticBuffer) {
      const length = Math.max(1, Math.floor(sampleRate * STATIC_DURATION_SEC));
      staticBuffer = audioCtx.createBuffer(1, length, sampleRate);
      const channel = staticBuffer.getChannelData(0);
      const prng = { seed: 0x1990c271 | 0 };
      for (let i = 0; i < length; i += 1) {
        channel[i] = nextNoiseSample(prng);
      }
    }

    const now = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    source.buffer = staticBuffer;
    source.loop = true;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.Q.setValueAtTime(0.85, now);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.12);

    const lfo = audioCtx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(50, now);

    const lfoGain = audioCtx.createGain();
    lfoGain.gain.setValueAtTime(0.015, now);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);

    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);

    source.start(now);
    lfo.start(now);
    activeStatic = { source, filter, gain, lfo, lfoGain };
  }

  /** Coupe progressivement la neige analogique sans clic audible. */
  function stopStatic(fadeSec = 0.25) {
    if (!activeStatic || !ctx) {
      activeStatic = null;
      return;
    }
    const current = activeStatic;
    activeStatic = null;

    const now = ctx.currentTime;
    const fade = Number.isFinite(fadeSec) ? Math.max(0.01, fadeSec) : 0.25;
    current.lfoGain.gain.cancelScheduledValues?.(now);
    current.lfoGain.gain.setValueAtTime(0, now);
    current.gain.gain.cancelScheduledValues?.(now);
    current.gain.gain.setValueAtTime(current.gain.gain.value ?? 0.075, now);
    current.gain.gain.linearRampToValueAtTime(0, now + fade);

    current.source.onended = () => {
      disconnectNodes(current.source, current.filter, current.gain, current.lfo, current.lfoGain);
    };
    try {
      current.source.stop(now + fade + 0.02);
    } catch {
      // Ignoré si déjà arrêté.
    }
    try {
      current.lfo.stop(now + fade + 0.02);
    } catch {
      // Ignoré si déjà arrêté.
    }
  }

  /** Carillon à deux notes signalant le verrouillage du signal antenne. */
  function playSignalLock() {
    if (!isAudible()) return;
    playTone({ type: 'triangle', startFreq: 880, endFreq: 880, startOffset: 0, duration: 0.085, peak: 0.085 });
    playTone({ type: 'sine', startFreq: 1318.5, endFreq: 1318.5, startOffset: 0.075, duration: 0.18, peak: 0.095 });
  }

  /** Clic mécanique sec du sélecteur de chaînes / tuner magnétoscope. */
  function playChannelTick() {
    if (!isAudible()) return;
    playTone({ type: 'square', startFreq: 460, endFreq: 145, duration: 0.034, peak: 0.08, filterFreq: 1200 });
  }

  /** Bip franc de validation OSD. */
  function playSelect() {
    if (!isAudible()) return;
    playTone({ type: 'sine', startFreq: 1046.5, endFreq: 1318.5, duration: 0.085, peak: 0.085 });
  }

  /** Tonalité descendante de retour en arrière. */
  function playBack() {
    if (!isAudible()) return;
    playTone({ type: 'triangle', startFreq: 620, endFreq: 370, duration: 0.1, peak: 0.075 });
  }

  /** Balayage synthétique filtré pour les transitions de zoom avant/arrière. */
  function playZoom(direction = 'in') {
    if (!isAudible()) return;
    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return;

    const isIn = direction !== 'out';
    const now = audioCtx.currentTime;
    const duration = 0.18;
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isIn ? 240 : 760, now);
    osc.frequency.exponentialRampToValueAtTime(isIn ? 780 : 220, now + duration);

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(2.2, now);
    filter.frequency.setValueAtTime(isIn ? 650 : 2300, now);
    filter.frequency.exponentialRampToValueAtTime(isIn ? 2400 : 550, now + duration);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);

    osc.onended = () => disconnectNodes(osc, filter, gain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Libère proprement les ressources AudioContext à la fermeture. */
  function destroy() {
    if (destroyed) return;
    stopStatic(0.01);
    destroyed = true;
    if (ctx && typeof ctx.close === 'function') {
      Promise.resolve(ctx.close()).catch(() => {});
    }
    ctx = null;
    masterGain = null;
    staticBuffer = null;
  }

  return {
    unlock,
    setEnabled,
    setVisible,
    playPowerOn,
    startStatic,
    stopStatic,
    playSignalLock,
    playChannelTick,
    playSelect,
    playBack,
    playZoom,
    destroy,
  };
}
