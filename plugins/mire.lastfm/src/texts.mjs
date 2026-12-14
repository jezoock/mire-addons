// Messages du plugin montrés par Mire. Ce sont ceux de la section `lastfm` de i18n/fr.json et i18n/en.json (un test
// vérifie qu’ils sont identiques) : l’hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'albums (clé Last.fm absente)',
    noKey: 'Ajoutez une clé d’API Last.fm dans les réglages du plugin Last.fm pour chercher les albums.',
    keyRefused: 'Clé Last.fm refusée. Vérifiez-la dans les réglages du plugin Last.fm.',
    unreachable: 'Last.fm est injoignable. Vérifiez la connexion Internet.',
    busy: 'Last.fm reçoit trop de demandes en ce moment. Réessayez dans un instant.',
    status: 'Last.fm a répondu avec le code {status}.',
    album: 'Album',
  },
  en: {
    skipped: 'albums (no Last.fm key)',
    noKey: 'Add a Last.fm API key in the Last.fm plugin settings to look up albums.',
    keyRefused: 'Last.fm key refused. Check it in the Last.fm plugin settings.',
    unreachable: 'Can’t reach Last.fm. Check your internet connection.',
    busy: 'Last.fm is receiving too many requests right now. Try again in a moment.',
    status: 'Last.fm responded with code {status}.',
    album: 'Album',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Langue des textes d’après celle de l’interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export const textLanguage = (locale) => (/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en');

/** Traduction d’après la langue de l’interface. */
export function translator(locale) {
  const texts = TEXTS[textLanguage(locale)];
  return (key, vars = {}) => texts[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
