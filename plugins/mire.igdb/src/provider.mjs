/**
 * Infos en ligne des jeux (contribution `metadata`, ids `rom` et `pc`) d'après IGDB : recherche et fiches (titre,
 * année, résumé, genres), jaquette et image de fond. Demande un identifiant et un secret d'application Twitch.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : un fournisseur décrit une seule nature (`rom` ou `pc`), d'où deux
 * contributions qui partagent ce fichier. Mire rassemble lui-même les jeux et n'envoie d'un jeu que son nom (et, pour une
 * console, son système libretro), jamais son chemin. Les images sont rendues par leur adresse (`images.igdb.com`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (identifiants absents ou refusés,
 * IGDB injoignable) est rendu `{ failure: "<message>" }`.
 */
import { IMAGE_HOSTS, createIgdb, imageUrl, orFailure, quote } from './igdb.mjs';
import { PLATFORM_PC, platformOf } from './systems.mjs';
import { bestByTitle, fold, rankByTitle, searchTerm } from './text.mjs';

const FIELDS = 'name,first_release_date,summary,genres.name,platforms.abbreviation,cover.image_id,artworks.image_id,screenshots.image_id';
const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Adresse d'une image d'IGDB si son hôte est déclaré (un test vérifie `IMAGE_HOSTS` contre le manifeste). */
const declared = (url) => (url && IMAGE_HOSTS.includes(new URL(url).hostname) ? url : null);

/** Année de sortie d'une fiche IGDB (`first_release_date` : secondes depuis 1970). */
function yearOf(game) {
  const seconds = Number(game?.first_release_date);
  return Number.isFinite(seconds) && seconds > 0 ? String(new Date(seconds * 1000).getUTCFullYear()) : '';
}

/** Fabrique d'une contribution ; `kind` : `rom` (jeux de console) ou `pc`. `options` : horloge et attente (tests). */
export function createProvider(ctx, kind, options = {}) {
  const igdb = createIgdb(ctx, options);
  const { t } = igdb;

  // Plateforme où chercher : celle de la console, ou le PC. Sans plateforme connue, IGDB cherche partout.
  const platformFor = (item) => (kind === 'pc' ? PLATFORM_PC : platformOf(typeof item?.system === 'string' ? item.system : ''));

  /** Jeux d'IGDB pour un titre. Une recherche limitée à la plateforme qui ne donne rien est refaite sans limite. */
  async function search(term, item, limit = 10) {
    const platform = platformFor(item);
    const body = (where) => `search ${quote(term)}; fields ${FIELDS}; ${where}limit ${limit};`;
    if (platform != null) {
      const found = await igdb.query('games', body(`where platforms = (${platform}); `));
      if (found.length) return found;
    }
    return igdb.query('games', body(''));
  }

  const termOf = (item, override) => searchTerm(override?.title || item?.displayName || item?.name || '');

  /** Fiche de Mire d'après un jeu d'IGDB. */
  function facts(game, fallbackTitle) {
    const cover = declared(imageUrl(game?.cover?.image_id, 'cover_big_2x'));
    const art = list(game?.artworks)[0]?.image_id ?? list(game?.screenshots)[0]?.image_id;
    const backdrop = declared(imageUrl(art, '1080p'));
    const out = {
      title: text(game?.name) || fallbackTitle,
      image: cover,
      backdrop,
      genre: list(game?.genres)
        .map((g) => text(g?.name))
        .filter(Boolean)
        .slice(0, 2)
        .map(t.genre)
        .join(', '),
      year: yearOf(game),
      overview: text(game?.summary),
      source: 'IGDB',
    };
    // Une fiche sans image ni texte n'apprend rien : « rien trouvé », nouvel essai plus tard.
    return out.image || out.backdrop || out.overview ? out : null;
  }

  async function scrape(item, override) {
    const term = termOf(item, override);
    if (override?.pick) {
      const id = text(override.pick.id);
      if (!/^\d+$/.test(id)) return undefined;
      const [game] = await igdb.query('games', `fields ${FIELDS}; where id = ${id}; limit 1;`);
      return game ? { ...facts(game, override.pick.title || term), picked: true } : undefined;
    }
    if (!term) return null;
    const game = bestByTitle(await search(term, item), term, (g) => g?.name);
    return game ? facts(game, term) : null;
  }

  async function candidates({ item, query } = {}) {
    const term = searchTerm(query || item?.displayName || item?.name || '');
    if (!term) return [];
    const games = rankByTitle(await search(term, item, 12), term, (g) => g?.name);
    return games
      .filter((g) => Number.isInteger(g?.id) && text(g?.name))
      .slice(0, 12)
      .map((g) => ({
        id: String(g.id),
        title: g.name,
        year: yearOf(g),
        sub: list(g.platforms)
          .map((p) => text(p?.abbreviation))
          .filter(Boolean)
          .slice(0, 3)
          .join(', '),
        image: declared(imageUrl(g?.cover?.image_id, 'cover_big')),
      }));
  }

  // Clé de comparaison pour une récupération groupée ; Mire calcule lui-même la clé de la fiche (chemin).
  const key = (item) => `${kind === 'pc' ? 'g' : 'r'}:${typeof item?.system === 'string' ? item.system : ''}:${fold(item?.name)}`;
  return {
    id: kind,
    kinds: [kind],
    group: 'games',
    // IGDB accepte quatre requêtes par seconde : peu de récupérations simultanées.
    concurrency: 2,
    requires: () => (igdb.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key,
    // Mire rassemble lui-même les jeux (P5-16) ; gardé pour un hôte qui demanderait au plugin.
    collect(opts) {
      const seen = new Set();
      return list(kind === 'pc' ? opts?.pcGames : opts?.roms).filter((g) => {
        const k = key(g);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    },
    scrape: (item, override) => orFailure(() => scrape(item, override ?? undefined)),
    byId: (pick, item) => orFailure(() => scrape(item, { pick })),
    candidates: (query) => orFailure(() => candidates(query)),
  };
}
