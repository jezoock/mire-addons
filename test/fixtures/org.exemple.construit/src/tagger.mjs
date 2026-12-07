/**
 * Tag automatique d'essai (contribution `taggers`, id `construit`) : tag `cpp` pour un élément dont le titre cite
 * « C++ ». La dépendance npm `escape-string-regexp` est intégrée au fichier construit (`dist/tagger.mjs`) : le paquet
 * ne contient ni `node_modules` ni ces sources.
 */
import escapeStringRegexp from 'escape-string-regexp';

const CPP = new RegExp(`(^|\\W)${escapeStringRegexp('C++')}(\\W|$)`, 'i');

/** Tags d'un élément, ou `null`. */
export function compute(e) {
  return typeof e?.title === 'string' && CPP.test(e.title) ? { tags: ['cpp'] } : null;
}

export default function createTagger() {
  return { id: 'construit', compute };
}
