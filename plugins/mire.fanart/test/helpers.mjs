// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par adresse, sans réseau.
import { readFileSync } from 'node:fs';

/** Clé d'API des réponses enregistrées (fausse). */
export const KEY = 'cle-fanart-factice-0123456789';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse (clé remplacée par CLE) → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => {
  const { _comment, ...routes } = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  return routes;
};

/**
 * Contexte : `routes` (adresse → `{ json, status?, text? }`, `{ unreachable: true }`, ou une fonction), réglages
 * modifiables, journal et requêtes notées. fanart.tv refuse (401) une clé autre que `KEY` ; une adresse absente répond 404.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { key: KEY, language: 'auto', ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.fanart',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        const parsed = new URL(url);
        let reply;
        if (parsed.hostname === 'webservice.fanart.tv') {
          if (parsed.searchParams.get('api_key') !== KEY) reply = { status: 401, json: { status: 'error', 'error message': 'Invalid API key' } };
          else {
            parsed.searchParams.set('api_key', 'CLE');
            const route = routes[parsed.toString()];
            reply = typeof route === 'function' ? route(url) : route;
          }
        } else {
          const route = routes[url];
          reply = typeof route === 'function' ? route(url) : route;
        }
        // Message technique du client HTTP de Mire, qui cite l'adresse (donc la clé) : il ne doit jamais remonter.
        if (reply?.unreachable) throw new Error(`${parsed.hostname} could not be resolved (${url})`);
        if (!reply) return { status: 404, headers: {}, text: '{"status":"error","error message":"Not found"}' };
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
