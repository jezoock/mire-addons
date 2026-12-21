/**
 * Flux de podcasts à une adresse (contribution `sources`, id `svc-podcasts`) : l'utilisateur ajoute l'adresse du flux
 * RSS à sa bibliothèque (« Ajouter une adresse »), comme pour `mire.source.http`.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`, P5-11a et P5-12) : le cœur propose chaque emplacement à `handles` ; une
 * adresse acceptée est accordée au plugin (`ctx.http`, origine exacte et sous son chemin) tant qu'elle reste dans la
 * bibliothèque. Le plugin ne déclare donc aucun hôte pour les flux, qui sont hébergés n'importe où. En revanche :
 * - `handles` est synchrone et ne peut pas lire le flux avant d'être accordé : il reconnaît une adresse de flux à sa
 *   forme (voir `looksLikeFeed`), faute d'un genre « flux de podcast » dans le formulaire du cœur (comme « Stockage
 *   WebDAV », P6-12a) ;
 * - une redirection vers une autre origine est refusée par le cœur (adresse non accordée) : le message demande à
 *   l'utilisateur d'ajouter la nouvelle adresse ;
 * - une source qui reçoit un emplacement ne reçoit plus `scan(null)` : l'annuaire est une autre contribution
 *   (`directory.mjs`).
 * Les épisodes s'ouvrent par l'adresse de leur fichier (`open: { kind: 'file', path }`), sur n'importe quel hôte https.
 */
import { episodeElements, episodeLimit, TAG } from './episode.mjs';
import { parseFeed } from './feed.mjs';
import { translator } from './texts.mjs';

/** Délai de lecture d'un flux (millisecondes). */
export const TIMEOUT = 30000;
/** Taille maximale d'un flux : 16 Mio (certains flux de plusieurs centaines d'épisodes dépassent les 8 Mio par défaut). */
export const MAX_BYTES = 16 * 1024 * 1024;

const FEED_EXTENSION = /\.(rss|xml|atom|rdf)$/i;
const FEED_SEGMENT = new Set(['feed', 'feeds', 'rss', 'atom']);
const FEED_HOST = /^(feeds?|rss)[.-]/i;

/**
 * Vrai si l'adresse a la forme de celle d'un flux : fin en `.rss`, `.xml`, `.atom` ou `.rdf` ; un dossier `feed`,
 * `feeds`, `rss` ou `atom` ; un hôte `feeds.…`, `feed.…` ou `rss.…` (Megaphone, Art19…) ; ou `?feed=…`, `?format=rss`.
 * Une heuristique : un flux d'une autre forme (`https://exemple.fr/emission`) n'est pas reconnu, et un dossier d'un
 * serveur de fichiers n'est jamais pris (ni `podcasts/` ni `music/`).
 */
export function looksLikeFeed(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (FEED_EXTENSION.test(u.pathname) || FEED_HOST.test(u.hostname)) return true;
  if (u.pathname.toLowerCase().split('/').some((s) => FEED_SEGMENT.has(s))) return true;
  return u.searchParams.has('feed') || /^(rss|atom)$/i.test(u.searchParams.get('format') ?? u.searchParams.get('type') ?? '');
}

const isFeedLocation = (location) =>
  !!location &&
  location.protocol !== 'webdav' &&
  typeof location.url === 'string' &&
  looksLikeFeed(location.url) &&
  Array.isArray(location.kinds) &&
  (location.kinds.includes('audio') || location.kinds.includes('video'));

export default function createSource(ctx) {
  const t = translator(ctx.locale);
  return {
    id: 'svc-podcasts',
    tags: [TAG],
    handles: (location) => isFeedLocation(location),
    instance: (location) => location.url,
    async scan(location) {
      // Aucune adresse : rien à lire (la source ne prend jamais `scan(null)` quand elle a des emplacements).
      if (!isFeedLocation(location)) return [];
      let res;
      try {
        res = await ctx.http.request(location.url, { timeout: TIMEOUT, maxBytes: MAX_BYTES, headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' } });
      } catch (err) {
        throw new Error(err?.code === 'refused' ? t('elsewhere') : /too (big|large)|maxBytes/i.test(String(err?.message)) ? t('tooBig') : t('unreachable'));
      }
      if (res.status < 200 || res.status > 299) throw new Error(t('status', { status: res.status }));
      let feed;
      try {
        feed = parseFeed(res.text, location.url);
      } catch (err) {
        throw new Error(err?.code === 'not-feed' ? t('notFeed') : t('unreachable'));
      }
      return episodeElements(feed.episodes, { secureOnly: ctx.settings.get('secureOnly') !== false, limit: episodeLimit(ctx) });
    },
  };
}
