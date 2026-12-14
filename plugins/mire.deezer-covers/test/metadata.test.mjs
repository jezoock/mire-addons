// Pochettes Deezer, avec des réponses enregistrées (jamais le vrai service), sans minuterie réelle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeClock, fakeContext, loadRoutes } from './helpers.mjs';

const album = { dir: '/m/Daft Punk - Discovery (2001)', folder: 'Daft Punk - Discovery (2001)' };
const COVER = 'https://cdn-images.dzcdn.net/images/cover/2e018122cb56986277102d2041a592c8/500x500-000000-80-0-0.jpg';

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('deezer'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, fakeClock()) };
}

test('album « Artiste - Titre (année) » : titre exact d’abord, pochette d’un hôte déclaré, genre et date de la fiche', async () => {
  const { provider, calls } = setup();
  assert.deepEqual(await provider.scrape(album, null), {
    title: 'Discovery',
    artist: 'Daft Punk',
    year: '2001',
    genre: 'Dance',
    image: COVER,
    source: 'Deezer',
  });
  // Une recherche, puis la fiche de l'album retenu : pas celle du résultat à l'adresse refusée.
  assert.deepEqual(
    calls.map((c) => c.url.replace('https://api.deezer.com', '')),
    ['/search/album?q=artist%3A%22Daft+Punk%22+album%3A%22Discovery%22&limit=5', '/album/302127'],
  );
});

test('requêtes : GET JSON, sans clé, sans User-Agent (Mire impose le sien)', async () => {
  const { provider, calls } = setup();
  await provider.scrape(album);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.deepEqual(c.headers, { accept: 'application/json' });
    assert.doesNotMatch(c.url, /key|token|secret/i);
  }
});

test('rien trouvé, titre vide ou résultat sans rapport avec le titre : null', async () => {
  const { provider } = setup();
  assert.equal(await provider.scrape({ dir: '/m/Inconnu', folder: 'Inconnu' }), null);
  assert.equal(await provider.scrape({ dir: '/m/x', folder: '(2001)' }), null);
  assert.equal(await provider.scrape({ dir: '/m/Sans rapport', folder: 'Sans rapport' }), null);
});

test('correction : artiste et titre saisis', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ dir: '/m/x', folder: 'x' }, { artist: 'Daft Punk', title: 'Discovery' });
  assert.equal(r.title, 'Discovery');
});

test('détails d’album indisponibles : la fiche reste faite d’après la recherche', async () => {
  const { provider } = setup({ 'https://api.deezer.com/album/302127': { unreachable: true } });
  assert.deepEqual(await provider.scrape(album), { title: 'Discovery', artist: 'Daft Punk', year: '', genre: '', image: COVER, source: 'Deezer' });
});

test('fiche choisie : détails de Deezer ; absente ou numéro illisible : rien d’enregistré', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.byId({ id: '302127', title: 'Discovery' }, {}), {
    title: 'Discovery',
    artist: 'Daft Punk',
    year: '2001',
    genre: 'Dance',
    image: COVER,
    source: 'Deezer',
    picked: true,
  });
  assert.equal(await provider.byId({ id: '900' }, {}), undefined);
  assert.equal(await provider.byId({ id: '../x' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('candidates : titre identique d’abord, pochette par adresse', async () => {
  const { provider } = setup();
  const items = await provider.candidates({ query: 'Discovery', artist: 'Daft Punk' });
  assert.deepEqual(
    items.map((i) => i.id),
    ['302127', '555'],
  );
  assert.deepEqual(items[0], { id: '302127', title: 'Discovery', year: '', sub: 'Daft Punk, Album', image: COVER });
  assert.equal(items[1].sub, 'Daft Punk');
});

test('Deezer en panne, injoignable, trop sollicité : { failure } (texte du plugin), sans adresse ni journal', async () => {
  const url = 'https://api.deezer.com/search/album?q=album%3A%22Panne%22&limit=5';
  for (const [reply, message] of [
    [{ status: 503, json: {} }, 'Deezer a répondu avec le code 503.'],
    [{ status: 429, json: {} }, 'Deezer reçoit trop de demandes en ce moment. Réessayez dans un instant.'],
    [{ unreachable: true }, 'Deezer est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Deezer est injoignable. Vérifiez la connexion Internet.'],
    [{ json: { error: { code: 4, message: 'Quota limit exceeded' } } }, 'Deezer reçoit trop de demandes en ce moment. Réessayez dans un instant.'],
    [{ json: { error: { code: 300, message: 'Invalid' } } }, 'Deezer a répondu avec le code 300.'],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    assert.deepEqual(await provider.scrape({ dir: '/m/Panne', folder: 'Panne' }), { failure: message });
    assert.deepEqual(logs, []);
  }
});

test('textes en anglais selon la langue de l’interface', async () => {
  const { provider } = setup({ 'https://api.deezer.com/search/album?q=album%3A%22Panne%22&limit=5': { unreachable: true } }, { locale: 'en-GB' });
  assert.deepEqual(await provider.scrape({ dir: '/m/Panne', folder: 'Panne' }), { failure: 'Can’t reach Deezer. Check your internet connection.' });
});

test('collect et clé : les albums de l’interface, clé du cœur `a:<dossier>`', () => {
  const { provider } = setup();
  assert.deepEqual(provider.collect({ albums: [album] }), [album]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(album), `a:${album.dir}`);
  assert.deepEqual(provider.kinds, ['album']);
  assert.equal(provider.group, 'music');
});
