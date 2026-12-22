// Contexte de plugin simulé (forme de `PluginContext` du SDK) : réponses écrites à la main, au format de
// https://lrclib.net/docs, rejouées sans réseau. Les chansons et leurs paroles sont inventées.
import { readFileSync } from 'node:fs';

export const fixtures = () => JSON.parse(readFileSync(new URL('./fixtures/lrclib.json', import.meta.url), 'utf8'));

/** Morceau tel que Mire le donne (`MetadataTrack`). */
export const track = (more = {}) => ({ name: '01 - Aube.mp3', title: 'Aube', artist: 'Les Essais', album: 'Jour', duration: 201, ...more });

/**
 * Contexte : `get` et `search` sont les réponses des deux adresses de LRCLIB (`{ json | text, status? }` ou
 * `{ unreachable: true }`) ; une réponse absente vaut 404. Les requêtes sont notées (`calls`).
 */
export function fakeContext({ get, search, locale = 'fr' } = {}) {
  const calls = [];
  const ctx = {
    id: 'mire.lrclib',
    version: '1.0.0',
    locale,
    http: {
      async request(url, options = {}) {
        const parsed = new URL(url);
        calls.push({ url, path: parsed.pathname, params: Object.fromEntries(parsed.searchParams), options });
        const reply = { '/api/get': get, '/api/search': search }[parsed.pathname];
        // Message technique du client HTTP de Mire, qui ne doit jamais remonter tel quel.
        if (reply?.unreachable) throw new Error(`lrclib.net could not be resolved (${url})`);
        if (!reply) return { status: 404, headers: {}, text: JSON.stringify(fixtures().notFound) };
        return { status: reply.status ?? 200, headers: {}, text: reply.text ?? JSON.stringify(reply.json) };
      },
    },
  };
  return { ctx, calls };
}
