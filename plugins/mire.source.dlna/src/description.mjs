/**
 * Description d'un serveur (document XML à l'adresse `LOCATION` de sa réponse SSDP, ou saisie dans les réglages) : son
 * nom, son identifiant (`UDN`) et l'adresse de contrôle de son service d'annuaire de contenu (`ContentDirectory`).
 * L'adresse de contrôle doit être sur la même machine que la description (`serverUrl`).
 */
import { serverUrl } from './net.mjs';
import { elements, firstText, plainXml } from './xml.mjs';

/** Taille maximale d'une description (une vraie fait quelques Kio). */
export const MAX_DESCRIPTION = 256 * 1024;

const CDS = /^urn:schemas-upnp-org:service:ContentDirectory:(\d{1,2})$/;
/** Identifiant de serveur gardé dans les clés : lettres, chiffres, `:`, `-`, `.`, `_`. */
const UDN = /^[\w:.-]{1,128}$/;

/** Nom affichable : texte simple, sans caractères de contrôle, 120 caractères au plus. */
export const cleanName = (s, max = 120) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * Lit une description : `{ udn, name, controlUrl, serviceType }`, ou `null` (pas de service d'annuaire de contenu,
 * adresse de contrôle refusée). Lève `XmlRefused` pour un document refusé.
 */
export function parseDescription(text, location) {
  const xml = plainXml(text, MAX_DESCRIPTION);
  const base = firstText(xml, 'URLBase', 2048) || location;
  // Le service peut être celui de l'appareil racine ou d'un appareil intégré (`deviceList`) : on prend le premier.
  const service = elements(xml, 'service', 64).find((s) => CDS.test(firstText(s.inner, 'serviceType', 256)));
  if (!service) return null;
  let controlUrl;
  try {
    controlUrl = serverUrl(firstText(service.inner, 'controlURL', 2048), new URL(base, location).href);
  } catch {
    return null;
  }
  if (!controlUrl || controlUrl.hostname !== new URL(location).hostname) return null;
  const udn = firstText(xml, 'UDN', 256);
  const host = new URL(location);
  return {
    udn: UDN.test(udn) ? udn : `${host.hostname}:${host.port || (host.protocol === 'https:' ? 443 : 80)}`,
    name: cleanName(firstText(xml, 'friendlyName', 512)) || host.hostname,
    controlUrl: controlUrl.href,
    serviceType: firstText(service.inner, 'serviceType', 256),
  };
}
