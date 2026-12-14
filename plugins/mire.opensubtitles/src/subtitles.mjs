/**
 * Sous-titres en ligne (contribution `subtitles`, id `opensubtitles`) : à l'ouverture d'une vidéo, cherche sur
 * OpenSubtitles d'après le nom du fichier (titre, année, saison, épisode) et rend les adresses des meilleurs
 * sous-titres dans les langues voulues ; Mire les télécharge lui-même, les convertit et les affiche comme du texte.
 *
 * Chaque sous-titre rendu est un téléchargement du compte (limité par jour chez OpenSubtitles) : le réglage `count`
 * borne leur nombre, et le résultat d'une vidéo est gardé une demi-heure dans le stockage du plugin pour ne pas
 * recompter à chaque ouverture. Aucune erreur n'est levée pour une panne du service (clé ou compte absents ou
 * refusés, limite atteinte, injoignable) : `find` rend `[]`, et le journal dit seulement de quel genre de panne il
 * s'agit. Le plugin ne lit pas la vidéo (pas de permission `folders`) : le nom du fichier suffit à la recherche.
 */
import { fileNameOf, parseName } from './names.mjs';
import { createClient, OpenSubtitlesFailure } from './opensubtitles.mjs';

const CACHE_KEY = 'cache';
const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 20;
const LANGUAGES_MAX = 5;
const COUNTS = [1, 2, 3, 5];
const LANG_RE = /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/;

/** Langues voulues : le réglage (`fr,en`), ou celle de l'interface pour `auto` ; minuscules, sans doublon. */
export function wantedLanguages(setting, locale) {
  const raw = typeof setting === 'string' ? setting.trim() : '';
  const list = !raw || raw.toLowerCase() === 'auto' ? [String(locale || 'en').split(/[-_]/)[0]] : raw.split(/[\s,;]+/);
  const out = [];
  for (const l of list.map((x) => x.toLowerCase())) if (LANG_RE.test(l) && !out.includes(l)) out.push(l);
  return out.slice(0, LANGUAGES_MAX).length ? out.slice(0, LANGUAGES_MAX) : ['en'];
}

/** Nombre de sous-titres voulus : l'une des valeurs du réglage, 3 sinon. */
export function wantedCount(setting) {
  const n = Number(setting);
  return COUNTS.includes(n) ? n : 3;
}

/** Paramètres de recherche d'une vidéo, d'après son nom. */
export function searchParams(parsed, languages) {
  const episode = parsed.season != null;
  return {
    ai_translated: 'exclude',
    episode_number: episode ? parsed.episode : '',
    foreign_parts_only: 'exclude',
    languages: languages.join(','),
    machine_translated: 'exclude',
    query: parsed.title.toLowerCase(),
    season_number: episode ? parsed.season : '',
    type: episode ? 'episode' : parsed.year ? 'movie' : '',
    year: episode ? '' : (parsed.year ?? ''),
  };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Sous-titres exploitables d'une réponse de recherche : un seul fichier, une langue demandée ; les meilleurs d'abord. */
export function candidates(data, languages) {
  const out = [];
  for (const item of Array.isArray(data) ? data : []) {
    const a = item?.attributes;
    const files = Array.isArray(a?.files) ? a.files : [];
    const fileId = num(files[0]?.file_id);
    // Un sous-titre en plusieurs fichiers (un par disque) ne s'ajoute pas tel quel à une vidéo.
    if (!a || files.length !== 1 || !fileId) continue;
    const lang = typeof a.language === 'string' ? a.language : '';
    const rank = languages.findIndex((l) => lang.toLowerCase() === l || lang.toLowerCase().startsWith(`${l}-`));
    if (rank < 0) continue;
    out.push({
      fileId,
      lang,
      rank,
      trusted: a.from_trusted === true,
      downloads: num(a.download_count),
      release: typeof a.release === 'string' ? a.release : '',
      hearingImpaired: a.hearing_impaired === true,
    });
  }
  const better = (x, y) => Number(y.trusted) - Number(x.trusted) || y.downloads - x.downloads || x.fileId - y.fileId;
  return out.sort(better);
}

/** Choisit `count` sous-titres : le meilleur de chaque langue (dans l'ordre demandé), puis les deuxièmes… */
export function pick(list, languages, count) {
  const byLang = languages.map((_, rank) => list.filter((c) => c.rank === rank));
  const out = [];
  for (let round = 0; out.length < count; round++) {
    const before = out.length;
    for (const group of byLang) if (group[round] && out.length < count) out.push(group[round]);
    if (out.length === before) break;
  }
  return out;
}

const labelOf = (c) => ['OpenSubtitles', c.release.replace(/\s+/g, ' ').trim().slice(0, 100), c.hearingImpaired ? 'SDH' : ''].filter(Boolean).join(' · ');

export default function createSubtitles(ctx, { now = Date.now, budget } = {}) {
  const client = createClient(ctx, { now, ...(budget ? { budget } : {}) });

  async function cached(signature) {
    try {
      const entry = (await ctx.storage.get(CACHE_KEY))?.[signature];
      return entry && now() - entry.at < CACHE_MS && Array.isArray(entry.found) ? entry.found : null;
    } catch {
      return null;
    }
  }

  async function remember(signature, found) {
    try {
      const all = (await ctx.storage.get(CACHE_KEY)) ?? {};
      const fresh = Object.entries(all).filter(([, e]) => e && now() - e.at < CACHE_MS);
      fresh.push([signature, { at: now(), found }]);
      await ctx.storage.set(CACHE_KEY, Object.fromEntries(fresh.slice(-CACHE_MAX)));
    } catch {
      // Sans stockage, rien n'est gardé.
    }
  }

  return {
    id: 'opensubtitles',
    async find(videoPath) {
      if (typeof videoPath !== 'string' || !videoPath) return [];
      const parsed = parseName(fileNameOf(videoPath));
      if (!parsed.title) return [];
      const languages = wantedLanguages(ctx.settings.get('languages'), ctx.locale);
      const count = wantedCount(ctx.settings.get('count'));
      const account = typeof ctx.settings.get('username') === 'string' ? ctx.settings.get('username').trim() : '';
      const signature = JSON.stringify([parsed, languages, count, account]);
      const kept = await cached(signature);
      if (kept) return kept;

      client.start();
      try {
        const chosen = pick(candidates(await client.search(searchParams(parsed, languages)), languages), languages, count);
        const links = await Promise.allSettled(chosen.map((c) => client.download(c.fileId)));
        const found = [];
        links.forEach((r, i) => {
          if (r.status === 'fulfilled' && r.value) found.push({ url: r.value, lang: chosen[i].lang, label: labelOf(chosen[i]) });
          else if (r.status === 'rejected') ctx.log.warn(`téléchargement refusé (${r.reason?.kind ?? 'erreur'})`);
        });
        if (found.length) await remember(signature, found);
        return found;
      } catch (err) {
        if (!(err instanceof OpenSubtitlesFailure)) throw err;
        // Pas de clé, compte refusé, limite du jour, service injoignable : pas de sous-titres, et la raison au journal.
        ctx.log.info(`pas de sous-titres (${err.kind}${err.status ? ` ${err.status}` : ''})`);
        return [];
      }
    },
  };
}
