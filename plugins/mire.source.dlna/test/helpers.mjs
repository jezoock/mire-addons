// Réseau simulé : aucune requête ne part. Les réponses SSDP, les descriptions et les réponses SOAP sont écrites à la main
// sur le modèle de MiniDLNA (descriptions `rootDesc.xml`, identifiants `64$0$1`, adresses `/MediaItems/<n>.<ext>`) et
// de vraies captures publiées dans la spécification UPnP ; rien n'est celui d'un vrai appareil.
import { EventEmitter } from 'node:events';

export const NAS = '192.168.1.20';
export const NAS_DESC = `http://${NAS}:8200/rootDesc.xml`;
export const NAS_CONTROL = `http://${NAS}:8200/ctl/ContentDir`;
export const NAS_UDN = 'uuid:4d696e69-444c-164e-9d41-b827eb000001';
export const BOX = '192.168.1.254';
export const BOX_DESC = `http://${BOX}:52424/description.xml`;
export const BOX_CONTROL = `http://${BOX}:52424/upnp/control/ContentDirectory`;
export const CDS = 'urn:schemas-upnp-org:service:ContentDirectory:1';

// ---------------------------------------------------------------------------------------------------------------
// SSDP

export const ssdpReply = ({ location, st = 'urn:schemas-upnp-org:device:MediaServer:1', usn = `${NAS_UDN}::${st}`, status = 'HTTP/1.1 200 OK' }) =>
  [status, 'CACHE-CONTROL: max-age=1810', 'EXT:', `LOCATION: ${location}`, 'SERVER: Linux/5.10 DLNADOC/1.50 UPnP/1.0 MiniDLNA/1.3.3', `ST: ${st}`, `USN: ${usn}`, '', ''].join(
    '\r\n',
  );

/**
 * `dgram` simulé : chaque socket note ce qu'on lui fait ; au premier envoi, les réponses prévues (`replies` :
 * `{ data, from }`) arrivent sur la socket.
 */
export function fakeDgram(replies = []) {
  const sockets = [];
  return {
    sockets,
    createSocket(options) {
      const s = new EventEmitter();
      Object.assign(s, {
        options,
        bound: null,
        ttl: null,
        interfaces: [],
        sent: [],
        closed: false,
        memberships: [],
        // Rappels et réponses sans attendre un tour de boucle : rien ne dépend de la charge de la machine qui teste.
        bind(port, cb) {
          s.bound = port;
          cb();
        },
        setMulticastTTL(n) {
          s.ttl = n;
        },
        setMulticastInterface(a) {
          s.interfaces.push(a);
        },
        addMembership(g) {
          s.memberships.push(g);
        },
        send(msg, port, address, cb) {
          s.sent.push({ text: Buffer.from(msg).toString('latin1'), port, address, iface: s.interfaces.at(-1) ?? null });
          if (s.sent.length === 1)
            for (const r of replies) if (!s.closed) s.emit('message', Buffer.from(r.data, 'latin1'), { address: r.from, port: 1900, family: 'IPv4' });
          if (cb) cb(s.failOn?.(s.interfaces.at(-1)) ?? null);
        },
        close() {
          s.closed = true;
        },
      });
      sockets.push(s);
      return s;
    },
  };
}

export const fakeOs = (interfaces = { eth0: [{ family: 'IPv4', address: '192.168.1.5', internal: false }] }) => ({
  networkInterfaces: () => ({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], ...interfaces }),
});

// ---------------------------------------------------------------------------------------------------------------
// Descriptions

export const description = ({ udn = NAS_UDN, name = 'NAS du salon', control = '/ctl/ContentDir', urlBase = '', serviceType = CDS } = {}) => `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  ${urlBase ? `<URLBase>${urlBase}</URLBase>` : ''}
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>
    <friendlyName>${name}</friendlyName>
    <manufacturer>Justin Maggard</manufacturer>
    <modelName>Windows Media Connect compatible (MiniDLNA)</modelName>
    <UDN>${udn}</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>
        <controlURL>/ctl/ConnectionMgr</controlURL>
      </service>
      <service>
        <serviceType>${serviceType}</serviceType>
        <serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId>
        <controlURL>${control}</controlURL>
        <eventSubURL>/evt/ContentDir</eventSubURL>
        <SCPDURL>/ContentDir.xml</SCPDURL>
      </service>
    </serviceList>
  </device>
</root>`;

// ---------------------------------------------------------------------------------------------------------------
// Réponses SOAP de `Browse`

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const container = (id, title, parent = '0') => `<container id="${esc(id)}" parentID="${esc(parent)}" restricted="1"><dc:title>${esc(title)}</dc:title><upnp:class>object.container.storageFolder</upnp:class></container>`;

export function item(id, title, { url, cls = 'object.item.videoItem', mime = 'video/x-matroska', art, artist, album, track, date, extra = '' } = {}) {
  return (
    `<item id="${esc(id)}" parentID="0" restricted="1"><dc:title>${esc(title)}</dc:title><upnp:class>${cls}</upnp:class>` +
    (date ? `<dc:date>${date}</dc:date>` : '') +
    (artist ? `<upnp:artist>${esc(artist)}</upnp:artist>` : '') +
    (album ? `<upnp:album>${esc(album)}</upnp:album>` : '') +
    (track ? `<upnp:originalTrackNumber>${track}</upnp:originalTrackNumber>` : '') +
    (art ? `<upnp:albumArtURI dlna:profileID="JPEG_TN">${esc(art)}</upnp:albumArtURI>` : '') +
    `<res size="1234" protocolInfo="http-get:*:${mime}:DLNA.ORG_OP=01">${esc(url)}</res>${extra}</item>`
  );
}

export const didl = (objects) =>
  `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">${objects.join('')}</DIDL-Lite>`;

/** Réponse SOAP de `Browse` : le DIDL-Lite y est échappé, comme le font les serveurs. */
export const browseResponse = (objects, { total = objects.length, returned = objects.length } = {}) => `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:BrowseResponse xmlns:u="${CDS}"><Result>${esc(didl(objects))}</Result>
<NumberReturned>${returned}</NumberReturned><TotalMatches>${total}</TotalMatches><UpdateID>12</UpdateID></u:BrowseResponse></s:Body></s:Envelope>`;

export const soapFault = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>701</errorCode><errorDescription>No such object error</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`;

const media = (n, ext = 'mkv') => `http://${NAS}:8200/MediaItems/${n}.${ext}`;

/**
 * Contenu d'un NAS MiniDLNA : vues « Vidéos » (toutes les vidéos), « Musique », « Images » et « Parcourir les
 * dossiers » ; le même film apparaît dans deux vues. Deux éléments hostiles : une ressource sur Internet, une autre
 * sur une autre machine du réseau ; une image d'album sur Internet.
 */
export const NAS_TREE = {
  0: [container('1', 'Musique'), container('2', 'Vidéos'), container('3', 'Images'), container('64', 'Parcourir les dossiers')],
  1: [
    item('1$1', 'Début', { url: media(30, 'mp3'), cls: 'object.item.audioItem.musicTrack', mime: 'audio/mpeg', artist: 'Camille', album: 'Le Fil', track: 1, date: '2005-03-01', art: `http://${NAS}:8200/AlbumArt/7-30.jpg` }),
    item('1$2', 'Pirate', { url: 'http://93.184.216.34/vol.mp3', cls: 'object.item.audioItem.musicTrack', mime: 'audio/mpeg' }),
    item('1$3', 'Voisin', { url: 'http://192.168.1.99:8200/MediaItems/31.mp3', cls: 'object.item.audioItem.musicTrack', mime: 'audio/mpeg', art: 'http://93.184.216.34/a.jpg' }),
  ],
  2: [item('2$1', 'Amélie & co', { url: media(23), date: '2001-04-25' }), item('2$2', 'Sans extension', { url: `http://${NAS}:8200/MediaItems/24`, mime: 'video/mp4' })],
  3: [item('3$1', 'Plage', { url: media(40, 'jpg'), cls: 'object.item.imageItem.photo', mime: 'image/jpeg' })],
  64: [container('64$0', 'Films', '64')],
  '64$0': [item('64$0$1', 'Amélie & co', { url: media(23) }), container('64$0$0', 'Vide', '64$0')],
  '64$0$0': [],
};

// ---------------------------------------------------------------------------------------------------------------
// Contexte simulé

/** Vrai si l'hôte est une adresse locale, comme `isLocalHost` du cœur (sans les noms). */
const localHost = (h) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(h) || /^\[(f[cd]|fe[89ab]|::1)/i.test(h);

const tooLarge = () => Object.assign(new Error('Response too large.'), { code: 'too-large' });

/**
 * `ctx` simulé. `http.request` se comporte comme le cœur pour un plugin `privileged` avec `localNetwork` et sans hôte :
 * adresses locales seulement (sinon `refused`), `maxBytes` appliqué (`too-large`). Les serveurs : `{ [description]:
 * texte, [controle]: arbre ou fonction (objectId, start, body) → texte | { status } }`. `tick` : temps passé par
 * requête (horloge `clock`).
 */
export function fakeContext({ servers = {}, settings = {}, tick = 0, locale = 'fr', down = () => false } = {}) {
  const asked = [];
  const logs = [];
  const clock = { t: 1_000_000 };
  const http = {
    async request(url, options = {}) {
      const u = new URL(url);
      if (!localHost(u.hostname)) throw Object.assign(new Error(`${u.hostname} is not declared in permissions.hosts.`), { code: 'refused' });
      asked.push({ url, method: options.method ?? 'GET', headers: options.headers ?? {}, body: options.body, maxBytes: options.maxBytes, timeout: options.timeout });
      clock.t += tick;
      if (down(url)) throw Object.assign(new Error('HTTP request failed.'), { code: 'http-error' });
      const server = servers[url];
      if (server === undefined) return { status: 404, headers: {}, text: 'Not found' };
      let text = server;
      if (typeof server === 'function' || (typeof server === 'object' && !server.status)) {
        const body = String(options.body ?? '');
        const id = /<ObjectID>([\s\S]*?)<\/ObjectID>/.exec(body)?.[1]?.replace(/&amp;/g, '&').replace(/&#36;/g, '$') ?? '';
        const start = Number(/<StartingIndex>(\d+)<\/StartingIndex>/.exec(body)?.[1] ?? 0);
        const count = Number(/<RequestedCount>(\d+)<\/RequestedCount>/.exec(body)?.[1] ?? 0);
        if (typeof server === 'function') text = server(id, start, body, count);
        else {
          const children = server[id];
          text = children ? browseResponse(children.slice(start, start + count), { total: children.length, returned: children.slice(start, start + count).length }) : soapFault;
        }
      }
      if (typeof text === 'object') return { status: text.status, headers: {}, text: text.text ?? '' };
      if (options.maxBytes && Buffer.byteLength(text) > options.maxBytes) throw tooLarge();
      return { status: text === soapFault ? 500 : 200, headers: { 'content-type': 'text/xml' }, text };
    },
  };
  const ctx = {
    id: 'mire.source.dlna',
    version: '1.0.0',
    locale,
    http,
    settings: { get: (k) => settings[k], set: async () => {}, onChange: () => () => {} },
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
  };
  return { ctx, asked, logs, clock };
}

/** Réseau ordinaire : le NAS répond à la recherche et sert sa description et son contenu. */
export function nasNetwork(extra = {}) {
  return {
    dgram: fakeDgram([{ data: ssdpReply({ location: NAS_DESC }), from: NAS }, ...(extra.replies ?? [])]),
    servers: { [NAS_DESC]: description(), [NAS_CONTROL]: NAS_TREE, ...(extra.servers ?? {}) },
  };
}
