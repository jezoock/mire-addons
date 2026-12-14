// Infos Last.fm, avec des réponses enregistrées (jamais le vrai service), sans minuterie réelle. La clé est fausse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { KEY, fakeClock, fakeContext, loadRoutes } from './helpers.mjs';

const album = { dir: '/m/Daft Punk - Discovery (2001)', folder: 'Daft Punk - Discovery (2001)' };
const COVER = 'https://lastfm.freetls.fastly.net/i/u/300x300/2e018122cb56986277102d2041a592c8.png';
const path = (url) => url.replace('https://ws.audioscrobbler.com/2.0/', '').replace(KEY, '<clé>');

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('lastfm'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, fakeClock()) };
}

test('artiste connu : une seule requête, genres (deux premiers), résumé en texte brut sans le lien, pochette d’un hôte déclaré', async () => {
  const { provider, calls } = setup();
  assert.deepEqual(await provider.scrape(album, null), {
    title: 'Discovery',
    artist: 'Daft Punk',
    genre: 'Electronic, House',
    overview: 'Discovery est le deuxième album des Daft Punk & sa "french touch".',
    image: COVER,
    source: 'Last.fm',
  });
  assert.deepEqual(calls.map((c) => path(c.url)), ['?method=album.getinfo&artist=Daft+Punk&album=Discovery&autocorrect=1&lang=fr&api_key=<clé>&format=json']);
});

test('requêtes : GET JSON, sans User-Agent (Mire impose le sien) ; en anglais, résumés en anglais', async () => {
  const { provider, calls } = setup({}, { locale: 'en-GB' });
  const r = await provider.scrape(album);
  assert.equal(r.genre, 'Electronic');
  assert.equal(r.overview, '');
  assert.match(calls[0].url, /lang=en/);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.deepEqual(c.headers, { accept: 'application/json' });
  }
});

test('sans artiste dans le nom du dossier : recherche par titre, puis fiche de l’album du bon titre', async () => {
  const { provider, calls } = setup();
  const r = await provider.scrape({ dir: '/m/Discovery', folder: 'Discovery' });
  assert.equal(r.artist, 'Daft Punk');
  assert.equal(r.image, COVER);
  assert.deepEqual(
    calls.map((c) => path(c.url).split('&api_key')[0]),
    ['?method=album.search&album=Discovery&limit=5', '?method=album.getinfo&artist=Daft+Punk&album=Discovery&autocorrect=1&lang=fr'],
  );
});

test('album inconnu de Last.fm sous ce titre : repli sur la recherche (l’artiste doit correspondre)', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ dir: '/m/x', folder: 'Daft Punk - Random Access' });
  assert.equal(r.title, 'Random Access Memories');
  assert.equal(r.genre, 'Disco');
  // Même résultat de recherche, mais d'un autre artiste : rien.
  assert.equal(await provider.scrape({ dir: '/m/y', folder: 'Autre - Random Access' }), null);
});

test('rien trouvé, titre vide, ou fiche sans pochette ni genre ni résumé : null', async () => {
  const { provider } = setup();
  assert.equal(await provider.scrape({ dir: '/m/Inconnu', folder: 'Inconnu' }), null);
  assert.equal(await provider.scrape({ dir: '/m/x', folder: '(2001)' }), null);
  assert.equal(await provider.scrape({ dir: '/m/Vide', folder: 'Vide - Vide' }), null);
});

test('correction : artiste et titre saisis', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ dir: '/m/x', folder: 'x' }, { artist: 'Daft Punk', title: 'Discovery' });
  assert.equal(r.title, 'Discovery');
});

test('fiche choisie : détails de Last.fm, marquée choisie ; numéro illisible ou album absent : rien d’enregistré', async () => {
  const { provider } = setup();
  const r = await provider.byId({ id: JSON.stringify(['Daft Punk', 'Discovery']), title: 'Discovery' }, {});
  assert.equal(r.picked, true);
  assert.equal(r.image, COVER);
  for (const id of ['', 'pas du json', '{}', '[1,2]', '["a"]', '["","x"]', JSON.stringify(['a'.repeat(500), 'b']), undefined]) {
    assert.equal(await provider.byId({ id }, {}), undefined, String(id));
  }
  assert.equal(await provider.byId({ id: JSON.stringify(['Absent', 'Absent']) }, {}), undefined);
});

test('candidates : titre identique d’abord, ceux de l’artiste demandé en tête, pochette par adresse', async () => {
  const { provider } = setup();
  const items = await provider.candidates({ query: 'Discovery', artist: 'Daft Punk' });
  assert.deepEqual(items.map((i) => i.sub), ['Daft Punk, Album', 'Autre groupe, Album', 'DJ Quelconque, Album']);
  assert.deepEqual(items[0], { id: JSON.stringify(['Daft Punk', 'Discovery']), title: 'Discovery', year: '', sub: 'Daft Punk, Album', image: COVER });
  assert.equal(items[1].image, null);
  // Sans artiste : l'ordre de classement par titre seul.
  const all = await provider.candidates({ query: 'Discovery' });
  assert.deepEqual(all.map((i) => i.sub), ['Autre groupe, Album', 'Daft Punk, Album', 'DJ Quelconque, Album']);
});

test('sans clé : `requires` dit ce qui manque, et aucune requête ne part', async () => {
  for (const key of [undefined, '', '   ']) {
    const { provider, calls } = setup({}, { settings: { key } });
    assert.deepEqual(provider.requires(), { skipped: 'albums (clé Last.fm absente)', error: 'Ajoutez une clé d’API Last.fm dans les réglages du plugin Last.fm pour chercher les albums.' });
    assert.deepEqual(await provider.scrape(album), { failure: 'Ajoutez une clé d’API Last.fm dans les réglages du plugin Last.fm pour chercher les albums.' });
    assert.deepEqual(await provider.candidates({ query: 'Discovery' }), { failure: 'Ajoutez une clé d’API Last.fm dans les réglages du plugin Last.fm pour chercher les albums.' });
    assert.deepEqual(calls, []);
  }
});

test('la clé est relue à chaque requête : un réglage changé joue aussitôt', async () => {
  const { provider, calls, set } = setup();
  assert.equal(provider.requires(), null);
  set('key', '  autre-cle-factice  ');
  await provider.scrape(album);
  assert.match(calls[0].url, /api_key=autre-cle-factice&/);
});

test('Last.fm refuse la clé, est en panne, injoignable ou trop sollicité : { failure } (texte du plugin), la clé jamais citée', async () => {
  const url = `https://ws.audioscrobbler.com/2.0/?method=album.search&album=Panne&limit=5&api_key=${KEY}&format=json`;
  const refused = 'Clé Last.fm refusée. Vérifiez-la dans les réglages du plugin Last.fm.';
  const busy = 'Last.fm reçoit trop de demandes en ce moment. Réessayez dans un instant.';
  const down = 'Last.fm est injoignable. Vérifiez la connexion Internet.';
  for (const [reply, message] of [
    [{ status: 403, json: { error: 10, message: 'Invalid API key - You must be granted a valid key by last.fm' } }, refused],
    [{ json: { error: 26, message: 'Suspended API key' } }, refused],
    [{ status: 403, text: 'Forbidden' }, refused],
    [{ json: { error: 29, message: 'Rate limit exceeded' } }, busy],
    [{ status: 429, text: '' }, busy],
    [{ json: { error: 11, message: 'Service Offline' } }, down],
    [{ json: { error: 13, message: 'Invalid method signature' } }, 'Last.fm a répondu avec le code 13.'],
    [{ status: 503, text: '' }, 'Last.fm a répondu avec le code 503.'],
    [{ unreachable: true }, down],
    [{ text: 'pas du JSON' }, down],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    const r = await provider.scrape({ dir: '/m/Panne', folder: 'Panne' });
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify([r, logs]).includes(KEY));
    assert.deepEqual(logs, []);
  }
});

test('textes en anglais selon la langue de l’interface', async () => {
  const { provider } = setup({}, { locale: 'en', settings: { key: '' } });
  assert.deepEqual(provider.requires(), { skipped: 'albums (no Last.fm key)', error: 'Add a Last.fm API key in the Last.fm plugin settings to look up albums.' });
});

test('collect et clé : les albums de l’interface, clé du cœur `a:<dossier>`', () => {
  const { provider } = setup();
  assert.deepEqual(provider.collect({ albums: [album] }), [album]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(album), `a:${album.dir}`);
  assert.deepEqual(provider.kinds, ['album']);
  assert.equal(provider.group, 'music');
});
