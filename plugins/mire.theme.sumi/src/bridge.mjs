/**
 * Pont entre Sumi Pastel et le client officiel du SDK Mire (`mire-theme-client.mjs`).
 */
import { connect } from './mire-theme-client.mjs';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Établit la connexion v2 avec Mire. */
export function connectMire(opts = {}) {
  return connect(opts);
}

/**
 * Vérifie qu’une adresse d’image est sûre sous la CSP stricte de Mire
 * (`mire-theme://`, `http://`, `https://`, chemin absolu `/` ou relatif `./`).
 */
export function isSafeImageUrl(url) {
  if (typeof url !== 'string') return false;
  const value = url.trim();
  if (!value || CONTROL_CHARS.test(value)) return false;
  if (value.startsWith('//')) return false;
  const lower = value.toLowerCase();
  return (
    lower.startsWith('mire-theme://') ||
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    value.startsWith('./') ||
    value.startsWith('/')
  );
}

/**
 * Traduit une erreur d’appel thème en message lisible ; `inactive` reste silencieux (`null`)
 * car le thème est simplement masqué.
 */
export function describeThemeError(err, t) {
  const code = typeof err === 'string' ? err : err?.code;
  if (code === 'inactive') return null;
  const translate = typeof t === 'function' ? t : (k) => k;
  if (code === 'no-input') return translate('status.errorNoInput');
  if (code === 'not-found') return translate('status.errorNotFound');
  if (code === 'failed') return translate('status.errorFailed');
  return translate('status.errorGeneric');
}
