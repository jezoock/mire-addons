// Contexte de plugin simulé (forme de `PluginContext` du SDK) : guides enregistrés rendus en octets, sans réseau ;
// stockage en mémoire avec les bornes de Mire (1 Mio par écriture, 8 Mio en tout).
import { readFileSync } from 'node:fs';

export const GUIDE_URL = 'https://guide.exemple.org/xmltv.xml.gz?cle=cle-personnelle';
/** Heure des essais : le 21/12/2026 à 20 h 45, heure de Paris. */
export const NOW = Date.UTC(2026, 11, 21, 19, 45);

export const guideBytes = () => new Uint8Array(readFileSync(new URL('./fixtures/guide.xml', import.meta.url)));
export const at = (hour, minute = 0) => Date.UTC(2026, 11, 21, hour - 1, minute);

export const CHANNELS = [
  { ref: '0', tvgId: 'france2.fr', name: 'France 2 (nom de la liste)' },
  { ref: '1', tvgId: '', name: 'ARTE HD' },
  { ref: '2', tvgId: 'Locale.fr', name: 'Ma chaîne' },
  { ref: '3', tvgId: 'inconnue.fr', name: 'Inconnue' },
];

export function fakeStorage(data = new Map()) {
  const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
  return {
    data,
    async get(key) {
      return data.has(key) ? structuredClone(data.get(key)) : undefined;
    },
    async set(key, value) {
      if (bytes([key, value]) > 1024 * 1024) throw new Error('message too large');
      data.set(key, structuredClone(value));
      if (bytes(Object.fromEntries(data)) > 8 * 1024 * 1024) throw new Error('storage full');
    },
    async delete(key) {
      data.delete(key);
    },
    async keys() {
      return [...data.keys()];
    },
  };
}

/** `reply(url)` : octets du guide, `{ status }`, ou une erreur à lever ; peut rendre une promesse. */
export function fakeContext({ reply = () => guideBytes(), url = GUIDE_URL, locale = 'fr', storage = fakeStorage() } = {}) {
  const values = { guide: url };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.epg.xmltv',
    version: '1.0.0',
    locale,
    http: {
      async request(address, options = {}) {
        calls.push({ url: address, options });
        const r = await reply(address);
        if (r instanceof Error) throw r;
        const found = r instanceof Uint8Array ? { status: 200, bytes: r } : { bytes: new Uint8Array(), ...r };
        return { headers: {}, ...found };
      },
    },
    storage,
    settings: {
      get: (key) => values[key],
      set: async () => {
        throw new Error('refused');
      },
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    log: { info: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) },
  };
  const set = (key, value) => {
    values[key] = value;
    for (const l of listeners) l(key);
  };
  return { ctx, calls, logs, set, storage };
}

/** Laisse finir ce qui continue après une réponse (écriture du guide gardé). */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
