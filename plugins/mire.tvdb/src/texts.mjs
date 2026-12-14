// Messages du plugin montrés par Mire (bilan d'une récupération, erreurs). Ce sont ceux de la section `tvdb` de
// i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le
// code les embarque.

const TEXTS = {
  fr: {
    skipped: 'séries (clé TheTVDB absente)',
    noKey: 'Ajoutez une clé TheTVDB dans les réglages du plugin TheTVDB pour chercher les séries.',
    keyRefused: 'Clé TheTVDB refusée. Vérifiez la clé (et le code PIN, s’il est demandé) dans les réglages du plugin TheTVDB.',
    unreachable: 'Le catalogue TheTVDB est injoignable. Vérifiez la connexion Internet.',
    busy: 'TheTVDB reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'TheTVDB a répondu avec le code {status}.',
    series: 'Série',
  },
  en: {
    skipped: 'series (no TheTVDB key)',
    noKey: 'Add a TheTVDB key in the TheTVDB plugin settings to look up series.',
    keyRefused: 'TheTVDB key refused. Check the key (and the PIN, if one is asked for) in the TheTVDB plugin settings.',
    unreachable: "Can't reach the TheTVDB catalogue. Check your internet connection.",
    busy: 'TheTVDB is receiving too many requests right now. Try again in a moment.',
    status: 'TheTVDB responded with code {status}.',
    series: 'Series',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
