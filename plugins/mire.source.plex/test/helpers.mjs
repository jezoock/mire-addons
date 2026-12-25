// Contexte de plugin simulé (forme de `PluginContext` du SDK) : `http.request` rejoue les réponses de `fixtures/`, et
// refuse comme Mire (`src/main/plugins/context.ts`) toute adresse hors de celle accordée (origine exacte, sous son
// chemin). Il n'accepte que GET. Les réponses ne viennent d'aucun vrai serveur : elles sont écrites à la main sur la
// forme du JSON de l'API de Plex. La pagination est celle de Plex (`X-Plex-Container-Start` et `-Size`, `totalSize`).
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const fixture = (name) => JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8'));

export const BASE = 'http://192.168.1.10:32400';

/** Réponses par adresse (chemin et paramètres). */
export const PAGES = {
  '/library/sections': fixture('sections'),
  '/library/sections/1/all?type=1': fixture('movies'),
  '/library/sections/2/all?type=4': fixture('episodes'),
  '/library/sections/3/all?type=10': fixture('tracks'),
  '/library/sections/4/all?type=13': fixture('photos'),
};

function under(url, granted) {
  const u = new URL(url);
  const g = new URL(granted);
  const p = g.pathname;
  return u.origin === g.origin && (u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

const refused = (message) => Object.assign(new Error(message), { code: 'refused' });

const paged = (body, headers) => {
  const { Metadata, ...rest } = body.MediaContainer;
  if (!Metadata) return body;
  const start = Number(headers['X-Plex-Container-Start'] ?? 0);
  const page = Metadata.slice(start, start + Number(headers['X-Plex-Container-Size'] ?? Metadata.length));
  return { MediaContainer: { ...rest, size: page.length, totalSize: Metadata.length, offset: start, Metadata: page } };
};

export function fakeContext({ granted = [BASE], pages = PAGES, locale = 'fr', down = false, prefix = '' } = {}) {
  const asked = [];
  const http = {
    async request(url, options = {}) {
      if (!granted.some((g) => under(url, g))) throw refused(`${new URL(url).hostname} is not declared in permissions.hosts.`);
      asked.push({ url, options });
      if ((options.method ?? 'GET') !== 'GET') throw new Error(`Méthode inattendue : ${options.method}`);
      if (down) throw Object.assign(new Error('HTTP request failed.'), { code: 'http' });
      const u = new URL(url);
      const page = pages[`${u.pathname.slice(prefix.length)}${u.search}`];
      if (page === undefined) return { status: 404, headers: {}, text: '<html>Not Found</html>' };
      if (typeof page === 'string') return { status: 200, headers: {}, text: page };
      if (page.refused) throw refused('ailleurs.example is not declared in permissions.hosts.');
      if (page.status) return { status: page.status, headers: {}, text: '' };
      return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(paged(page, options.headers)) };
    },
  };
  return { ctx: { id: 'mire.source.plex', version: '1.1.0', locale, http, log: { info() {}, warn() {}, error() {} } }, asked };
}

export const location = (url = BASE, kinds = ['video', 'audio', 'image'], protocol = 'plex') => ({ location: url, url, protocol, network: false, kinds });
