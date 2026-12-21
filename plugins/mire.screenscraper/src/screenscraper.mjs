/**
 * Client de l'API ScreenScraper v2 (https://api.screenscraper.fr/api2/), par le client HTTP du contexte (seuls les hôtes
 * déclarés sont joignables).
 *
 * Identifiants, tous saisis dans les réglages du plugin (aucun n'est dans le dépôt) :
 *  - le compte de l'utilisateur (`login`, `password`, secret), facultatif mais recommandé : il donne les limites d'un
 *    membre ;
 *  - les identifiants de développeur (`devId`, `devPassword`, secret) : l'API refuse toute requête qui n'en porte pas,
 *    et ils ne peuvent pas être publiés ici (ils sont à la charge de l'utilisateur, voir la description du plugin).
 *
 * L'API les lit dans l'adresse (paramètres `devid`, `devpassword`, `ssid`, `sspassword`) : l'adresse est donc
 * confidentielle. Elle n'apparaît dans aucun message ni aucun journal : les erreurs rendues sont des textes du plugin
 * (`SsFailure`), jamais celles du client HTTP. Les adresses d'images rendues à Mire ne portent jamais le compte de
 * l'utilisateur, seulement (quand le service l'exige pour servir un média) les identifiants de développeur.
 */
import { translator } from './texts.mjs';

export const SS_API = 'https://api.screenscraper.fr/api2';
/** Nom du logiciel déclaré à ScreenScraper (paramètre `softname`). */
export const SOFTNAME = 'Mire';
/** Hôtes des images : ceux de `permissions.hosts` (un test le vérifie). */
export const IMAGE_HOSTS = ['api.screenscraper.fr', 'www.screenscraper.fr'];
/** Paramètres d'identification : jamais gardés dans une adresse d'image venue du service. */
const CREDENTIAL_PARAMS = ['devid', 'devpassword', 'softname', 'ssid', 'sspassword'];
const MEDIA_ROUTE = /^\/api2\/mediaJeu\.php$/i;
const IMAGE_FORMATS = /^(png|jpe?g|gif|webp)$/i;

const TIMEOUT = 20000;

/** Échec attendu (ScreenScraper injoignable, identifiants refusés…) : `message` est un texte pour l'utilisateur. */
export class SsFailure extends Error {
  constructor(message, { credentials = false } = {}) {
    super(message);
    this.name = 'SsFailure';
    this.credentials = credentials;
  }
}

/** Adresse d'une route (identifiants compris : à ne jamais montrer) ; les paramètres vides ou absents sont omis. */
export function ssUrl(route, params, creds) {
  const url = new URL(`${SS_API}/${route}`);
  const set = (k, v) => {
    if (v !== '' && v != null) url.searchParams.set(k, String(v));
  };
  set('devid', creds?.devId);
  set('devpassword', creds?.devPassword);
  set('softname', SOFTNAME);
  set('output', 'json');
  if (creds?.login && creds?.password) {
    set('ssid', creds.login);
    set('sspassword', creds.password);
  }
  for (const [k, v] of Object.entries(params ?? {})) set(k, v);
  return url.toString();
}

/**
 * Adresse `https:` d'une image d'un hôte déclaré, sinon `null` (Mire n'accepte que celles-là). Les identifiants que le
 * service aurait mis dans l'adresse sont retirés ; pour le chemin des médias de l'API (`mediaJeu.php`), qui ne répond
 * qu'avec des identifiants de développeur, ce sont ceux des réglages (`dev`) qui sont remis, jamais le compte de
 * l'utilisateur. Sans `dev`, une adresse qui en demande est écartée (c'est le cas d'une vignette de la liste des
 * candidats, que l'interface montre telle quelle).
 */
export function imageUrl(value, dev) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim().replace(/^http:\/\//i, 'https://'));
    if (url.protocol !== 'https:' || url.username || url.password || !IMAGE_HOSTS.includes(url.hostname)) return null;
    for (const k of [...url.searchParams.keys()]) if (CREDENTIAL_PARAMS.includes(k.toLowerCase())) url.searchParams.delete(k);
    if (MEDIA_ROUTE.test(url.pathname)) {
      if (!dev?.devId || !dev?.devPassword) return null;
      url.searchParams.set('devid', dev.devId);
      url.searchParams.set('devpassword', dev.devPassword);
      url.searchParams.set('softname', SOFTNAME);
    }
    return url.toString();
  } catch {
    return null;
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Client ScreenScraper d'un plugin : réglages relus à chaque requête. `sleep` : l'attente avant un nouvel essai (tests). */
export function createScreenScraper(ctx, { sleep = pause } = {}) {
  const t = translator(ctx.locale);
  const setting = (key) => {
    const v = ctx.settings.get(key);
    return typeof v === 'string' ? v.trim() : '';
  };
  const creds = () => ({ devId: setting('devId'), devPassword: setting('devPassword'), login: setting('login'), password: setting('password') });

  async function once(url) {
    try {
      return await ctx.http.request(url, { headers: { accept: 'application/json' }, timeout: TIMEOUT });
    } catch {
      // Le message du client HTTP n'est pas repris : il est technique (et en anglais), et citerait l'adresse (donc les identifiants).
      throw new SsFailure(t('unreachable'));
    }
  }

  return {
    t,
    hasDev: () => {
      const c = creds();
      return c.devId !== '' && c.devPassword !== '';
    },
    /** Identifiants de développeur pour les adresses d'images ; `null` s'ils manquent. */
    dev: () => {
      const { devId, devPassword } = creds();
      return devId && devPassword ? { devId, devPassword } : null;
    },
    /** JSON d'une route ; `null` pour « rien trouvé » (404). Lève `SsFailure` (message pour l'utilisateur) sinon. */
    async get(route, params = {}) {
      const c = creds();
      if (!c.devId || !c.devPassword) throw new SsFailure(t('noDev'), { credentials: true });
      const url = ssUrl(route, params, c);
      let res = await once(url);
      if (res.status === 429) {
        await sleep(1500); // trop de requêtes à la fois : un seul nouvel essai
        res = await once(url);
        if (res.status === 429) throw new SsFailure(t('busy'));
      }
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) throw new SsFailure(t('credentialsRefused'), { credentials: true });
      if (res.status === 430 || res.status === 431) throw new SsFailure(t('quota'));
      if (res.status === 423) throw new SsFailure(t('closed'));
      if (res.status < 200 || res.status > 299) throw new SsFailure(t('status', { status: res.status }));
      try {
        return JSON.parse(res.text);
      } catch {
        throw new SsFailure(t('unreachable'));
      }
    },
  };
}

/** Exécute `run` ; un échec attendu devient `{ failure }` (le contrat de Mire), le reste est relancé. */
export async function orFailure(run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof SsFailure) return { failure: err.message };
    throw err;
  }
}

export { IMAGE_FORMATS };
