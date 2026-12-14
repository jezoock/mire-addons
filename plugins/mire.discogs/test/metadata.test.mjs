// Infos Discogs, avec des réponses enregistrées (jamais le vrai service), sans minuterie réelle. Le jeton est faux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { TOKEN, fakeClock, fakeContext, loadRoutes } from './helpers.mjs';

const album = { dir: '/m/Daft Punk - Discovery (2001)', folder: 'Daft Punk - Discovery (2001)' };
const COVER = 'https://i.discogs.com/aaaaaaaa/rs:fit/g:sm/q:90/h:600/w:600/discovery.jpeg';

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('discogs'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, fakeClock()) };
}

test('album « Artiste - Titre (année) » : une seule requête (master), titre exact d’abord, genre et premier style', async () => {
  const { provider, calls } = setup();
  assert.deepEqual(await provider.scrape(album, null), { title: 'Discovery', artist: 'Daft Punk', year: '2001', genre: 'Electronic, House', image: COVER, source: 'Discogs' });
  assert.deepEqual(calls.map((c) => c.url), ['https://api.discogs.com/database/search?type=master&release_title=Discovery&artist=Daft+Punk&per_page=5']);
});

test('le jeton part dans l’en-tête Authorization, jamais dans l’adresse ; aucun User-Agent (Mire impose le sien)', async () => {
  const { provider, calls } = setup();
  await provider.scrape(album);
  await provider.candidates({ query: 'Discovery', artist: 'Daft Punk' });
  assert.ok(calls.length >= 2);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.deepEqual(c.headers, { accept: 'application/json', authorization: `Discogs token=${TOKEN}` });
    assert.ok(!c.url.includes(TOKEN));
  }
});

test('sans artiste : le premier résultat du bon titre ; « Nirvana (2) » est « Nirvana » ; année absente : vide', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape({ dir: '/m/Discovery', folder: 'Discovery' }), { title: 'Discovery', artist: 'Nirvana', year: '2001', genre: 'Rock', image: 'https://i.discogs.com/rock.jpg', source: 'Discogs' });
  const noYear = setup({ 'https://api.discogs.com/database/search?type=master&release_title=Discovery&per_page=5': { json: { results: [{ id: 8443, type: 'master', title: 'Daft Punk - Discovery', cover_image: null }] } } });
  assert.deepEqual(await noYear.provider.scrape({ dir: '/m/Discovery', folder: 'Discovery' }), { title: 'Discovery', artist: 'Daft Punk', year: '', genre: '', image: null, source: 'Discogs' });
});

test('aucune master : repli sur les éditions', async () => {
  const { provider, calls } = setup();
  const r = await provider.scrape({ dir: '/m/x', folder: 'Un Groupe - Sans master' });
  assert.deepEqual(r, { title: 'Sans master', artist: 'Un Groupe', year: '1999', genre: 'Pop, Synth-pop', image: 'https://i.discogs.com/bbbb/sans-master.jpeg', source: 'Discogs' });
  assert.deepEqual(calls.map((c) => new URL(c.url).searchParams.get('type')), ['master', 'release']);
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
  assert.equal(r.year, '2001');
});

test('fiche choisie : détails de la master ou de l’édition, image principale d’un hôte déclaré seulement', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.byId({ id: 'm8442' }, {}), {
    title: 'Discovery',
    artist: 'Daft Punk',
    year: '2001',
    genre: 'Electronic, House',
    image: 'https://i.discogs.com/aaaaaaaa/discovery.jpeg',
    source: 'Discogs',
    picked: true,
  });
  const r = await provider.byId({ id: 'r555' }, {});
  assert.equal(r.artist, 'Un Groupe, Invité');
  assert.equal(r.image, null);
});

test('fiche choisie : numéro de forme inattendue, album absent ou sans titre : rien d’enregistré, aucune requête pour un numéro illisible', async () => {
  const { provider, calls } = setup();
  for (const id of ['', '8442', 'm', 'm../x', 'x1', 'm1/../../x', `m${'9'.repeat(30)}`, undefined, 42]) assert.equal(await provider.byId({ id }, {}), undefined, String(id));
  assert.deepEqual(calls, []);
  assert.equal(await provider.byId({ id: 'm999' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'm3' }, {}), undefined);
});

test('candidates : titre identique d’abord, numéro préfixé par la nature, pochette par adresse', async () => {
  const { provider } = setup();
  const items = await provider.candidates({ query: 'Discovery', artist: 'Daft Punk' });
  assert.deepEqual(items.map((i) => i.id), ['m8442', 'm11']);
  assert.deepEqual(items[0], { id: 'm8442', title: 'Discovery', year: '2001', sub: 'Daft Punk, Album', image: 'https://i.discogs.com/aaaaaaaa/discovery.jpeg' });
});

test('sans jeton : `requires` dit ce qui manque, et aucune requête ne part', async () => {
  for (const token of [undefined, '', '   ']) {
    const { provider, calls } = setup({}, { settings: { token } });
    const message = 'Ajoutez un jeton Discogs dans les réglages du plugin Discogs pour chercher les albums.';
    assert.deepEqual(provider.requires(), { skipped: 'albums (jeton Discogs absent)', error: message });
    assert.deepEqual(await provider.scrape(album), { failure: message });
    assert.deepEqual(await provider.candidates({ query: 'Discovery' }), { failure: message });
    assert.deepEqual(calls, []);
  }
});

test('le jeton est relu à chaque requête : un réglage changé joue aussitôt', async () => {
  const { provider, calls, set } = setup();
  assert.equal(provider.requires(), null);
  set('token', '  autre-jeton-factice  ');
  assert.deepEqual(await provider.scrape(album), { failure: 'Jeton Discogs refusé. Vérifiez-le dans les réglages du plugin Discogs.' });
  assert.equal(calls[0].headers.authorization, 'Discogs token=autre-jeton-factice');
});

test('Discogs refuse le jeton, est en panne, injoignable ou trop sollicité : { failure } (texte du plugin), le jeton jamais cité', async () => {
  const url = 'https://api.discogs.com/database/search?type=master&release_title=Panne&per_page=5';
  for (const [reply, message] of [
    [{ status: 401, json: { message: 'Invalid consumer token.' } }, 'Jeton Discogs refusé. Vérifiez-le dans les réglages du plugin Discogs.'],
    [{ status: 403, json: {} }, 'Jeton Discogs refusé. Vérifiez-le dans les réglages du plugin Discogs.'],
    [{ status: 429, json: { message: 'You are making requests too quickly.' } }, 'Discogs reçoit trop de demandes en ce moment. Réessayez dans un instant.'],
    [{ status: 503, json: {} }, 'Discogs a répondu avec le code 503.'],
    [{ unreachable: true }, 'Discogs est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Discogs est injoignable. Vérifiez la connexion Internet.'],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    const r = await provider.scrape({ dir: '/m/Panne', folder: 'Panne' });
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify([r, logs]).includes(TOKEN));
    assert.deepEqual(logs, []);
  }
});

test('textes en anglais selon la langue de l’interface', () => {
  const { provider } = setup({}, { locale: 'en', settings: { token: '' } });
  assert.deepEqual(provider.requires(), { skipped: 'albums (no Discogs token)', error: 'Add a Discogs token in the Discogs plugin settings to look up albums.' });
});

test('collect et clé : les albums de l’interface, clé du cœur `a:<dossier>`', () => {
  const { provider } = setup();
  assert.deepEqual(provider.collect({ albums: [album] }), [album]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(album), `a:${album.dir}`);
  assert.deepEqual(provider.kinds, ['album']);
  assert.equal(provider.group, 'music');
});
