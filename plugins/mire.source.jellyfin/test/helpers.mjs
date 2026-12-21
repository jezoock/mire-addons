// Contexte de plugin simulé (forme de `PluginContext` du SDK) : `http.request` rend les réponses prévues, et se comporte
// comme Mire (`src/main/plugins/context.ts`, P6-09a) :
//   - toute adresse hors de celle accordée (origine exacte, sous son chemin) est refusée ;
//   - seul `GET` est utile ici : les écritures sont refusées par le test, le plugin ne doit rien changer sur le serveur ;
//   - la clé d'API appartient au cœur, qui l'ajoute lui-même : un plugin qui poserait `X-Emby-Token` ou `Authorization`
//     (ou une clé dans l'adresse) fait échouer le test ; le faux serveur répond `401` si `keyAccepted` est faux.
// Les réponses de `test/reponses/` sont écrites à la main d'après la forme documentée de l'API de Jellyfin et d'Emby
// (`GET /Items`) : aucune n'est celle d'un vrai serveur et aucune clé n'apparaît nulle part.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const reponse = (name) => JSON.parse(readFileSync(path.join(import.meta.dirname, 'reponses', `${name}.json`), 'utf8'));

export const BASE = 'https://jellyfin.example.org:8920';

function under(url, granted) {
  const u = new URL(url);
  const g = new URL(granted);
  const p = g.pathname;
  return u.origin === g.origin && (u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

const refused = (message) => Object.assign(new Error(message), { code: 'refused' });
const FORBIDDEN_HEADERS = /^(authorization|x-emby-token|x-emby-authorization|x-mediabrowser-token|x-plex-token)$/i;
const FORBIDDEN_PARAMS = ['api_key', 'apikey', 'x-emby-token', 'x-plex-token', 'token'];

/**
 * `answer(url: URL)` rend la réponse du faux serveur : `{ status, body }` (`body` : objet JSON ou texte), ou lève.
 * `keyAccepted: false` : le serveur refuse tout (`401`), comme sans clé ou avec une clé refusée.
 */
export function fakeContext({ granted = [], answer, locale = 'fr', keyAccepted = true, down = false } = {}) {
  const asked = [];
  const http = {
    async request(url, options = {}) {
      if (!granted.some((g) => under(url, g))) throw refused(`${new URL(url).hostname} is not declared in permissions.hosts.`);
      asked.push({ url, options });
      if (options.method !== 'GET') throw new Error(`Méthode inattendue : ${options.method}`);
      for (const k of Object.keys(options.headers ?? {})) if (FORBIDDEN_HEADERS.test(k)) throw new Error(`En-tête réservé au cœur posé par le plugin : ${k}`);
      for (const k of new URL(url).searchParams.keys()) if (FORBIDDEN_PARAMS.includes(k.toLowerCase())) throw new Error(`Clé dans l’adresse : ${k}`);
      if (down) throw Object.assign(new Error('HTTP request failed.'), { code: 'http' });
      if (!keyAccepted) return { status: 401, headers: {}, text: '' };
      const r = answer(new URL(url));
      if (r.refused) throw refused('ailleurs.example is not declared in permissions.hosts.');
      return { status: r.status ?? 200, headers: {}, text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}) };
    },
  };
  return { ctx: { id: 'mire.source.jellyfin', version: '1.0.0', locale, http, log: { info() {}, warn() {}, error() {} } }, asked };
}

export const location = (url, kinds = ['video'], protocol = 'jellyfin') => ({ location: url, url, protocol, network: false, kinds });

/** Faux serveur qui pagine une liste d'éléments comme `GET /Items` (`StartIndex`, `Limit`, `TotalRecordCount`). */
export function paged(items, { prefix = '' } = {}) {
  return (url) => {
    if (url.pathname !== `${prefix}/Items`) return { status: 404, body: 'absent' };
    const start = Number(url.searchParams.get('StartIndex') ?? 0);
    const limit = Number(url.searchParams.get('Limit') ?? items.length);
    return { body: { Items: items.slice(start, start + limit), TotalRecordCount: items.length, StartIndex: start } };
  };
}
