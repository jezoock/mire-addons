/**
 * Réglages du thème Sumi Pastel : valeurs par défaut, validation et application sur la racine du document.
 */

export const SETTING_OPTIONS = Object.freeze({
  paper: Object.freeze(['sakura', 'celadon', 'crepuscule']),
  motion: Object.freeze(['dynamic', 'calm', 'reduced']),
});

export const DEFAULT_SETTINGS = Object.freeze({
  paper: 'sakura',
  motion: 'dynamic',
  inkTexture: true,
  cyberFx: true,
  sound: true,
});

/** Normalise un objet de réglages brut vers des valeurs sûres et complètes. */
export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    paper: SETTING_OPTIONS.paper.includes(src.paper) ? src.paper : DEFAULT_SETTINGS.paper,
    motion: SETTING_OPTIONS.motion.includes(src.motion) ? src.motion : DEFAULT_SETTINGS.motion,
    inkTexture: typeof src.inkTexture === 'boolean' ? src.inkTexture : DEFAULT_SETTINGS.inkTexture,
    cyberFx: typeof src.cyberFx === 'boolean' ? src.cyberFx : DEFAULT_SETTINGS.cyberFx,
    sound: typeof src.sound === 'boolean' ? src.sound : DEFAULT_SETTINGS.sound,
  };
}

/** Applique les attributs `data-*` correspondants sur `rootEl` (`document.documentElement`). */
export function applySettings(rootEl, settings) {
  const normalized = normalizeSettings(settings);
  if (rootEl && typeof rootEl.setAttribute === 'function') {
    rootEl.setAttribute('data-paper', normalized.paper);
    rootEl.setAttribute('data-motion', normalized.motion);
    rootEl.setAttribute('data-ink-texture', String(normalized.inkTexture));
    rootEl.setAttribute('data-cyber-fx', String(normalized.cyberFx));
    rootEl.setAttribute('data-sound', String(normalized.sound));
  }
  return normalized;
}
