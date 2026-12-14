// Messages du plugin montrés par Mire. Ce sont ceux de la section `steamgriddb` de i18n/fr.json et i18n/en.json (un
// test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'jeux (clé SteamGridDB absente)',
    noKey: 'Ajoutez une clé SteamGridDB dans les réglages du plugin SteamGridDB pour chercher les images des jeux.',
    keyRefused: 'Clé SteamGridDB refusée. Vérifiez-la dans les réglages du plugin SteamGridDB.',
    unreachable: 'SteamGridDB est injoignable. Vérifiez la connexion Internet.',
    busy: 'SteamGridDB reçoit trop de demandes. Réessayez dans un moment.',
    status: 'SteamGridDB a répondu avec le code {status}.',
  },
  en: {
    skipped: 'games (SteamGridDB key missing)',
    noKey: 'Add a SteamGridDB key in the SteamGridDB plugin settings to look up game images.',
    keyRefused: 'SteamGridDB key refused. Check it in the SteamGridDB plugin settings.',
    unreachable: 'Can’t reach SteamGridDB. Check your internet connection.',
    busy: 'SteamGridDB is receiving too many requests. Try again in a moment.',
    status: 'SteamGridDB responded with code {status}.',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
