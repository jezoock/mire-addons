// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par adresse, sans réseau.
import { readFileSync } from 'node:fs';

/** Clé d'API des réponses enregistrées (fausse). */
export const KEY = 'cle-omdb-factice';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse (clé remplacée par CLE) → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/**
 * Contexte : `routes` (adresse → `{ json, status?, text? }`, `{ unreachable: true }`, ou une fonction), réglages
 * modifiables, journal et requêtes notés. Une clé autre que `KEY` est refusée comme le fait OMDb (401) ; une adresse
 * absente répond « Movie not found! ».
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { key: KEY, ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.omdb',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        const parsed = new URL(url);
        let reply;
        if (parsed.searchParams.get('apikey') !== KEY) {
          reply = { status: 401, json: { Response: 'False', Error: 'Invalid API key!' } };
        } else {
          parsed.searchParams.set('apikey', 'CLE');
          const route = routes[parsed.toString()];
          reply = typeof route === 'function' ? route(url) : route;
        }
        // Message technique du client HTTP de Mire, qui cite l'adresse (donc la clé) : il ne doit jamais remonter.
        if (reply?.unreachable) throw new Error(`www.omdbapi.com could not be resolved (${url})`);
        if (!reply) reply = { json: { Response: 'False', Error: 'Movie not found!' } };
        return { status: reply.status ?? 200, headers: reply.headers ?? {}, text: reply.text ?? JSON.stringify(reply.json ?? {}) };
      },
      getJson: async () => {
        throw new Error('not used');
      },
      getText: async () => {
        throw new Error('not used');
      },
    },
    settings: {
      get: (key) => values[key],
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    log: {
      info: (...a) => logs.push(a),
      warn: (...a) => logs.push(a),
      error: (...a) => logs.push(a),
    },
    events: { on: () => () => {} },
    storage: {},
    files: {},
  };
  const set = (key, value) => {
    values[key] = value;
    for (const l of listeners) l(key);
  };
  return { ctx, calls, logs, set };
}
