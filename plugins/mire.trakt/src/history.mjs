/**
 * Ce que l'utilisateur a fini de regarder dans Mire, ajouté à son historique Trakt (`POST /sync/history`) ; événement
 * `playback.ended` du SDK (P7-07 de Mire).
 *
 * Il faut deux accords : celui donné dans Mire (permission `playback` : Mire n'annonce rien au plugin sans lui), et la
 * synchronisation activée avec un compte relié. Ne partent que les films et les épisodes vus aux quatre cinquièmes au
 * moins (`WATCHED_SHARE`) ; jamais la clé de l'élément (elle contient souvent le chemin du fichier). Un film est
 * désigné par ses identifiants connus, sinon cherché par son titre ; un épisode par sa série, sa saison et son
 * numéro. Le journal ne dit jamais ce qui a été vu.
 */
import { TraktFailure } from './trakt.mjs';

export const PLAYBACK_ENDED = 'playback.ended';
/** Part d'un film ou d'un épisode à voir pour qu'il compte comme vu. */
export const WATCHED_SHARE = 0.8;
/** Le même élément annoncé de nouveau dans ce délai n'est pas renvoyé (lecture reprise puis arrêtée). */
const REPEAT = 6 * 3600 * 1000;
const MEMORY = 200;
const TIMEOUT = 12000;

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

/** Identifiants Trakt d'un film d'après ceux de l'événement (`imdb` : « tt… » ; `tmdb`, `tvdb` : nombres). */
export function movieIds(ids) {
  const out = {};
  if (typeof ids?.imdb === 'string' && /^tt\d{1,12}$/.test(ids.imdb)) out.imdb = ids.imdb;
  for (const k of ['tmdb', 'tvdb']) if (/^\d{1,12}$/.test(String(ids?.[k] ?? ''))) out[k] = Number(ids[k]);
  return out;
}

/** L'élément a-t-il été vu ? Film ou épisode, durée connue, position au-delà de `WATCHED_SHARE`. */
export function wasWatched(ev) {
  if (ev?.kind !== 'movie' && ev?.kind !== 'episode') return false;
  const { position, duration } = ev;
  return typeof duration === 'number' && duration > 0 && typeof position === 'number' && position >= duration * WATCHED_SHARE;
}

/**
 * Écoute les fins de lecture. `find(type, title)` : numéro Trakt du film (`movie`) ou de la série (`show`) qui
 * correspond au titre, ou `null`.
 */
export function createHistory(ctx, api, account, { find, now = Date.now } = {}) {
  const sent = new Map();

  const already = (key) => sent.has(key) && now() - sent.get(key) < REPEAT;
  function remember(key) {
    if (sent.size >= MEMORY) sent.clear();
    sent.set(key, now());
  }

  /** Corps de `POST /sync/history`, ou `null` si rien ne désigne l'élément sur Trakt. */
  async function bodyOf(ev, watchedAt) {
    if (ev.kind === 'movie') {
      const ids = movieIds(ev.ids);
      if (!Object.keys(ids).length) {
        const trakt = typeof ev.title === 'string' && ev.title ? await find('movie', ev.title) : null;
        if (!trakt) return null;
        ids.trakt = trakt;
      }
      return { movies: [{ ids, watched_at: watchedAt }] };
    }
    const season = count(ev.season);
    const episode = count(ev.episode);
    if (typeof ev.series !== 'string' || !ev.series || season === null || episode === null) return null;
    const trakt = await find('show', ev.series);
    if (!trakt) return null;
    return { shows: [{ ids: { trakt }, seasons: [{ number: season, episodes: [{ number: episode, watched_at: watchedAt }] }] }] };
  }

  async function ended(ev) {
    if (!api.ready() || !wasWatched(ev)) return 'ignored';
    const bearer = await account.accessToken();
    if (!bearer) return 'ignored';
    const key = typeof ev.key === 'string' ? ev.key : '';
    if (already(key)) return 'repeated';
    const body = await bodyOf(ev, new Date(now()).toISOString());
    if (!body) return 'unknown';
    const { status } = await api.request('POST', '/sync/history', { body, bearer, timeout: TIMEOUT });
    if (status < 200 || status > 299) return 'refused';
    remember(key);
    return 'sent';
  }

  /** Une fin de lecture : rendue pour les tests (`sent`, `ignored`, `repeated`, `unknown`, `refused`, `failed`). */
  async function onEnded(ev) {
    try {
      const result = await ended(ev);
      if (result === 'refused' || result === 'unknown') ctx.log.info(`Trakt : lecture non ajoutée à l’historique (${result}).`);
      return result;
    } catch (err) {
      // Jamais le détail : une erreur du client HTTP pourrait citer une adresse ou un en-tête.
      ctx.log.warn(`Trakt : historique, ${err instanceof TraktFailure ? 'Trakt injoignable' : err instanceof Error ? err.name : 'erreur'}`);
      return 'failed';
    }
  }

  // `onEnded` ne lève jamais : sa promesse est rendue telle quelle (tests).
  ctx.events.on(PLAYBACK_ENDED, onEnded);
  return { onEnded };
}
