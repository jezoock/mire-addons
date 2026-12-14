// Messages et genres du plugin montrés par Mire. Ce sont ceux de la section `thegamesdb` de i18n/fr.json et
// i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'jeux (clé TheGamesDB absente)',
    noKey: 'Ajoutez une clé d’API TheGamesDB dans les réglages du plugin TheGamesDB pour chercher les jeux.',
    keyRefused: 'Clé TheGamesDB refusée, ou limite mensuelle atteinte. Vérifiez la clé dans les réglages du plugin TheGamesDB.',
    unreachable: 'TheGamesDB est injoignable. Vérifiez la connexion Internet.',
    busy: 'TheGamesDB reçoit trop de demandes. Réessayez dans un moment.',
    status: 'TheGamesDB a répondu avec le code {status}.',
    genres: {
      action: 'Action',
      adventure: 'Aventure',
      construction: 'Construction et gestion',
      rolePlaying: 'Jeu de rôle',
      puzzle: 'Réflexion',
      strategy: 'Stratégie',
      racing: 'Course',
      shooter: 'Tir',
      lifeSimulation: 'Simulation de vie',
      fighting: 'Combat',
      sports: 'Sport',
      sandbox: 'Bac à sable',
      flightSimulator: 'Simulation de vol',
      mmo: 'Jeu en ligne massif',
      platform: 'Plateformes',
      stealth: 'Infiltration',
      music: 'Musique',
      horror: 'Horreur',
      vehicleSimulation: 'Simulation de véhicules',
      boardGame: 'Jeu de plateau',
      education: 'Éducatif',
      family: 'Famille',
      party: 'Jeu de société',
      quiz: 'Quiz',
    },
  },
  en: {
    skipped: 'games (TheGamesDB key missing)',
    noKey: 'Add a TheGamesDB API key in the TheGamesDB plugin settings to look up games.',
    keyRefused: 'TheGamesDB key refused, or monthly limit reached. Check the key in the TheGamesDB plugin settings.',
    unreachable: 'Can’t reach TheGamesDB. Check your internet connection.',
    busy: 'TheGamesDB is receiving too many requests. Try again in a moment.',
    status: 'TheGamesDB responded with code {status}.',
    genres: {
      action: 'Action',
      adventure: 'Adventure',
      construction: 'Construction and management',
      rolePlaying: 'Role-playing',
      puzzle: 'Puzzle',
      strategy: 'Strategy',
      racing: 'Racing',
      shooter: 'Shooter',
      lifeSimulation: 'Life simulation',
      fighting: 'Fighting',
      sports: 'Sports',
      sandbox: 'Sandbox',
      flightSimulator: 'Flight simulator',
      mmo: 'MMO',
      platform: 'Platform',
      stealth: 'Stealth',
      music: 'Music',
      horror: 'Horror',
      vehicleSimulation: 'Vehicle simulation',
      boardGame: 'Board game',
      education: 'Education',
      family: 'Family',
      party: 'Party',
      quiz: 'Quiz',
    },
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Genres de TheGamesDB (noms anglais, en minuscules) → clé de `genres`. */
export const GENRE_IDS = Object.freeze({
  action: 'action',
  adventure: 'adventure',
  'construction and management simulation': 'construction',
  'role-playing': 'rolePlaying',
  puzzle: 'puzzle',
  strategy: 'strategy',
  racing: 'racing',
  shooter: 'shooter',
  'life simulation': 'lifeSimulation',
  fighting: 'fighting',
  sports: 'sports',
  sandbox: 'sandbox',
  'flight simulator': 'flightSimulator',
  mmo: 'mmo',
  platform: 'platform',
  stealth: 'stealth',
  music: 'music',
  horror: 'horror',
  'vehicle simulation': 'vehicleSimulation',
  'board game': 'boardGame',
  education: 'education',
  family: 'family',
  party: 'party',
  quiz: 'quiz',
});

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  const t = (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  // Genre de TheGamesDB dans la langue de l'interface ; un genre inconnu est gardé tel quel.
  t.genre = (name) => {
    const id = GENRE_IDS[String(name || '').toLowerCase()];
    return id ? TEXTS[lang].genres[id] : String(name || '');
  };
  return t;
}
