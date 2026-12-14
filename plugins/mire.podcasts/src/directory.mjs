/**
 * Podcasts suivis par nom (contribution `sources`, id `svc-podcasts-annuaire`), d'après l'annuaire iTunes (sans clé).
 *
 * L'utilisateur écrit dans les réglages, une par ligne, les émissions qu'il suit : un nom (« Radiolab »), un lien Apple
 * Podcasts ou un numéro. Un nom donne le premier podcast que l'annuaire trouve (pour un autre, coller son lien Apple
 * Podcasts) ; son numéro est gardé, pour ne pas chercher de nouveau.
 *
 * Même contrat que `mire.radios` (`src/main/plugins/bridges.ts`) : cette source n'accepte aucun emplacement, elle est
 * donc analysée une fois sans emplacement (`scan(null)`), et une erreur levée à cette analyse désactiverait le plugin :
 * `scan` ne lève jamais. Une panne rend la dernière liste connue de chaque podcast. L'annuaire limite le nombre de
 * requêtes par minute : au plus `MAX_SHOWS` podcasts, une requête à la fois, et chaque podcast gardé `CACHE_TTL`.
 */
import { episodeElements, episodeLimit, TAG } from './episode.mjs';
import { defaultCountry, findShow, lookupShow, parseEntry } from './itunes.mjs';

/** Durée pendant laquelle les épisodes d'un podcast gardés sont réutilisés (millisecondes). */
export const CACHE_TTL = 3 * 3600 * 1000;
/** Podcasts suivis au plus. */
export const MAX_SHOWS = 10;
const STORE_KEY = 'directory';

/** Pays de l'annuaire : réglage (deux lettres), sinon celui de la langue de Mire. */
export function readCountry(ctx) {
  const given = String(ctx.settings.get('country') ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(given) ? given : defaultCountry(ctx.locale);
}

/** Lignes du réglage `shows`, lues et sans doublon, `MAX_SHOWS` au plus. */
export function readEntries(ctx) {
  const raw = ctx.settings.get('shows');
  const seen = new Set();
  const out = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    const entry = parseEntry(line);
    const id = entry ? (entry.id ? `id:${entry.id}` : `term:${entry.term.toLowerCase()}`) : '';
    if (!entry || seen.has(id)) continue;
    seen.add(id);
    out.push({ ...entry, id: entry.id, name: id });
    if (out.length >= MAX_SHOWS) break;
  }
  return out;
}

export default function createSource(ctx, { now = Date.now } = {}) {
  async function load() {
    try {
      const v = await ctx.storage.get(STORE_KEY);
      return v && typeof v === 'object' && v.shows && typeof v.shows === 'object' ? v : { shows: {} };
    } catch {
      return { shows: {} };
    }
  }

  async function scan() {
    const entries = readEntries(ctx);
    if (!entries.length) return [];
    const country = readCountry(ctx);
    const limit = episodeLimit(ctx);
    const secureOnly = ctx.settings.get('secureOnly') !== false;
    const signature = JSON.stringify([country, limit, secureOnly]);
    const saved = await load();
    const next = { shows: {} };
    const lists = [];
    for (const entry of entries) {
      const old = saved.shows[entry.name];
      const fresh = old && old.signature === signature && now() - old.at < CACHE_TTL;
      let record = fresh ? old : null;
      if (!record) {
        try {
          const id = entry.id ?? old?.id ?? (await findShow(ctx, entry.term, country));
          if (!id) {
            ctx.log.warn(`No podcast found for "${entry.term}".`);
            continue;
          }
          const { episodes } = await lookupShow(ctx, id, country, limit);
          record = { id, at: now(), signature, elements: episodeElements(episodes, { secureOnly, limit }) };
        } catch (err) {
          // Panne : les épisodes déjà connus de ce podcast valent mieux que rien.
          ctx.log.warn(`Podcast "${entry.name}" not updated.`, err instanceof Error ? err.message : String(err));
          record = old ?? null;
        }
      }
      if (record) {
        next.shows[entry.name] = record;
        lists.push(record.elements);
      }
    }
    try {
      await ctx.storage.set(STORE_KEY, next);
    } catch (err) {
      ctx.log.warn('Could not save the podcast list.', err instanceof Error ? err.message : String(err));
    }
    const seen = new Set();
    return lists.flat().filter((e) => (seen.has(e.key) ? false : seen.add(e.key)));
  }

  return {
    id: 'svc-podcasts-annuaire',
    tags: [TAG],
    // Aucun emplacement de la bibliothèque : la source est analysée une fois, sans emplacement.
    handles: () => false,
    instance: () => 'svc-podcasts-annuaire',
    async scan() {
      try {
        return await scan();
      } catch (err) {
        ctx.log.warn('Podcast directory scan failed.', err instanceof Error ? err.message : String(err));
        return [];
      }
    },
  };
}
