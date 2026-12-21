/**
 * Adresses permises : le réseau de la maison seulement. Une adresse ne vaut que si son hôte est une adresse IP écrite
 * en clair (jamais un nom : un nom peut mener n'importe où, et Mire ne vérifie pas où mène un nom local) et privée :
 * réseaux privés IPv4 (10/8, 172.16/12, 192.168.16), lien local (169.254/16), IPv6 unique locale (fc00::/7) ou de
 * lien (fe80::/10). Le bouclage (127/8, ::1) est refusé : un appareil du réseau ne doit pas pouvoir faire interroger un
 * service de cet ordinateur.
 *
 * Le cœur fait la même chose de son côté (permission `localNetwork` sans aucun hôte déclaré : seules les adresses
 * locales passent) ; ces règles-ci, plus étroites, valent aussi pour ce que les serveurs répondent (adresse de
 * description, de contrôle, des médias), avant toute requête.
 */

const PRIVATE_V4 = [/^10\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^169\.254\./];

function isPrivateV4(h) {
  const parts = h.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255 && (p === '0' || !p.startsWith('0')))) return false;
  return PRIVATE_V4.some((r) => r.test(h));
}

function isPrivateV6(h) {
  if (!/^[0-9a-f:.]+$/i.test(h) || !h.includes(':')) return false;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(h);
  if (mapped) return isPrivateV4(mapped[1]);
  return /^f[cd][0-9a-f]{0,2}:/i.test(h) || /^fe[89ab][0-9a-f]?:/i.test(h);
}

/** Vrai si l'hôte (tel que `URL.hostname` le rend) est une adresse IP privée du réseau de la maison. */
export function isPrivateAddress(hostname) {
  const h = String(hostname ?? '').replace(/^\[|\]$/g, '');
  return isPrivateV4(h) || isPrivateV6(h);
}

/**
 * Adresse du réseau de la maison (`URL`), ou `null` : `http:` ou `https:`, hôte IP privé, ni identifiants, ni
 * séparateur encodé, 2 048 caractères au plus. Le fragment est retiré.
 */
export function localUrl(raw, base) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  let u;
  try {
    u = base ? new URL(raw.trim(), base) : new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || /%2f|%5c/i.test(u.pathname)) return null;
  if (!isPrivateAddress(u.hostname)) return null;
  u.hash = '';
  return u;
}

/**
 * Adresse donnée par un serveur (contrôle, média, image) : du réseau de la maison et sur la même machine que lui
 * (même hôte ; le port peut différer). Un serveur ne peut désigner que lui-même.
 */
export function serverUrl(raw, server) {
  const u = localUrl(raw, server);
  return u && u.hostname === new URL(server).hostname ? u : null;
}
