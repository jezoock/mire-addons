// Serveur Jellyfin ou Emby (P6-09) : réponses de l'API écrites à la main et rejouées (aucun vrai serveur). Contrat
// attendu par le cœur (P5-12, P6-09a) : emplacement `protocol: 'jellyfin'`, `GET /Items` seulement, la clé d'API
// jamais vue du plugin ni mise dans une adresse, fichiers ouverts par leur adresse de flux nue (clé `remote:<adresse>`),
// erreurs affichables.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import createSource, { MAX_ITEMS } from '../src/source.mjs';
import { MAX_PAGES, PAGE_SIZE, PAGE_TIMEOUT, rootOf } from '../src/api.mjs';
import { EXT, extensionOf } from '../src/formats.mjs';
import { MAX_SUBTITLES, nameOf, remoteFileKey } from '../src/items.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { BASE, fakeContext, location, paged, reponse } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8'));
const manifest = read('mire-plugin.json');
const HOST = 'jellyfin.example.org:8920';
const AMELIE = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const EPISODE = '1b2c3d4e5f60718293a4b5c6d7e8f901';
const SERIE = '2c3d4e5f60718293a4b5c6d7e8f9012a';

const videos = reponse('jellyfin-videos').Items;
const musique = reponse('jellyfin-musique').Items;

async function scan(url, kinds, { items = videos, prefix = '', ...opts } = {}) {
  const { ctx, asked } = fakeContext({ granted: [url], answer: paged(items, { prefix }), ...opts });
  return { elements: await createSource(ctx).scan(location(url, kinds)), asked };
}

describe('manifeste et contrat', () => {
  it('code limité, sans hôte, sans réseau local, sans réglage : Mire accorde l’adresse et garde la clé', () => {
    assert.equal(manifest.id, 'mire.source.jellyfin');
    assert.equal(manifest.level, 'code');
    assert.equal(manifest.permissions, undefined);
    assert.equal(manifest.settings, undefined);
    assert.deepEqual(manifest.contributes.sources, [{ id: 'src-jellyfin', main: 'src/source.mjs' }]);
  });

  it('ne prend que les emplacements déclarés Jellyfin ou Emby, avec vidéo ou musique', () => {
    const s = createSource(fakeContext().ctx);
    assert.equal(s.id, 'src-jellyfin');
    assert.deepEqual(s.tags, ['remote']);
    assert.ok(s.handles(location(BASE)));
    assert.ok(s.handles(location('http://nas.local:8096/', ['audio', 'game'])));
    for (const l of [
      location(BASE, ['video'], null),
      location(BASE, ['video'], 'webdav'),
      location(BASE, ['video'], 'plex'),
      { location: BASE, url: BASE, network: false, kinds: ['video'] },
      location(BASE, ['image']),
      location(BASE, ['game']),
      location(BASE, []),
      location('ftp://nas/jellyfin/'),
      { location: '/home/moi/Films', path: '/home/moi/Films', protocol: 'jellyfin', network: false, kinds: ['video'] },
      null,
    ])
      assert.ok(!s.handles(l), JSON.stringify(l));
    assert.equal(s.instance(location(BASE)), BASE);
  });

  it('textes du code identiques à ceux des catalogues', () => {
    for (const lang of ['fr', 'en']) {
      const { name, ...texts } = read(`i18n/${lang}.json`).messages.source;
      assert.ok(name);
      assert.deepEqual(texts, TEXT_CATALOGS[lang]);
    }
  });

  it('un emplacement qui n’est pas Jellyfin n’est jamais interrogé', async () => {
    const { ctx, asked } = fakeContext({ granted: [BASE], answer: paged(videos) });
    assert.deepEqual(await createSource(ctx).scan(location(BASE, ['video'], null)), []);
    assert.equal(asked.length, 0);
  });

  it('formats de lecture : ceux de Mire, extension tirée du conteneur', () => {
    assert.ok(EXT.video.includes('.mkv') && EXT.audio.includes('.flac'));
    assert.equal(extensionOf('mkv', 'video'), '.mkv');
    assert.equal(extensionOf('mov,mp4,m4a,3gp,3g2,mj2', 'video'), '.mov');
    assert.equal(extensionOf('mp3', 'video'), null);
    assert.equal(extensionOf('iso', 'video'), null);
    assert.equal(extensionOf(undefined, 'audio'), null);
  });
});

describe('vidéos', () => {
  it('films, épisodes et vidéos : adresse de flux nue, clé du cœur, images et sous-titres du serveur', async () => {
    const { elements } = await scan(BASE, ['video']);
    assert.deepEqual(
      elements.map((e) => e.name),
      ['Amélie (2001)', 'Friends S01E04 - Le titre & l’épisode', 'Friends - Épisode sans numéro', 'Vidéo de vacances'],
    );
    const film = `${BASE}/Videos/${AMELIE}/stream.mkv?static=true`;
    assert.deepEqual(elements[0], {
      key: `remote:${film}`,
      name: 'Amélie (2001)',
      open: { kind: 'file', path: film },
      tags: ['remote', 'movie'],
      infos: { title: 'Amélie', year: 2001, server: HOST, subtitles: [`${BASE}/Videos/${AMELIE}/${AMELIE}/Subtitles/2/Stream.vtt`] },
      sure: { infos: ['title', 'year'], tags: ['movie', 'series'] },
      images: {
        poster: `${BASE}/Items/${AMELIE}/Images/Primary?tag=aaaa1111&maxHeight=720`,
        background: `${BASE}/Items/${AMELIE}/Images/Backdrop/0?tag=bbbb2222&maxHeight=1080`,
      },
    });
    const [, episode, sansNumero, vacances] = elements;
    assert.equal(episode.open.path, `${BASE}/Videos/${EPISODE}/stream.mov?static=true`);
    assert.deepEqual(episode.infos, { title: 'Le titre & l’épisode', series: 'Friends', season: 1, episode: 4, folder: 'Friends', server: HOST });
    assert.deepEqual(episode.tags, ['remote', 'series']);
    assert.deepEqual(episode.sure, { infos: ['title', 'series', 'season', 'episode', 'year'], tags: ['movie', 'series'] });
    assert.deepEqual(episode.images, {
      poster: `${BASE}/Items/${SERIE}/Images/Primary?tag=cccc3333&maxHeight=720`,
      background: `${BASE}/Items/${SERIE}/Images/Backdrop/0?tag=eeee5555&maxHeight=1080`,
    });
    assert.deepEqual(sansNumero.infos, { title: 'Épisode sans numéro', series: 'Friends', folder: 'Friends', server: HOST });
    assert.match(sansNumero.open.path, /\/stream\.avi\?static=true$/);
    // Vidéo perso : ni film ni série, rien de sûr ; les tags automatiques en décident.
    assert.deepEqual(vacances.infos, { server: HOST });
    assert.deepEqual(vacances.tags, ['remote']);
    assert.equal(vacances.sure, undefined);
    assert.deepEqual(vacances.images, {});
  });

  it('écarte ce qui ne se lit pas : conteneur inconnu, identifiant inattendu, sans nom, autre type', async () => {
    const { elements } = await scan(BASE, ['video']);
    const names = elements.map((e) => e.name);
    for (const absent of ['Image disque', 'Identifiant inattendu', 'Une série entière']) assert.ok(!names.includes(absent), absent);
    assert.ok(elements.every((e) => !e.open.path.includes('..')));
  });

  it('sous-titres : texte seulement, en WebVTT, au plus huit', () => {
    assert.equal(MAX_SUBTITLES, 8);
    const streams = Array.from({ length: 12 }, (_, i) => ({ Type: 'Subtitle', Index: i + 1, IsTextSubtitleStream: true }));
    const item = { Name: 'X', Id: 'abc', Type: 'Movie', MediaSources: [{ Id: 'src1', Container: 'mp4', MediaStreams: streams }] };
    return scan(BASE, ['video'], { items: [item] }).then(({ elements }) => {
      assert.equal(elements[0].infos.subtitles.length, 8);
      assert.equal(elements[0].infos.subtitles[0], `${BASE}/Videos/abc/src1/Subtitles/1/Stream.vtt`);
    });
  });

  it('nom : année du film, numéro d’épisode, titre seul sinon', () => {
    assert.equal(nameOf({ Type: 'Movie', Name: 'A', ProductionYear: 2001 }), 'A (2001)');
    assert.equal(nameOf({ Type: 'Movie', Name: 'A' }), 'A');
    assert.equal(nameOf({ Type: 'Episode', Name: 'Pilote', SeriesName: 'S', ParentIndexNumber: 2, IndexNumber: 10 }), 'S S02E10 - Pilote');
    assert.equal(nameOf({ Type: 'Episode', Name: 'Pilote', ParentIndexNumber: 2, IndexNumber: 10 }), 'S02E10 - Pilote');
    assert.equal(nameOf({ Type: 'Episode', Name: 'Pilote' }), 'Pilote');
    assert.equal(nameOf({ Type: 'Audio', Name: 'A', ProductionYear: 2001 }), 'A');
    assert.equal(nameOf({ Type: 'Movie', Name: '  ' }), null);
  });
});

describe('musique', () => {
  it('titres : artiste, album, piste, pochette de l’album, flux audio', async () => {
    const { elements, asked } = await scan(BASE, ['audio'], { items: musique });
    const debut = `${BASE}/Audio/81930a4b5c6d7e8f9012a3b4c5d6e7f8/stream.flac?static=true`;
    assert.deepEqual(elements[0], {
      key: `remote:${debut}`,
      name: 'Début',
      open: { kind: 'file', path: debut },
      tags: ['remote'],
      infos: { title: 'Début', artist: 'Les Exemples', album: 'Premier album', track: 3, year: 2019, folder: 'Premier album', server: HOST },
      sure: { infos: ['title', 'artist', 'album', 'track', 'year'] },
      images: { poster: `${BASE}/Items/92a4b5c6d7e8f9012a3b4c5d6e7f8091/Images/Primary?tag=ffff6666&maxHeight=720` },
    });
    assert.deepEqual(elements[1].infos, { title: 'Sans pochette', artist: 'Les Exemples', server: HOST });
    assert.match(elements[1].open.path, /\/Audio\/.*\/stream\.mp3\?static=true$/);
    assert.equal(new URL(asked[0].url).searchParams.get('IncludeItemTypes'), 'Audio');
  });

  it('seul le type de média demandé est rendu', async () => {
    assert.deepEqual((await scan(BASE, ['video'], { items: musique })).elements, []);
    assert.deepEqual((await scan(BASE, ['audio'], { items: videos })).elements, []);
    const { elements, asked } = await scan(BASE, ['video', 'audio'], { items: [...videos, ...musique] });
    assert.equal(elements.length, 6);
    assert.equal(new URL(asked[0].url).searchParams.get('IncludeItemTypes'), 'Movie,Episode,Video,MusicVideo,Audio');
  });
});

describe('requêtes : lecture seule, jamais de clé', () => {
  it('GET /Items paginé, délai de 30 s, JSON demandé ; ni en-tête de clé ni clé dans une adresse', async () => {
    const { asked } = await scan(BASE, ['video']);
    assert.equal(asked.length, 1);
    const u = new URL(asked[0].url);
    assert.equal(u.pathname, '/Items');
    assert.equal(u.searchParams.get('Recursive'), 'true');
    assert.equal(u.searchParams.get('Limit'), String(PAGE_SIZE));
    assert.deepEqual(asked[0].options.headers, { Accept: 'application/json' });
    assert.equal(asked[0].options.method, 'GET');
    assert.equal(asked[0].options.timeout, PAGE_TIMEOUT);
    assert.equal(PAGE_TIMEOUT, 30000);
    assert.equal(MAX_ITEMS, 150000);
    assert.ok(PAGE_SIZE * MAX_PAGES >= MAX_ITEMS);
  });

  it('aucun élément rendu ne porte une clé : ni adresse de flux, ni image, ni sous-titre', async () => {
    const { elements } = await scan(BASE, ['video', 'audio'], { items: [...videos, ...musique] });
    const all = JSON.stringify(elements);
    assert.ok(!/api_?key|x-emby-token|x-plex-token|token=|accesstoken/i.test(all));
    for (const e of elements) {
      for (const u of [e.open.path, ...Object.values(e.images), ...(e.infos.subtitles ?? [])]) {
        const url = new URL(u);
        assert.equal(url.origin, BASE);
        assert.ok(![...url.searchParams.keys()].some((k) => !['static', 'tag', 'maxHeight'].includes(k)), u);
        assert.ok(!url.username && !url.password, u);
      }
    }
  });

  it('un test qui poserait la clé le ferait échouer : le faux cœur refuse en-têtes et paramètres réservés', async () => {
    const { ctx } = fakeContext({ granted: [BASE], answer: paged([]) });
    await assert.rejects(ctx.http.request(`${BASE}/Items`, { method: 'GET', headers: { 'X-Emby-Token': 'x' } }), /réservé au cœur/);
    await assert.rejects(ctx.http.request(`${BASE}/Items?api_key=x`, { method: 'GET' }), /Clé dans l/);
    await assert.rejects(ctx.http.request(`${BASE}/Items`, { method: 'POST' }), /Méthode inattendue/);
  });

  it('plus de 200 éléments : une page après l’autre, une seule fois chacune', async () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ Name: `Film ${i}`, Id: `id${i}`, Type: 'Movie', MediaSources: [{ Id: `id${i}`, Container: 'mkv' }] }));
    const { elements, asked } = await scan(BASE, ['video'], { items: many });
    assert.equal(elements.length, 450);
    assert.deepEqual(
      asked.map((a) => new URL(a.url).searchParams.get('StartIndex')),
      ['0', '200', '400'],
    );
    assert.equal(new Set(elements.map((e) => e.key)).size, 450);
  });

  it('éléments en double ignorés', async () => {
    const { elements } = await scan(BASE, ['video'], { items: [videos[0], videos[0]] });
    assert.equal(elements.length, 1);
  });

  it('serveur vide : aucun élément, une seule requête', async () => {
    const { elements, asked } = await scan(BASE, ['video'], { items: [] });
    assert.deepEqual(elements, []);
    assert.equal(asked.length, 1);
  });
});

describe('adresses et variantes', () => {
  it('adresse avec chemin (proxy inverse) et barre finale : tout reste sous cette adresse, même clé', async () => {
    const url = `${BASE}/jellyfin/`;
    const { elements, asked } = await scan(url, ['video'], { prefix: '/jellyfin' });
    assert.equal(new URL(asked[0].url).pathname, '/jellyfin/Items');
    assert.equal(elements[0].open.path, `${BASE}/jellyfin/Videos/${AMELIE}/stream.mkv?static=true`);
    assert.equal(elements[0].key, remoteFileKey(elements[0].open.path));
    for (const e of elements) assert.ok(e.open.path.startsWith(`${BASE}/jellyfin/`));
    assert.equal(rootOf(`${BASE}/jellyfin/?x=1#y`), `${BASE}/jellyfin`);
    assert.equal(rootOf(BASE), BASE);
    assert.equal(rootOf(`${BASE}/`), BASE);
  });

  it('Emby : sous `/emby` quand la racine répond « introuvable », ses identifiants numériques', async () => {
    const emby = reponse('emby-films').Items;
    const { elements, asked } = await scan(BASE, ['video'], { items: emby, prefix: '/emby' });
    assert.deepEqual(
      asked.map((a) => new URL(a.url).pathname),
      ['/Items', '/emby/Items'],
    );
    assert.equal(elements.length, 1);
    assert.equal(elements[0].name, 'Le Film d’Emby (1999)');
    assert.equal(elements[0].open.path, `${BASE}/emby/Videos/48213/stream.mp4?static=true`);
    assert.equal(elements[0].images.poster, `${BASE}/emby/Items/48213/Images/Primary?tag=abcd1234&maxHeight=720`);
    assert.deepEqual(elements[0].infos.subtitles, [`${BASE}/emby/Videos/48213/mediasource_48213/Subtitles/1/Stream.vtt`]);
  });

  it('l’adresse de chaque fichier est sous l’emplacement : le cœur garde la clé `remote:`', async () => {
    for (const url of [BASE, `${BASE}/jellyfin`]) {
      const { elements } = await scan(url, ['video'], { prefix: new URL(url).pathname === '/' ? '' : '/jellyfin' });
      for (const e of elements) {
        assert.ok(e.open.path.startsWith(`${rootOf(url)}/`));
        assert.equal(e.key, `remote:${new URL(e.open.path).href}`);
      }
    }
  });
});

describe('erreurs : message affichable', () => {
  const answer = (r) => () => r;

  it('clé absente ou refusée (401), code de réponse, injoignable, renvoi ailleurs, page ordinaire', async () => {
    await assert.rejects(scan(BASE, ['video'], { keyAccepted: false }), { message: 'clé d’accès absente ou refusée' });
    await assert.rejects(scan(BASE, ['video'], { keyAccepted: false, locale: 'en' }), { message: 'access key missing or refused' });
    for (const [status, text] of [
      [403, 'le serveur a répondu avec le code 403'],
      [500, 'le serveur a répondu avec le code 500'],
    ])
      await assert.rejects(scan(BASE, ['video'], { items: [], answer: answer({ status }) }), { message: text });
    await assert.rejects(scan(BASE, ['video'], { down: true }), { message: 'serveur injoignable' });
    await assert.rejects(scan(BASE, ['video'], { answer: answer({ refused: true }) }), { message: 'le serveur renvoie vers une autre adresse' });
    await assert.rejects(scan(BASE, ['video'], { answer: answer({ body: '<html><body>Bonjour</body></html>' }) }), {
      message: 'cette adresse ne ressemble pas à un serveur Jellyfin ou Emby',
    });
    await assert.rejects(scan(BASE, ['video'], { answer: answer({ body: { message: 'autre chose' } }) }), { message: 'cette adresse ne ressemble pas à un serveur Jellyfin ou Emby' });
  });

  it('introuvable à la racine comme sous `/emby` : code 404', async () => {
    await assert.rejects(scan(BASE, ['video'], { answer: answer({ status: 404, body: 'absent' }) }), { message: 'le serveur a répondu avec le code 404' });
  });

  it('une page suivante inaccessible fait échouer l’analyse : jamais de liste tronquée prise pour complète', async () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ Name: `F${i}`, Id: `id${i}`, Type: 'Movie', MediaSources: [{ Id: `id${i}`, Container: 'mkv' }] }));
    const base = paged(many);
    const answerCut = (url) => (url.searchParams.get('StartIndex') === '200' ? { status: 500 } : base(url));
    await assert.rejects(scan(BASE, ['video'], { answer: answerCut }), { message: 'le serveur a répondu avec le code 500' });
  });

  it('le message ne contient ni adresse ni clé', async () => {
    for (const opts of [{ keyAccepted: false }, { down: true }, { answer: answer({ status: 500 }) }]) {
      const err = await scan(BASE, ['video'], opts).catch((e) => e);
      assert.ok(!/https?:|jellyfin\.example|8920|token|api_?key/i.test(err.message), err.message);
    }
  });
});
