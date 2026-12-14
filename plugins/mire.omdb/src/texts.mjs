// Messages du plugin montrés par Mire (bilan d'une récupération, erreurs). Ce sont ceux de la section `omdb` de
// i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le
// code les embarque.

const TEXTS = {
  fr: {
    skipped: 'films et séries (clé OMDb absente)',
    noKey: 'Ajoutez une clé OMDb dans les réglages du plugin OMDb pour chercher les films et séries.',
    keyRefused: 'Clé OMDb refusée. Vérifiez la clé (et que vous avez bien activé votre compte par le courriel d’OMDb) dans les réglages du plugin OMDb.',
    limit: 'La limite de demandes du jour de votre clé OMDb est atteinte. Réessayez demain.',
    unreachable: 'Le catalogue OMDb est injoignable. Vérifiez la connexion Internet.',
    status: 'OMDb a répondu avec le code {status}.',
    series: 'Série',
    movie: 'Film',
  },
  en: {
    skipped: 'films and series (no OMDb key)',
    noKey: 'Add an OMDb key in the OMDb plugin settings to look up films and series.',
    keyRefused: 'OMDb key refused. Check the key (and that you activated your account from the OMDb email) in the OMDb plugin settings.',
    limit: 'The daily request limit of your OMDb key has been reached. Try again tomorrow.',
    unreachable: "Can't reach the OMDb catalogue. Check your internet connection.",
    status: 'OMDb responded with code {status}.',
    series: 'Series',
    movie: 'Film',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
