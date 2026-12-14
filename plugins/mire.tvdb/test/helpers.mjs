// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par adresse, sans réseau.
import { readFileSync } from 'node:fs';

/** Clé d'API des réponses enregistrées (fausse). */
export const KEY = 'cle-tvdb-factice-0123456789';
/** Jeton de session des réponses enregistrées (faux). */
export const TOKEN = 'jeton-de-session-factice';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/**
 * Contexte : `routes` (adresse exacte → `{ json, status?, headers? }`, `{ unreachable: true }`, ou une fonction),
 * réglages modifiables, journal et requêtes notés. Une adresse absente répond 404.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { key: KEY, language: 'auto', ...settings };
  const listeners = new Set();
  const calls = [];
  // Session de TheTVDB : `POST /login` rend le prochain jeton de `issue` si la clé est la bonne ; les autres routes
  // exigent le jeton `valid` (un test le change pour simuler un jeton expiré).
  const state = { valid: TOKEN, issue: [TOKEN], pin: undefined, logins: 0 };
  const logs = [];
  const ctx = {
    id: 'mire.tvdb',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, body: options.body, timeout: options.timeout });
        let reply;
        if (url === 'https://api4.thetvdb.com/v4/login') {
          const body = options.body ?? {};
          state.logins++;
          const ok = options.method === 'POST' && body.apikey === KEY && body.pin === state.pin;
          reply = ok ? { json: { status: 'success', data: { token: state.issue.shift() ?? state.valid } } } : { status: 401, json: { Message: 'Invalid credentials' } };
        } else if (options.headers?.authorization !== `Bearer ${state.valid}`) {
          reply = { status: 401, json: { Message: 'Unauthorized' } };
        } else {
          const route = routes[url];
          reply = typeof route === 'function' ? route(url) : route;
        }
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (reply?.unreachable) throw new Error(`api4.thetvdb.com could not be resolved (${url})`);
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
  return { ctx, calls, logs, set, state };
}
