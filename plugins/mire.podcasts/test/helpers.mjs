// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses enregistrées de `test/fixtures/`, jamais un
// vrai service. Comme Mire (`src/main/plugins/context.ts`), `http` refuse tout hôte absent de `permissions.hosts` et
// toute adresse hors de celles accordées (origine exacte, sous leur chemin) ; `getJson` lève pour un code autre que 2xx.
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
export const readJson = (rel) => JSON.parse(read(rel));
export const manifest = readJson('mire-plugin.json');
export const fixture = (name) => read(`test/fixtures/${name}`);

const refused = (message) => Object.assign(new Error(message), { code: 'refused' });

function under(url, granted) {
  const u = new URL(url);
  const g = new URL(granted);
  const p = g.pathname;
  return u.origin === g.origin && (u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

/**
 * - `granted` : adresses de la bibliothèque accordées au plugin ;
 * - `pages` : `{ '<adresse>': { status?, text } | Error }` pour `http.request` ;
 * - `answers` : `(url: URL) => objet | Error | undefined` pour `getJson` (annuaire) ;
 * - `down` : l'annuaire est en panne ; `settings` : valeurs des réglages (celles du manifeste pour les autres) ;
 * - `stored` : contenu initial de `storage`.
 */
export function fakeContext({ granted = [], pages = {}, answers, down = false, settings = {}, locale = 'fr', stored = {} } = {}) {
  const defaults = Object.fromEntries(manifest.settings.map((s) => [s.key, s.default]));
  const values = { ...defaults, ...settings };
  const calls = [];
  const logs = [];
  const store = new Map(Object.entries(stored));
  const ctx = {
    id: 'mire.podcasts',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        if (!granted.some((g) => under(url, g))) throw refused(`${new URL(url).hostname} is not declared in permissions.hosts.`);
        calls.push({ url, options });
        const page = pages[url];
        if (page instanceof Error) throw page;
        if (page === undefined) return { status: 404, headers: {}, text: '' };
        return { status: page.status ?? 200, headers: {}, text: page.text ?? '' };
      },
      async getText() {
        throw new Error('not used');
      },
      async getJson(url, options = {}) {
        const u = new URL(url);
        if (u.protocol !== 'https:') throw refused('Only https is allowed.');
        if (!manifest.permissions.hosts.includes(u.hostname)) throw refused(`${u.hostname} is not declared in permissions.hosts.`);
        calls.push({ url, host: u.hostname, path: u.pathname, params: Object.fromEntries(u.searchParams), headers: { ...(options.headers ?? {}) }, timeout: options.timeout });
        if (down) throw Object.assign(new Error('HTTP request failed.'), { code: 'http' });
        const reply = answers ? answers(u) : undefined;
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

/** Réponses de l'annuaire enregistrées : la recherche et les épisodes du podcast `1234567890`. */
export const directoryAnswers = (u) => {
  if (u.pathname === '/search') return u.searchParams.get('term') === 'Les Voix du Soir' ? JSON.parse(fixture('annuaire-recherche.json')) : { resultCount: 0, results: [] };
  if (u.pathname === '/lookup' && u.searchParams.get('id') === '1234567890') return JSON.parse(fixture('annuaire-episodes.json'));
  return { resultCount: 0, results: [] };
};
