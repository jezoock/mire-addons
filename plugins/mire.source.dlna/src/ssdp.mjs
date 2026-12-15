/**
 * Découverte des serveurs de la maison (SSDP, UPnP Device Architecture 1.1, § 1.3.2) : une recherche `M-SEARCH` est
 * envoyée en multidiffusion UDP (239.255.255.250:1900, TTL 2 : elle ne quitte pas le réseau de la maison) ; les
 * serveurs répondent directement au port d'où elle est partie.
 *
 * Ce qui est ouvert : une seule socket UDP IPv4, sur un port choisi par le système, le temps de la recherche
 * (`SEARCH_WINDOW`), puis fermée. Elle ne rejoint aucun groupe de multidiffusion (Mire n'écoute pas les annonces
 * `NOTIFY`) et n'envoie rien d'autre que les recherches. Une réponse n'est gardée que si elle est courte, bien formée,
 * et si son adresse de description (`LOCATION`) est une adresse privée de la machine même qui a répondu : un appareil
 * ne peut pas en désigner un autre, ni une adresse d'Internet.
 */
import { localUrl } from './net.mjs';

export const SSDP_ADDRESS = '239.255.255.250';
export const SSDP_PORT = 1900;
/** Temps d'écoute des réponses (millisecondes) : `MX` (2 s) et une marge. */
export const SEARCH_WINDOW = 3000;
/** Taille maximale d'une réponse gardée (octets). */
export const MAX_DATAGRAM = 4096;
/** Réponses lues au plus, puis serveurs gardés au plus. */
export const MAX_RESPONSES = 256;
export const MAX_SERVERS = 16;

/** Ce qu'on cherche : les serveurs de médias et leur service d'annuaire de contenu. */
export const SEARCH_TARGETS = ['urn:schemas-upnp-org:device:MediaServer:1', 'urn:schemas-upnp-org:service:ContentDirectory:1'];

export const searchMessage = (st) =>
  ['M-SEARCH * HTTP/1.1', `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`, 'MAN: "ssdp:discover"', 'MX: 2', `ST: ${st}`, 'USER-AGENT: Mire UPnP/1.1', '', ''].join('\r\n');

/**
 * Réponse à une recherche (`HTTP/1.1 200 OK`, en-têtes) venue de `from` (adresse IP de l'expéditeur) : son adresse
 * de description et son identifiant (`USN`), ou `null` si elle est refusée.
 */
export function parseResponse(data, from) {
  if (!data || data.length > MAX_DATAGRAM) return null;
  const text = typeof data === 'string' ? data : Buffer.from(data).toString('latin1');
  const lines = text.split(/\r?\n/);
  if (!/^HTTP\/1\.[01] 200\b/i.test(lines[0] ?? '')) return null;
  const headers = Object.create(null);
  for (const line of lines.slice(1, 40)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  const st = headers.st ?? '';
  if (!SEARCH_TARGETS.some((t) => st.toLowerCase() === t.toLowerCase())) return null;
  const location = localUrl(headers.location ?? '');
  if (!location || location.hostname !== String(from ?? '').replace(/^::ffff:/i, '')) return null;
  return { location: location.href, usn: String(headers.usn ?? '').slice(0, 256) };
}

/** Adresses IPv4 privées des interfaces de cet ordinateur : la recherche part par chacune d'elles. */
export function localInterfaces(os) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces() ?? {}))
    for (const a of list ?? []) if (a && a.family === 'IPv4' && !a.internal && localUrl(`http://${a.address}/`)) out.push(a.address);
  return [...new Set(out)];
}

/**
 * Cherche les serveurs : `[{ location, usn }]`, sans doublon d'adresse, `MAX_SERVERS` au plus. Ne lève jamais : une
 * erreur de la socket termine la recherche avec ce qui a été reçu. `dgram` et `os` sont ceux de Node (remplacés dans
 * les tests : aucun vrai réseau).
 */
export function discover({ dgram, os, window = SEARCH_WINDOW, log } = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    let received = 0;
    let socket;
    let timer;
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        // déjà fermée
      }
      resolve([...found.values()]);
    };
    try {
      socket = dgram.createSocket({ type: 'udp4' });
    } catch (err) {
      log?.warn(`SSDP : socket impossible (${err?.message ?? err}).`);
      resolve([]);
      return;
    }
    socket.on('error', (err) => {
      log?.warn(`SSDP : ${err?.message ?? err}.`);
      finish();
    });
    socket.on('message', (msg, rinfo) => {
      if (++received > MAX_RESPONSES || found.size >= MAX_SERVERS) return;
      const r = parseResponse(msg, rinfo?.address);
      if (r && !found.has(r.location)) found.set(r.location, r);
    });
    timer = setTimeout(finish, window);
    socket.bind(0, () => {
      try {
        socket.setMulticastTTL(2);
      } catch (err) {
        log?.warn(`SSDP : ${err?.message ?? err}.`);
        finish();
        return;
      }
      // Envois l'un après l'autre : Node n'envoie qu'au tour suivant, et l'interface choisie doit être encore celle-là.
      // Une interface en panne (sans route, débranchée) n'empêche pas la recherche par les autres.
      const send = (msg) =>
        new Promise((resolve) => {
          try {
            socket.send(msg, SSDP_PORT, SSDP_ADDRESS, (err) => resolve(err));
          } catch (err) {
            resolve(err);
          }
        });
      (async () => {
        const ifaces = localInterfaces(os);
        for (const iface of ifaces.length ? ifaces : [null]) {
          if (closed) return;
          try {
            if (iface) socket.setMulticastInterface(iface);
          } catch (err) {
            log?.warn(`SSDP : interface ${iface} : ${err?.message ?? err}.`);
            continue;
          }
          for (const st of SEARCH_TARGETS) {
            const err = await send(Buffer.from(searchMessage(st), 'latin1'));
            if (err) log?.warn(`SSDP : envoi par ${iface ?? 'défaut'} impossible (${err.message ?? err}).`);
          }
        }
      })();
    });
  });
}
