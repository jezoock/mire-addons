// Contexte de plugin simulé (forme de `PluginContext` du SDK) et horloge simulée : aucun réseau, aucune attente.
import { readFileSync } from 'node:fs';

/** Réponses de `test/fixtures/reverse.json` : « latitude,longitude » arrondies → corps de la réponse. */
export const REPLIES = JSON.parse(readFileSync(new URL('./fixtures/reverse.json', import.meta.url), 'utf8'));

/**
 * Contexte : `reply(cell)` rend `{ json }`, `{ status }`, `{ text }` ou `{ unreachable: true }` (par défaut, la réponse
 * enregistrée) ; réglage, stockage (partageable entre deux contextes), requêtes et journal notés.
 */
export function fakeContext({ enabled = true, locale = 'fr', store = new Map(), reply = (cell) => ({ json: REPLIES[cell] ?? { error: 'Unable to geocode' } }) } = {}) {
  const settings = { findPlaces: enabled };
  const calls = [];
  const logs = [];
  const reads = [];
  let time = 0;
  const clock = {
    now: () => time,
    sleep: async (ms) => void (time += ms),
    advance: (ms) => void (time += ms),
  };
  const log = (...a) => logs.push(a.join(' '));
  const ctx = {
    id: 'mire.places.osm',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        const query = new URL(url).searchParams;
        calls.push({ url, at: time, headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        const r = reply(`${query.get('lat')},${query.get('lon')}`);
        if (r.unreachable) throw new Error(`could not be resolved (${url})`);
        return { status: r.status ?? 200, headers: {}, text: r.text ?? JSON.stringify(r.json ?? {}) };
      },
    },
    storage: {
      async get(key) {
        reads.push(key);
        return structuredClone(store.get(key));
      },
      async set(key, value) {
        store.set(key, structuredClone(value));
      },
    },
    settings: { get: (key) => settings[key] },
    log: { info: log, warn: log, error: log },
  };
  return { ctx, calls, logs, reads, store, settings, clock };
}

/** Élément image avec une position. */
export const photo = (latitude, longitude, extra = {}) => ({
  key: `local:/photos/${latitude}_${longitude}.jpg`,
  name: 'IMG_0001',
  open: { kind: 'file', path: '/photos/IMG_0001.jpg' },
  tags: ['image', 'local'],
  infos: { folder: 'photos', latitude, longitude },
  ...extra,
});
