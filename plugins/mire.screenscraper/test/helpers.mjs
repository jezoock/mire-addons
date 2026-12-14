// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses enregistrées, réglages en mémoire, sans réseau.
import { readFileSync } from 'node:fs';

/** Réponses enregistrées de `test/fixtures/<nom>.json`. */
export const loadFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

// Valeurs d'essai évidentes, jamais de vrais identifiants.
export const DEV_ID = 'dev-id-d-essai-a-ne-jamais-fuir';
export const DEV_PASSWORD = 'motdepasse-dev-d-essai-a-ne-jamais-fuir';
export const LOGIN = 'compte-d-essai';
export const PASSWORD = 'mdp-d-essai-a-ne-jamais-fuir';
export const SETTINGS = { devId: DEV_ID, devPassword: DEV_PASSWORD, login: LOGIN, password: PASSWORD };
export const SECRETS = [DEV_ID, DEV_PASSWORD, PASSWORD];

export const json = (value, status = 200) => ({ status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(value) });

/**
 * Contexte. `handler(url)` répond à chaque requête (`json(...)`, ou lève pour un serveur injoignable) ; les requêtes
 * sont notées (adresse analysée, méthode, en-têtes). Une route inconnue répond 404.
 */
export function fakeContext({ handler, locale = 'fr', settings = SETTINGS } = {}) {
  const calls = [];
  const logs = [];
  const values = { ...settings };
  const ctx = {
    id: 'mire.screenscraper',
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
    storage: {},
    files: {},
  };
  return { ctx, calls, logs };
}
