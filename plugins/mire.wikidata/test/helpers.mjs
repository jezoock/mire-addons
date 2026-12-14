// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par adresse, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => {
  const { _comment, ...routes } = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  return routes;
};

/**
 * Contexte : `routes` (adresse exacte → `{ json, status?, text? }`, `{ unreachable: true }`, ou une fonction), réglages
 * modifiables, journal et requêtes notées. Une adresse absente répond 404.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { language: 'auto', ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.wikidata',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        const route = routes[url];
        const reply = typeof route === 'function' ? route(url) : route;
        if (reply?.unreachable) throw new Error(`${new URL(url).hostname} could not be resolved`);
        if (!reply) return { status: 404, headers: {}, text: '{}' };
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
