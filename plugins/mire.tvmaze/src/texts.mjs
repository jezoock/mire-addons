// Messages du plugin montrés par Mire (bilan d'une récupération, erreurs). Ce sont ceux de la section `tvmaze` de
// i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le
// code les embarque.

const TEXTS = {
  fr: {
    unreachable: 'Le catalogue TVmaze est injoignable. Vérifiez la connexion Internet.',
    busy: 'TVmaze reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'TVmaze a répondu avec le code {status}.',
    series: 'Série',
  },
  en: {
    unreachable: "Can't reach the TVmaze catalogue. Check your internet connection.",
    busy: 'TVmaze is receiving too many requests right now. Try again in a moment.',
    status: 'TVmaze responded with code {status}.',
    series: 'Series',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
