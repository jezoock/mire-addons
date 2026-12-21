/**
 * Infos en ligne des jeux rétro (contribution `metadata`, id `screenscraper`, nature `rom`) d'après ScreenScraper :
 * fiche (titre, année, résumé, genres), jaquette et image de fond. Demande les identifiants de développeur de
 * ScreenScraper (et, de préférence, le compte de l'utilisateur) dans les réglages.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : Mire rassemble lui-même les jeux et n'envoie d'un jeu que son nom et
 * son système libretro, jamais son chemin ni ses empreintes : la recherche se fait donc par le nom (`jeuRecherche`),
 * puis la fiche complète se lit par son identifiant (`jeuInfos`). Les images sont rendues par leur adresse (hôtes
 * déclarés dans `permissions.hosts`) et Mire les copie lui-même ; un échec attendu (identifiants absents ou refusés,
 * service injoignable) est rendu `{ failure: "<message>" }`.
 */
import { IMAGE_FORMATS, createScreenScraper, imageUrl, orFailure } from './screenscraper.mjs';
import { systemOf } from './systems.mjs';
import { fold, searchTerm, titleScore } from './text.mjs';
import { langOf } from './texts.mjs';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Régions préférées (codes de ScreenScraper) pour un titre, une date ou une image, d'après la langue de l'interface.
const REGIONS = {
  fr: ['fr', 'eu', 'wor', 'us', 'uk', 'ss', 'jp'],
  en: ['us', 'wor', 'uk', 'eu', 'ss', 'fr', 'jp'],
};
// Images : jaquette de face ; fond (illustration, sinon capture d'écran).
const COVER_TYPES = ['box-2D', 'mixrbv2', 'mixrbv1', 'box-3D'];
const BACKDROP_TYPES = ['fanart', 'ss', 'sstitle'];

/** Fabrique de la contribution. `options` : attente avant un nouvel essai (tests). */
export function createProvider(ctx, options = {}) {
  const ss = createScreenScraper(ctx, options);
  const { t } = ss;
  const lang = langOf(ctx.locale);
  const regions = REGIONS[lang];

  const rank = (region) => {
    const i = regions.indexOf(text(region).toLowerCase());
    return i < 0 ? regions.length : i;
  };
  /** Premier texte d'une liste `{ region, text }`, de la région la plus proche de la langue de l'interface. */
  const byRegion = (items) =>
    list(items)
      .filter((x) => isObject(x) && text(x.text))
      .map((x, i) => ({ x, i }))
      .sort((a, b) => rank(a.x.region) - rank(b.x.region) || a.i - b.i)[0]?.x.text.trim() ?? '';
  /** Texte d'une liste `{ langue, text }` : langue de l'interface, sinon anglais, sinon le premier. */
  const byLang = (items) => {
    const all = list(items).filter((x) => isObject(x) && text(x.text));
    const pick = (code) => all.find((x) => text(x.langue).toLowerCase() === code);
    return text((pick(lang) ?? pick('en') ?? all[0])?.text);
  };

  const gameId = (g) => (isObject(g) && /^\d+$/.test(text(String(g.id ?? ''))) ? String(g.id).trim() : '');
  const names = (g) => list(g.noms).map((n) => text(n?.text)).filter(Boolean);
  const usable = (g) => gameId(g) !== '' && names(g).length > 0;
  const gamesOf = (body) => list(body?.response?.jeux).filter(usable);
  const titleOf = (g) => byRegion(g.noms) || names(g)[0] || '';
  const yearOf = (g) => /^(\d{4})/.exec(byRegion(g.dates))?.[1] ?? '';

  /** Genres (deux au plus) dans la langue de l'interface : le service les nomme dans plusieurs langues. */
  function genreOf(g) {
    const out = [];
    for (const genre of list(g.genres)) {
      if (!isObject(genre)) continue;
      const name = byLang(genre.noms) || text(genre[`nomgenre_${lang}`]) || text(genre.nomgenre_en);
      if (name && !out.includes(name)) out.push(name);
    }
    return out.slice(0, 2).join(', ');
  }

  /** Image d'un des types demandés (dans l'ordre), de la région la plus proche ; adresse d'un hôte déclaré seulement. */
  function mediaOf(g, types, dev) {
    const medias = list(g.medias).filter((m) => isObject(m) && typeof m.type === 'string' && (m.format == null || IMAGE_FORMATS.test(text(m.format))));
    for (const type of types) {
      const hits = medias
        .map((m, i) => ({ m, i }))
        .filter(({ m }) => m.type === type)
        .sort((a, b) => rank(a.m.region) - rank(b.m.region) || a.i - b.i);
      for (const { m } of hits) {
        const url = imageUrl(m.url, dev);
        if (url) return url;
      }
    }
    return null;
  }

  /** Fiche de Mire d'après un jeu de ScreenScraper. */
  function facts(g, fallbackTitle) {
    const dev = ss.dev();
    const out = {
      title: titleOf(g) || fallbackTitle,
      image: mediaOf(g, COVER_TYPES, dev),
      backdrop: mediaOf(g, BACKDROP_TYPES, dev),
      genre: genreOf(g),
      year: yearOf(g),
      overview: byLang(g.synopsis),
      source: 'ScreenScraper',
    };
    // Une fiche sans image ni texte n'apprend rien : « rien trouvé », nouvel essai plus tard.
    return out.image || out.backdrop || out.overview ? out : null;
  }

  /** Jeux de ScreenScraper pour un titre ; une recherche limitée au système qui ne donne rien est refaite sans limite. */
  async function search(term, item) {
    const systemeid = systemOf(typeof item?.system === 'string' ? item.system : '');
    const run = (extra) => ss.get('jeuRecherche.php', { recherche: term, ...extra });
    let body = await run(systemeid != null ? { systemeid } : {});
    if (systemeid != null && !gamesOf(body).length) body = await run({});
    return body;
  }

  /** Meilleur titre (toutes les régions comptent) ; en dessous de la ressemblance minimale, aucun : mieux vaut rien qu'un autre jeu. */
  const scoreOf = (g, term) => Math.max(0, ...names(g).map((n) => titleScore(n, term)));
  const ranked = (games, term) =>
    games
      .map((g, i) => ({ g, score: scoreOf(g, term), i }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .map((r) => r.g);

  /** Fiche complète d'un jeu par son identifiant ; `fallback` (l'entrée de la recherche) si le service ne la rend pas. */
  async function details(id, fallback) {
    const body = await ss.get('jeuInfos.php', { gameid: id });
    const jeu = body?.response?.jeu;
    return usable(jeu) ? jeu : (fallback ?? null);
  }

  async function scrape(item, override) {
    const term = searchTerm(override?.title || item?.displayName || item?.name || '');
    if (override?.pick) {
      const id = text(override.pick.id);
      if (!/^\d+$/.test(id)) return undefined;
      const g = await details(id, null);
      const out = g ? facts(g, override.pick.title || term) : null;
      return out ? { ...out, picked: true } : undefined;
    }
    if (!term) return null;
    const [best] = ranked(gamesOf(await search(term, item)), term);
    if (!best || scoreOf(best, term) < 0.8) return null;
    const g = await details(gameId(best), best);
    return g ? facts(g, term) : null;
  }

  async function candidates({ item, query } = {}) {
    const term = searchTerm(query || item?.displayName || item?.name || '');
    if (!term) return [];
    return ranked(gamesOf(await search(term, item)), term)
      .slice(0, 12)
      .map((g) => ({
        id: gameId(g),
        title: titleOf(g),
        year: yearOf(g),
        sub: text(g.systeme?.text),
        // Vignette montrée telle quelle par l'interface : jamais d'adresse qui porte des identifiants.
        image: mediaOf(g, COVER_TYPES, null),
      }));
  }

  // Clé de comparaison pour une récupération groupée ; Mire calcule lui-même la clé de la fiche (chemin).
  const key = (item) => `r:${typeof item?.system === 'string' ? item.system : ''}:${fold(item?.name)}`;
  return {
    id: 'screenscraper',
    kinds: ['rom'],
    group: 'games',
    // Un compte gratuit n'a qu'un fil de requêtes à la fois.
    concurrency: 1,
    requires: () => (ss.hasDev() ? null : { skipped: t('skipped'), error: t('noDev') }),
    key,
    // Mire rassemble lui-même les jeux (P5-16) ; gardé pour un hôte qui demanderait au plugin.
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
