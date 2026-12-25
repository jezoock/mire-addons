// Serveur Plex (P6-10) : réponses écrites à la main sur la forme de l'API de Plex, et rejouées (aucun vrai serveur).
// Contrat attendu par le cœur (P5-12, P6-09a) : emplacement `protocol: 'plex'`, `GET` seulement, jeton ajouté par Mire
// (jamais vu du plugin, jamais dans une adresse), fichiers ouverts par leur adresse (clé `remote:<adresse>`), erreurs
// affichables.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import createSource, { MAX_ITEMS } from '../src/source.mjs';
import { addressOf, baseOf, listAll, MAX_PAGES, PAGE_SIZE, PAGE_TIMEOUT } from '../src/api.mjs';
import { addElements } from '../src/items.mjs';
import { TEXT_CATALOGS, translator } from '../src/texts.mjs';
import { BASE, PAGES, fakeContext, location } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8'));
const manifest = read('mire-plugin.json');

async function scan({ url = BASE, kinds, ...opts } = {}) {
  const { ctx, asked } = fakeContext({ granted: [url], ...opts });
  return { elements: await createSource(ctx).scan(location(url, kinds)), asked };
}
const part = (n, stamp, ext) => `${BASE}/library/parts/${n}/${stamp}/file.${ext}`;
const byName = (elements) => Object.fromEntries(elements.map((e) => [e.name, e]));

describe('manifeste et contrat', () => {
  it('code limité, sans hôte, sans réseau local, sans réglage : Mire accorde l’adresse et garde le jeton', () => {
    assert.equal(manifest.id, 'mire.source.plex');
    assert.equal(manifest.level, 'code');
    assert.equal(manifest.permissions, undefined);
    assert.equal(manifest.settings, undefined);
    assert.deepEqual(manifest.contributes.sources, [{ id: 'src-plex', main: 'src/source.mjs' }]);
  });

  it('ne prend que les emplacements déclarés « Serveur Plex », avec un type de média', () => {
    const s = createSource(fakeContext().ctx);
    assert.equal(s.id, 'src-plex');
    assert.deepEqual(s.tags, ['remote']);
    assert.ok(s.handles(location()));
    assert.ok(s.handles(location('https://plex.example.org/', ['video', 'game'])));
    for (const l of [
      location(BASE, ['video'], null),
      location(BASE, ['video'], 'jellyfin'),
      location(BASE, ['game']),
      location(BASE, []),
      location('ftp://nas/plex'),
      { location: '/home/moi/Films', path: '/home/moi/Films', protocol: 'plex', network: false, kinds: ['video'] },
      null,
    ])
      assert.ok(!s.handles(l), JSON.stringify(l));
    assert.equal(s.instance(location()), BASE);
  });

  it('textes du code identiques à ceux des catalogues', () => {
    for (const lang of ['fr', 'en']) {
      const { name, ...texts } = read(`i18n/${lang}.json`).messages.source;
      assert.ok(name);
      assert.deepEqual(texts, TEXT_CATALOGS[lang]);
    }
  });

  it('un emplacement d’un autre genre n’est jamais interrogé', async () => {
    const { ctx, asked } = fakeContext();
    assert.deepEqual(await createSource(ctx).scan(location(BASE, ['video'], null)), []);
    assert.equal(asked.length, 0);
  });
});

describe('requêtes', () => {
  it('GET en JSON sous l’adresse saisie, bibliothèques des types demandés, rien vers plex.tv', async () => {
    const { asked } = await scan();
    assert.deepEqual(
      asked.map((a) => a.url),
      [
        `${BASE}/library/sections`,
        `${BASE}/library/sections/1/all?type=1`,
        `${BASE}/library/sections/2/all?type=4`,
        `${BASE}/library/sections/3/all?type=10`,
        `${BASE}/library/sections/4/all?type=13`,
      ],
    );
    for (const a of asked) {
      assert.equal(a.options.method, undefined);
      assert.equal(a.options.body, undefined);
      assert.equal(a.options.headers.Accept, 'application/json');
      assert.equal(a.options.timeout, PAGE_TIMEOUT);
      assert.ok(!/plex\.tv/i.test(a.url));
    }
    assert.deepEqual(
      (await scan({ kinds: ['audio'] })).asked.map((a) => a.url),
      [`${BASE}/library/sections`, `${BASE}/library/sections/3/all?type=10`],
    );
  });

  it('jamais de jeton : ni en-tête d’identification, ni dans une adresse demandée ou rendue', async () => {
    const { elements, asked } = await scan();
    for (const a of asked)
      assert.ok(!Object.keys(a.options.headers).some((k) => /^(x-plex-token|x-emby-token|authorization)$/i.test(k)), 'aucun jeton côté plugin');
    assert.ok(!/x-plex-token|token=/i.test(JSON.stringify([asked.map((a) => a.url), elements])));
    // Même si le serveur en glissait un dans un chemin.
    assert.equal(addressOf(baseOf(BASE), '/library/parts/1/file.mkv?X-Plex-Token=abc'), `${BASE}/library/parts/1/file.mkv`);
  });

  it('adresses données par le serveur : sous la sienne seulement', () => {
    const base = baseOf('https://maison.example.org/plex?x=1#y');
    assert.equal(base.href, 'https://maison.example.org/plex/');
    assert.equal(addressOf(base, '/library/sections'), 'https://maison.example.org/plex/library/sections');
    for (const bad of [
      'library/sections',
      '/../autre',
      'https://ailleurs.example.net/x.mkv',
      '//ailleurs.example.net/x.mkv',
      '/a%2Fb.mkv',
      '',
      null,
      4,
    ]) {
      const got = addressOf(base, bad);
      assert.ok(got === null || got.startsWith(base.href), `${bad} → ${got}`);
    }
    assert.equal(addressOf(base, '/../autre'), null);
    assert.equal(addressOf(base, '/a%2Fb.mkv'), null);
    assert.equal(addressOf(base, 'https://ailleurs.example.net/x.mkv'), null);
  });

  it('serveur derrière un relais, à un chemin : requêtes et fichiers sous ce chemin', async () => {
    const url = 'https://maison.example.org/plex';
    const { elements, asked } = await scan({ url, kinds: ['image'], prefix: '/plex' });
    assert.equal(asked[0].url, `${url}/library/sections`);
    assert.equal(elements[0].open.path, `${url}/library/parts/41/1700000009/file.jpg`);
    assert.equal(elements[0].infos.server, 'maison.example.org');
  });

  it('longues listes lues page par page', async () => {
    const all = Array.from({ length: 1201 }, (_, i) => ({ ratingKey: String(i) }));
    const pages = { '/library/sections/1/all?type=1': { MediaContainer: { Metadata: all } } };
    const { ctx, asked } = fakeContext({ pages });
    const got = [];
    await listAll(ctx.http, `${BASE}/library/sections/1/all?type=1`, (items) => got.push(...items));
    assert.equal(got.length, 1201);
    assert.deepEqual(
      asked.map((a) => [a.options.headers['X-Plex-Container-Start'], a.options.headers['X-Plex-Container-Size']]),
      [
        ['0', '500'],
        ['500', '500'],
        ['1000', '500'],
      ],
    );
    assert.equal(PAGE_SIZE, 500);
    assert.equal(MAX_PAGES, 300);
    assert.equal(MAX_ITEMS, 150000);
  });

  it('sans total annoncé : une page incomplète ou plus grande que demandé est la dernière ; nombre de pages borné', async () => {
    const reply = (n) => ({ request: async () => ({ status: 200, text: JSON.stringify({ MediaContainer: { Metadata: Array(n).fill({}) } }) }) });
    const count = async (n, options) => {
      let pages = 0;
      await listAll(reply(n), BASE, () => pages++, options);
      return pages;
    };
    assert.equal(await count(3), 1);
    assert.equal(await count(900), 1);
    assert.equal(await count(0), 1);
    assert.equal(await count(2, { pageSize: 2, maxPages: 4 }), 4);
  });
});

describe('éléments', () => {
  it('films : première version, titre et année, affiche et fond, genres, clé d’un fichier en ligne', async () => {
    const { elements } = await scan({ kinds: ['video'] });
    const film = byName(elements)['Amélie (2001)'];
    const url = part(11, 1700000001, 'mkv');
    assert.deepEqual(film, {
      key: `remote:${url}`,
      name: 'Amélie (2001)',
      open: { kind: 'file', path: url },
      tags: ['remote', 'movie'],
      infos: {
        title: 'Amélie',
        year: 2001,
        genres: ['Comédie', 'Romance'],
        overview: 'Une serveuse de Montmartre change la vie des gens qui l’entourent.',
        folder: 'Films',
        server: '192.168.1.10:32400',
        mediaType: 'video',
      },
      sure: { infos: ['title', 'year', 'genres', 'overview'], tags: ['movie', 'series'] },
      images: { poster: `${BASE}/library/metadata/101/thumb/1700000001`, background: `${BASE}/library/metadata/101/art/1700000001` },
    });
  });

  it('film en plusieurs fichiers : un élément par partie ; fichiers disparus ou absents ignorés', async () => {
    const { elements } = await scan({ kinds: ['video'] });
    assert.deepEqual(
      elements.map((e) => [e.name, e.open.path]).filter(([n]) => !/S\d\dE\d\d|Journal|Amélie/.test(n)),
      [
        ['Le Grand Voyage (1963) - partie 1', part(13, 1700000003, 'avi')],
        ['Le Grand Voyage (1963) - partie 2', part(14, 1700000003, 'avi')],
      ],
    );
    const en = await scan({ kinds: ['video'], locale: 'en' });
    assert.ok(en.elements.some((e) => e.name === 'Le Grand Voyage (1963) - part 2'));
  });

  it('épisodes : « Série S01E03 - Titre », saison et épisode, affiche de la série', async () => {
    const { elements } = await scan({ kinds: ['video'] });
    const names = byName(elements);
    const ep = names['Le Bureau S01E03 - Pilote'];
    assert.deepEqual(ep.infos, {
      title: 'Pilote',
      series: 'Le Bureau',
      season: 1,
      episode: 3,
      year: 2015,
      folder: 'Le Bureau',
      server: '192.168.1.10:32400',
      mediaType: 'video',
    });
    assert.deepEqual(ep.tags, ['remote', 'series']);
    assert.deepEqual(ep.sure, { infos: ['title', 'series', 'season', 'episode', 'year', 'overview'], tags: ['movie', 'series'] });
    assert.deepEqual(ep.images, { poster: `${BASE}/library/metadata/200/thumb/1700000005`, background: `${BASE}/library/metadata/200/art/1700000005` });
    // Émission rangée par année : pas de mention « S2024E01 ».
    const daily = names['Le Journal - Le 1er mai'];
    assert.equal(daily.infos.season, 2024);
    // Série sûre : le tag automatique des films ne la classe pas en film d'après son nom.
    assert.deepEqual(daily.tags, ['remote', 'series']);
    assert.deepEqual(daily.sure.tags, ['movie', 'series']);
    assert.deepEqual(daily.images, { poster: `${BASE}/library/metadata/202/thumb/1700000006` });
  });

  it('musique : piste en tête du nom, artiste et album lisibles dans le dossier, pochette de l’album', async () => {
    const { elements } = await scan({ kinds: ['audio'] });
    assert.deepEqual(
      elements.map((e) => e.name),
      ['01 - 99 Luftballons', 'Intro'],
    );
    assert.deepEqual(elements[0].infos, {
      title: '99 Luftballons',
      artist: 'Nena',
      album: 'Nena - Best of',
      track: 1,
      year: 1984,
      folder: 'Nena - Nena - Best of',
      server: '192.168.1.10:32400',
      mediaType: 'audio',
    });
    assert.deepEqual(elements[0].tags, ['remote']);
    assert.deepEqual(elements[0].sure, { infos: ['title', 'artist', 'album', 'track', 'year'] });
    assert.deepEqual(elements[0].images, { poster: `${BASE}/library/metadata/300/thumb/1700000007`, background: `${BASE}/library/metadata/299/art/1700000007` });
    // Un « - » dans le nom de l'artiste ne le coupe pas en deux.
    assert.equal(elements[1].infos.folder, 'Artistes – Variés - Compilation');
    assert.equal(elements[1].infos.artist, 'Artistes - Variés');
  });

  it('photos : nom, album, sans affiche', async () => {
    const { elements } = await scan({ kinds: ['image'] });
    assert.deepEqual(
      elements.map((e) => [e.name, e.open.path, e.infos, e.images, e.tags, e.sure]),
      [['IMG_0042', part(41, 1700000009, 'jpg'), { year: 2023, folder: 'Vacances', server: '192.168.1.10:32400', mediaType: 'image' }, {}, ['remote'], undefined]],
    );
  });

  it('fiches incomplètes ou mal formées : sans erreur ; même fichier une seule fois, bornes', () => {
    const about = { base: baseOf(BASE), sort: 'movie', section: 'Films', t: translator('fr') };
    const out = [];
    const seen = new Set();
    for (const meta of [null, 'x', {}, { Media: 'x' }, { Media: [{ Part: null }] }]) addElements(meta, about, out, seen, 10);
    assert.deepEqual(out, []);
    const meta = { title: 4, Genre: [{}], Media: [{ Part: [{ key: '/library/parts/1/2/Mon%20film.mkv' }] }] };
    addElements(meta, about, out, seen, 10);
    addElements(meta, about, out, seen, 10);
    assert.deepEqual(
      out.map((e) => [e.name, e.infos]),
      [['Mon film.mkv', { folder: 'Films', server: '192.168.1.10:32400', mediaType: 'video' }]],
    );
    addElements({ Media: [{ Part: [{ key: '/library/parts/2/2/file.mkv' }] }] }, about, out, seen, 1);
    assert.equal(out.length, 1);
  });
});

describe('erreurs : message affichable', () => {
  const fails = (page) => ({ pages: { ...PAGES, '/library/sections': page } });

  it('jeton refusé (401), pas un serveur Plex, code de réponse, injoignable, renvoi ailleurs', async () => {
    await assert.rejects(scan(fails({ status: 401 })), { message: 'jeton Plex absent ou refusé' });
    await assert.rejects(scan({ ...fails({ status: 401 }), locale: 'en' }), { message: 'Plex token missing or refused' });
    await assert.rejects(scan({ pages: {} }), { message: 'cette adresse ne ressemble pas à un serveur Plex' });
    await assert.rejects(scan(fails('<html>Bonjour</html>')), { message: 'cette adresse ne ressemble pas à un serveur Plex' });
    await assert.rejects(scan(fails('{"autre":1}')), { message: 'cette adresse ne ressemble pas à un serveur Plex' });
    await assert.rejects(scan(fails({ status: 500 })), { message: 'le serveur a répondu avec le code 500' });
    await assert.rejects(scan(fails({ refused: true })), { message: 'le serveur renvoie vers une autre adresse' });
    await assert.rejects(scan({ down: true }), { message: 'serveur injoignable' });
  });

  it('une bibliothèque en panne garde l’analyse précédente ; une bibliothèque retirée est passée', async () => {
    const broken = { ...PAGES, '/library/sections/2/all?type=4': { status: 500 } };
    await assert.rejects(scan({ pages: broken }), { message: 'le serveur a répondu avec le code 500' });
    const { ['/library/sections/2/all?type=4']: gone, ...without } = PAGES;
    const { elements } = await scan({ pages: without, kinds: ['video'] });
    assert.ok(gone && elements.length && elements.every((e) => !e.infos.series));
  });

  it('le message ne contient ni adresse ni jeton', async () => {
    const err = await scan(fails({ status: 401 })).catch((e) => e);
    assert.ok(!/https?:|X-Plex|192\.168/.test(err.message));
  });
});
