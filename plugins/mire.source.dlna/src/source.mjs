/**
 * Partages DLNA de la maison (contribution `sources`, id `src-dlna`, P6-11) : les serveurs DLNA/UPnP du réseau de la
 * maison (box, NAS, MiniDLNA, Plex ou Jellyfin en mode DLNA…) sont trouvés par SSDP, ou d'après les adresses saisies
 * dans les réglages, puis leur contenu est parcouru par l'action `Browse` (lecture seule) et ajouté à la bibliothèque.
 * Chaque fichier s'ouvre par l'adresse HTTP que le serveur donne pour lui.
 *
 * Niveau `privileged` (permission `localNetwork`, aucun hôte Internet) : la recherche SSDP est une multidiffusion UDP,
 * que le contexte d'un plugin de code n'offre pas (`ctx.http` seulement) ; c'est la seule chose faite hors du contexte
 * (`node:dgram`). Description et `Browse` passent par `ctx.http`, où Mire, sans hôte déclaré, ne laisse joindre que le
 * réseau local ; ce plugin refuse en plus toute adresse qui n'est pas une adresse IP privée de la machine du serveur.
 *
 * Contrat du cœur (`src/main/plugins/bridges.ts`) : cette source n'accepte aucun emplacement de la bibliothèque ; elle
 * est analysée sans emplacement (`scan(null)`), en dix minutes au plus (une minute avant P7-05), et une erreur levée à cette analyse
 * désactiverait le plugin : `scan` ne lève jamais. Un serveur éteint garde les éléments de sa dernière analyse (pendant
 * que Mire tourne) ; un parcours coupé par le temps reprend à l'analyse suivante.
 */
import nodeDgram from 'node:dgram';
import nodeOs from 'node:os';
import { advance, limiter, newCrawl } from './crawl.mjs';
import { MAX_DESCRIPTION, parseDescription } from './description.mjs';
import { localUrl } from './net.mjs';
import { discover, MAX_SERVERS } from './ssdp.mjs';

/** Nombre maximal d'éléments d'une analyse (borne du cœur). */
export const MAX_ITEMS = 150000;
/**
 * Temps donné à une analyse (millisecondes). Mire en laisse dix minutes ; les éléments n'arrivent qu'à la fin de
 * l'analyse, et « analyser la bibliothèque » l'attend : cinq minutes laissent voir les premiers résultats plus tôt,
 * et un gros serveur se termine à l'analyse suivante.
 */
export const SCAN_BUDGET = 5 * 60000;
/** Délai de lecture d'une description. */
export const DESCRIPTION_TIMEOUT = 5000;
/** Requêtes en cours au plus, tous serveurs confondus (Mire en permet 8 par plugin). */
export const MAX_REQUESTS = 6;

/** Lignes d'un réglage de liste, nettoyées. */
function listSetting(ctx, key) {
  let raw;
  try {
    raw = ctx.settings?.get(key);
  } catch {
    raw = undefined;
  }
  return (Array.isArray(raw) ? raw : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
}

/** Adresses de description saisies (`addresses`) : adresses IP privées seulement, `MAX_SERVERS` au plus. */
export function readAddresses(ctx) {
  const out = [];
  for (const line of listSetting(ctx, 'addresses')) {
    const u = localUrl(line);
    if (!u) {
      ctx.log?.warn(`DLNA : adresse ignorée (pas une adresse IP du réseau de la maison) : ${line.slice(0, 200)}`);
      continue;
    }
    if (!out.includes(u.href)) out.push(u.href);
    if (out.length >= MAX_SERVERS) break;
  }
  return out;
}

export default function createSource(ctx, deps = {}) {
  const dgram = deps.dgram ?? nodeDgram;
  const os = deps.os ?? nodeOs;
  const now = deps.now ?? Date.now;
  const searchWindow = deps.searchWindow;
  const log = ctx.log;
  /** Serveurs vus pendant que Mire tourne : `udn` → `{ server, complete, crawl }`. */
  const known = new Map();

  async function describe(location, deadline) {
    try {
      const res = await ctx.http.request(location, {
        method: 'GET',
        timeout: Math.max(1000, Math.min(DESCRIPTION_TIMEOUT, deadline - now())),
        maxBytes: MAX_DESCRIPTION,
      });
      if (res.status < 200 || res.status > 299) throw new Error(`le serveur a répondu ${res.status}`);
      const d = parseDescription(res.text, location);
      if (!d) log?.warn(`DLNA : ${location} n'est pas un serveur de médias lisible.`);
      return d && { ...d, location };
    } catch (err) {
      log?.warn(`DLNA : description de ${location} illisible (${err?.message ?? err}).`);
      return null;
    }
  }

  async function scanAll() {
    const deadline = now() + SCAN_BUDGET;
    const ignored = new Set(listSetting(ctx, 'ignore').map((n) => n.toLowerCase()));
    let search = true;
    try {
      search = ctx.settings?.get('discover') !== false;
    } catch {
      // réglage illisible : valeur par défaut
    }
    const locations = new Set(readAddresses(ctx));
    if (search) for (const r of await discover({ dgram, os, log, ...(searchWindow ? { window: searchWindow } : {}) })) locations.add(r.location);

    const servers = new Map();
    for (const d of await Promise.all([...locations].slice(0, MAX_SERVERS).map((l) => describe(l, deadline))))
      if (d && !servers.has(d.udn)) servers.set(d.udn, d);

    for (const [udn, state] of [...known]) if (ignored.has(state.server.name.toLowerCase())) known.delete(udn);
    const limit = limiter(MAX_REQUESTS);
    await Promise.all(
      [...servers.values()]
        .filter((s) => !ignored.has(s.name.toLowerCase()))
        .map(async (server) => {
          const state = known.get(server.udn) ?? { complete: new Map(), crawl: null };
          state.server = server;
          known.set(server.udn, state);
          // Un parcours en cours reprend avec l'adresse de contrôle du moment (l'adresse IP a pu changer).
          state.crawl ??= newCrawl(server);
          const { done } = await advance(ctx.http, server, state.crawl, { deadline, now, limit, maxItems: MAX_ITEMS, log });
          if (!state.crawl.rootOk) state.crawl = null;
          else if (done) {
            // Des dossiers illisibles en chemin : ce qu'on savait d'eux reste, plutôt que de disparaître.
            state.complete = state.crawl.failed ? new Map([...state.complete, ...state.crawl.found]) : state.crawl.found;
            state.crawl = null;
          }
        }),
    );

    return collect();
  }

  /** Éléments de chaque serveur connu : dernier parcours complet, complété par celui en cours. */
  function collect() {
    const out = new Map();
    for (const { complete, crawl } of known.values()) {
      for (const map of [complete, crawl?.found ?? new Map()])
        for (const [key, { element }] of map) {
          if (out.size >= MAX_ITEMS && !out.has(key)) break;
          out.set(key, element);
        }
    }
    return [...out.values()];
  }

  return {
    id: 'src-dlna',
    tags: ['remote'],
    // Aucun emplacement de la bibliothèque : les serveurs sont trouvés sur le réseau (analyse sans emplacement).
    handles: () => false,
    instance: () => 'src-dlna',
    async scan(location) {
      if (location != null) return [];
      try {
        return await scanAll();
      } catch (err) {
        log?.error(`DLNA : analyse impossible (${err?.message ?? err}).`);
        return collect();
      }
    },
  };
}
