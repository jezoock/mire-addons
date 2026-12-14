// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses enregistrées par adresse (et corps), stockage
// et réglages en mémoire, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json`. */
export const loadFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

export const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
export const GAMES_URL = 'https://api.igdb.com/v4/games';
// Valeurs d'essai évidentes, jamais de vraies.
export const CLIENT_ID = 'identifiant-d-essai';
export const CLIENT_SECRET = 'secret-d-essai-a-ne-jamais-fuir';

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
 * Contexte. `handler(url, options)` répond à chaque requête (objet `{ status, headers, text }`, ou lève pour un
 * serveur injoignable) ; les requêtes sont notées (adresse, méthode, en-têtes, corps).
 */
export function fakeContext({ handler, locale = 'fr', settings = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }, storage = memoryStorage() } = {}) {
  const calls = [];
  const logs = [];
  const values = { ...settings };
  const listeners = new Set();
  const ctx = {
    id: 'mire.igdb',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, body: options.body });
        return handler(url, options);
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
    storage,
    files: {},
  };
  /** Change un réglage, comme le fait l'écran Réglages. */
  const change = (key, value) => {
    values[key] = value;
    for (const l of listeners) l(key);
  };
  return { ctx, calls, logs, storage, change };
}
