/**
 * Lecture d'une entité de Wikidata (réponse de `wbgetentities`) : film ou série, année, et les numéros que fanart.tv
 * comprend. Les propriétés sont celles de Wikidata (https://www.wikidata.org/wiki/Wikidata:List_of_properties).
 */

// Classes (P31 « nature de l'élément ») : films et séries. Une sous-classe plus rare est reconnue par ses identifiants.
const SERIES_CLASSES = new Set(['Q5398426', 'Q117467246', 'Q1259759']); // série télévisée, série d'animation, mini-série
const FILM_CLASSES = new Set(['Q11424', 'Q202866', 'Q24862', 'Q226730', 'Q93204', 'Q24869']); // film, film d'animation, court métrage, film muet, documentaire, long métrage
const P = { instance: 'P31', imdb: 'P345', tmdbMovie: 'P4947', tmdbTv: 'P4983', tvdbSeries: 'P4835', published: 'P577', started: 'P580' };

/** Valeurs d'une propriété (déclarations non dépréciées, avec une vraie valeur). */
function values(entity, property) {
  const claims = entity?.claims?.[property];
  if (!Array.isArray(claims)) return [];
  return claims
    .filter((c) => c?.rank !== 'deprecated' && c?.mainsnak?.snaktype === 'value')
    .map((c) => c.mainsnak.datavalue?.value)
    .filter((v) => v !== undefined && v !== null);
}
const stringsOf = (entity, property) => values(entity, property).filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim());

/** `'series'`, `'movie'` ou `null` (ni l'un ni l'autre : une personne, un lieu, un livre…). */
export function kindOf(entity) {
  const classes = values(entity, P.instance).map((v) => v?.id);
  if (classes.some((c) => SERIES_CLASSES.has(c))) return 'series';
  if (classes.some((c) => FILM_CLASSES.has(c))) return 'movie';
  if (stringsOf(entity, P.tmdbTv).length || stringsOf(entity, P.tvdbSeries).length) return 'series';
  if (stringsOf(entity, P.tmdbMovie).length) return 'movie';
  return null;
}

/**
 * Numéros utilisables auprès de fanart.tv, dans l'ordre où l'on les essaie : pour un film, TMDB (`123`) puis IMDb
 * (`tt0123456`) ; pour une série, TheTVDB seulement (fanart.tv ne connaît pas les autres). Liste vide : introuvable.
 */
export function fanartIds(entity) {
  const digits = (s) => /^\d+$/.test(s);
  if (kindOf(entity) === 'series') return stringsOf(entity, P.tvdbSeries).filter(digits);
  return [...stringsOf(entity, P.tmdbMovie).filter(digits), ...stringsOf(entity, P.imdb).filter((s) => /^tt\d+$/.test(s))];
}

/** Année de première diffusion ou de sortie (la plus ancienne des dates), sinon vide. */
export function yearOf(entity) {
  const years = [...values(entity, P.started), ...values(entity, P.published)]
    .map((v) => /^[+-]?(\d{4})/.exec(String(v?.time ?? ''))?.[1])
    .filter(Boolean)
    .map(Number);
  return years.length ? String(Math.min(...years)) : '';
}

/** Texte d'un libellé ou d'une description dans l'une des langues, la première qui existe. */
export function labelIn(map, languages) {
  for (const l of languages) {
    const v = map?.[l]?.value;
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}
