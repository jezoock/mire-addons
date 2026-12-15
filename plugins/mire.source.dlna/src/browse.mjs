/**
 * Action `Browse` du service d'annuaire de contenu (UPnP ContentDirectory, § 2.7.4) : la seule requête envoyée au
 * serveur après sa description. Elle ne fait que lire (`BrowseDirectChildren`, enfants d'un dossier, par pages) ;
 * aucune autre action n'est jamais appelée (ni `CreateObject`, ni `DestroyObject`, ni `UpdateObject`…).
 *
 * La réponse SOAP porte le résultat en DIDL-Lite échappé (`<Result>`) : décodé une fois, puis lu comme un document à
 * part, avec les mêmes refus (DTD, entités).
 */
import { cleanName } from './description.mjs';
import { decode, elements, escapeXml, first, firstText, plainXml, textOf } from './xml.mjs';

/** Enfants demandés par page. */
export const PAGE_SIZE = 200;
/** Taille maximale d'une réponse (octets) : une page de 200 éléments fait d'ordinaire moins de 1 Mio. */
export const MAX_RESPONSE = 4 * 1024 * 1024;
/** Longueur maximale d'un identifiant d'objet renvoyé au serveur. */
const MAX_ID = 1024;

/** Corps SOAP d'une page de `BrowseDirectChildren`. */
export function browseBody(serviceType, objectId, start, count = PAGE_SIZE) {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:Browse xmlns:u="${escapeXml(serviceType)}">` +
    `<ObjectID>${escapeXml(objectId)}</ObjectID>` +
    '<BrowseFlag>BrowseDirectChildren</BrowseFlag>' +
    '<Filter>*</Filter>' +
    `<StartingIndex>${Math.max(0, Math.floor(start))}</StartingIndex>` +
    `<RequestedCount>${Math.max(1, Math.floor(count))}</RequestedCount>` +
    '<SortCriteria></SortCriteria>' +
    '</u:Browse></s:Body></s:Envelope>'
  );
}

/** En-têtes de la requête : l'action est toujours `Browse`. */
export const browseHeaders = (serviceType) => ({
  'Content-Type': 'text/xml; charset="utf-8"',
  SOAPACTION: `"${serviceType}#Browse"`,
});

const count = (s) => {
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

/**
 * Lit une réponse `Browse` : `{ didl, returned, total }`, ou lève (`XmlRefused`, faute SOAP). `total` vaut 0 quand le
 * serveur ne le connaît pas.
 */
export function parseBrowseResponse(text) {
  const xml = plainXml(text, MAX_RESPONSE);
  if (first(xml, 'Fault')) throw new Error(`faute SOAP : ${firstText(xml, 'errorDescription', 200) || firstText(xml, 'faultstring', 200) || 'inconnue'}`);
  const result = first(xml, 'Result');
  if (!result) throw new Error('réponse sans résultat');
  return { didl: plainXml(decode(result.inner), MAX_RESPONSE), returned: count(firstText(xml, 'NumberReturned', 16)), total: count(firstText(xml, 'TotalMatches', 16)) };
}

/** Type de média d'un objet : d'après sa classe UPnP, sinon le type MIME de sa ressource. */
export function kindOf(upnpClass, mime) {
  const c = String(upnpClass).toLowerCase();
  if (c.startsWith('object.item.videoitem')) return 'video';
  if (c.startsWith('object.item.audioitem')) return 'audio';
  if (c.startsWith('object.item.imageitem')) return 'image';
  const m = /^(video|audio|image)\//i.exec(String(mime ?? ''));
  return m ? m[1].toLowerCase() : null;
}

/** Type MIME d'une ressource, d'après son `protocolInfo` (`http-get:*:video/mp4:*`). */
export const mimeOf = (protocolInfo) => String(protocolInfo ?? '').split(':')[2] ?? '';

/**
 * Objets d'un DIDL-Lite : dossiers `{ id, title }` et éléments `{ id, title, kind, res: [{ url, mime }], art, artist,
 * album, track, year }`. Les textes sont bornés ; un objet sans identifiant est ignoré.
 */
export function parseDidl(didl) {
  const containers = [];
  for (const c of elements(didl, 'container')) {
    const id = c.attrs.id ?? '';
    if (id && id.length <= MAX_ID) containers.push({ id, title: cleanName(firstText(c.inner, 'title', 512)) });
  }
  const items = [];
  for (const it of elements(didl, 'item')) {
    const id = it.attrs.id ?? '';
    if (!id || id.length > MAX_ID) continue;
    const res = elements(it.inner, 'res', 16).map((r) => ({ url: textOf(r.inner, 4096), mime: mimeOf(r.attrs.protocolInfo) }));
    const cls = firstText(it.inner, 'class', 256);
    const kind = kindOf(cls, res[0]?.mime);
    if (!kind) continue;
    const date = /^(\d{4})/.exec(firstText(it.inner, 'date', 64));
    const track = Number(firstText(it.inner, 'originalTrackNumber', 16));
    items.push({
      id,
      title: cleanName(firstText(it.inner, 'title', 512), 300),
      kind,
      res,
      art: firstText(it.inner, 'albumArtURI', 4096),
      artist: cleanName(firstText(it.inner, 'artist', 512)) || cleanName(firstText(it.inner, 'creator', 512)),
      album: cleanName(firstText(it.inner, 'album', 512)),
      track: Number.isSafeInteger(track) && track > 0 && track < 10000 ? track : null,
      year: date ? Number(date[1]) : null,
    });
  }
  return { containers, items };
}
