/**
 * Lecteur XML minimal pour les flux de podcasts (RSS 2.0, Atom) : pas de bibliothèque (D-03), et surtout rien que
 * Mire n'ait à craindre d'un document venu d'un tiers :
 * - aucune déclaration de type de document (`<!DOCTYPE …>`) n'est suivie, donc aucune entité définie par le document ;
 *   seules les cinq entités XML et les références numériques sont remplacées ;
 * - profondeur et nombre d'éléments bornés ;
 * - un document mal formé est lu au mieux (étiquettes fermées de travers, texte en trop) plutôt que refusé : beaucoup
 *   de flux réels le sont.
 * Les noms gardent leur préfixe (`itunes:image`) ; les noms sont comparés en minuscules.
 */

/** Éléments (balises ouvertes) lus au plus. */
export const MAX_NODES = 400000;
/** Profondeur maximale. */
export const MAX_DEPTH = 40;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Remplace les entités XML (`&amp;`) et les références numériques (`&#233;`, `&#xE9;`) ; le reste est laissé tel quel. */
export function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,4});/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // Pas de caractère de contrôle ni de valeur hors Unicode.
      if (!Number.isFinite(code) || code > 0x10ffff || (code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 0xd800 && code < 0xe000)) return '';
      return String.fromCodePoint(code);
    }
    return NAMED[body] ?? whole;
  });
}

const NAME_END = /[\s/>]/;

/** Attributs d'une balise ouvrante (`a="1" b='2'`) → objet (noms en minuscules). */
function attributes(src) {
  const out = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? '');
  return out;
}

/**
 * Document → arbre `{ name, attrs, children, text }` (la racine est un nœud sans nom qui porte l'élément du document).
 * `text` réunit le texte direct de l'élément (CDATA compris), sans les espaces de bord.
 */
export function parseXml(xml) {
  const root = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  const texts = new Map([[root, []]]);
  let nodes = 0;
  let i = 0;
  const n = xml.length;
  const addText = (t) => {
    if (t) texts.get(stack[stack.length - 1]).push(t);
  };
  const close = () => {
    const node = stack.pop();
    node.text = texts.get(node).join('').trim();
    texts.delete(node);
  };
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) {
      addText(decodeEntities(xml.slice(i)));
      break;
    }
    if (lt > i) addText(decodeEntities(xml.slice(i, lt)));
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      addText(xml.slice(lt + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
    } else if (xml[lt + 1] === '?' || xml[lt + 1] === '!') {
      // Instruction ou déclaration (`<?xml …?>`, `<!DOCTYPE …>`) : ignorée, jamais interprétée.
      const end = xml.indexOf('>', lt + 2);
      i = end < 0 ? n : end + 1;
    } else if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt + 2);
      const name = xml.slice(lt + 2, end < 0 ? n : end).trim().toLowerCase();
      // Ferme l'élément ouvert de ce nom le plus proche ; une fermeture sans ouverture est ignorée.
      let depth = stack.length - 1;
      while (depth > 0 && stack[depth].name !== name) depth--;
      if (depth > 0) while (stack.length > depth) close();
      i = end < 0 ? n : end + 1;
    } else {
      // Balise ouvrante : le `>` final n'est pas celui d'une valeur d'attribut entre guillemets.
      let j = lt + 1;
      let quote = '';
      while (j < n) {
        const c = xml[j];
        if (quote) {
          if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
        j++;
      }
      const inner = xml.slice(lt + 1, j);
      i = j + 1;
      let k = 0;
      while (k < inner.length && !NAME_END.test(inner[k])) k++;
      const name = inner.slice(0, k).toLowerCase();
      if (!name) continue;
      if (++nodes > MAX_NODES) throw new Error('XML document too large.');
      const selfClosing = inner.endsWith('/');
      const node = { name, attrs: attributes(inner.slice(k)), children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
      texts.set(node, []);
      if (selfClosing) close();
      else if (stack.length > MAX_DEPTH) throw new Error('XML document too deep.');
    }
  }
  while (stack.length > 1) close();
  root.text = '';
  return root;
}

/** Premier enfant de ce nom (comparé en minuscules), ou `undefined`. */
export const child = (node, name) => node?.children.find((c) => c.name === name);

/** Tous les enfants de ce nom. */
export const childrenOf = (node, name) => (node ? node.children.filter((c) => c.name === name) : []);

/** Texte du premier enfant de ce nom (`''` s'il n'y en a pas). */
export const textOf = (node, name) => child(node, name)?.text ?? '';
