// Stockage WebDAV (P6-12) : réponses « multistatus » écrites à la main et rejouées (aucun vrai serveur). Contrat attendu
// par le cœur (P5-12, P6-12a) : emplacement `protocol: 'webdav'`, PROPFIND de profondeur 1, lecture seule, fichiers
// ouverts par leur adresse (clé `remote:<adresse>`), jamais d'identifiants vus du plugin, erreurs affichables.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import createSource, { MAX_ITEMS } from '../src/source.mjs';
import { crawl, entriesOf, parseMultistatus, MAX_PAGES, PAGE_TIMEOUT, PROPFIND_BODY } from '../src/crawl.mjs';
import { TEXT_CATALOGS, translator } from '../src/texts.mjs';
import { BASE, ROOT, fakeContext, location, multistatus } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8'));
const manifest = read('mire-plugin.json');
const films = `${BASE}${ROOT}Films/`;
const amelie = `${films}Am%C3%A9lie%20(2001).mkv`;
const serie = `${films}S%C3%A9rie%20%26%20Co/`;

async function scan(url, kinds, opts = {}) {
  const { ctx, asked } = fakeContext({ granted: [url], ...opts });
  return { elements: await createSource(ctx).scan(location(url, kinds)), asked };
}

describe('manifeste et contrat', () => {
  it('code limité, sans hôte, sans réseau local, sans réglage : Mire accorde l’adresse et garde les identifiants', () => {
    assert.equal(manifest.id, 'mire.source.webdav');
    assert.equal(manifest.level, 'code');
    assert.equal(manifest.permissions, undefined);
    assert.equal(manifest.settings, undefined);
    assert.deepEqual(manifest.contributes.sources, [{ id: 'src-webdav', main: 'src/source.mjs' }]);
  });

  it('ne prend que les emplacements déclarés WebDAV, avec un type de média', () => {
    const s = createSource(fakeContext().ctx);
    assert.equal(s.id, 'src-webdav');
    assert.deepEqual(s.tags, ['remote']);
    assert.ok(s.handles(location(films)));
    assert.ok(s.handles(location('http://nas.local/dav/', ['audio', 'game'])));
    for (const l of [
      location(films, ['video'], null),
      { location: films, url: films, network: false, kinds: ['video'] },
      location(films, ['game']),
      location(films, []),
      location('ftp://nas/dav/'),
      { location: '/home/moi/Films', path: '/home/moi/Films', protocol: 'webdav', network: false, kinds: ['video'] },
      null,
    ])
      assert.ok(!s.handles(l), JSON.stringify(l));
    assert.equal(s.instance(location(films)), films);
  });

  it('textes du code identiques à ceux des catalogues', () => {
    for (const lang of ['fr', 'en']) {
      const { name, ...texts } = read(`i18n/${lang}.json`).messages.source;
      assert.ok(name);
      assert.deepEqual(texts, TEXT_CATALOGS[lang]);
    }
  });

  it('un emplacement qui n’est pas WebDAV n’est jamais interrogé', async () => {
    const { ctx, asked } = fakeContext({ granted: [films] });
    assert.deepEqual(await createSource(ctx).scan(location(films, ['video'], null)), []);
    assert.equal(asked.length, 0);
  });
});

describe('réponses multistatus', () => {
  it('dossiers, accents et espaces encodés, adresses relatives ou absolues, sans sortir du dossier', async () => {
    const { elements } = await scan(films, ['video', 'image']);
    assert.deepEqual(
      elements.map((e) => [e.name, e.open.path]),
      [
        ['Amélie (2001)', amelie],
        ['S01E04', `${serie}S01E04.mp4`],
      ],
    );
    const [film, episode] = elements;
    assert.deepEqual(film, {
      key: `remote:${amelie}`,
      name: 'Amélie (2001)',
      open: { kind: 'file', path: amelie },
      tags: ['remote'],
      infos: {
        folder: 'Films',
        server: 'cloud.example.org',
        subtitles: [`${films}Am%C3%A9lie%20(2001).fr.srt`],
      },
      images: { poster: `${films}Am%C3%A9lie%20(2001).jpg`, background: `${films}fanart.jpg` },
    });
    assert.deepEqual(episode.infos, { folder: 'Série & Co', server: 'cloud.example.org' });
    assert.deepEqual(episode.images, { poster: `${serie}cover.jpg` });
  });

  it('musique : entrée du dossier sans barre finale ignorée, pochette du dossier', async () => {
    const url = `${BASE}${ROOT}Musique/`;
    const { elements } = await scan(url, ['audio']);
    assert.deepEqual(
      elements.map((e) => [e.name, e.images]),
      [['01 - Début', { poster: `${url}folder.jpg` }]],
    );
    assert.deepEqual((await scan(url, ['video'])).elements, []);
  });

  it('adresse sans barre finale : même parcours, mêmes clés', async () => {
    const { elements, asked } = await scan(films.slice(0, -1), ['video']);
    assert.equal(asked[0].url, films);
    assert.equal(elements[0].key, `remote:${amelie}`);
  });

  it('PROPFIND de profondeur 1, jamais autre chose, délai de 15 s, chaque dossier une fois', async () => {
    const { asked } = await scan(films, ['video']);
    assert.deepEqual(
      asked.map((a) => a.url),
      [films, serie, `${serie}Vide/`],
    );
    for (const a of asked) {
      assert.equal(a.options.method, 'PROPFIND');
      assert.equal(a.options.headers.Depth, '1');
      assert.equal(a.options.body, PROPFIND_BODY);
      assert.equal(a.options.timeout, PAGE_TIMEOUT);
      assert.ok(!Object.keys(a.options.headers).some((k) => /^authorization$/i.test(k)), 'aucun identifiant côté plugin');
    }
    assert.match(PROPFIND_BODY, /<d:resourcetype\/>/);
    assert.equal(PAGE_TIMEOUT, 15000);
    assert.equal(MAX_ITEMS, 150000);
    assert.equal(MAX_PAGES, 400);
    const seen = [];
    const { ctx } = fakeContext({ granted: [films] });
    await crawl(ctx.http, films, (u) => seen.push(u), { t: translator('fr'), maxPages: 1 });
    assert.deepEqual(seen, [films]);
  });

  it('entrées hors de l’emplacement ignorées : autre origine, autre dossier, remontée, séparateur encodé', () => {
    const base = new URL(films);
    const { dirs, files } = entriesOf(
      multistatus([
        [`${ROOT}Films/`, 'dir'],
        [`${ROOT}Films/a/`, 'dir'],
        [`${ROOT}Films/b.mkv`, 'file'],
        [`${ROOT}Films-2/c.mkv`, 'file'],
        [`${ROOT}Films/../d.mkv`, 'file'],
        [`${ROOT}Films/e%2fE.mkv`, 'file'],
        [`${ROOT}Films/f%5CF.mkv`, 'file'],
        [`//ailleurs.example.net${ROOT}Films/g.mkv`, 'file'],
        [`http://${new URL(BASE).host}${ROOT}Films/h.mkv`, 'file'],
      ]),
      films,
      base,
    );
    assert.deepEqual(dirs, [`${films}a/`]);
    assert.deepEqual(
      files.map((u) => u.href),
      [`${films}b.mkv`],
    );
  });

  it('XML : préfixes variés, entités, CDATA, entrées sans type', () => {
    const xml =
      '<?xml version="1.0"?><multistatus xmlns="DAV:">' +
      '<response><href>/dav/A%20&amp;%20B/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>' +
      '<D:response xmlns:D="DAV:"><D:href><![CDATA[/dav/x.mkv]]></D:href><D:propstat><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat></D:response>' +
      '<ns0:response><ns0:href>/dav/y&#46;mkv</ns0:href><ns0:propstat><ns0:prop><ns0:resourcetype/></ns0:prop></ns0:propstat></ns0:response>' +
      '<response><propstat/></response>' +
      '</multistatus>';
    assert.deepEqual(parseMultistatus(xml), [
      { href: '/dav/A%20&%20B/', collection: true },
      { href: '/dav/x.mkv', collection: false },
      { href: '/dav/y.mkv', collection: false },
    ]);
    assert.deepEqual(parseMultistatus('pas du xml'), []);
  });
});

describe('erreurs : message affichable', () => {
  it('identifiants absents ou refusés (401), page absente, code de réponse, injoignable, renvoi ailleurs', async () => {
    const at = (p) => `${BASE}${ROOT}${p}/`;
    await assert.rejects(scan(at('Prive'), ['video']), { message: 'identifiant ou mot de passe absent ou refusé' });
    await assert.rejects(scan(at('Prive'), ['video'], { locale: 'en' }), { message: 'user name or password missing or refused' });
    await assert.rejects(scan(at('Absent'), ['video']), { message: 'le serveur a répondu avec le code 404' });
    await assert.rejects(scan(at('Panne'), ['video']), { message: 'le serveur a répondu avec le code 500' });
    await assert.rejects(scan(films, ['video'], { down: true }), { message: 'serveur injoignable' });
    await assert.rejects(scan(at('Redirige'), ['video']), { message: 'le serveur renvoie vers une autre adresse' });
    await assert.rejects(scan(at('Page'), ['video']), { message: 'cette adresse ne ressemble pas à un stockage WebDAV' });
  });

  it('le message ne contient ni adresse ni identifiant', async () => {
    const err = await scan(`${BASE}${ROOT}Prive/`, ['video']).catch((e) => e);
    assert.ok(!/https?:|@|moi/.test(err.message));
  });

  it('un sous-dossier inaccessible est passé', async () => {
    const pages = {
      [`${ROOT}Films/`]: multistatus([
        [`${ROOT}Films/`, 'dir'],
        [`${ROOT}Films/a.mkv`, 'file'],
        [`${ROOT}Films/trou/`, 'dir'],
      ]),
    };
    const { elements } = await scan(films, ['video'], { pages });
    assert.deepEqual(
      elements.map((e) => e.name),
      ['a'],
    );
  });
});
