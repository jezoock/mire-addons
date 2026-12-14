// Messages du plugin montrés par Mire. Ce sont ceux de la section `discogs` de i18n/fr.json et i18n/en.json (un test
// vérifie qu’ils sont identiques) : l’hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'albums (jeton Discogs absent)',
    noKey: 'Ajoutez un jeton Discogs dans les réglages du plugin Discogs pour chercher les albums.',
    keyRefused: 'Jeton Discogs refusé. Vérifiez-le dans les réglages du plugin Discogs.',
    unreachable: 'Discogs est injoignable. Vérifiez la connexion Internet.',
    busy: 'Discogs reçoit trop de demandes en ce moment. Réessayez dans un instant.',
    status: 'Discogs a répondu avec le code {status}.',
    album: 'Album',
  },
  en: {
    skipped: 'albums (no Discogs token)',
    noKey: 'Add a Discogs token in the Discogs plugin settings to look up albums.',
    keyRefused: 'Discogs token refused. Check it in the Discogs plugin settings.',
    unreachable: 'Can’t reach Discogs. Check your internet connection.',
    busy: 'Discogs is receiving too many requests right now. Try again in a moment.',
    status: 'Discogs responded with code {status}.',
    album: 'Album',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d’après la langue de l’interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const texts = TEXTS[/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en'];
  return (key, vars = {}) => texts[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
