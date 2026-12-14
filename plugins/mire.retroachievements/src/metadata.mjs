/**
 * Infos en ligne des jeux de console (contribution `metadata`, id `retroachievements`) d'après RetroAchievements :
 * titre, année, genre, jaquette et image de fond du jeu, et dans le résumé ses succès et la progression de
 * l'utilisateur (combien il en a débloqué, les prochains à tenter). Demande le nom d'utilisateur et la clé d'API web
 * de l'utilisateur, saisis dans les réglages du plugin.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : Mire rassemble lui-même les jeux et n'envoie d'un jeu que son nom,
 * sa console (`emu`) et le système libretro de celle-ci (`system`), jamais son chemin ni son empreinte : le jeu est donc
 * reconnu par son titre dans la liste des jeux de sa console. Les images sont rendues par leur adresse
 * (`media.retroachievements.org`, déclaré dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu
 * (compte absent ou refusé, service injoignable) est rendu `{ failure: "<message>" }`. Une fiche porte les champs
 * connus de Mire (titre, année, genre, résumé, images) : les succès et la progression sont donc écrits dans le résumé.
 */
import { createRa, imageUrl, orFailure, RaFailure } from './ra.mjs';
import { consoleOf } from './systems.mjs';
import { articleFirst, fold, searchTerm, stripTags, titleKey, titleScore } from './text.mjs';

/** La liste des jeux d'une console change quand des succès sont ajoutés : gardée 7 jours dans le stockage du plugin. */
export const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
/** Succès à débloquer cités dans le résumé. */
const TODO_SHOWN = 3;
const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);

/** Clé de comparaison d'un titre de RetroAchievements (« Legend of Zelda, The » → « the legend of zelda »). */
const gameKey = (title) => titleKey(articleFirst(title));

/**
 * Jeu de la liste qui correspond au titre cherché : le même titre (à défaut, le même titre d'un sous-ensemble,
 * « Sonic the Hedgehog [Subset - Bonus] »). Jamais un autre jeu de la série ni une suite : un faux succès est pire que
 * pas de fiche, et l'utilisateur peut choisir lui-même.
 */
export function bestGame(games, term) {
  const q = titleKey(term);
  if (!q) return undefined;
  const same = (g) => gameKey(stripTags(g.title)) === q;
  return games.find((g) => gameKey(g.title) === q) ?? games.find(same);
}

/** Part des mots de la recherche que contient le titre (0 à 1) : « zelda link to the past » trouve « The Legend of Zelda: A Link to the Past ». */
function wordShare(title, term) {
  const q = titleKey(term).split(' ').filter(Boolean);
  const words = new Set(gameKey(title).split(' '));
  return q.length ? q.filter((w) => words.has(w)).length / q.length : 0;
}

/** Année d'après la date de sortie de RetroAchievements (« 1992-04-13 », « April 1992 », « 1992 »). */
export const yearOf = (released) => /\b(19|20)\d{2}\b/.exec(text(released))?.[0] ?? '';

/** Fabrique de la contribution ; `now` (horloge) et `sleep` (attente) ne servent qu'aux tests. */
export default function createMetadata(ctx, { now = () => Date.now(), ...options } = {}) {
  const ra = createRa(ctx, options);
  const { t } = ra;
  const lists = new Map(); // console → jeux, pour la durée de la session

  /** Jeux d'une console qui ont des succès (`{ id, title, count }`), gardés 7 jours ; `[]` si la liste est vide. */
  async function games(consoleId) {
    if (lists.has(consoleId)) return lists.get(consoleId);
    const storeKey = `games:${consoleId}`;
    const saved = await Promise.resolve(ctx.storage.get(storeKey)).catch(() => undefined);
    if (saved && typeof saved === 'object' && typeof saved.at === 'number' && now() - saved.at < CACHE_TTL_MS && Array.isArray(saved.games)) {
      lists.set(consoleId, saved.games);
      return saved.games;
    }
    const body = await ra.get('API_GetGameList', { i: consoleId, f: 1 });
    const out = list(body)
      .filter((g) => g && /^\d+$/.test(String(g.ID)) && text(g.Title))
      .map((g) => ({ id: String(g.ID), title: text(g.Title), count: count(g.NumAchievements), icon: typeof g.ImageIcon === 'string' ? g.ImageIcon : '' }));
    if (!out.length) return []; // pas de liste : on réessaiera
    lists.set(consoleId, out);
    await Promise.resolve(ctx.storage.set(storeKey, { at: now(), games: out })).catch(() => {}); // trop grosse : reste en mémoire
    return out;
  }

  /** Fiche d'un jeu avec la progression de l'utilisateur ; sans elle (utilisateur inconnu), la fiche seule. */
  async function detail(gameId) {
    const withProgress = await ra.get('API_GetGameInfoAndUserProgress', { g: gameId, u: ra.username() });
    return withProgress ?? (await ra.get('API_GetGameExtended', { i: gameId }));
  }

  const achievementsOf = (game) => Object.values(game?.Achievements && typeof game.Achievements === 'object' ? game.Achievements : {}).filter((a) => a && typeof a === 'object');
  const isEarned = (a) => !!(text(a.DateEarned) || text(a.DateEarnedHardcore));

  /** Résumé : les succès du jeu, la progression de l'utilisateur et les prochains succès à tenter. */
  function overview(game) {
    const all = achievementsOf(game);
    const total = all.length || count(game.NumAchievements);
    if (!total) return '';
    const points = all.reduce((sum, a) => sum + count(a.Points), 0);
    const lines = [t('summary', { count: total, points })];
    if (game.NumAwardedToUser === undefined || game.NumAwardedToUser === null) return lines.join('\n'); // sans progression
    const earned = Math.min(count(game.NumAwardedToUser), total);
    const earnedPoints = all.filter(isEarned).reduce((sum, a) => sum + count(a.Points), 0);
    lines.push(t('progress', { earned, count: total, percent: Math.round((earned / total) * 100), earnedPoints, points }));
    const hardcore = count(game.NumAwardedToUserHardcore);
    if (hardcore) lines.push(t('hardcore', { hardcore }));
    if (!earned) lines.push(t('none'));
    else if (earned >= total) lines.push(t('complete'));
    const todo = all
      .filter((a) => !isEarned(a) && text(a.Title))
      .sort((a, b) => count(a.DisplayOrder) - count(b.DisplayOrder) || count(a.ID) - count(b.ID))
      .slice(0, TODO_SHOWN)
      .map((a) => `${text(a.Title).slice(0, 80)} (${count(a.Points)})`);
    if (todo.length && earned < total) lines.push(t('todo', { list: todo.join(', ') }));
    return lines.join('\n');
  }

  /** Fiche de Mire d'après un jeu de RetroAchievements. */
  function facts(game, fallbackTitle) {
    const out = {
      title: text(game.Title) || fallbackTitle,
      image: imageUrl(game.ImageBoxArt) ?? imageUrl(game.ImageTitle) ?? imageUrl(game.ImageIcon),
      backdrop: imageUrl(game.ImageIngame) ?? imageUrl(game.ImageTitle),
      genre: text(game.Genre), // libellés de RetroAchievements, tels quels (anglais)
      year: yearOf(game.Released),
      overview: overview(game),
      source: 'RetroAchievements',
    };
    // Une fiche sans image ni texte n'apprend rien : « rien trouvé », nouvel essai plus tard.
    return out.image || out.backdrop || out.overview ? out : null;
  }

  const systemOf = (item) => (typeof item?.system === 'string' ? item.system : '');

  async function scrape(item, override) {
    if (override?.pick) {
      const id = text(override.pick.id);
      if (!/^\d+$/.test(id)) return undefined;
      const game = await detail(id);
      const out = game && text(game.Title) ? facts(game, override.pick.title || '') : null;
      return out ? { ...out, picked: true } : undefined;
    }
    const system = systemOf(item);
    if (!system) throw new RaFailure(t('unknownSystemConfig'));
    const consoleId = consoleOf(system);
    if (consoleId == null) return null; // console sans succès chez RetroAchievements
    const term = searchTerm(override?.title || item?.displayName || item?.name || '');
    if (!term) return null;
    const found = bestGame(await games(consoleId), term);
    if (!found) return null;
    const game = await detail(found.id);
    return game && text(game.Title) ? facts(game, term) : null;
  }

  async function candidates({ item, query } = {}) {
    const system = systemOf(item);
    if (!system) throw new RaFailure(t('unknownSystem'));
    const consoleId = consoleOf(system);
    const term = searchTerm(query || item?.displayName || item?.name || '');
    if (consoleId == null || !term) return [];
    return (await games(consoleId))
      .map((g, i) => ({ g, i, share: wordShare(g.title, term), score: titleScore(articleFirst(g.title), term) + wordShare(g.title, term) }))
      .filter((x) => x.share >= 0.6)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, 12)
      .map(({ g }) => ({
        id: g.id,
        title: g.title,
        year: '',
        sub: t('candidate', { console: system.replace(/^[^-]+ - /, ''), count: g.count }),
        image: imageUrl(g.icon),
      }));
  }

  // Clé de comparaison pour une récupération groupée ; Mire calcule lui-même la clé de la fiche (chemin).
  const key = (item) => `ra:${systemOf(item)}:${fold(item?.name)}`;
  return {
    id: 'retroachievements',
    kinds: ['rom'],
    group: 'games',
    concurrency: 2,
    requires: () => (ra.hasAccount() ? null : { skipped: t('skipped'), error: t('noKey') }),
    key,
    // Mire rassemble lui-même les jeux de console (P5-16) ; gardé pour un hôte qui demanderait au plugin.
    collect(opts) {
      const seen = new Set();
      return list(opts?.roms).filter((g) => {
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
