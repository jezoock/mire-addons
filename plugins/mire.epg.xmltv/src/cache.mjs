/**
 * Guide gardé dans `storage` d'un lancement à l'autre. Mire borne une écriture à 1 Mio et le stockage à 8 Mio : le
 * guide est rangé en morceaux (`part0`, `part1`…), `meta` écrit en dernier. Un guide trop gros n'est gardé qu'en
 * partie (`partial`) ; il est alors retéléchargé au lancement suivant. L'adresse, qui porte souvent une clé
 * personnelle, n'est pas gardée : seulement une empreinte (`source`) pour savoir si le guide gardé est le bon.
 */
export const CACHE_LIMITS = Object.freeze({ part: 800 * 1024, total: 6 * 1024 * 1024 });

const VERSION = 1;
const encoder = new TextEncoder();
const size = (value) => encoder.encode(JSON.stringify(value)).length;

/** Empreinte courte d'un texte (FNV-1a) : détecte un changement, ne protège rien. */
export function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

export async function clearCache(storage) {
  await storage.delete('meta');
  for (const key of await storage.keys()) if (/^part\d+$/.test(key)) await storage.delete(key);
}

export async function saveCache(storage, { source, fetchedAt, channels, partial }, limits = CACHE_LIMITS) {
  const parts = [];
  let part = [];
  let inPart = 0;
  let total = 0;
  let cut = partial;
  for (const c of channels) {
    const entry = [c.id, c.names, c.programmes];
    const bytes = size(entry) + 1;
    if (bytes > limits.part || total + bytes > limits.total) {
      cut = true;
      continue;
    }
    if (inPart + bytes > limits.part) {
      parts.push(part);
      part = [];
      inPart = 0;
    }
    part.push(entry);
    inPart += bytes;
    total += bytes;
  }
  if (part.length) parts.push(part);
  await clearCache(storage);
  for (const [i, value] of parts.entries()) await storage.set(`part${i}`, value);
  await storage.set('meta', { version: VERSION, source, fetchedAt, parts: parts.length, partial: cut });
}

const isEntry = (e) => Array.isArray(e) && typeof e[0] === 'string' && Array.isArray(e[1]) && Array.isArray(e[2]) && e[2].every(Array.isArray);

/** Guide gardé pour cette empreinte, ou `null` (absent, d'une autre adresse, abîmé). */
export async function loadCache(storage, source) {
  const meta = await storage.get('meta');
  if (!meta || meta.version !== VERSION || meta.source !== source || !Number.isInteger(meta.parts)) return null;
  const channels = [];
  for (let i = 0; i < meta.parts; i++) {
    const part = await storage.get(`part${i}`);
    if (!Array.isArray(part) || !part.every(isEntry)) return null;
    for (const [id, names, programmes] of part) channels.push({ id, names, programmes });
  }
  return { fetchedAt: Number(meta.fetchedAt) || 0, partial: meta.partial === true, channels };
}
