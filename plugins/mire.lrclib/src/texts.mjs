// Messages du plugin montrés par Mire. Ce sont ceux de la section `lrclib` de i18n/fr.json et i18n/en.json (un test
// vérifie qu’ils sont identiques) : l’hôte isolé ne lit pas les catalogues, le code les embarque.

export const TEXT_CATALOGS = {
  fr: {
    unreachable: 'LRCLIB est injoignable. Vérifiez la connexion Internet.',
    busy: 'LRCLIB reçoit trop de demandes en ce moment. Réessayez dans un instant.',
    status: 'LRCLIB a répondu avec le code {status}.',
  },
  en: {
    unreachable: 'Can’t reach LRCLIB. Check your internet connection.',
    busy: 'LRCLIB is receiving too many requests right now. Try again in a moment.',
    status: 'LRCLIB responded with code {status}.',
  },
};

/** Traduction d’après la langue de l’interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const texts = TEXT_CATALOGS[/^fr\b/i.test(String(locale || '')) ? 'fr' : 'en'];
  return (key, vars = {}) => texts[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
