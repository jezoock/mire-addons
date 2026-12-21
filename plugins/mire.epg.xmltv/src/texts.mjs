// Messages du plugin écrits dans son journal par Mire. Ce sont ceux de la section `guide` de i18n/fr.json et
// i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    noAddress: 'Aucune adresse de guide : saisissez-la dans les Réglages.',
    loading: 'Le guide est en cours de téléchargement.',
    unreachable: 'Le guide est injoignable. Vérifiez la connexion et l’adresse.',
    status: 'Le serveur du guide a répondu avec le code {status}.',
    redirected: 'L’adresse du guide renvoie vers un autre site : saisissez l’adresse finale.',
    tooBig: 'Le guide est trop gros.',
    invalid: 'Cette adresse ne donne pas un guide XMLTV lisible.',
    declaration: 'Le guide contient des définitions que Mire refuse par sécurité.',
    outdated: 'Le guide ne contient aucune émission à venir.',
  },
  en: {
    noAddress: 'No guide address: enter it in Settings.',
    loading: 'The guide is being downloaded.',
    unreachable: "Can't reach the guide. Check your connection and the address.",
    status: 'The guide server responded with code {status}.',
    redirected: 'The guide address redirects to another site: enter the final address.',
    tooBig: 'The guide is too big.',
    invalid: 'This address does not give a readable XMLTV guide.',
    declaration: 'The guide contains definitions that Mire refuses for safety.',
    outdated: 'The guide has no upcoming programmes.',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
