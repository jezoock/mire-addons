/**
 * Flux RSS 2.0 (avec les balises `itunes:`) ou Atom d'un podcast → épisodes. Champs lus :
 * - RSS : `channel` (`title`, `itunes:author`, `itunes:image href`, `image/url`, `itunes:category text`), puis chaque
 *   `item` (`title`, `enclosure url type`, `guid`, `pubDate`, `itunes:duration`, `itunes:season`, `itunes:episode`,
 *   `itunes:episodeType`, `itunes:image href`, `description`, `content:encoded`, `itunes:summary`) ;
 * - Atom : `feed/title`, puis chaque `entry` (`title`, `link rel="enclosure" href type`, `id`, `published`,
 *   `summary`, `content`).
 * Une pièce jointe (`enclosure`) est ce qu'on écoute ; un `item` qui n'en a pas (article de blog) est écarté.
 */
import { child, childrenOf, parseXml, textOf } from './xml.mjs';
import { line, parseDate } from './episode.mjs';

/** Lève une erreur qui porte `code: 'not-feed'` : le document n'est pas un flux de podcast. */
function notFeed() {
  return Object.assign(new Error('Not a podcast feed.'), { code: 'not-feed' });
}

const attr = (node, name, key) => child(node, name)?.attrs[key] ?? '';

/** Pièce jointe audio ou vidéo d'un `item` RSS : `{ url, mime }` ou `null`. */
function rssEnclosure(item) {
  const candidates = [...childrenOf(item, 'enclosure').map((e) => ({ url: e.attrs.url, mime: e.attrs.type })), ...childrenOf(item, 'media:content').map((e) => ({ url: e.attrs.url, mime: e.attrs.type }))];
  // Une pièce jointe d'un autre genre (image, PDF) n'est pas un épisode.
  const ok = candidates.find((c) => c.url && (!c.mime || /^(audio|video)\//i.test(c.mime) || /^application\/(ogg|octet-stream)$/i.test(c.mime)));
  return ok ?? null;
}

function rssEpisode(item, show, feedUrl) {
  const enclosure = rssEnclosure(item);
  if (!enclosure) return null;
  // `trailer` : bande-annonce du podcast, pas un épisode.
  if (textOf(item, 'itunes:episodetype').toLowerCase() === 'trailer') return null;
  const guid = line(textOf(item, 'guid'), 300) || enclosure.url;
  return {
    key: `podcast:${feedUrl}|${guid}`,
    title: textOf(item, 'title') || textOf(item, 'itunes:title'),
    url: enclosure.url,
    mime: enclosure.mime,
    show: show.title,
    author: textOf(item, 'itunes:author') || show.author,
    overview: textOf(item, 'content:encoded') || textOf(item, 'description') || textOf(item, 'itunes:summary'),
    published: parseDate(textOf(item, 'pubdate')),
    duration: textOf(item, 'itunes:duration'),
    image: attr(item, 'itunes:image', 'href') || show.image,
    season: textOf(item, 'itunes:season'),
    number: textOf(item, 'itunes:episode'),
    genres: show.genres,
  };
}

function atomEpisode(entry, show, feedUrl) {
  const link = childrenOf(entry, 'link').find((l) => l.attrs.rel === 'enclosure' && l.attrs.href);
  if (!link) return null;
  const guid = line(textOf(entry, 'id'), 300) || link.attrs.href;
  return {
    key: `podcast:${feedUrl}|${guid}`,
    title: textOf(entry, 'title'),
    url: link.attrs.href,
    mime: link.attrs.type,
    show: show.title,
    author: show.author,
    overview: textOf(entry, 'content') || textOf(entry, 'summary'),
    published: parseDate(textOf(entry, 'published') || textOf(entry, 'updated')),
    image: show.image,
    genres: show.genres,
  };
}

/**
 * Document → `{ show, episodes }`, `show` : `{ title, author, image, genres }`. Les épisodes sont dans l'ordre du flux ;
 * `episodeElements` (`episode.mjs`) les trie et en garde le nombre voulu. Lève `not-feed` pour un document qui n'est
 * ni RSS ni Atom (une page web, par exemple).
 */
export function parseFeed(xml, feedUrl) {
  const root = parseXml(String(xml)).children[0];
  if (!root) throw notFeed();
  if (root.name === 'rss' || root.name === 'rdf:rdf') {
    const channel = child(root, 'channel');
    if (!channel) throw notFeed();
    const show = {
      title: line(textOf(channel, 'title')),
      author: line(textOf(channel, 'itunes:author')),
      image: attr(channel, 'itunes:image', 'href') || textOf(child(channel, 'image'), 'url'),
      genres: childrenOf(channel, 'itunes:category').map((c) => c.attrs.text ?? ''),
    };
    const items = [...childrenOf(channel, 'item'), ...childrenOf(root, 'item')];
    return { show, episodes: items.map((i) => rssEpisode(i, show, feedUrl)).filter(Boolean) };
  }
  if (root.name === 'feed') {
    const show = { title: line(textOf(root, 'title')), author: line(textOf(child(root, 'author'), 'name')), image: textOf(root, 'logo') || textOf(root, 'icon'), genres: [] };
    return { show, episodes: childrenOf(root, 'entry').map((e) => atomEpisode(e, show, feedUrl)).filter(Boolean) };
  }
  throw notFeed();
}
