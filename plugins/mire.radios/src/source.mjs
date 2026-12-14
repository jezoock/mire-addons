/**
 * Radios du monde (contribution `sources`, id `svc-radios`) d'après l'annuaire libre Radio Browser.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : une source qui n'accepte aucun emplacement est analysée une fois,
 * sans emplacement (`scan(null)`), sous l'identifiant de sa contribution. Ses éléments sont des flux en direct
 * (`open: { kind: 'stream' }`) de l'annuaire ; Mire préfixe leurs clés par `plugin:mire.radios|`.
 *
 * Deux conséquences du contrat guident le code :
 * - une erreur levée pendant `scan(null)` désactive le plugin (seule l'analyse d'un emplacement est tolérée) : la
 *   source ne lève donc jamais pour une panne réseau. Elle rend la dernière liste connue (gardée dans `ctx.storage`),
 *   à défaut une liste vide (l'ancienne analyse serait effacée de toute façon, faute de mieux) ;
 * - le catalogue remplace la liste à chaque analyse : on ne rappelle l'annuaire que si la liste gardée a plus de
 *   `CACHE_TTL` ou si les réglages ont changé, pour ne pas le solliciter à chaque démarrage de Mire.
 */
import { searchStations, SERVERS } from './client.mjs';
import { stationElements } from './stations.mjs';

/** Durée pendant laquelle la liste gardée est réutilisée (millisecondes). */
export const CACHE_TTL = 12 * 3600 * 1000;
/** Pays demandés au plus. */
export const MAX_COUNTRIES = 5;
const LIMITS = [100, 250, 500, 1000];
const DEFAULT_LIMIT = 250;
const CACHE_KEY = 'stations';

/** Pays par défaut d'après la langue de Mire (`fr` → FR, `fr-BE` → BE) ; `''` : les radios les plus écoutées du monde. */
const LANGUAGE_COUNTRY = { fr: 'FR', de: 'DE', es: 'ES', it: 'IT', pt: 'PT', nl: 'NL', ja: 'JP' };
export function defaultCountry(locale) {
  const m = /^([a-z]{2,3})(?:[-_][A-Za-z]{4})?(?:[-_]([A-Za-z]{2}))?\b/i.exec(String(locale || ''));
  if (!m) return '';
  return m[2] ? m[2].toUpperCase() : (LANGUAGE_COUNTRY[m[1].toLowerCase()] ?? '');
}

/** Réglages lus et normalisés (une valeur illisible reprend la valeur par défaut). */
export function readSettings(ctx) {
  const raw = ctx.settings.get('countries');
  const given = (Array.isArray(raw) ? raw : []).map((c) => String(c).trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  let countries = [...new Set(given)].slice(0, MAX_COUNTRIES);
  if (!countries.length) countries = [defaultCountry(ctx.locale)];
  const limit = Number(ctx.settings.get('limit'));
  const tag = String(ctx.settings.get('tag') ?? '').trim().toLowerCase().slice(0, 50);
  return {
    countries,
    limit: LIMITS.includes(limit) ? limit : DEFAULT_LIMIT,
    tag,
    secureOnly: ctx.settings.get('secureOnly') !== false,
  };
}

/** Paramètres de recherche d'un pays (`''` : le monde). Les plus votées d'abord, sans les stations en panne. */
export function searchParams(settings, country) {
  return {
    countrycode: country,
    tag: settings.tag,
    tagExact: settings.tag ? 'true' : '',
    hidebroken: 'true',
    is_https: settings.secureOnly ? 'true' : '',
    order: 'votes',
    reverse: 'true',
    limit: settings.limit,
  };
}

export default function createSource(ctx, { random = Math.random, now = Date.now } = {}) {
  async function saved() {
    try {
      const v = await ctx.storage.get(CACHE_KEY);
      return v && typeof v === 'object' && typeof v.at === 'number' && typeof v.signature === 'string' && Array.isArray(v.elements) ? v : null;
    } catch {
      return null;
    }
  }

  async function scan() {
    const settings = readSettings(ctx);
    const signature = JSON.stringify(settings);
    const previous = await saved();
    const same = previous?.signature === signature;
    if (same && now() - previous.at < CACHE_TTL) return previous.elements;

    // Un serveur de départ au hasard répartit la charge ; chaque pays bascule ensuite seul sur les autres.
    const start = Math.floor(random() * SERVERS.length);
    const results = await Promise.allSettled(settings.countries.map((c) => searchStations(ctx, searchParams(settings, c), start)));
    const lists = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    for (const r of results) if (r.status === 'rejected') ctx.log.warn(r.reason instanceof Error ? r.reason.message : String(r.reason));

    // Panne totale ou partielle : la dernière liste connue (si ce sont les mêmes réglages) vaut mieux qu'une liste
    // amputée d'un pays, et à défaut de liste gardée on rend ce qu'on a. Jamais d'erreur levée.
    if (lists.length < results.length && same) return previous.elements;
    if (!lists.length) return [];
    const elements = stationElements(lists, { secureOnly: settings.secureOnly });
    // Une liste incomplète (un pays en panne) n'est pas gardée : la prochaine analyse retentera.
    if (lists.length === results.length) {
      try {
        await ctx.storage.set(CACHE_KEY, { at: now(), signature, elements });
      } catch (err) {
        ctx.log.warn('Could not save the station list.', err instanceof Error ? err.message : String(err));
      }
    }
    return elements;
  }

  return {
    id: 'svc-radios',
    tags: ['radio'],
    // Aucun emplacement de la bibliothèque : la source est analysée une fois, sans emplacement.
    handles: () => false,
    instance: () => 'svc-radios',
    scan,
  };
}
