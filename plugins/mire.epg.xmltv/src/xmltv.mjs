/**
 * Lecture d'un guide XMLTV, morceau par morceau (un guide pèse souvent des dizaines de mégaoctets : il n'est jamais
 * tenu en entier dans une chaîne), en une passe et en temps linéaire. Ne garde que les émissions de la fenêtre demandée.
 *
 * Prudence : le guide vient d'Internet.
 * - `<!DOCTYPE tv SYSTEM "xmltv.dtd">`, la forme habituelle d'un guide, est acceptée et le fichier nommé n'est jamais
 *   chargé ; une partie interne (`[…]`), une entité déclarée ou toute autre déclaration refusent le guide en entier.
 * - Seules les cinq entités prédéfinies et les références numériques sont décodées, une fois.
 * - Balises, commentaires, textes, chaînes et émissions sont bornés.
 * - Un document coupé (balise `</tv>` absente) est refusé : il ne remplace pas le guide gardé.
 */
import { guideText, TV_GUIDE_LIMITS, xmltvTime } from '@mire/plugin-sdk';

export const XMLTV_LIMITS = Object.freeze({
  channels: 20000,
  programmes: 150000,
  names: 8,
  /** Identifiant d'une chaîne (celui d'un `tvg-id`). */
  id: TV_GUIDE_LIMITS.tvgId,
  /** Balise ouvrante (nom et attributs), ou `DOCTYPE`. */
  tag: 16384,
  /** Commentaire, instruction ou bloc CDATA. */
  block: 1024 * 1024,
  /** Texte brut gardé d'un élément (titre, description, nom). */
  text: 4000,
});

/** Guide refusé ; `reason` : `declaration` (DTD interne, entité) ou `invalid` (pas un guide XMLTV complet). */
export class GuideRefused extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Décode les entités prédéfinies et numériques, une fois ; les autres restent écrites telles quelles. */
export function decode(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g, (m, dec, hex, name) => {
    if (name) return ENTITIES[name];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : m;
  });
}

// Un caractère n'est reconnu que par une branche : pas de retour en arrière coûteux sur une balise incomplète.
const TAG = /<(?:[^<>"']|"[^"]*"|'[^']*')*>/y;
const DOCTYPE_END = /(?:[^<>"'[]|"[^"]*"|'[^']*')*([>[])/y;
const ATTRIBUTE = /([^\s=<>"'/]{1,64})\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attributes(tag) {
  const out = Object.create(null);
  for (const m of tag.matchAll(ATTRIBUTE)) out[m[1]] ??= decode(m[2] ?? m[3]);
  return out;
}

/** Préférence d'un texte d'après sa langue : celle de Mire, puis sans langue, puis les autres. */
const rank = (lang, wanted) => (!lang ? 1 : lang.toLowerCase().split(/[-_]/)[0] === wanted ? 2 : 0);

/**
 * Émissions gardées : celles qui finissent après `from` et commencent avant `until`. `language` : langue préférée des
 * titres et descriptions (`fr`). Rend `write(texte)` et `end()`, qui donne les chaînes qui ont des émissions :
 * `{ channels: [{ id, names, programmes: [[début, fin, titre, description]] }], partial }`.
 */
export function createXmltvReader({ from, until, language = 'fr', limits = XMLTV_LIMITS }) {
  const channels = new Map(); // id → { names, programmes }
  let count = 0;
  let partial = false;
  let buffer = '';
  let depth = 0;
  let root = false;
  let closed = false;
  let doctype = false;
  let item = null; // chaîne ou émission ouverte (profondeur 2)
  let field = null; // élément dont le texte est lu (profondeur 3)

  function channel(id) {
    let c = channels.get(id);
    if (!c && channels.size < limits.channels) channels.set(id, (c = { names: [], programmes: [] }));
    if (!c) partial = true;
    return c;
  }

  function text(raw, cdata = false) {
    if (!field || !raw) return;
    const room = limits.text - field.text.length - field.run.length;
    if (room <= 0) return;
    if (cdata) {
      flush();
      field.text += raw.slice(0, room);
    } else field.run += raw.slice(0, room);
  }

  /** Le texte courant est décodé d'un tenant : une entité peut être à cheval sur deux morceaux. */
  function flush() {
    if (!field?.run) return;
    field.text += decode(field.run);
    field.run = '';
  }

  function programme(a) {
    const start = xmltvTime(a.start);
    const stop = xmltvTime(a.stop);
    const id = a.channel;
    if (!id || id.length > limits.id || start === null || start >= until) return null;
    // Sans heure de fin, l'émission finit au début de la suivante ; trop ancienne, elle ne peut plus être en cours.
    if (stop === null ? start <= from - TV_GUIDE_LIMITS.duration : stop <= from || stop <= start) return null;
    return { kind: 'programme', id, start, stop, title: null, desc: null };
  }

  function open(name, a) {
    if (depth === 0) {
      if (root || name !== 'tv') throw new GuideRefused('invalid');
      root = true;
    } else if (depth === 1) {
      if (name === 'channel' && a.id && a.id.length <= limits.id) item = { kind: 'channel', id: a.id, names: [] };
      else if (name === 'programme') item = programme(a);
    } else if (depth === 2 && item) {
      const wanted = item.kind === 'channel' ? name === 'display-name' : name === 'title' || name === 'desc';
      if (wanted) field = { name, lang: a.lang, text: '', run: '' };
    }
    depth++;
  }

  function close() {
    if (depth === 0) throw new GuideRefused('invalid');
    depth--;
    if (depth === 2 && field) {
      flush();
      if (item.kind === 'channel') {
        const name = guideText(field.text, TV_GUIDE_LIMITS.name);
        if (name && item.names.length < limits.names) item.names.push(name);
      } else {
        const key = field.name;
        const value = guideText(field.text, key === 'title' ? TV_GUIDE_LIMITS.title : TV_GUIDE_LIMITS.description);
        const score = rank(field.lang, language);
        if (value && (!item[key] || score > item[key].score)) item[key] = { value, score };
      }
      field = null;
    } else if (depth === 1 && item) {
      keep(item);
      item = null;
    } else if (depth === 0) closed = true;
  }

  function keep(done) {
    if (done.kind === 'channel') {
      const c = channel(done.id);
      if (c) c.names = [...new Set([...c.names, ...done.names])].slice(0, limits.names);
      return;
    }
    if (!done.title) return;
    if (count >= limits.programmes) {
      partial = true;
      return;
    }
    const c = channel(done.id);
    if (!c) return;
    c.programmes.push([done.start, done.stop, done.title.value, done.desc?.value ?? '']);
    count++;
  }

  /** Position après un bloc `…close`, ou -1 s'il faut attendre la suite. */
  function after(marker, at, final) {
    const end = buffer.indexOf(marker, at);
    if (end >= 0) return end + marker.length;
    if (final || buffer.length - at > limits.block) throw new GuideRefused('invalid');
    return -1;
  }

  /** Lit le jeton qui commence à `i` (`<`) ; rend la position suivante, ou -1 s'il n'est pas encore entier. */
  function token(i, final) {
    // De quoi reconnaître la plus longue ouverture (`<![CDATA[`, `<!DOCTYPE`).
    if (!final && buffer.length - i < 9) return -1;
    if (buffer.startsWith('<!--', i)) return after('-->', i + 4, final);
    if (buffer.startsWith('<![CDATA[', i)) {
      const next = after(']]>', i + 9, final);
      if (next >= 0) text(buffer.slice(i + 9, next - 3), true);
      return next;
    }
    if (buffer.startsWith('<!DOCTYPE', i)) {
      DOCTYPE_END.lastIndex = i + 9;
      const m = DOCTYPE_END.exec(buffer);
      if (!m) {
        if (final || buffer.length - i > limits.tag) throw new GuideRefused('declaration');
        return -1;
      }
      if (m[1] === '[' || root || doctype) throw new GuideRefused('declaration');
      doctype = true;
      return DOCTYPE_END.lastIndex;
    }
    if (buffer.startsWith('<!', i)) throw new GuideRefused('declaration');
    if (buffer.startsWith('<?', i)) return after('?>', i + 2, final);
    TAG.lastIndex = i;
    if (!TAG.test(buffer)) {
      if (final || buffer.length - i > limits.tag) throw new GuideRefused('invalid');
      return -1;
    }
    const end = TAG.lastIndex;
    if (end - i > limits.tag) throw new GuideRefused('invalid');
    const tag = buffer.slice(i + 1, end - 1);
    if (tag.startsWith('/')) close();
    else {
      const name = /^[^\s/]*/.exec(tag)[0];
      // Attributs lus seulement là où ils servent.
      const read = depth === 1 ? name === 'channel' || name === 'programme' : depth === 2 && !!item;
      open(name, read ? attributes(tag.slice(name.length)) : {});
      if (tag.endsWith('/')) close();
    }
    return end;
  }

  function scan(final) {
    let at = 0;
    for (;;) {
      const i = buffer.indexOf('<', at);
      if (i < 0) {
        text(buffer.slice(at));
        at = buffer.length;
        break;
      }
      text(buffer.slice(at, i));
      at = i;
      flush();
      const next = token(i, final);
      if (next < 0) break;
      at = next;
    }
    buffer = buffer.slice(at);
  }

  /** Émissions d'une chaîne dans l'ordre, les fins manquantes déduites de la suivante. */
  function ordered(list) {
    list.sort((a, b) => a[0] - b[0]);
    return list.flatMap((p, i) => {
      const end = p[1] ?? list.find((q, j) => j > i && q[0] > p[0])?.[0] ?? null;
      return end !== null && end > from && end - p[0] <= TV_GUIDE_LIMITS.duration ? [[p[0], end, p[2], p[3]]] : [];
    });
  }

  return {
    write(chunk) {
      buffer += chunk;
      scan(false);
    },
    end() {
      scan(true);
      if (!closed || depth !== 0) throw new GuideRefused('invalid');
      const out = [];
      for (const [id, c] of channels) {
        const programmes = ordered(c.programmes);
        if (programmes.length) out.push({ id, names: c.names, programmes });
      }
      return { channels: out, partial };
    },
  };
}
