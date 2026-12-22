/**
 * Demandes à Nominatim, dans les limites de sa politique d'usage
 * (https://operations.osmfoundation.org/policies/nominatim/) : une à la fois, une par seconde au plus, réponses gardées
 * dans `ctx.storage`, et un nombre borné de nouvelles demandes par lancement. Le service qui ne répond pas n'est plus
 * sollicité pendant un moment ; celui qui refuse, plus jusqu'au prochain lancement. Le `User-Agent` qui nomme Mire est
 * posé par Mire lui-même.
 *
 * Le journal ne reçoit jamais de position ni d'adresse.
 */
import { baseLanguage, placeOf, reverseUrl } from './nominatim.mjs';

export const LIMITS = Object.freeze({
  /** Écart entre deux demandes (ms). */
  gap: 1100,
  /** Délai d'une demande (ms) : un lot de 16 reste sous les 120 s que Mire lui laisse. */
  timeout: 5000,
  /** Nouvelles demandes par lancement : les grandes collections se remplissent au fil des lancements. */
  requests: 200,
  /** Pause après un échec (ms). */
  pause: 10 * 60 * 1000,
  /** Endroits gardés ; les plus anciens partent d'abord. */
  cells: 5000,
});

const KEY = 'places';

/**
 * `allowed()` : la demande est-elle toujours permise (réglage) ? `now` et `sleep` : horloge, remplaçable par les tests.
 */
export function createGeocoder(ctx, { allowed, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), limits = LIMITS }) {
  let cells = null;
  let queue = Promise.resolve();
  let sent = 0;
  let next = 0;
  let pausedUntil = 0;

  /** Endroits déjà demandés (une seule lecture du stockage). */
  function cache() {
    cells ??= ctx.storage.get(KEY).then(
      (saved) => new Map(Object.entries(saved?.v === 1 && saved.cells && typeof saved.cells === 'object' ? saved.cells : {})),
      () => new Map(),
    );
    return cells;
  }

  async function save(map) {
    while (map.size > limits.cells) map.delete(map.keys().next().value);
    try {
      await ctx.storage.set(KEY, { v: 1, cells: Object.fromEntries(map) });
    } catch {
      ctx.log.warn('Lieux : les réponses n’ont pas pu être gardées.');
    }
  }

  function fail(status) {
    const refused = status === 403 || status === 429;
    pausedUntil = refused ? Infinity : now() + limits.pause;
    const reason = status ? `HTTP ${status}` : 'pas de réponse';
    ctx.log.warn(`Lieux : le service d’OpenStreetMap ne répond pas comme prévu (${reason}), ${refused ? 'plus de demande jusqu’au prochain lancement' : 'nouvel essai plus tard'}.`);
  }

  /** Une demande, à son tour ; `null` si elle n'est pas faite ou échoue. */
  async function fetchPlace(position, cell) {
    const map = await cache();
    if (map.has(cell)) return map.get(cell);
    if (!allowed() || now() < pausedUntil || sent >= limits.requests) return null;
    const wait = next - now();
    if (wait > 0) await sleep(wait);
    // Le réglage a pu être désactivé pendant l'attente.
    if (!allowed()) return null;
    sent++;
    if (sent === limits.requests) ctx.log.info('Lieux : assez de demandes pour ce lancement, la suite au prochain.');
    next = now() + limits.gap;
    let response;
    try {
      // `accept-language` : rien de la langue de l'utilisateur ne part.
      response = await ctx.http.request(reverseUrl(position), { headers: { 'accept-language': '*' }, timeout: limits.timeout });
    } catch {
      fail(0);
      return null;
    }
    if (response.status < 200 || response.status >= 300) {
      fail(response.status);
      return null;
    }
    let place = null;
    try {
      place = placeOf(JSON.parse(response.text), [...new Set(['fr', 'en', baseLanguage(ctx.locale)])]);
    } catch {
      // Réponse illisible : traitée comme une panne.
    }
    if (!place) {
      fail(response.status);
      return null;
    }
    map.set(cell, place);
    await save(map);
    return place;
  }

  return {
    /** Lieu d'une position arrondie (`roundedPosition`), ou `null`. */
    async lookup(position) {
      const cell = `${position.lat},${position.lon}`;
      const map = await cache();
      if (map.has(cell)) return map.get(cell);
      const turn = queue.then(() => fetchPlace(position, cell));
      queue = turn.catch(() => {});
      return turn;
    },
  };
}
