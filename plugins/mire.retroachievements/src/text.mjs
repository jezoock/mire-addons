// Comparaison de titres de jeux. Reprise de `mire.thegamesdb` (un plugin de code n'importe rien d'un autre plugin).

/** Minuscules sans accents (« Été » → « ete »). */
export const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Clé de comparaison de titres : « Tom & Jerry ! » → « tom and jerry ». */
export const titleKey = (s) =>
  fold(s)
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Retire les mentions entre parenthèses ou crochets : « Tetris (Europe) [!] » → « Tetris ». */
export const stripTags = (s) =>
  String(s)
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .trim();

// Extensions de fichiers de jeux, retirées d'un nom avant la recherche (« Tetris.gb » → « Tetris »).
const ROM_EXTENSION = /\.(zip|7z|rar|nes|sfc|smc|gb|gbc|gba|n64|z64|v64|nds|3ds|cia|iso|cue|bin|gcm|rvz|wbfs|md|gen|smd|sms|gg|pce|a26|ngp|ngc|chd|pbp|cso)$/i;

/** Article remis devant (« Legend of Zelda, The: Link's Awakening » → « The Legend of Zelda: Link's Awakening »). */
export const articleFirst = (s) => String(s || '').replace(/^(.+?), (The|A|An)\b(.*)$/i, (_, main, article, rest) => `${article} ${main}${rest}`);

/**
 * Titre à chercher d'après le nom d'un jeu : sans extension, sans mentions de région, l'article remis devant
 * (« Legend of Zelda, The - A Link to the Past (USA).sfc » → « The Legend of Zelda A Link to the Past »).
 */
export function searchTerm(name) {
  const bare = stripTags(String(name || '').replace(ROM_EXTENSION, ''));
  return articleFirst(bare)
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ressemblance d'un titre avec la recherche : identique > commence par > contient > contenu dans la recherche > 0. */
export function titleScore(title, query) {
  const t = titleKey(title);
  const q = titleKey(query);
  if (!t || !q) return 0;
  if (t === q) return 3;
  if (t.startsWith(`${q} `) || q.startsWith(`${t} `)) return 1.5;
  if (t.includes(q)) return 1;
  if (q.includes(t)) return 0.8;
  return 0;
}

/** Classe des résultats d'après leur titre ; l'ordre d'origine (celui du service) départage. */
export function rankByTitle(list, query, getTitle) {
  return list
    .map((x, i) => ({ x, score: titleScore(getTitle(x), query), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.x);
}

/** Le résultat le plus proche de la recherche, ou `undefined` s'aucun ne lui ressemble (mieux vaut rien qu'un autre jeu). */
export function bestByTitle(list, query, getTitle) {
  const best = rankByTitle(list, query, getTitle)[0];
  return best && titleScore(getTitle(best), query) >= 0.8 ? best : undefined;
}
