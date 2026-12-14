// Messages et genres du plugin montrés par Mire. Ce sont ceux de la section `igdb` de i18n/fr.json et i18n/en.json
// (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'jeux (identifiants IGDB absents)',
    noKey: 'Ajoutez l’identifiant et le secret de votre application Twitch dans les réglages du plugin IGDB pour chercher les jeux.',
    keyRefused: 'Identifiant ou secret Twitch refusé. Vérifiez-les dans les réglages du plugin IGDB.',
    unreachable: 'IGDB est injoignable. Vérifiez la connexion Internet.',
    busy: 'IGDB reçoit trop de demandes. Réessayez dans un moment.',
    status: 'IGDB a répondu avec le code {status}.',
    genres: {
      pointAndClick: 'Pointer et cliquer',
      fighting: 'Combat',
      shooter: 'Tir',
      music: 'Musique',
      platform: 'Plateformes',
      puzzle: 'Réflexion',
      racing: 'Course',
      rts: 'Stratégie en temps réel',
      rpg: 'Jeu de rôle',
      simulator: 'Simulation',
      sport: 'Sport',
      strategy: 'Stratégie',
      tbs: 'Stratégie au tour par tour',
      tactical: 'Tactique',
      hackAndSlash: 'Beat’em up',
      quiz: 'Quiz',
      pinball: 'Flipper',
      adventure: 'Aventure',
      indie: 'Indépendant',
      arcade: 'Arcade',
      visualNovel: 'Roman visuel',
      cardAndBoard: 'Cartes et plateau',
      moba: 'MOBA',
    },
  },
  en: {
    skipped: 'games (IGDB credentials missing)',
    noKey: 'Add your Twitch application’s client ID and secret in the IGDB plugin settings to look up games.',
    keyRefused: 'Twitch client ID or secret refused. Check them in the IGDB plugin settings.',
    unreachable: 'Can’t reach IGDB. Check your internet connection.',
    busy: 'IGDB is receiving too many requests. Try again in a moment.',
    status: 'IGDB responded with code {status}.',
    genres: {
      pointAndClick: 'Point-and-click',
      fighting: 'Fighting',
      shooter: 'Shooter',
      music: 'Music',
      platform: 'Platform',
      puzzle: 'Puzzle',
      racing: 'Racing',
      rts: 'Real Time Strategy',
      rpg: 'Role-playing (RPG)',
      simulator: 'Simulator',
      sport: 'Sport',
      strategy: 'Strategy',
      tbs: 'Turn-based strategy',
      tactical: 'Tactical',
      hackAndSlash: 'Hack and slash/Beat’em up',
      quiz: 'Quiz/Trivia',
      pinball: 'Pinball',
      adventure: 'Adventure',
      indie: 'Indie',
      arcade: 'Arcade',
      visualNovel: 'Visual Novel',
      cardAndBoard: 'Card & Board Game',
      moba: 'MOBA',
    },
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Genres d'IGDB (noms anglais, en minuscules) → clé de `genres`. */
export const GENRE_IDS = Object.freeze({
  'point-and-click': 'pointAndClick',
  fighting: 'fighting',
  shooter: 'shooter',
  music: 'music',
  platform: 'platform',
  puzzle: 'puzzle',
  racing: 'racing',
  'real time strategy (rts)': 'rts',
  'role-playing (rpg)': 'rpg',
  simulator: 'simulator',
  sport: 'sport',
  strategy: 'strategy',
  'turn-based strategy (tbs)': 'tbs',
  tactical: 'tactical',
  "hack and slash/beat 'em up": 'hackAndSlash',
  'quiz/trivia': 'quiz',
  pinball: 'pinball',
  adventure: 'adventure',
  indie: 'indie',
  arcade: 'arcade',
  'visual novel': 'visualNovel',
  'card & board game': 'cardAndBoard',
  moba: 'moba',
});

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  const t = (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  // Genre d'IGDB dans la langue de l'interface ; un genre inconnu est gardé tel quel.
  t.genre = (name) => {
    const id = GENRE_IDS[String(name || '').toLowerCase()];
    return id ? TEXTS[lang].genres[id] : String(name || '');
  };
  return t;
}
