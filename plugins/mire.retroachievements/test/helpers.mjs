// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses enregistrées, stockage et réglages en
// mémoire, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json`. */
export const loadFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

// Valeurs d'essai évidentes, jamais un vrai compte ni une vraie clé.
export const USERNAME = 'joueur-d-essai';
export const API_KEY = 'cle-d-essai-a-ne-jamais-fuir';

export const json = (value, status = 200) => ({ status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(value) });

/** Stockage du plugin en mémoire. */
export function memoryStorage() {
  const values = new Map();
  return {
    values,
    get: async (k) => structuredClone(values.get(k)),
    set: async (k, v) => void values.set(k, structuredClone(v)),
    delete: async (k) => void values.delete(k),
    keys: async () => [...values.keys()],
  };
}

/**
 * Contexte. `handler(url)` répond à chaque requête (`json(...)`, ou lève pour un serveur injoignable) ; les requêtes
 * sont notées (adresse analysée, méthode, en-têtes). Une route inconnue répond 404.
 */
export function fakeContext({ handler, locale = 'fr', settings = { username: USERNAME, apiKey: API_KEY }, storage = memoryStorage() } = {}) {
  const calls = [];
  const logs = [];
  const values = { ...settings };
  const ctx = {
    id: 'mire.retroachievements',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, parsed: new URL(url), method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) } });
        return handler(url);
      },
    },
    settings: { get: (key) => values[key], onChange: () => () => {} },
    log: {
      info: (...a) => logs.push(a),
      warn: (...a) => logs.push(a),
      error: (...a) => logs.push(a),
    },
    events: { on: () => () => {} },
    storage,
    files: {},
  };
  return { ctx, calls, logs, storage };
}
