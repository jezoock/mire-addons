// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses AniList enregistrées, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json` : demande → `{ json, status?, headers? }`. */
export const loadRoutes = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/**
 * Contexte : une requête GraphQL est un POST sur une seule adresse ; les réponses sont donc rangées par ce qu'elle
 * demande : `search:<texte>` (recherche) ou `id:<numéro>` (une animation), vers `{ json, status?, headers? }`,
 * `{ unreachable: true }` ou une fonction. Une recherche absente ne trouve rien ; une animation absente répond 404 (introuvable), comme AniList. Réglages modifiables,
 * journal et requêtes notés (`calls[i].variables`).
 */
export const routeKey = (variables) => (variables?.search !== undefined ? `search:${variables.search}` : `id:${variables?.id}`);

export function fakeContext({ routes = {}, settings = {}, locale = 'fr' } = {}) {
  const values = { titles: 'romaji', ...settings };
  const listeners = new Set();
  const calls = [];
  const logs = [];
  const ctx = {
    id: 'mire.anilist',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        const body = options.body ?? {};
        calls.push({ url, method: options.method ?? 'GET', headers: { ...(options.headers ?? {}) }, query: body.query, variables: body.variables, timeout: options.timeout });
        if (url !== 'https://graphql.anilist.co' || options.method !== 'POST' || typeof body.query !== 'string') return { status: 400, headers: {}, text: '{}' };
        const route = routes[routeKey(body.variables)];
        const reply = typeof route === 'function' ? route(body.variables) : route;
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (reply?.unreachable) throw new Error(`graphql.anilist.co could not be resolved (${url})`);
        if (!reply && body.variables?.search !== undefined) return { status: 200, headers: {}, text: JSON.stringify({ data: { Page: { media: [] } } }) };
        if (!reply) return { status: 404, headers: {}, text: JSON.stringify({ data: { Media: null }, errors: [{ message: 'Not Found.', status: 404 }] }) };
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
