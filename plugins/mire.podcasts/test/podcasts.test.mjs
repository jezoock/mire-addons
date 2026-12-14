// Podcasts : contrat attendu par Mire (manifeste, textes, hôtes), lecteur XML, flux RSS et Atom, source de flux à une
// adresse de la bibliothèque, annuaire iTunes (recherche par nom), reprise sur panne. Les réponses sont celles de
// `test/fixtures/` : aucun test n'appelle un vrai service.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import createFeeds, { looksLikeFeed, MAX_BYTES } from '../src/feeds.mjs';
import createDirectory, { CACHE_TTL, MAX_SHOWS, readCountry, readEntries } from '../src/directory.mjs';
import { HOST, defaultCountry, lookupUrl, parseEntry, searchUrl } from '../src/itunes.mjs';
import { parseFeed } from '../src/feed.mjs';
import { decodeEntities, parseXml } from '../src/xml.mjs';
import { episodeElement, episodeElements, parseDuration, plainText, webUrl } from '../src/episode.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { directoryAnswers, fakeContext, fixture, manifest, readJson } from './helpers.mjs';

const FEED = 'https://exemple.fr/voix/flux.rss';
const location = (url, kinds = ['audio']) => ({ location: url, url, network: false, kinds });
const names = (elements) => elements.map((e) => e.name);

describe('manifeste et contrat', () => {
  it('niveau code, deux sources, un seul hôte déclaré (l’annuaire) ; les flux passent par l’accord du cœur', () => {
    assert.equal(manifest.id, 'mire.podcasts');
    assert.equal(manifest.level, 'code');
    assert.deepEqual(manifest.contributes.sources.map((s) => [s.id, s.main]), [
      ['svc-podcasts', 'src/feeds.mjs'],
      ['svc-podcasts-annuaire', 'src/directory.mjs'],
    ]);
    assert.deepEqual(Object.keys(manifest.permissions), ['hosts']);
    assert.deepEqual(manifest.permissions.hosts, [HOST]);
  });

  it('les fabriques rendent les contributions déclarées', () => {
    const { ctx } = fakeContext();
    for (const [i, make] of [createFeeds, createDirectory].entries()) {
      const s = make(ctx);
      assert.equal(s.id, manifest.contributes.sources[i].id);
      assert.deepEqual([...s.tags], manifest.contributes.sources[i].tags);
    }
  });

  it('réglages : aucun secret (le service n’en demande pas), valeurs par défaut sûres', () => {
    const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
    assert.deepEqual(Object.keys(byKey), ['shows', 'country', 'episodes', 'secureOnly']);
    assert.ok(!manifest.settings.some((s) => s.type === 'secret'));
    assert.deepEqual(byKey.shows.default, []);
    assert.equal(byKey.secureOnly.default, true);
    assert.equal(byKey.episodes.default, '50');
  });

  it('textes en français et en anglais : plugin, source, tag, infos, réglages ; messages du code identiques aux catalogues', () => {
    for (const lang of ['fr', 'en']) {
      const catalog = readJson(`i18n/${lang}.json`);
      assert.equal(catalog.meta.code, lang);
      const m = catalog.messages;
      for (const k of [m.plugin.name, m.plugin.description, m.source.name, m.tags.podcast]) assert.ok(typeof k === 'string' && k.length > 0);
      for (const s of manifest.contributes.sources) for (const id of Object.keys(s.infos)) assert.ok(m.infos[id], `infos.${id} (${lang})`);
      for (const s of manifest.settings) assert.ok(m.settings[s.key]?.label, `settings.${s.key}.label (${lang})`);
      for (const o of manifest.settings.find((s) => s.key === 'episodes').options) assert.equal(typeof m.settings.episodes.options[o], 'string');
      const { name, ...messages } = m.source;
      assert.ok(name);
      assert.deepEqual(messages, TEXT_CATALOGS[lang]);
    }
  });

  it('la description dit ce qui manque : pas de téléchargement hors ligne pour l’instant', () => {
    assert.match(readJson('i18n/fr.json').messages.plugin.description, /hors connexion n’est pas encore possible/);
    assert.match(readJson('i18n/en.json').messages.plugin.description, /offline listening is not possible yet/);
  });
});

describe('lecteur XML', () => {
  it('arbre, attributs, CDATA, commentaires, entités XML et numériques', () => {
    const doc = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2" y=\'>\'><b>t&#233;&#x41;</b><c><![CDATA[<i>&amp;</i>]]></c><d/></a>');
    const a = doc.children[0];
    assert.deepEqual(a.attrs, { x: '1 & 2', y: '>' });
    assert.deepEqual(a.children.map((c) => [c.name, c.text]), [['b', 'téA'], ['c', '<i>&amp;</i>'], ['d', '']]);
  });

  it('aucune entité définie par le document n’est remplacée, aucune déclaration n’est suivie', () => {
    // Les références invalides (`&#0;`, moitié de paire, hors Unicode) disparaissent ; les entités inconnues restent telles quelles.
    assert.equal(decodeEntities('&bomb; &amp; &#0;|&#xD800;|&#1114112;'), '&bomb; & ||');
    const doc = parseXml('<!DOCTYPE x [<!ENTITY a "AAAA"><!ENTITY b "&a;&a;">]><x>&b; &a;</x>');
    assert.equal(doc.children[0].text, '&b; &a;');
  });

  it('document mal formé lu au mieux ; profondeur et taille bornées', () => {
    const doc = parseXml('<a><b>un<c>deux</b>trois</a></d><e>');
    assert.equal(doc.children[0].children[0].children[0].text, 'deux');
    assert.throws(() => parseXml('<a>'.repeat(100)), /too deep/);
    assert.equal(parseXml('').children.length, 0);
  });
});

describe('épisodes : champs d’un tiers', () => {
  it('durée, résumé en texte brut, adresses', () => {
    assert.deepEqual(['3723', '1:02:03', '59:30', '12', 'abc', '', '0'].map(parseDuration), [3723, 3723, 3570, 12, null, null, null]);
    assert.equal(plainText('<p>Un &amp; deux&nbsp;!</p><p>Trois</p><script>x()</script>'), 'Un & deux ! Trois x()');
    assert.equal(webUrl('http://a.fr/x.mp3'), null);
    assert.equal(webUrl('http://a.fr/x.mp3', false), 'http://a.fr/x.mp3');
    assert.equal(webUrl('https://u:p@a.fr/x.mp3'), null);
    assert.equal(webUrl('javascript:alert(1)'), null);
    assert.equal(webUrl('ftp://a.fr/x.mp3', false), null);
  });

  it('élément : clé, ouverture, tag, infos ; texte borné', () => {
    const e = episodeElement({ key: 'k', title: `  ${'A'.repeat(500)}\n B `, url: 'https://a.fr/x.mp3', mime: 'video/mp4', show: 'S', published: Date.UTC(2026, 11, 8), duration: '10:00', season: '2', number: 'x' });
    assert.equal(e.name.length, 200);
    assert.deepEqual(e.open, { kind: 'file', path: 'https://a.fr/x.mp3' });
    assert.deepEqual(e.tags, ['podcast']);
    assert.deepEqual(e.infos, { mediaType: 'video', series: 'S', published: '2026-12-08', year: 2026, duration: 600, season: 2 });
    assert.equal(episodeElement({ key: 'k', title: '', url: 'https://a.fr/x.mp3' }), null);
  });
});

describe('flux RSS et Atom', () => {
  const rss = parseFeed(fixture('flux-rss.xml'), FEED);

  it('podcast : titre, auteur, couverture, catégories', () => {
    assert.deepEqual(rss.show, { title: 'Les Voix du Soir', author: 'Atelier Radio', image: 'https://exemple.fr/voix/couverture.jpg', genres: ['Société et culture', 'Arts'] });
  });

  it('écarte la bande-annonce, l’article sans fichier et l’image jointe', () => {
    assert.deepEqual(rss.episodes.map((e) => e.title), [
      'Épisode 3 : la nuit & le jour', 'Épisode 2', 'Épisode 1 (fichier non sécurisé)', 'Version vidéo', 'Même identifiant que l\'épisode 2', 'Avec identifiants dans l\'adresse', '&bomb;',
    ]);
  });

  it('éléments : les plus récents d’abord, https seulement, jamais d’identifiants ni de javascript:, clés uniques', () => {
    const els = episodeElements(rss.episodes);
    assert.deepEqual(names(els), ['Épisode 3 : la nuit & le jour', 'Épisode 2', 'Version vidéo']);
    assert.equal(new Set(els.map((e) => e.key)).size, els.length);
    assert.deepEqual(names(episodeElements(rss.episodes, { secureOnly: false })).slice(0, 4), ['Épisode 3 : la nuit & le jour', 'Épisode 2', 'Épisode 1 (fichier non sécurisé)', 'Version vidéo']);
    assert.equal(episodeElements(rss.episodes, { limit: 1 }).length, 1);
  });

  it('épisode complet : fichier, durée, saison, résumé sans HTML, couverture de l’épisode', () => {
    const [ep3, ep2, video] = episodeElements(rss.episodes);
    assert.deepEqual(ep3, {
      key: `podcast:${FEED}|voix-ep-3`,
      name: 'Épisode 3 : la nuit & le jour',
      open: { kind: 'file', path: 'https://cdn.exemple.fr/voix/ep3.mp3?token=a&b=2' },
      tags: ['podcast'],
      infos: {
        mediaType: 'audio',
        series: 'Les Voix du Soir',
        artist: 'Atelier Radio',
        overview: 'Résumé avec du HTML & une entité : « test ». Deuxième paragraphe. alert(1)',
        published: '2026-12-08',
        year: 2026,
        duration: 3723,
        season: 2,
        episode: 3,
        genres: ['société et culture', 'arts'],
      },
      images: { poster: 'https://exemple.fr/voix/ep3.jpg' },
    });
    // Auteur de l'épisode, couverture du podcast à défaut, résumé `itunes:summary`.
    assert.equal(ep2.infos.artist, 'Invitée');
    assert.equal(ep2.infos.overview, 'Résumé simple.');
    assert.equal(ep2.images.poster, 'https://exemple.fr/voix/couverture.jpg');
    assert.equal(video.infos.mediaType, 'video');
  });

  it('Atom : pièce jointe `enclosure`, date publiée ou mise à jour', () => {
    const atom = parseFeed(fixture('flux-atom.xml'), 'https://exemple.fr/journal.atom');
    assert.equal(atom.show.title, 'Journal sonore');
    const els = episodeElements(atom.episodes);
    assert.deepEqual(names(els), ['Numéro 2', 'Numéro 1']);
    assert.equal(els[0].open.path, 'https://exemple.fr/journal/n2.ogg');
    assert.equal(els[0].infos.artist, 'Collectif Écoute');
    assert.equal(els[1].infos.published, '2026-11-05');
  });

  it('un document qui n’est pas un flux lève `not-feed`', () => {
    for (const bad of ['<html><body>Bonjour</body></html>', '', 'pas du XML', '<rss version="2.0"></rss>']) {
      assert.throws(() => parseFeed(bad, FEED), { code: 'not-feed' });
    }
  });
});

describe('source de flux (adresse de la bibliothèque)', () => {
  it('reconnaît les adresses de flux, jamais un dossier de serveur de fichiers', () => {
    for (const u of [
      'https://exemple.fr/voix/flux.rss', 'https://exemple.fr/podcast.xml', 'https://exemple.fr/feed/', 'https://exemple.fr/feed/podcast', 'https://feeds.megaphone.fm/ABC123',
      'https://rss.art19.com/exemple', 'https://anchor.fm/s/abc/podcast/rss', 'https://exemple.fr/?feed=podcast', 'https://exemple.fr/podcast?format=rss', 'http://exemple.fr/atom.xml',
    ]) assert.equal(looksLikeFeed(u), true, u);
    for (const u of ['https://nas.local/podcasts/', 'http://192.168.1.10:8080/musique/', 'https://exemple.fr/emission', 'ftp://exemple.fr/flux.rss', 'pas une adresse', 'https://exemple.fr/liste.m3u']) {
      assert.equal(looksLikeFeed(u), false, u);
    }
  });

  it('`handles` : adresse de flux avec des types audio ou vidéo, jamais un stockage WebDAV, un dossier ou des images seules', () => {
    const s = createFeeds(fakeContext().ctx);
    assert.equal(s.handles(location(FEED)), true);
    assert.equal(s.handles(location(FEED, ['video'])), true);
    assert.equal(s.handles(location(FEED, ['image'])), false);
    assert.equal(s.handles({ ...location(FEED), protocol: 'webdav' }), false);
    assert.equal(s.handles({ location: '/podcasts', path: '/podcasts', network: false, kinds: ['audio'] }), false);
    assert.equal(s.handles(null), false);
    assert.equal(s.instance(location(FEED)), FEED);
  });

  it('analyse : épisodes du flux, une seule requête, adresse accordée, taille et délai bornés, rien d’envoyé du côté de l’utilisateur', async () => {
    const { ctx, calls } = fakeContext({ granted: [FEED], pages: { [FEED]: { text: fixture('flux-rss.xml') } } });
    const els = await createFeeds(ctx).scan(location(FEED));
    assert.deepEqual(names(els), ['Épisode 3 : la nuit & le jour', 'Épisode 2', 'Version vidéo']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.maxBytes, MAX_BYTES);
    assert.ok(calls[0].options.timeout <= 60000);
    assert.ok(!/cookie|authorization|user-agent/i.test(JSON.stringify(calls[0].options.headers)));
  });

  it('réglages : nombre d’épisodes et flux non sécurisés', async () => {
    const pages = { [FEED]: { text: fixture('flux-rss.xml') } };
    const one = fakeContext({ granted: [FEED], pages, settings: { episodes: '25', secureOnly: false } });
    assert.equal((await createFeeds(one.ctx).scan(location(FEED))).length, 4);
    const garbage = fakeContext({ granted: [FEED], pages, settings: { episodes: 'beaucoup' } });
    assert.equal((await createFeeds(garbage.ctx).scan(location(FEED))).length, 3);
  });

  it('erreurs affichables, en français et en anglais : code, flux ailleurs, injoignable, pas un flux', async () => {
    const cases = [
      [{ [FEED]: { status: 503 } }, /code 503/, /code 503/],
      [{ [FEED]: new Error('HTTP request failed.') }, /flux injoignable/, /feed unreachable/],
      [{ [FEED]: Object.assign(new Error('autre.example is not declared in permissions.hosts.'), { code: 'refused' }) }, /nouvelle adresse/, /new address/],
      [{ [FEED]: { text: '<html><body>Une page</body></html>' } }, /n’est pas un flux de podcast/, /not a podcast feed/],
    ];
    for (const [pages, fr, en] of cases) {
      await assert.rejects(() => createFeeds(fakeContext({ granted: [FEED], pages, locale: 'fr-BE' }).ctx).scan(location(FEED)), fr);
      await assert.rejects(() => createFeeds(fakeContext({ granted: [FEED], pages, locale: 'en' }).ctx).scan(location(FEED)), en);
    }
  });

  it('sans emplacement valable : liste vide, aucune requête', async () => {
    const { ctx, calls } = fakeContext();
    assert.deepEqual(await createFeeds(ctx).scan(null), []);
    assert.equal(calls.length, 0);
  });
});

describe('annuaire iTunes', () => {
  it('adresses : https, hôte déclaré, nombre d’épisodes borné à 200', () => {
    assert.equal(searchUrl('Voix du soir', 'FR'), `https://${HOST}/search?media=podcast&entity=podcast&term=Voix+du+soir&country=FR&limit=1`);
    assert.equal(lookupUrl('1234567890', 'FR', 50), `https://${HOST}/lookup?id=1234567890&entity=podcastEpisode&country=FR&limit=50`);
    assert.match(lookupUrl('1', 'FR', 5000), /limit=200$/);
  });

  it('ce que l’utilisateur écrit : numéro, lien Apple Podcasts, nom ; autre adresse écartée', () => {
    assert.deepEqual(parseEntry('1234567890'), { id: '1234567890' });
    assert.deepEqual(parseEntry(' https://podcasts.apple.com/fr/podcast/les-voix-du-soir/id1234567890?i=100000 '), { id: '1234567890' });
    assert.deepEqual(parseEntry('Radiolab'), { term: 'Radiolab' });
    assert.equal(parseEntry('https://exemple.fr/flux.rss'), null);
    assert.equal(parseEntry('https://podcasts.apple.com/fr/browse'), null);
    assert.equal(parseEntry('   '), null);
  });

  it('pays : réglage, sinon langue de Mire', () => {
    assert.equal(defaultCountry('fr'), 'FR');
    assert.equal(defaultCountry('fr-BE'), 'BE');
    assert.equal(defaultCountry('en'), 'US');
    assert.equal(defaultCountry(''), 'US');
    assert.equal(readCountry(fakeContext({ settings: { country: 'ca' } }).ctx), 'CA');
    assert.equal(readCountry(fakeContext({ settings: { country: 'France' }, locale: 'fr-BE' }).ctx), 'BE');
  });

  it('réglage `shows` : lignes lues, doublons et lignes vides retirés, dix au plus', () => {
    const lines = ['Radiolab', 'radiolab', '', '1234567890', 'https://podcasts.apple.com/fr/podcast/x/id1234567890', 'https://exemple.fr/x.rss', ...Array.from({ length: 20 }, (_, i) => `Émission ${i}`)];
    const entries = readEntries(fakeContext({ settings: { shows: lines } }).ctx);
    assert.equal(entries.length, MAX_SHOWS);
    assert.deepEqual(entries.slice(0, 2).map((e) => e.name), ['term:radiolab', 'id:1234567890']);
    assert.deepEqual(readEntries(fakeContext({ settings: { shows: 'pas une liste' } }).ctx), []);
  });

  it('une source sans emplacement', () => {
    const s = createDirectory(fakeContext().ctx);
    assert.equal(s.handles(location(FEED)), false);
    assert.equal(s.handles({ location: '/musique', path: '/musique', network: false, kinds: ['audio'] }), false);
  });

  it('suivre un podcast par son nom : recherche, puis épisodes ; les plus récents d’abord, sans fichier écarté', async () => {
    const { ctx, calls, store } = fakeContext({ settings: { shows: ['Les Voix du Soir'] }, answers: directoryAnswers });
    const els = await createDirectory(ctx).scan(null);
    assert.deepEqual(calls.map((c) => [c.path, c.params.term ?? c.params.id, c.params.country]), [['/search', 'Les Voix du Soir', 'FR'], ['/lookup', '1234567890', 'FR']]);
    assert.deepEqual(names(els), ['Épisode 3 : la nuit & le jour', 'Épisode 2']);
    assert.deepEqual(els[0], {
      key: 'podcast:apple:1234567890|1000000003',
      name: 'Épisode 3 : la nuit & le jour',
      open: { kind: 'file', path: 'https://cdn.exemple.fr/voix/ep3.mp3?token=a&b=2' },
      tags: ['podcast'],
      infos: { mediaType: 'audio', series: 'Les Voix du Soir', artist: 'Atelier Radio', overview: 'Résumé avec du HTML.', published: '2026-12-08', year: 2026, duration: 3723, genres: ['société et culture'] },
      images: { poster: 'https://is1-ssl.mzstatic.com/image/thumb/voix/ep3-600.jpg' },
    });
    assert.equal(els[1].infos.overview, 'Résumé court.');
    assert.equal(store.get('directory').shows['term:les voix du soir'].id, '1234567890');
    for (const c of calls) {
      assert.equal(c.host, HOST);
      assert.ok(!/user-agent|cookie|authorization/i.test(JSON.stringify(c.headers)));
    }
  });

  it('un lien ou un numéro ne cherche rien ; le nombre d’épisodes et le pays suivent les réglages', async () => {
    const { ctx, calls } = fakeContext({ settings: { shows: ['https://podcasts.apple.com/fr/podcast/x/id1234567890'], episodes: '100', country: 'BE' }, answers: directoryAnswers });
    await createDirectory(ctx).scan(null);
    assert.deepEqual(calls.map((c) => [c.path, c.params.limit, c.params.country]), [['/lookup', '100', 'BE']]);
  });

  it('épisodes gardés : pas de nouvelle requête avant `CACHE_TTL`, nouvelle lecture après ou si un réglage change', async () => {
    let t = 1_000_000;
    const { ctx, calls } = fakeContext({ settings: { shows: ['1234567890'] }, answers: directoryAnswers });
    const source = createDirectory(ctx, { now: () => t });
    await source.scan(null);
    await source.scan(null);
    assert.equal(calls.length, 1);
    t += CACHE_TTL + 1;
    await source.scan(null);
    assert.equal(calls.length, 2);
    await ctx.settings.set('episodes', '25');
    await source.scan(null);
    assert.equal(calls.length, 3);
  });

  it('panne de l’annuaire : jamais d’erreur levée (elle désactiverait le plugin) ; derniers épisodes connus, sinon liste vide', async () => {
    let t = 1_000_000;
    const first = fakeContext({ settings: { shows: ['1234567890', 'Inconnu'] }, answers: directoryAnswers });
    const known = await createDirectory(first.ctx, { now: () => t }).scan(null);
    assert.equal(known.length, 2);
    assert.ok(first.logs.some((l) => /No podcast found/.test(String(l[0]))));
    // Même stockage, annuaire en panne, cache expiré.
    const down = fakeContext({ settings: { shows: ['1234567890', 'Inconnu'] }, down: true, stored: Object.fromEntries(first.store) });
    t += CACHE_TTL + 1;
    assert.deepEqual(names(await createDirectory(down.ctx, { now: () => t }).scan(null)), names(known));
    const empty = fakeContext({ settings: { shows: ['1234567890'] }, down: true });
    assert.deepEqual(await createDirectory(empty.ctx).scan(null), []);
    assert.deepEqual(await createDirectory(fakeContext({ answers: () => new Error('x') }).ctx).scan(null), []);
    const weird = fakeContext({ settings: { shows: ['1234567890'] }, answers: () => ({ pas: 'de résultats' }) });
    assert.deepEqual(await createDirectory(weird.ctx).scan(null), []);
  });
});
