// Messages du plugin montrés par Mire (erreurs, propositions de fiches). Ce sont ceux de la section `anilist` de
// i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le
// code les embarque.

const TEXTS = {
  fr: {
    unreachable: 'Le catalogue AniList est injoignable. Vérifiez la connexion Internet.',
    busy: 'AniList reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'AniList a répondu avec le code {status}.',
    series: 'Série',
    movie: 'Film',
    special: 'Épisode spécial',
  },
  en: {
    unreachable: "Can't reach the AniList catalogue. Check your internet connection.",
    busy: 'AniList is receiving too many requests right now. Try again in a moment.',
    status: 'AniList responded with code {status}.',
    series: 'Series',
    movie: 'Movie',
    special: 'Special',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
