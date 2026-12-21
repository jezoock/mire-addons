// Messages du plugin montrés par Mire (bilan d'une récupération, erreurs, état de la connexion). Ce sont ceux de la
// section `trakt` de i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas
// les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'films et séries (Trakt non configuré)',
    needSync: 'Activez la synchronisation dans les réglages du plugin Trakt pour chercher les films et séries.',
    noKey: 'Saisissez l’identifiant et le secret de votre application Trakt dans les réglages du plugin Trakt.',
    keyRefused: 'Application Trakt refusée. Vérifiez l’identifiant et le secret dans les réglages du plugin Trakt.',
    unreachable: 'Trakt est injoignable. Vérifiez la connexion Internet.',
    busy: 'Trakt reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'Trakt a répondu avec le code {status}.',
    series: 'Série',
    movie: 'Film',
    watched: 'Vu sur Trakt',
    connecting: 'Connexion à Trakt…',
    enterCode: 'Ouvrez {url} et saisissez le code {code} pour relier votre compte Trakt.',
    connected: 'Compte Trakt relié.',
    codeExpired: 'Le code a expiré. Désactivez puis réactivez la synchronisation pour en obtenir un nouveau.',
    codeDenied: 'Autorisation refusée sur Trakt. Désactivez puis réactivez la synchronisation pour réessayer.',
    reconnect: 'La connexion à Trakt a expiré. Désactivez puis réactivez la synchronisation pour vous reconnecter.',
  },
  en: {
    skipped: 'movies and series (Trakt not set up)',
    needSync: 'Turn on synchronisation in the Trakt plugin settings to look up movies and series.',
    noKey: 'Enter the ID and secret of your Trakt app in the Trakt plugin settings.',
    keyRefused: 'Trakt app refused. Check the ID and secret in the Trakt plugin settings.',
    unreachable: "Can't reach Trakt. Check your internet connection.",
    busy: 'Trakt is receiving too many requests right now. Try again in a moment.',
    status: 'Trakt responded with code {status}.',
    series: 'Series',
    movie: 'Movie',
    watched: 'Watched on Trakt',
    connecting: 'Connecting to Trakt…',
    enterCode: 'Open {url} and enter the code {code} to link your Trakt account.',
    connected: 'Trakt account linked.',
    codeExpired: 'The code has expired. Turn synchronisation off and on again to get a new one.',
    codeDenied: 'Authorisation refused on Trakt. Turn synchronisation off and on again to retry.',
    reconnect: 'The connection to Trakt has expired. Turn synchronisation off and on again to reconnect.',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
