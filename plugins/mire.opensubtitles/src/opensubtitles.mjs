/**
 * Client de l'API OpenSubtitles (REST v1), par le client HTTP du contexte : seuls les hôtes déclarés sont joignables.
 *
 * - la clé d'API (réglage `apiKey`) part dans l'en-tête `Api-Key` ; l'identité (`User-Agent`) est celle de Mire, que
 *   le cœur impose et qui ne contient aucune donnée personnelle ;
 * - le compte (nom et mot de passe) sert à obtenir un jeton, gardé dans le stockage du plugin (jamais le mot de
 *   passe) ; le jeton dit aussi quel hôte utiliser (`base_url`) : seuls les deux hôtes déclarés sont acceptés ;
 * - clé, mot de passe et jeton n'apparaissent dans aucun message ni journal : les erreurs levées sont celles du
 *   plugin (`OpenSubtitlesFailure`), jamais celles du client HTTP.
 */

export const API_HOSTS = ['api.opensubtitles.com', 'vip-api.opensubtitles.com'];
/** Hôtes d'où part le fichier d'un sous-titre : ceux de l'API et le site (adresse temporaire rendue par `download`). */
export const LINK_HOSTS = [...API_HOSTS, 'www.opensubtitles.com'];

const API_PATH = '/api/v1';
/** Un jeton dure 24 h chez OpenSubtitles ; on le renouvelle bien avant. */
const SESSION_MS = 12 * 3600 * 1000;
const SESSION_KEY = 'session';

/** Échec attendu : `kind` dit lequel (`noKey`, `noAccount`, `refused`, `unreachable`, `quota`, `rate`, `status`). */
export class OpenSubtitlesFailure extends Error {
  constructor(kind, status) {
    super(kind);
    this.name = 'OpenSubtitlesFailure';
    this.kind = kind;
    this.status = status;
  }
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Adresse d'une requête de recherche : paramètres vides omis, noms triés (l'API redirige sinon). */
export function searchUrl(base, params) {
  const url = new URL(`https://${base}${API_PATH}/subtitles`);
  for (const k of Object.keys(params).sort()) {
    const v = params[k];
    if (v !== '' && v != null) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

/** Client d'un plugin : réglages relus à chaque appel. `now` et `budget` (délai total en ms) servent aux tests. */
export function createClient(ctx, { now = Date.now, budget = 9000 } = {}) {
  const apiKey = () => text(ctx.settings.get('apiKey'));
  const username = () => text(ctx.settings.get('username'));
  const password = () => {
    const v = ctx.settings.get('password');
    return typeof v === 'string' ? v : '';
  };
  let deadline = now() + budget;

  /** Requête JSON ; le délai de chaque requête tient dans ce qui reste du budget de la recherche (10 s pour Mire). */
  async function call(url, { method = 'GET', body, token } = {}) {
    const timeout = Math.max(1000, Math.min(6000, deadline - now()));
    const headers = { accept: 'application/json', 'api-key': apiKey() };
    if (token) headers.authorization = `Bearer ${token}`;
    let res;
    try {
      res = await ctx.http.request(url, { method, headers, ...(body ? { body } : {}), timeout });
    } catch {
      // Le message du client HTTP n'est pas repris : technique, et il peut citer l'adresse.
      throw new OpenSubtitlesFailure('unreachable');
    }
    if (res.status === 401 || res.status === 403) throw new OpenSubtitlesFailure('refused', res.status);
    if (res.status === 406) throw new OpenSubtitlesFailure('quota', res.status);
    if (res.status === 429) throw new OpenSubtitlesFailure('rate', res.status);
    if (res.status < 200 || res.status > 299) throw new OpenSubtitlesFailure('status', res.status);
    try {
      return JSON.parse(res.text);
    } catch {
      throw new OpenSubtitlesFailure('unreachable');
    }
  }

  async function login() {
    const reply = await call(`https://${API_HOSTS[0]}${API_PATH}/login`, { method: 'POST', body: { username: username(), password: password() } });
    const token = text(reply?.token);
    if (!token) throw new OpenSubtitlesFailure('refused');
    // L'hôte à utiliser vient de la réponse : on ne suit que ceux qui sont déclarés.
    const base = API_HOSTS.includes(reply.base_url) ? reply.base_url : API_HOSTS[0];
    const session = { user: username(), token, base, at: now() };
    try {
      await ctx.storage.set(SESSION_KEY, session);
    } catch {
      // Sans stockage, on se reconnecte à chaque fois.
    }
    return { ...session, fresh: true };
  }

  /** Jeton et hôte du compte : celui du stockage s'il est récent et du même compte, sinon une nouvelle connexion. */
  async function session({ renew = false } = {}) {
    if (!apiKey()) throw new OpenSubtitlesFailure('noKey');
    if (!username() || !password()) throw new OpenSubtitlesFailure('noAccount');
    if (!renew) {
      let kept;
      try {
        kept = await ctx.storage.get(SESSION_KEY);
      } catch {
        kept = undefined;
      }
      if (kept?.token && kept.user === username() && API_HOSTS.includes(kept.base) && now() - kept.at < SESSION_MS) return kept;
    }
    return login();
  }

  /** Un appel avec jeton ; un jeton gardé puis refusé est renouvelé une fois (il a pu expirer), jamais un jeton neuf. */
  async function authed(run) {
    let s = await session();
    try {
      return await run(s);
    } catch (err) {
      if (!(err instanceof OpenSubtitlesFailure) || err.kind !== 'refused' || s.fresh) throw err;
      s = await session({ renew: true });
      return run(s);
    }
  }

  return {
    /** Remet le compteur de délai à zéro : un client sert une recherche. */
    start() {
      deadline = now() + budget;
    },
    /** Sous-titres trouvés pour des paramètres de recherche : la liste `data` de la réponse. */
    async search(params) {
      const reply = await authed((s) => call(searchUrl(s.base, params), { token: s.token }));
      return Array.isArray(reply?.data) ? reply.data : [];
    },
    /** Adresse temporaire du fichier `.srt` d'un sous-titre (un téléchargement du compte). */
    async download(fileId) {
      const reply = await authed((s) =>
        call(`https://${s.base}${API_PATH}/download`, { method: 'POST', body: { file_id: fileId, sub_format: 'srt' }, token: s.token }),
      );
      const link = text(reply?.link);
      try {
        const u = new URL(link);
        return u.protocol === 'https:' && !u.username && LINK_HOSTS.includes(u.hostname) ? link : null;
      } catch {
        return null;
      }
    },
  };
}
