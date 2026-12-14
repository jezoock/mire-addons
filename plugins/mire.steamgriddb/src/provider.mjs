/**
 * Images des jeux (contribution `metadata`, ids `rom` et `pc`) d'après SteamGridDB : la jaquette (grille verticale la
 * mieux notée) et l'image de fond (« hero »). SteamGridDB ne décrit pas les jeux : la fiche n'a ni résumé ni genre.
 * Demande une clé d'API SteamGridDB.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : un fournisseur décrit une seule nature (`rom` ou `pc`), d'où deux
 * contributions qui partagent ce fichier. Mire rassemble lui-même les jeux et n'envoie d'un jeu que son nom (et, pour
 * un jeu Steam, son identifiant `appid`), jamais son chemin. Les images sont rendues par leur adresse (`cdn2.steamgriddb.com`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (clé absente ou refusée, service
 * injoignable) est rendu `{ failure: "<message>" }`.
 */
import { SgdbFailure, createSgdb, imageUrl, orFailure } from './sgdb.mjs';
import { bestByTitle, fold, rankByTitle, searchTerm } from './text.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

// Grilles verticales de la bibliothèque Steam (600×900 et ses variantes), images fixes, sans contenu pour adultes.
const PORTRAIT = { dimensions: '600x900,342x482,660x930', types: 'static', nsfw: 'false' };
const ANY_STATIC = { types: 'static', nsfw: 'false' };

/** Année de sortie (`release_date` : secondes depuis 1970), ou `''`. */
function yearOf(game) {
  const seconds = Number(game?.release_date);
  return Number.isFinite(seconds) && seconds > 0 ? String(new Date(seconds * 1000).getUTCFullYear()) : '';
}

/** Première image de la liste dont l'adresse est utilisable ; `keep` écarte les autres (format, taille). */
function firstImage(images, keep = () => true) {
  for (const image of list(images)) {
    const url = imageUrl(image?.url);
    if (url && keep(image)) return url;
  }
  return null;
}
const isPortrait = (image) => Number(image?.height) > Number(image?.width);

/** Fabrique d'une contribution ; `kind` : `rom` (jeux de console) ou `pc`. `options` : attente avant un nouvel essai (tests). */
export function createProvider(ctx, kind, options = {}) {
  const sgdb = createSgdb(ctx, options);
  const { t } = sgdb;

  /** Jaquette : une grille verticale ; à défaut, la mieux notée de forme verticale parmi toutes. */
  async function cover(id) {
    const grids = await sgdb.get(`/grids/game/${id}`, PORTRAIT);
    const found = firstImage(grids);
    return found ?? firstImage(await sgdb.get(`/grids/game/${id}`, ANY_STATIC), isPortrait);
  }
  const hero = async (id) => firstImage(await sgdb.get(`/heroes/game/${id}`, ANY_STATIC));

  /** Jeu de SteamGridDB : par son identifiant Steam pour un jeu PC qui en a un, sinon par son titre. */
  async function find(item, term) {
    const appid = text(item?.appid);
    if (kind === 'pc' && /^\d+$/.test(appid)) {
      const game = await sgdb.get(`/games/steam/${appid}`);
      if (game?.id != null) return game;
    }
    if (!term) return null;
    const found = list(await sgdb.get(`/search/autocomplete/${encodeURIComponent(term)}`));
    return bestByTitle(found, term, (g) => g?.name) ?? null;
  }

  async function facts(game, fallbackTitle, extra = {}) {
    const [image, backdrop] = await Promise.all([cover(game.id), hero(game.id)]);
    if (!image && !backdrop) return null; // rien à montrer : « rien trouvé », nouvel essai plus tard
    return { title: text(game.name) || fallbackTitle, image, backdrop, year: yearOf(game), source: 'SteamGridDB', ...extra };
  }

  async function scrape(item, override) {
    const term = searchTerm(override?.title || item?.displayName || item?.name || '');
    if (override?.pick) {
      const id = text(override.pick.id);
      if (!/^\d+$/.test(id)) return undefined;
      return facts({ id, name: override.pick.title, release_date: undefined }, term, { picked: true });
    }
    const game = await find(override ? { ...item, appid: undefined } : item, term);
    return game ? facts(game, term) : null;
  }

  async function candidates({ item, query } = {}) {
    const term = searchTerm(query || item?.displayName || item?.name || '');
    if (!term) return [];
    const found = rankByTitle(list(await sgdb.get(`/search/autocomplete/${encodeURIComponent(term)}`)), term, (g) => g?.name)
      .filter((g) => Number.isInteger(g?.id) && text(g?.name))
      .slice(0, 8);
    // Une jaquette par candidat ; sans elle (ou en échec), le candidat est proposé sans image.
    return Promise.all(
      found.map(async (g) => ({
        id: String(g.id),
        title: g.name,
        year: yearOf(g),
        sub: g.verified ? 'SteamGridDB ✓' : 'SteamGridDB',
        image: await cover(g.id).catch((err) => {
          if (err instanceof SgdbFailure && err.key) throw err;
          return null;
        }),
      })),
    );
  }

  // Clé de comparaison pour une récupération groupée ; Mire calcule lui-même la clé de la fiche (chemin).
  const key = (item) => `${kind === 'pc' ? 'g' : 'r'}:${typeof item?.system === 'string' ? item.system : ''}:${fold(item?.name)}`;
  return {
    id: kind,
    kinds: [kind],
    group: 'games',
    concurrency: 2,
    requires: () => (sgdb.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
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
