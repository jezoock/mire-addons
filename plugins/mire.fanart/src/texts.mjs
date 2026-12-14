// Messages du plugin montrés par Mire (bilan d'une récupération, erreurs, libellés des candidats). Ce sont ceux de la
// section `fanart` de i18n/fr.json et i18n/en.json (un test vérifie qu'ils sont identiques) : l'hôte isolé ne lit pas
// les catalogues, le code les embarque.

const TEXTS = {
  fr: {
    skipped: 'films et séries (clé fanart.tv absente)',
    noKey: 'Ajoutez une clé fanart.tv dans les réglages du plugin fanart.tv pour chercher les images des films et séries.',
    keyRefused: 'Clé fanart.tv refusée. Vérifiez la clé dans les réglages du plugin fanart.tv.',
    unreachable: 'fanart.tv est injoignable. Vérifiez la connexion Internet.',
    wikidata: 'Wikidata, qui sert à retrouver le film ou la série pour fanart.tv, est injoignable. Vérifiez la connexion Internet.',
    busy: 'fanart.tv ou Wikidata reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
    status: 'fanart.tv ou Wikidata a répondu avec le code {status}.',
    series: 'Série',
    movie: 'Film',
  },
  en: {
    skipped: 'films and series (no fanart.tv key)',
    noKey: 'Add a fanart.tv key in the fanart.tv plugin settings to look up images of films and series.',
    keyRefused: 'fanart.tv key refused. Check the key in the fanart.tv plugin settings.',
    unreachable: "Can't reach fanart.tv. Check your internet connection.",
    wikidata: "Can't reach Wikidata, which is used to find the film or series for fanart.tv. Check your internet connection.",
    busy: 'fanart.tv or Wikidata is receiving too many requests right now. Try again in a moment.',
    status: 'fanart.tv or Wikidata responded with code {status}.',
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
