/**
 * Accès à LRCLIB (https://lrclib.net/docs), sans clé, par le client HTTP du contexte. Deux adresses seulement :
 * `/api/get` (le morceau exact) et `/api/search` (les morceaux proches). Seuls partent le titre, l'artiste, l'album et
 * la durée ; le `User-Agent` est posé par Mire. Les erreurs rendues sont des textes du plugin (`LrclibFailure`), jamais
 * celles du client HTTP (techniques, en anglais).
 */
import { translator } from './texts.mjs';

export const BASE = 'https://lrclib.net';
/** Délai par requête : deux requêtes au plus, sous les 30 s que Mire accorde à une fiche. */
export const TIMEOUT_MS = 10000;
const MAX_BYTES = 4 * 1024 * 1024;

/** Échec attendu (LRCLIB injoignable, code d'erreur) : `message` est un texte pour l'utilisateur. */
export class LrclibFailure extends Error {
  constructor(message) {
    super(message);
    this.name = 'LrclibFailure';
  }
}

export function createClient(ctx) {
  const t = translator(ctx.locale);
  return {
    /** JSON d'un chemin de l'API ; `null` si LRCLIB n'a rien (404) ou refuse la demande (400). */
    async getJson(path, params) {
      const url = `${BASE}${path}?${new URLSearchParams(params)}`;
      let res;
      try {
        res = await ctx.http.request(url, { headers: { accept: 'application/json' }, timeout: TIMEOUT_MS, maxBytes: MAX_BYTES });
      } catch {
        throw new LrclibFailure(t('unreachable'));
      }
      if (res.status === 400 || res.status === 404) return null;
      if (res.status === 429) throw new LrclibFailure(t('busy'));
      if (res.status < 200 || res.status > 299) throw new LrclibFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new LrclibFailure(t('unreachable'));
      }
    },
  };
}
