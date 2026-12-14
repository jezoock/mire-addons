/**
 * Infos en ligne des jeux (contribution `metadata`, ids `rom` et `pc`) d'après TheGamesDB : fiche (titre, année,
 * résumé, genres), jaquette et image de fond. Demande une clé d'API TheGamesDB.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : un fournisseur décrit une seule nature (`rom` ou `pc`), d'où deux
 * contributions qui partagent ce fichier. Mire rassemble lui-même les jeux et n'envoie d'un jeu que son nom (et, pour une
 * console, son système libretro), jamais son chemin. Les images sont rendues par leur adresse (`cdn.thegamesdb.net`,
 * déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (clé absente ou refusée, service
 * injoignable) est rendu `{ failure: "<message>" }`.
 */
import { IMAGE_BASE, createTgdb, imageUrl, orFailure } from './tgdb.mjs';
import { PLATFORM_PC, platformOf } from './systems.mjs';
import { bestByTitle, fold, rankByTitle, searchTerm } from './text.mjs';

/** Les genres changent peu : gardés 30 jours dans le stockage du plugin. */
export const CACHE_TTL_MS = 30 * 24 * 3600 * 1000;
const FIELDS = 'overview,genres';
const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Fabrique d'une contribution ; `kind` : `rom` (jeux de console) ou `pc`. `options` : horloge et attente (tests). */
export function createProvider(ctx, kind, { now = () => Date.now(), ...options } = {}) {
  const tgdb = createTgdb(ctx, options);
  const { t } = tgdb;
  let genreNames = null; // identifiant → nom (anglais)

  // Plateforme où chercher : celle de la console, ou le PC. Sans plateforme connue, TheGamesDB cherche partout.
  const platformFor = (item) => (kind === 'pc' ? PLATFORM_PC : platformOf(typeof item?.system === 'string' ? item.system : ''));

  /** Noms des genres (liste de TheGamesDB, gardée 30 jours) ; vide si elle est indisponible : la fiche n'a alors pas de genre. */
  async function genres() {
    if (genreNames) return genreNames;
    const saved = await Promise.resolve(ctx.storage.get('genres')).catch(() => undefined);
    if (saved && typeof saved === 'object' && typeof saved.at === 'number' && now() - saved.at < CACHE_TTL_MS && saved.names && typeof saved.names === 'object') {
      return (genreNames = saved.names);
    }
    const body = await tgdb.get('/Genres').catch((err) => {
      if (err?.key) throw err;
      return null;
    });
    const names = {};
    for (const g of Object.values(body?.data?.genres ?? {})) if (g && g.id != null && text(g.name)) names[String(g.id)] = text(g.name);
    if (!Object.keys(names).length) return {}; // pas de liste : on réessaiera
    await Promise.resolve(ctx.storage.set('genres', { at: now(), names })).catch(() => {});
    return (genreNames = names);
  }

  /** Jeux de TheGamesDB pour un titre, avec leurs images (`include`). Une recherche limitée à la plateforme qui ne donne rien est refaite sans limite. */
  async function search(term, item) {
    const platform = platformFor(item);
    const run = (filter) => tgdb.get('/Games/ByGameName', { name: term, fields: FIELDS, include: 'boxart,platform', ...filter });
    let body = await run(platform != null ? { 'filter[platform]': platform } : {});
    if (platform != null && !list(body?.data?.games).length) body = await run({});
    return body;
  }
  const gamesOf = (body) => list(body?.data?.games).filter((g) => g && g.id != null && text(g.game_title));

  /** Images d'un jeu rangées par rôle : jaquette (face avant d'abord), fond (illustration, sinon capture d'écran). */
  function imagesOf(body, game, size) {
    const base = body?.include?.boxart?.base_url ?? {};
    const prefix = (name) => (typeof base[name] === 'string' ? base[name] : `${IMAGE_BASE}${name}/`);
    const all = list(body?.include?.boxart?.data?.[String(game.id)]).filter((i) => i && typeof i.filename === 'string');
    const pick = (types, sizeName) => {
      for (const type of types) {
        const hits = all.filter((i) => i.type === type).sort((a, b) => (a.side === 'front' ? 0 : 1) - (b.side === 'front' ? 0 : 1));
        for (const i of hits) {
          const url = imageUrl(`${prefix(sizeName)}${i.filename}`);
          if (url) return url;
        }
      }
      return null;
    };
    return { cover: pick(['boxart'], size), backdrop: pick(['fanart', 'screenshot'], 'original') };
  }

  const yearOf = (game) => /^(\d{4})/.exec(text(game?.release_date))?.[1] ?? '';
  const platformName = (body, game) => text(body?.include?.platform?.data?.[String(game?.platform)]?.name);

  /** Fiche de Mire d'après un jeu de TheGamesDB. */
  async function facts(body, game, fallbackTitle) {
    const { cover, backdrop } = imagesOf(body, game, 'large');
    const ids = list(game.genres);
    const names = ids.length ? await genres() : {};
    const out = {
      title: text(game.game_title) || fallbackTitle,
      image: cover,
      backdrop,
      genre: ids
        .map((id) => names[String(id)])
        .filter(Boolean)
        .slice(0, 2)
        .map(t.genre)
        .join(', '),
      year: yearOf(game),
      overview: text(game.overview),
      source: 'TheGamesDB',
    };
    // Une fiche sans image ni texte n'apprend rien : « rien trouvé », nouvel essai plus tard.
    return out.image || out.backdrop || out.overview ? out : null;
  }

  async function scrape(item, override) {
    const term = searchTerm(override?.title || item?.displayName || item?.name || '');
    if (override?.pick) {
      const id = text(override.pick.id);
      if (!/^\d+$/.test(id)) return undefined;
      const body = await tgdb.get('/Games/ByGameID', { id, fields: FIELDS, include: 'boxart,platform' });
      const [game] = gamesOf(body);
      const out = game ? await facts(body, game, override.pick.title || term) : null;
      return out ? { ...out, picked: true } : undefined;
    }
    if (!term) return null;
    const body = await search(term, item);
    const game = bestByTitle(gamesOf(body), term, (g) => g.game_title);
    return game ? facts(body, game, term) : null;
  }

  async function candidates({ item, query } = {}) {
    const term = searchTerm(query || item?.displayName || item?.name || '');
    if (!term) return [];
    const body = await search(term, item);
    return rankByTitle(gamesOf(body), term, (g) => g.game_title)
      .slice(0, 12)
      .map((g) => ({
        id: String(g.id),
        title: g.game_title,
        year: yearOf(g),
        sub: platformName(body, g),
        image: imagesOf(body, g, 'medium').cover,
      }));
  }

  // Clé de comparaison pour une récupération groupée ; Mire calcule lui-même la clé de la fiche (chemin).
  const key = (item) => `${kind === 'pc' ? 'g' : 'r'}:${typeof item?.system === 'string' ? item.system : ''}:${fold(item?.name)}`;
  return {
    id: kind,
    kinds: [kind],
    group: 'games',
    concurrency: 2,
    requires: () => (tgdb.hasKey() ? null : { skipped: t('skipped'), error: t('noKey') }),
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
