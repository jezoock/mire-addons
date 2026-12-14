// Messages du plugin montrés par Mire. Ce sont ceux de la section `deezerCovers` de i18n/fr.json et i18n/en.json (un
// test vérifie qu’ils sont identiques) : l’hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    unreachable: 'Deezer est injoignable. Vérifiez la connexion Internet.',
    busy: 'Deezer reçoit trop de demandes en ce moment. Réessayez dans un instant.',
    status: 'Deezer a répondu avec le code {status}.',
    album: 'Album',
  },
  en: {
    unreachable: 'Can’t reach Deezer. Check your internet connection.',
    busy: 'Deezer is receiving too many requests right now. Try again in a moment.',
    status: 'Deezer responded with code {status}.',
    album: 'Album',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d’après la langue de l’interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const texts = TEXTS[/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en'];
  return (key, vars = {}) => texts[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
