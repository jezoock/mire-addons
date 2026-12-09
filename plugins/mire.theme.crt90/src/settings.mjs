/**
 * Normalisation et application DOM des réglages du thème CRT 90.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  phosphor: 'trinitron',
  scanlines: 'medium',
  curvature: true,
  bootStatic: true,
  sound: true,
});

const PHOSPHORS = new Set(['trinitron', 'green', 'amber']);
const SCANLINES = new Set(['off', 'subtle', 'medium', 'strong']);

/** Valide et complète les réglages reçus de Mire avec leurs valeurs par défaut. */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    phosphor: PHOSPHORS.has(source.phosphor) ? source.phosphor : DEFAULT_SETTINGS.phosphor,
    scanlines: SCANLINES.has(source.scanlines) ? source.scanlines : DEFAULT_SETTINGS.scanlines,
    curvature: typeof source.curvature === 'boolean' ? source.curvature : DEFAULT_SETTINGS.curvature,
    bootStatic: typeof source.bootStatic === 'boolean' ? source.bootStatic : DEFAULT_SETTINGS.bootStatic,
    sound: typeof source.sound === 'boolean' ? source.sound : DEFAULT_SETTINGS.sound,
  };
}

/** Applique les attributs visuels CRT sur l'élément racine du document. */
export function applySettings(root, settings) {
  if (!root || !root.dataset) return normalizeSettings(settings);
  const normalized = normalizeSettings(settings);
  root.dataset.phosphor = normalized.phosphor;
  root.dataset.scanlines = normalized.scanlines;
  root.dataset.curvature = String(normalized.curvature);
  return normalized;
}
