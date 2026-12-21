/**
 * Programme de la télévision d'après un guide XMLTV (contribution `metadata` de nature `tv`, contrat `TvGuideProvider`).
 * L'utilisateur donne l'adresse du guide (réglage `url` : Mire l'accorde au plugin, qui ne déclare aucun hôte).
 *
 * Mire désactive un plugin dont une réponse tarde plus de 15 secondes, et un gros guide peut prendre plus longtemps :
 * le téléchargement se fait à part, et `guide` ne l'attend que quelques secondes. S'il n'est pas fini, elle répond
 * « en cours » ; Mire redemande peu après. `guide` ne lève jamais d'erreur.
 */
import { matchTvChannels, TV_GUIDE_LIMITS } from '@mire/plugin-sdk';
import { clearCache, fingerprint, loadCache, saveCache } from './cache.mjs';
import { downloadGuide } from './download.mjs';
import { translator } from './texts.mjs';

export const TIMING = Object.freeze({
  /** Attente du téléchargement par une demande de Mire. */
  wait: 8000,
  /** Âge au-delà duquel le guide est retéléchargé, et fenêtre gardée à chaque téléchargement. */
  refresh: 12 * 3600 * 1000,
  window: 48 * 3600 * 1000,
  /** Nouvel essai après un échec, ou quand le guide reçu n'a rien à venir. */
  retry: 5 * 60 * 1000,
  outdated: 3600 * 1000,
});

/** Le guide a-t-il encore une émission qui n'est pas finie ? */
const current = (guide, at) => !!guide && guide.lastEnd > at;

/** Prochain téléchargement d'un guide reçu à `fetchedAt` : au rythme habituel, ou dès qu'il n'a plus rien à venir. */
const nextRefresh = (guide, fetchedAt) => Math.min(fetchedAt + TIMING.refresh, Math.max(guide.lastEnd, fetchedAt + TIMING.retry));

function indexed({ channels, partial }, fetchedAt) {
  let lastEnd = 0;
  for (const c of channels) for (const p of c.programmes) if (p[1] > lastEnd) lastEnd = p[1];
  return { channels, partial, fetchedAt, lastEnd, byId: new Map(channels.map((c) => [c.id, c])) };
}

/** Réponse au contrat : les prochaines émissions des chaînes retrouvées dans le guide. */
function answer(asked, guide, at) {
  const out = [];
  for (const [ref, id] of matchTvChannels(asked, guide.channels)) {
    const programmes = [];
    for (const [start, end, title, description] of guide.byId.get(id).programmes) {
      if (end <= at) continue;
      programmes.push(description ? { title, start, end, description } : { title, start, end });
      if (programmes.length >= TV_GUIDE_LIMITS.programmes) break;
    }
    if (programmes.length) out.push({ ref, programmes });
  }
  return { channels: out };
}

export default function createProvider(ctx, { now = Date.now, wait = TIMING.wait } = {}) {
  const t = translator(ctx.locale);
  const language = String(ctx.locale || 'en').toLowerCase().split('-')[0];
  // État du guide de l'adresse actuelle ; remplacé en entier quand l'adresse change.
  let state = null;

  const address = () => String(ctx.settings.get('guide') ?? '').trim();

  function stateFor(url) {
    const source = fingerprint(`${language}\n${url}`);
    if (state?.source === source) return state;
    state = { source, url, guide: null, failure: null, next: 0, pending: null, restored: null };
    return state;
  }

  /** Guide gardé du lancement précédent, lu une fois. */
  function restore(s) {
    s.restored ??= loadCache(ctx.storage, s.source)
      .then((saved) => {
        if (!saved || s.guide) return;
        s.guide = indexed(saved, saved.fetchedAt);
        // Gardé en partie ou dépassé : retéléchargé tout de suite.
        s.next = saved.partial || !current(s.guide, now()) ? 0 : nextRefresh(s.guide, saved.fetchedAt);
      })
      .catch(() => ctx.log.warn('Guide gardé illisible.'));
    return s.restored;
  }

  /** Message d'un échec, sans l'adresse ni le détail de l'erreur (ils peuvent porter une clé personnelle). */
  function message(err) {
    if (err?.reason) return t(err.reason, { status: err.status });
    if (err?.code === 'refused') return t('redirected');
    if (err?.code === 'too-large') return t('tooBig');
    return t('unreachable');
  }

  async function download(s) {
    try {
      const at = now();
      const read = await downloadGuide(ctx.http, s.url, { from: at, until: at + TIMING.window, language });
      // L'adresse a changé pendant le téléchargement : ce guide n'intéresse plus personne.
      if (state !== s) return;
      const received = indexed(read, at);
      if (!current(received, at)) {
        // Guide vide ou dépassé : celui qu'on avait reste, s'il a encore des émissions à venir.
        s.failure = t('outdated');
        s.next = at + TIMING.outdated;
        ctx.log.warn(s.failure);
        return;
      }
      s.guide = received;
      s.failure = null;
      s.next = nextRefresh(received, at);
      // Écrit à part : la réponse n'attend pas, et un stockage plein ne fait rien perdre en mémoire.
      saveCache(ctx.storage, { source: s.source, fetchedAt: at, ...read }).catch(() => ctx.log.warn('Le guide n’a pas pu être gardé.'));
    } catch (err) {
      if (state !== s) return;
      s.failure = message(err);
      s.next = now() + TIMING.retry;
      ctx.log.warn(s.failure);
    }
  }

  /** Lance le téléchargement s'il est temps (un seul à la fois) ; rend celui en cours. */
  function refresh(s) {
    if (!s.pending && now() >= s.next) {
      s.pending = download(s).finally(() => {
        s.pending = null;
      });
    }
    return s.pending;
  }

  /** Attend `promise`, `wait` millisecondes au plus. */
  async function patiently(promise) {
    let timer;
    await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(resolve, wait);
      }),
    ]);
    clearTimeout(timer);
  }

  async function guide(channels) {
    const url = address();
    if (!url) return { failure: t('noAddress') };
    const s = stateFor(url);
    await restore(s);
    const loading = refresh(s);
    // Un guide à jour répond tout de suite, pendant que le suivant arrive.
    if (loading && (!current(s.guide, now()) || s.guide.partial)) await patiently(loading);
    if (current(s.guide, now())) return answer(channels, s.guide, now());
    return { failure: s.failure ?? t(s.pending ? 'loading' : 'outdated') };
  }

  ctx.settings.onChange((key) => {
    if (key !== 'guide' || address()) return;
    // Adresse vidée : le guide gardé ne sert plus.
    state = null;
    clearCache(ctx.storage).catch(() => {});
  });

  return {
    id: 'xmltv',
    kinds: ['tv'],
    async guide(channels) {
      try {
        return await guide(Array.isArray(channels) ? channels : []);
      } catch {
        ctx.log.warn(t('invalid'));
        return { failure: t('invalid') };
      }
    },
  };
}
