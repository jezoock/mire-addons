// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses de l'annuaire rejouées depuis
// `test/fixtures/`, jamais le vrai service. Comme Mire (`src/main/plugins/context.ts`), `http` refuse tout hôte absent de
// `permissions.hosts` et `getJson` lève pour un code autre que 2xx.
import { readFileSync } from 'node:fs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
export const manifest = read('mire-plugin.json');
export const readJson = read;

/** Réponse enregistrée de `test/fixtures/<nom>.json`. */
export const fixture = (name) => read(`test/fixtures/${name}.json`);

const refused = (message) => Object.assign(new Error(message), { code: 'refused' });

/**
 * - `answers` : `(url: URL, server: string) => liste | Error | undefined` ; par défaut, la liste française pour `FR`,
 *   la belge pour `BE`, une liste vide pour le reste ;
 * - `down` : serveurs hors service (ils lèvent comme le client HTTP de Mire) ;
 * - `settings` : valeurs des réglages (les valeurs par défaut du manifeste pour les autres).
 */
export function fakeContext({ answers, down = [], settings = {}, locale = 'fr', stored = {} } = {}) {
  const defaults = Object.fromEntries(manifest.settings.map((s) => [s.key, s.default]));
  const values = { ...defaults, ...settings };
  const calls = [];
  const logs = [];
  const store = new Map(Object.entries(stored));
  const byCountry = { FR: fixture('stations-fr'), BE: fixture('stations-be') };
  const ctx = {
    id: 'mire.radios',
    version: '1.0.0',
    locale,
    http: {
      async request() {
        throw new Error('not used');
      },
      async getText() {
        throw new Error('not used');
      },
      async getJson(url, options = {}) {
        const u = new URL(url);
        if (u.protocol !== 'https:') throw refused('Only https is allowed.');
        if (!manifest.permissions.hosts.includes(u.hostname)) throw refused(`${u.hostname} is not declared in permissions.hosts.`);
        calls.push({ url, server: u.hostname, params: Object.fromEntries(u.searchParams), headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        if (down.includes(u.hostname)) throw Object.assign(new Error('HTTP request failed.'), { code: 'http' });
        const reply = answers ? answers(u, u.hostname) : byCountry[u.searchParams.get('countrycode')] ?? [];
        if (reply instanceof Error) throw reply;
        return reply ?? null;
      },
    },
    storage: {
      async get(k) {
        return store.get(k);
      },
      async set(k, v) {
        store.set(k, JSON.parse(JSON.stringify(v)));
      },
      async delete(k) {
        store.delete(k);
      },
      async keys() {
        return [...store.keys()];
      },
    },
    settings: {
      get: (k) => values[k],
      set: async (k, v) => {
        values[k] = v;
      },
      onChange: () => () => {},
    },
    log: { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) },
    events: { on: () => () => {} },
  };
  return { ctx, calls, logs, store, values };
}
