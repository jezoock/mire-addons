// Paroles d'un morceau (P6-18) : requêtes envoyées à LRCLIB, choix des paroles et échecs, sur des réponses rejouées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LYRICS_LIMITS, cleanLyrics, parseLyrics } from '@mire/plugin-sdk';
import createMetadata from '../src/metadata.mjs';
import { MAX_CHARS, MAX_LINES, usable } from '../src/lyrics.mjs';
import { fakeContext, fixtures, track } from './helpers.mjs';

const fx = fixtures();
const run = async (replies, item = track()) => {
  const { ctx, calls } = fakeContext(replies);
  const found = await createMetadata(ctx).scrape(item);
  // Toute parole rendue passe `cleanLyrics` du SDK telle quelle.
  if (found?.lyrics !== undefined) assert.equal(cleanLyrics(found.lyrics), found.lyrics);
  return { found, calls };
};

test('morceau exact : une seule requête, paroles synchronisées telles que Mire les gardera', async () => {
  const { found, calls } = await run({ get: { json: fx.synced } });
  assert.deepEqual(found, { title: 'Aube', image: null, lyrics: fx.synced.syncedLyrics.trimEnd(), source: 'LRCLIB' });
  assert.equal(parseLyrics(cleanLyrics(found.lyrics)).synced, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://lrclib.net/api/get?track_name=Aube&artist_name=Les+Essais&album_name=Jour&duration=201');
  assert.equal(calls[0].options.timeout, 10000);
});

test('compilation : l’artiste du morceau (trackArtist) remplace « Various Artists »', async () => {
  const item = track({ artist: 'Various Artists', trackArtist: 'Les Essais' });
  const { found, calls } = await run({ get: { json: fx.synced } }, item);
  assert.equal(found.source, 'LRCLIB');
  assert.equal(calls[0].url, 'https://lrclib.net/api/get?track_name=Aube&artist_name=Les+Essais&album_name=Jour&duration=201');
  // Un artiste du morceau inconnu ne remplace pas celui de l'album.
  const other = await run({ get: { json: fx.synced } }, track({ trackArtist: 'Unknown Artist' }));
  assert.equal(other.calls[0].params.artist_name, 'Les Essais');
});

test('seuls le titre, l’artiste, l’album et la durée partent : ni le nom du fichier, ni un chemin, ni en-tête ajouté', async () => {
  const item = track({ name: 'fichier-prive.mp3', path: '/home/moi/Musique/fichier-prive.mp3' });
  const { calls } = await run({ search: { json: [] } }, item);
  assert.deepEqual(calls.map((c) => [c.path, Object.keys(c.params)]), [
    ['/api/get', ['track_name', 'artist_name', 'album_name', 'duration']],
    ['/api/search', ['track_name', 'artist_name']],
  ]);
  for (const c of calls) {
    assert.ok(!c.url.includes('prive') && !c.url.includes('home'), c.url);
    assert.deepEqual(c.options.headers, { accept: 'application/json' });
    assert.equal(c.options.method, undefined);
  }
});

test('sans paroles synchronisées : les paroles simples', async () => {
  const { found, calls } = await run({ get: { json: fx.plain } });
  assert.equal(found.lyrics, fx.plain.plainLyrics);
  assert.equal(parseLyrics(found.lyrics).synced, false);
  assert.equal(calls.length, 1);
});

test('instrumental : une fiche sans paroles (Mire ne le redemande plus)', async () => {
  const { found, calls } = await run({ get: { json: fx.instrumental } });
  assert.deepEqual(found, { title: 'Aube', image: null, source: 'LRCLIB' });
  assert.equal(calls.length, 1);
});

test('morceau exact introuvable ou vide : une seule recherche, le bon titre du bon artiste à la bonne durée', async () => {
  for (const get of [undefined, { json: fx.empty }, { status: 400, json: {} }]) {
    const { found, calls } = await run({ get, search: { json: fx.search } });
    assert.equal(found.lyrics, fx.search[4].syncedLyrics.trimEnd());
    assert.deepEqual(calls.map((c) => c.path), ['/api/get', '/api/search']);
  }
});

test('recherche : sans album ou sans durée, c’est la seule requête ; titre et artiste sans précisions ni invités', async () => {
  const item = track({ title: 'Aube (Remastered 2011)', artist: 'Les Essais feat. Untel', album: undefined });
  const { found, calls } = await run({ search: { json: fx.search } }, item);
  assert.equal(found.lyrics, fx.search[4].syncedLyrics.trimEnd());
  assert.deepEqual(calls.map((c) => [c.path, c.params]), [['/api/search', { track_name: 'Aube', artist_name: 'Les Essais' }]]);
  const noDuration = await run({ search: { json: fx.search } }, track({ duration: undefined }));
  assert.deepEqual(noDuration.calls.map((c) => c.path), ['/api/search']);
  assert.equal(parseLyrics(noDuration.found.lyrics).synced, true);
});

test('recherche : à défaut de synchronisées, les paroles simples de même durée', async () => {
  const { found } = await run({ search: { json: fx.search.slice(0, 4) } });
  assert.equal(found.lyrics, fx.search[3].plainLyrics);
});

test('recherche : une autre durée ne donne jamais de paroles synchronisées (leurs temps seraient faux)', async () => {
  const { found } = await run({ search: { json: [fx.search[2]] } });
  assert.equal(found.lyrics, 'Paroles de la version longue');
  assert.equal(parseLyrics(found.lyrics).synced, false);
  const { found: none } = await run({ search: { json: [{ ...fx.search[2], plainLyrics: null }] } });
  assert.equal(none, null);
});

test('recherche : un autre artiste, un autre titre ou une version en concert ne conviennent pas', async () => {
  const live = { ...fx.search[4], trackName: 'Aube (Live)' };
  const { found, calls } = await run({ search: { json: [fx.search[0], fx.search[1], live] } });
  assert.equal(found, null);
  assert.equal(calls.length, 2);
  assert.equal((await run({ search: { json: [] } })).found, null);
});

test('recherche : instrumental seulement pour le titre exact, et après des paroles de même durée', async () => {
  const instrumental = { ...fx.instrumental, trackName: 'Aube' };
  assert.deepEqual((await run({ search: { json: [instrumental, fx.search[2]] } })).found, { title: 'Aube', image: null, source: 'LRCLIB' });
  assert.equal((await run({ search: { json: [instrumental, fx.search[4]] } })).found.lyrics, fx.search[4].syncedLyrics.trimEnd());
  const version = { ...fx.instrumental, trackName: 'Aube (feat. Untel)' };
  assert.equal((await run({ search: { json: [version] } })).found, null);
});

test('comparaison des titres : « ft » sans point, ponctuation seule et autres écritures ne se confondent pas', async () => {
  const other = (title, found) =>
    run({ search: { json: [{ ...fx.synced, trackName: found }] } }, track({ title, album: undefined })).then((r) => r.found);
  for (const [title, candidate] of [['10 ft Tall', '10 ft Under'], ['A Feat of Strength', 'A'], ['?', '!'], ['กิน', 'กัน']])
    assert.equal(await other(title, candidate), null, `${title} / ${candidate}`);
  for (const [title, candidate] of [['Été indien', 'ete indien'], ['Aube ft. Untel', 'Aube'], ['?', '?'], ['Nuit & jour', 'Nuit and Jour']])
    assert.ok((await other(title, candidate))?.lyrics, `${title} / ${candidate}`);
});

test('artiste ou titre manquant : rien n’est envoyé, et rien n’est noté comme introuvable', async () => {
  for (const item of [track({ artist: undefined }), track({ artist: '  ' }), track({ artist: 'Various Artists' }), track({ artist: 'Artistes variés' }), track({ title: '' })]) {
    const { found, calls } = await run({ get: { json: fx.synced } }, item);
    assert.equal(found, undefined);
    assert.equal(calls.length, 0);
  }
});

test('LRCLIB en panne : un message simple, aucune seconde requête', async () => {
  const cases = [
    [{ unreachable: true }, 'LRCLIB est injoignable. Vérifiez la connexion Internet.'],
    [{ status: 429, json: {} }, 'LRCLIB reçoit trop de demandes en ce moment. Réessayez dans un instant.'],
    [{ status: 503, text: '' }, 'LRCLIB a répondu avec le code 503.'],
    [{ text: '<html>' }, 'LRCLIB est injoignable. Vérifiez la connexion Internet.'],
  ];
  for (const [get, failure] of cases) {
    const { found, calls } = await run({ get, search: { json: fx.search } });
    assert.deepEqual(found, { failure });
    assert.equal(calls.length, 1);
  }
  const { ctx } = fakeContext({ search: { unreachable: true }, locale: 'en' });
  assert.deepEqual(await createMetadata(ctx).scrape(track()), { failure: 'Can’t reach LRCLIB. Check your internet connection.' });
});

test('paroles : les bornes de cleanLyrics ; trop longues synchronisées, les simples à la place', async () => {
  assert.equal(MAX_CHARS, LYRICS_LIMITS.chars);
  assert.equal(MAX_LINES, LYRICS_LIMITS.lines);
  const long = '[00:01.00] la\n'.repeat(MAX_LINES + 1);
  assert.equal(cleanLyrics(long), null);
  assert.equal(usable(long), null);
  const { found } = await run({ get: { json: { ...fx.synced, syncedLyrics: long } } });
  assert.equal(found.lyrics, fx.synced.plainLyrics);
  for (const raw of [undefined, null, 12, '', '\r\n \n', 'a'.repeat(MAX_CHARS + 1)]) assert.equal(usable(raw), null);
  assert.equal(usable('\r\nUn\r\nDeux\r\n'), 'Un\nDeux');
});

test('réponse inattendue : pas d’erreur, rien de trouvé', async () => {
  for (const json of [null, {}, 'oui', [null, 3, {}]]) assert.equal((await run({ get: { json }, search: { json } })).found, null);
});
