// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses HTTP enregistrées, stockage et réglages en
// mémoire, sans réseau.
import { readFileSync } from 'node:fs';

/** Identifiant et secret de l'application des réponses enregistrées (faux). */
export const CLIENT_ID = 'identifiant-trakt-factice-0123456789';
export const CLIENT_SECRET = 'secret-trakt-factice-9876543210';
/** Jetons des réponses enregistrées (faux). */
export const ACCESS = 'jeton-acces-factice';
export const REFRESH = 'jeton-renouvellement-factice';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : adresse → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/** Horloge simulée : `sleep` l'avance, sans attendre. */
export function fakeClock(start = 1_700_000_000_000) {
  const clock = {
    time: start,
    now: () => clock.time,
    sleep: async (ms) => {
      clock.time += ms;
    },
  };
  return clock;
}

/**
 * Contexte : `routes` (`"METHODE adresse"` ou adresse seule pour GET → `{ json, status?, headers? }`, `{ unreachable: true }`,
 * une fonction `(options) => réponse`, ou une liste de réponses rendues l'une après l'autre), réglages et stockage en
 * mémoire, journal et requêtes notés. Une route absente répond 404. Un changement de réglage (`change`) prévient les
 * écouteurs ; `ctx.settings.set` aussi, comme le fait Mire.
 */
export function fakeContext({ routes = {}, settings = {}, locale = 'fr', stored = {} } = {}) {
  const values = { sync: false, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, connection: '', language: 'auto', ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const data = new Map(Object.entries(stored));
  const subscribers = [];
  const changed = (key) => {
    for (const l of listeners) l(key);
  };
  const ctx = {
    id: 'mire.trakt',
    version: '1.1.0',
    locale,
    http: {
      async request(url, options = {}) {
        const method = options.method ?? 'GET';
        calls.push({ url, method, headers: { ...(options.headers ?? {}) }, body: options.body, timeout: options.timeout });
        let route = routes[`${method} ${url}`] ?? (method === 'GET' ? routes[url] : undefined);
        if (typeof route === 'function') route = route(options);
        if (Array.isArray(route)) route = route.length > 1 ? route.shift() : route[0];
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (route?.unreachable) throw new Error(`api.trakt.tv could not be resolved (${url})`);
        if (!route) return { status: 404, headers: {}, text: '{}' };
        return { status: route.status ?? 200, headers: route.headers ?? {}, text: route.text ?? JSON.stringify(route.json ?? {}) };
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
      async set(key, value) {
        values[key] = value;
        changed(key);
      },
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    storage: {
      get: async (key) => (data.has(key) ? structuredClone(data.get(key)) : undefined),
      set: async (key, value) => void data.set(key, structuredClone(value)),
      delete: async (key) => void data.delete(key),
      keys: async () => [...data.keys()],
    },
    log: {
      info: (...a) => logs.push(a),
      warn: (...a) => logs.push(a),
      error: (...a) => logs.push(a),
    },
    events: {
      on(name, listener) {
        const entry = { name, listener };
        subscribers.push(entry);
        return () => subscribers.splice(subscribers.indexOf(entry), 1);
      },
    },
    files: {},
  };
  /** Changement d'un réglage par l'utilisateur. */
  const change = (key, value) => {
    values[key] = value;
    changed(key);
  };
  /** Événement de Mire (`ctx.events`) : rend ce que rendent les écouteurs (promesses comprises). */
  const emit = (name, payload) => subscribers.filter((s) => s.name === name).map((s) => s.listener(payload));
  return { ctx, calls, logs, change, values, data, emit };
}

/** Laisse les promesses lancées sans attente (démarrage, changement de réglage) se terminer. */
export const settle = () => new Promise((resolve) => setImmediate(resolve));
