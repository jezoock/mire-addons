// Contexte de plugin simulé (forme de `PluginContext` du SDK) : `http.request` rend les réponses prévues, et refuse comme
// Mire (`src/main/plugins/context.ts`) toute adresse hors de celle accordée (origine exacte, sous son chemin). Il
// n'accepte que PROPFIND : le plugin ne doit rien écrire sur le serveur. Aucune réponse n'est celle d'un vrai serveur :
// ce sont des réponses « multistatus » écrites à la main, sur le modèle de Nextcloud et d'Apache `mod_dav`.

const NS = 'xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns" xmlns:oc="http://owncloud.org/ns"';

/** Entrée d'un « multistatus » : `[href, 'dir' | 'file']`. Une entrée de type `dir` porte `resourcetype/collection`. */
const entry = ([href, type]) =>
  '<d:response>' +
  `<d:href>${href}</d:href>` +
  '<d:propstat><d:prop>' +
  (type === 'dir' ? '<d:resourcetype><d:collection/></d:resourcetype>' : '<d:resourcetype/>') +
  '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>' +
  '</d:response>';

export const multistatus = (entries) => `<?xml version="1.0"?>\n<d:multistatus ${NS}>${entries.map(entry).join('')}</d:multistatus>`;

export const BASE = 'https://cloud.example.org';
export const ROOT = '/remote.php/dav/files/moi/';

/** Réponses d'un Nextcloud (adresses relatives, accents et espaces encodés). */
export const PAGES = {
  [`${ROOT}Films/`]: multistatus([
    [`${ROOT}Films/`, 'dir'],
    [`${ROOT}Films/Am%C3%A9lie%20(2001).mkv`, 'file'],
    [`${ROOT}Films/Am%C3%A9lie%20(2001).jpg`, 'file'],
    [`${ROOT}Films/Am%C3%A9lie%20(2001).fr.srt`, 'file'],
    [`${ROOT}Films/fanart.jpg`, 'file'],
    [`${ROOT}Films/S%C3%A9rie%20%26%20Co/`, 'dir'],
    [`${ROOT}Films/Notes.txt`, 'file'],
    // Hors du dossier de départ : à ignorer.
    [`${ROOT}Autre/y.mkv`, 'file'],
    [`${ROOT}`, 'dir'],
    [`${ROOT}Films/../Secret/z.mkv`, 'file'],
    [`${ROOT}Films/a%2Fb.mkv`, 'file'],
    ['https://ailleurs.example.net/remote.php/dav/files/moi/Films/x.mkv', 'file'],
  ]),
  // Adresses absolues (certains serveurs), nom avec « & » écrit en entité XML.
  [`${ROOT}Films/S%C3%A9rie%20%26%20Co/`]: multistatus([
    [`${BASE}${ROOT}Films/S%C3%A9rie%20%26%20Co/`, 'dir'],
    [`${BASE}${ROOT}Films/S%C3%A9rie%20%26%20Co/S01E04.mp4`, 'file'],
    [`${BASE}${ROOT}Films/S%C3%A9rie%20%26%20Co/cover.jpg`, 'file'],
    [`${ROOT}Films/S%C3%A9rie%20%26%20Co/Vide/`, 'dir'],
  ]),
  [`${ROOT}Films/S%C3%A9rie%20%26%20Co/Vide/`]: multistatus([[`${ROOT}Films/S%C3%A9rie%20%26%20Co/Vide/`, 'dir']]),
  [`${ROOT}Musique/`]: multistatus([
    [`${ROOT}Musique`, 'dir'],
    [`${ROOT}Musique/01%20-%20D%C3%A9but.mp3`, 'file'],
    [`${ROOT}Musique/folder.jpg`, 'file'],
  ]),
  [`${ROOT}Prive/`]: { status: 401 },
  [`${ROOT}Panne/`]: { status: 500 },
  [`${ROOT}Redirige/`]: { status: 302, refused: true },
  // Page web ordinaire : 200, mais pas du WebDAV.
  [`${ROOT}Page/`]: '<html><body>Bonjour</body></html>',
};

function under(url, granted) {
  const u = new URL(url);
  const g = new URL(granted);
  const p = g.pathname;
  return u.origin === g.origin && (u.pathname === p || u.pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

const refused = (message) => Object.assign(new Error(message), { code: 'refused' });

export function fakeContext({ granted = [], pages = PAGES, locale = 'fr', down = false } = {}) {
  const asked = [];
  const http = {
    async request(url, options = {}) {
      if (!granted.some((g) => under(url, g))) throw refused(`${new URL(url).hostname} is not declared in permissions.hosts.`);
      asked.push({ url, options });
      if (options.method !== 'PROPFIND') throw new Error(`Méthode inattendue : ${options.method}`);
      if (down) throw Object.assign(new Error('HTTP request failed.'), { code: 'http' });
      const page = pages[new URL(url).pathname];
      if (page === undefined) return { status: 404, headers: {}, text: 'absent' };
      if (typeof page === 'object') {
        if (page.refused) throw refused('ailleurs.example is not declared in permissions.hosts.');
        return { status: page.status, headers: {}, text: '' };
      }
      return { status: typeof page === 'string' && page.includes('multistatus') ? 207 : 200, headers: { 'content-type': 'application/xml' }, text: page };
    },
  };
  return { ctx: { id: 'mire.source.webdav', version: '1.0.0', locale, http, log: { info() {}, warn() {}, error() {} } }, asked };
}

export const location = (url, kinds = ['video'], protocol = 'webdav') => ({ location: url, url, protocol, network: false, kinds });
