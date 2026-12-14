// Messages du plugin montrés par Mire (erreurs, libellés des candidats). Ce sont ceux de la section `wikidata` de
// i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le
// code les embarque.

const TEXTS = {
  fr: {
    unreachable: 'Wikipédia et Wikidata sont injoignables. Vérifiez la connexion Internet.',
    busy: 'Wikipédia reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'Wikipédia ou Wikidata a répondu avec le code {status}.',
    series: 'Série',
    movie: 'Film',
  },
  en: {
    unreachable: "Can't reach Wikipedia and Wikidata. Check your internet connection.",
    busy: 'Wikipedia is receiving too many requests right now. Try again in a moment.',
    status: 'Wikipedia or Wikidata responded with code {status}.',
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
