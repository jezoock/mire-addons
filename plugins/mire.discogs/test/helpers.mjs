// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées par adresse, sans réseau.
import { readFileSync } from 'node:fs';

/** Jeton Discogs des réponses enregistrées (faux). */
export const TOKEN = 'jeton-discogs-factice-0123456789';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse → `{ json | text, status? }`. */
export const loadRoutes = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/**
 * Contexte : `routes` (adresse exacte → réponse enregistrée, `{ unreachable: true }`, ou une fonction), réglages
 * modifiables, journal et requêtes notés. Comme Discogs, une requête sans le bon jeton dans `Authorization` répond 401 ;
 * une adresse absente répond 404.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { token: TOKEN, ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.discogs',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        const route = routes[url];
        const reply = typeof route === 'function' ? route(url) : route;
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (reply?.unreachable) throw new Error(`api.discogs.com could not be resolved (${url})`);
        if (options.headers?.authorization !== `Discogs token=${TOKEN}`) return { status: 401, headers: {}, text: '{"message":"You must authenticate to access this resource."}' };
        if (!reply) return { status: 404, headers: { 'content-type': 'application/json' }, text: '{"message":"Not found"}' };
        return { status: reply.status ?? 200, headers: { 'content-type': 'application/json' }, text: reply.text ?? JSON.stringify(reply.json ?? {}) };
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

/** Horloge simulée : `sleep` fait avancer le temps sans attendre (aucune minuterie réelle). */
export function fakeClock(start = 1_000_000) {
  let time = start;
  return { now: () => time, sleep: async (ms) => void (time += ms) };
}
