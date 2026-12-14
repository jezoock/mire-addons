/**
 * Compte Trakt de l'utilisateur, par l'autorisation « code d'appareil » (https://trakt.docs.apiary.io/#reference/authentication-devices) :
 * à l'activation de la synchronisation, le plugin demande un code à Trakt et l'écrit dans le réglage `connection` (texte
 * que l'écran Réglages montre) ; l'utilisateur le saisit sur trakt.tv, et le plugin, qui interroge Trakt à intervalle
 * régulier, reçoit alors ses jetons. Les jetons restent dans le stockage du plugin (`ctx.storage`), jamais dans un
 * réglage, un journal ou un message. À la désactivation de la synchronisation, le jeton est révoqué chez Trakt puis
 * oublié.
 */
import { TraktFailure } from './trakt.mjs';

const STORE = 'tokens';
const DAY = 24 * 3600 * 1000;
/** Échecs de connexion de suite qui arrêtent l'attente du code. */
const MAX_FAILURES = 5;
const ACTIVATE = 'https://trakt.tv/activate';

const clamp = (n, min, max, fallback) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.min(Math.max(Number(n), min), max) : fallback);

/** Jetons d'après la réponse de Trakt (`access_token`, `refresh_token`, `created_at`, `expires_in`), ou `null`. */
export function tokensFrom(json, now) {
  if (typeof json?.access_token !== 'string' || !json.access_token || typeof json.refresh_token !== 'string' || !json.refresh_token) return null;
  const created = Number(json.created_at);
  const life = clamp(json.expires_in, 60, 365 * 24 * 3600, 24 * 3600);
  return { access: json.access_token, refresh: json.refresh_token, expires: (Number.isFinite(created) && created > 0 ? created * 1000 : now()) + life * 1000 };
}

/** Adresse à montrer à l'utilisateur : celle de Trakt si elle est en `https:` sur trakt.tv, sinon celle de l'activation. */
function activationUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && (url.hostname === 'trakt.tv' || url.hostname.endsWith('.trakt.tv')) ? url.toString() : ACTIVATE;
  } catch {
    return ACTIVATE;
  }
}

export function createAccount(ctx, api, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const { t } = api;
  let tokens; // `undefined` : pas encore lus du stockage
  let run = 0; // numéro de la connexion en cours ; le changer l'abandonne
  let refreshing = null;

  async function load() {
    if (tokens === undefined) {
      const saved = await ctx.storage.get(STORE);
      tokens = saved && typeof saved.access === 'string' && typeof saved.refresh === 'string' && Number.isFinite(saved.expires) ? saved : null;
    }
    return tokens;
  }
  async function save(value) {
    tokens = value;
    if (value) await ctx.storage.set(STORE, value);
    else await ctx.storage.delete(STORE);
  }
  /** Texte d'état montré dans les réglages (écrit seulement s'il change). */
  async function status(text) {
    if (ctx.settings.get('connection') === text) return;
    try {
      await ctx.settings.set('connection', text);
    } catch {
      // Réglage non écrit : l'état n'est pas montré, la connexion continue.
    }
  }
  const credentials = () => ({ client_id: api.setting('clientId'), client_secret: api.setting('clientSecret') });

  /** Attente du code saisi sur trakt.tv, jusqu'à son expiration ou jusqu'à ce que la connexion soit abandonnée. */
  async function connect() {
    const id = ++run;
    const alive = () => run === id && api.ready();
    if (!api.ready()) {
      if (api.enabled()) await status(t('noKey'));
      return;
    }
    await status(t('connecting'));
    let failures = 0;
    let issued;
    try {
      const res = await api.request('POST', '/oauth/device/code', { body: { client_id: credentials().client_id } });
      if (res.status === 401 || res.status === 403) return await status(t('keyRefused'));
      if (res.status !== 200 || typeof res.json?.device_code !== 'string' || typeof res.json?.user_code !== 'string') return await status(t('status', { status: res.status }));
      issued = res.json;
    } catch (err) {
      if (!(err instanceof TraktFailure)) throw err;
      return await status(err.message);
    }
    if (!alive()) return;
    await status(t('enterCode', { url: activationUrl(issued.verification_url), code: issued.user_code }));
    let wait = clamp(issued.interval, 1, 60, 5) * 1000;
    const deadline = now() + clamp(issued.expires_in, 30, 3600, 600) * 1000;
    while (alive()) {
      await sleep(wait);
      if (!alive()) return;
      if (now() > deadline) return await status(t('codeExpired'));
      let res;
      try {
        res = await api.request('POST', '/oauth/device/token', { body: { code: issued.device_code, ...credentials() }, patient: false });
      } catch (err) {
        if (!(err instanceof TraktFailure)) throw err;
        if (++failures >= MAX_FAILURES) return await status(err.message);
        continue;
      }
      if (res.status === 200) {
        const got = tokensFrom(res.json, now);
        if (!got) return await status(t('status', { status: res.status }));
        await save(got);
        return await status(t('connected'));
      }
      if (res.status === 400) failures = 0; // pas encore saisi
      else if (res.status === 429) wait += 5000; // trop souvent : on ralentit
      else if (res.status === 418) return await status(t('codeDenied'));
      else if (res.status === 404 || res.status === 409 || res.status === 410) return await status(t('codeExpired'));
      else if (++failures >= MAX_FAILURES) return await status(t('status', { status: res.status }));
    }
  }

  /** Synchronisation activée : relie le compte s'il ne l'est pas. */
  async function start() {
    if (!api.enabled()) return;
    if (await load()) {
      run++;
      return await status(t('connected'));
    }
    return connect();
  }

  /** Synchronisation désactivée : connexion abandonnée, jeton révoqué chez Trakt (au mieux) puis oublié. */
  async function stop() {
    run++;
    const current = await load();
    await save(null);
    if (current && api.hasCredentials()) {
      try {
        await api.request('POST', '/oauth/revoke', { body: { token: current.access, ...credentials() }, force: true, timeout: 8000 });
      } catch {
        // Trakt injoignable : le jeton est oublié ici ; il expirera de lui-même.
      }
    }
    await status('');
  }

  /** L'application a changé : les jetons de l'ancienne ne servent plus. */
  async function reset() {
    run++;
    await save(null);
    await status('');
    return start();
  }

  /** Jeton d'accès valable (renouvelé s'il expire dans moins d'un jour), ou `null` : synchronisation éteinte ou compte non relié. */
  async function accessToken() {
    if (!api.enabled()) return null;
    const current = await load();
    if (!current) return null;
    if (current.expires - now() > DAY) return current.access;
    refreshing ??= refresh(current).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function refresh(current) {
    const still = () => (current.expires > now() ? current.access : null);
    let res;
    try {
      res = await api.request('POST', '/oauth/token', {
        body: { refresh_token: current.refresh, ...credentials(), redirect_uri: 'urn:ietf:wg:oauth:2.0:oob', grant_type: 'refresh_token' },
        timeout: 12000,
      });
    } catch (err) {
      if (err instanceof TraktFailure) return still();
      throw err;
    }
    const got = res.status === 200 ? tokensFrom(res.json, now) : null;
    if (got) {
      await save(got);
      return got.access;
    }
    // Refusé (jeton révoqué sur trakt.tv, application changée) : il faudra relier le compte de nouveau.
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      await save(null);
      await status(t('reconnect'));
      return null;
    }
    return still();
  }

  return { start, stop, reset, accessToken, connected: async () => (await load()) !== null };
}
