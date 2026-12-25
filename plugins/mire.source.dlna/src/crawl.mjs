/**
 * Parcours du contenu d'un serveur : dossier par dossier depuis la racine (objet `0`), par pages de `Browse`, en largeur
 * d'abord, quelques requêtes à la fois.
 *
 * Un serveur DLNA montre souvent le même fichier dans plusieurs vues (« Toutes les vidéos », « Dossiers », « Par
 * date »…) : un fichier n'est gardé qu'une fois, d'après l'adresse de sa ressource ; on retient la vue la plus profonde
 * (d'ordinaire le vrai dossier) pour l'info `folder`.
 *
 * L'analyse a un temps borné (`SCAN_BUDGET`, sous les dix minutes que Mire laisse) : le parcours s'arrête à l'heure dite
 * (`deadline`) et reprend où il en était à l'analyse suivante (`crawl`, gardé en mémoire), le dossier coupé compris.
 */
import { browseBody, browseHeaders, kindOf, MAX_RESPONSE, PAGE_SIZE, parseBrowseResponse, parseDidl } from './browse.mjs';
import { serverUrl } from './net.mjs';

/** Dossiers parcourus au plus par parcours complet d'un serveur. */
export const MAX_CONTAINERS = 5000;
/** Profondeur maximale (la racine est à 0). */
export const MAX_DEPTH = 16;
/** Pages lues au plus par dossier (`PAGE_SIZE` enfants chacune). */
export const MAX_PAGES = 250;
/** Requêtes en cours au plus par serveur. */
export const CONCURRENCY = 3;
/** Délai d'une requête (millisecondes). */
export const REQUEST_TIMEOUT = 10000;
/** Préfixe des clés : celui que Mire donnerait aux clés d'un plugin de code limité. */
export const KEY_PREFIX = 'plugin:mire.source.dlna|';

/** Nouveau parcours d'un serveur, depuis sa racine. */
export const newCrawl = (server) => ({ queue: [{ id: '0', title: server.name, depth: 0, start: 0 }], seen: new Set(['0']), found: new Map(), browsed: 0, failed: 0, rootOk: false });

/**
 * Élément de la bibliothèque d'un objet du serveur, ou `null` : sa ressource doit être une adresse du serveur lui-même
 * (réseau de la maison, même machine) ; une image ailleurs est seulement écartée.
 */
export function elementOf(item, server, folder) {
  let res = null;
  for (const r of item.res) {
    const u = serverUrl(r.url, server.location);
    if (!u) continue;
    const k = kindOf('', r.mime);
    if (k === item.kind) {
      res = u;
      break;
    }
    if (!res && !k) res = u;
  }
  if (!res) return null;
  const last = decodeURIComponentSafe(res.pathname.split('/').pop() ?? '');
  const name = item.title || last.replace(/\.[^.]{1,5}$/, '') || item.id;
  const art = item.art ? serverUrl(item.art, server.location) : null;
  const infos = { folder, server: server.name, mediaType: item.kind };
  if (item.artist && item.kind === 'audio') infos.artist = item.artist;
  if (item.album && item.kind === 'audio') infos.album = item.album;
  if (item.track && item.kind === 'audio') infos.track = item.track;
  if (item.year) infos.year = item.year;
  return {
    key: `${KEY_PREFIX}${server.udn}|${res.pathname}${res.search}`,
    name,
    open: { kind: 'file', path: res.href },
    tags: ['remote'],
    infos: Object.fromEntries(Object.entries(infos).filter(([, v]) => v !== '' && v != null)),
    images: art ? { poster: art.href } : {},
  };
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Petite file : `n` tâches à la fois au plus. */
export function limiter(n) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= n || !waiting.length) return;
    running++;
    const { task, resolve, reject } = waiting.shift();
    task()
      .then(resolve, reject)
      .finally(() => {
        running--;
        next();
      });
  };
  return (task) =>
    new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject });
      next();
    });
}

/** Une page de `Browse` : `{ containers, items, returned, total }`. */
async function browsePage(http, server, objectId, start, timeout) {
  const res = await http.request(server.controlUrl, {
    method: 'POST',
    headers: browseHeaders(server.serviceType),
    body: browseBody(server.serviceType, objectId, start),
    timeout,
    maxBytes: MAX_RESPONSE,
  });
  if (res.status < 200 || res.status > 299) throw new Error(`le serveur a répondu ${res.status}`);
  const { didl, returned, total } = parseBrowseResponse(res.text);
  return { ...parseDidl(didl), returned, total };
}

/**
 * Avance le parcours `crawl` d'un serveur jusqu'à `deadline` (horloge `now`) : rend `{ done }`, vrai quand plus rien
 * n'est à parcourir (ou qu'une borne est atteinte). Ne lève pas : un dossier en échec est passé (la racine en échec
 * laisse `crawl.rootOk` faux).
 */
export async function advance(http, server, crawl, { deadline, now = Date.now, limit = (t) => t(), maxItems = Infinity, log } = {}) {
  const timeLeft = () => deadline - now();
  const full = () => crawl.browsed >= MAX_CONTAINERS || crawl.found.size >= maxItems;

  async function visit(c) {
    let start = c.start;
    for (let page = 0; page < MAX_PAGES; page++) {
      if (timeLeft() < 1000) {
        // Coupé par l'heure : le dossier reprendra à cette page.
        crawl.queue.unshift({ ...c, start });
        return;
      }
      let r;
      try {
        r = await limit(() => browsePage(http, server, c.id, start, Math.min(REQUEST_TIMEOUT, timeLeft())));
      } catch (err) {
        log?.warn(`DLNA : ${server.name} : dossier « ${c.title} » illisible (${err?.message ?? err}).`);
        crawl.failed++;
        return;
      }
      if (c.depth === 0) crawl.rootOk = true;
      for (const child of r.containers) {
        if (c.depth + 1 > MAX_DEPTH || crawl.seen.has(child.id)) continue;
        crawl.seen.add(child.id);
        crawl.queue.push({ id: child.id, title: child.title || child.id, depth: c.depth + 1, start: 0 });
      }
      for (const item of r.items) {
        const e = elementOf(item, server, c.title);
        if (!e) continue;
        const prev = crawl.found.get(e.key);
        if (!prev) {
          if (crawl.found.size < maxItems) crawl.found.set(e.key, { element: e, depth: c.depth });
        } else if (prev.depth < c.depth) {
          // Même fichier dans une vue plus profonde : son dossier, et ce que la première vue ne disait pas.
          const p = prev.element;
          crawl.found.set(e.key, {
            element: { ...p, infos: { ...e.infos, ...p.infos, folder: e.infos.folder }, images: { ...e.images, ...p.images } },
            depth: c.depth,
          });
        }
      }
      const got = r.containers.length + r.items.length;
      const returned = r.returned || got;
      start += returned;
      if (!returned || (r.total ? start >= r.total : returned < PAGE_SIZE)) return;
    }
  }

  // `CONCURRENCY` parcours de dossiers à la fois ; la file grandit pendant le parcours.
  let active = 0;
  await new Promise((resolve) => {
    const pump = () => {
      while (active < CONCURRENCY && crawl.queue.length && !full() && timeLeft() >= 1000) {
        const c = crawl.queue.shift();
        if (!c.start) crawl.browsed++;
        active++;
        visit(c)
          .catch((err) => log?.warn(`DLNA : ${server.name} : ${err?.message ?? err}`))
          .finally(() => {
            active--;
            pump();
          });
      }
      if (active === 0) resolve();
    };
    pump();
  });
  return { done: !crawl.queue.length || full() };
}
