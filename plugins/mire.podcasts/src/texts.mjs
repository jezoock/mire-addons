// Messages du plugin montrés par Mire : ceux de la section `source` de i18n/fr.json et i18n/en.json (un test vérifie
// qu'ils sont identiques), sauf `source.name` que Mire lit lui-même (nom de la sorte de source dans l'explorateur).
// L'hôte isolé ne lit pas les catalogues : le code les embarque.

const TEXTS = {
  fr: {
    status: 'le serveur du flux a répondu avec le code {status}',
    unreachable: 'flux injoignable',
    elsewhere: 'le flux renvoie vers une autre adresse : ajoutez la nouvelle adresse du flux',
    notFeed: 'cette adresse n’est pas un flux de podcast',
    tooBig: 'le flux est trop gros pour être lu',
  },
  en: {
    status: 'the feed server responded with code {status}',
    unreachable: 'feed unreachable',
    elsewhere: 'the feed sends you to another address: add the feed’s new address',
    notFeed: 'this address is not a podcast feed',
    tooBig: 'the feed is too big to be read',
  },
};

export const TEXT_CATALOGS = TEXTS;

/** Traduction d'après la langue de l'interface (`fr`, `fr-BE`… → français ; sinon anglais). */
export function translator(locale) {
  const lang = /^fr\b/i.test(String(locale || '')) ? 'fr' : 'en';
  return (key, vars = {}) => TEXTS[lang][key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
