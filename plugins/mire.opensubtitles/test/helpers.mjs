// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par méthode et adresse,
// sans réseau ; réglages, stockage et journal en mémoire.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : « MÉTHODE adresse » → `{ json, status? }`. */
export const loadRoutes = (name) => {
  const all = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  delete all._origine;
  return all;
};

// Valeurs fictives : ni vraie clé, ni vrai compte.
export const KEY = 'cle-api-fictive-0123456789';
export const USER = 'utilisateur-fictif';
export const PASSWORD = 'mot-de-passe-fictif';

/**
 * Contexte : `routes` (« MÉTHODE adresse » ; « #file_id » en plus pour un téléchargement → `{ json, status? }`,
 * `{ unreachable: true }` ou une fonction), réglages modifiables, stockage, journal, requêtes notées. Une route
 * absente répond 404.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr', stored = {} } = {}) {
  const values = { apiKey: KEY, username: USER, password: PASSWORD, languages: 'auto', count: '3', ...settings };
  const store = new Map(Object.entries(stored));
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.opensubtitles',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        const method = options.method ?? 'GET';
        const call = { method, url, headers: { ...(options.headers ?? {}) }, body: options.body, timeout: options.timeout };
        calls.push(call);
        const route = routes[`${method} ${url}#${options.body?.file_id}`] ?? routes[`${method} ${url}`];
        const reply = typeof route === 'function' ? route(call) : route;
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (reply?.unreachable) throw new Error(`${new URL(url).hostname} could not be resolved (${url})`);
        if (!reply) return { status: 404, headers: {}, text: '{}' };
        return { status: reply.status ?? 200, headers: {}, text: reply.text ?? JSON.stringify(reply.json ?? {}) };
      },
      getJson: async () => {
        throw new Error('not used');
      },
      getText: async () => {
        throw new Error('not used');
      },
    },
    settings: { get: (key) => values[key], set: async () => {}, onChange: () => () => {} },
    storage: {
      get: async (key) => (store.has(key) ? structuredClone(store.get(key)) : undefined),
      set: async (key, value) => void store.set(key, structuredClone(value)),
      delete: async (key) => void store.delete(key),
      keys: async () => [...store.keys()],
    },
    log: {
      info: (...a) => logs.push(a),
      warn: (...a) => logs.push(a),
      error: (...a) => logs.push(a),
    },
    events: { on: () => () => {} },
    files: {},
  };
  return { ctx, calls, logs, store, set: (key, value) => void (values[key] = value) };
}
