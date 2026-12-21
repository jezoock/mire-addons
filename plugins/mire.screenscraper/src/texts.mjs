// Messages du plugin montrés par Mire. Ce sont ceux de la section `screenscraper` de i18n/fr.json et i18n/en.json (un
// test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'jeux (identifiants développeur ScreenScraper absents)',
    noDev: 'Ajoutez les identifiants développeur ScreenScraper dans les réglages du plugin ScreenScraper pour chercher les jeux.',
    credentialsRefused: 'ScreenScraper a refusé les identifiants. Vérifiez-les dans les réglages du plugin ScreenScraper.',
    quota: 'ScreenScraper : limite de requêtes du jour atteinte. Réessayez demain.',
    unreachable: 'ScreenScraper est injoignable. Vérifiez la connexion Internet.',
    busy: 'ScreenScraper reçoit trop de demandes. Réessayez dans un moment.',
    closed: 'Le service ScreenScraper est fermé pour le moment. Réessayez plus tard.',
    status: 'ScreenScraper a répondu avec le code {status}.',
  },
  en: {
    skipped: 'games (ScreenScraper developer credentials missing)',
    noDev: 'Add the ScreenScraper developer credentials in the ScreenScraper plugin settings to look up games.',
    credentialsRefused: 'ScreenScraper refused the credentials. Check them in the ScreenScraper plugin settings.',
    quota: 'ScreenScraper: daily request limit reached. Try again tomorrow.',
    unreachable: 'Can’t reach ScreenScraper. Check your internet connection.',
    busy: 'ScreenScraper is receiving too many requests. Try again in a moment.',
    closed: 'The ScreenScraper service is closed for now. Try again later.',
    status: 'ScreenScraper responded with code {status}.',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Langue de l'interface : `fr`, `fr-BE`… → français ; sinon anglais. */
export const langOf = (locale) => (/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en');

/** Traduction d'après la langue de l'interface. */
export function translator(locale) {
  const lang = langOf(locale);
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
