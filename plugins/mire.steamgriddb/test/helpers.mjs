// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses enregistrées par adresse, réglages en
// mémoire, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json`. */
export const loadFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

// Valeur d'essai évidente, jamais une vraie clé.
export const API_KEY = 'cle-d-essai-a-ne-jamais-fuir';
export const API = 'https://www.steamgriddb.com/api/v2';

export const json = (value, status = 200) => ({ status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(value) });

/**
 * Contexte. `routes` : adresse exacte → réponse (`json(...)`, ou fonction), `{ unreachable: true }` pour un serveur
 * injoignable ; une adresse absente répond 404. Les requêtes sont notées (adresse, méthode, en-têtes).
 */
export function fakeContext({ routes = {}, locale = 'fr', settings = { apiKey: API_KEY } } = {}) {
  const calls = [];
  const logs = [];
  const values = { ...settings };
  const ctx = {
    id: 'mire.steamgriddb',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) } });
        const route = routes[url];
        const reply = typeof route === 'function' ? route(url) : route;
        if (reply?.unreachable) throw new Error(`www.steamgriddb.com could not be resolved (${url})`);
        return reply ?? { status: 404, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ success: false, errors: ['Not found'] }) };
      },
    },
    settings: { get: (key) => values[key], onChange: () => () => {} },
    log: {
      info: (...a) => logs.push(a),
      warn: (...a) => logs.push(a),
      error: (...a) => logs.push(a),
    },
    events: { on: () => () => {} },
    storage: {},
    files: {},
  };
  return { ctx, calls, logs };
}
