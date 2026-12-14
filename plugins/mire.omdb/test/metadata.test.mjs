// Infos en ligne OMDb avec des réponses enregistrées (test/fixtures/omdb.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, KEY, loadRoutes } from './helpers.mjs';

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('omdb'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx) };
}
const movie = (name) => ({ path: `/v/${name}`, name, dir: '/v' });

test('film : titre, année, résumé, deux genres, affiche en https', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(movie('The.Matrix.1999.1080p.BluRay.mkv')), {
    title: 'The Matrix',
    year: '1999',
    overview: 'A computer hacker learns the truth about his reality.',
    genre: 'Action, Sci-Fi',
    image: 'https://m.media-amazon.com/images/M/MV5BMatrix.jpg',
    series: false,
    source: 'OMDb',
  });
});

test('série : un épisode est décrit par sa série (année de début seule), affiche de la série', async () => {
  const { provider, calls } = setup();
  const ep = (n) => ({ path: `/v/Breaking Bad/S01E0${n}.mkv`, name: `Breaking.Bad.S01E0${n}.1080p`, dir: '/v/Breaking Bad' });
  const [a, b] = await Promise.all([provider.scrape(ep(1)), provider.scrape(ep(2))]);
  assert.deepEqual(a, {
    title: 'Breaking Bad',
    year: '2008',
    overview: 'A chemistry teacher turns to crime.',
    genre: 'Crime, Drama',
    image: 'https://m.media-amazon.com/images/M/MV5BBad.jpg',
    series: true,
    source: 'OMDb',
  });
  assert.deepEqual(b, a);
  // Une seule recherche pour les deux épisodes.
  assert.equal(calls.length, 1);
});

test('titre inconnu d’OMDb : repli sur la recherche, qui rend plusieurs titres dont on choisit le bon', async () => {
  const { provider, calls } = setup();
  const r = await provider.scrape(movie('Matrix.Reloaded.2003.mkv'));
  assert.equal(r.title, 'The Matrix Reloaded');
  assert.equal(r.year, '2003');
  // L'affiche en http est ramenée en https.
  assert.equal(r.image, 'https://m.media-amazon.com/images/M/MV5BReloaded.jpg');
  // Titre avec l'année, sans l'année, recherche, fiche complète.
  assert.equal(calls.length, 4);
});

test('film introuvable (titre français, rien de ressemblant) : null, sans inventer une autre fiche', async () => {
  const { provider } = setup();
  assert.equal(await provider.scrape(movie('Le.Fabuleux.Destin.2001.mkv')), null);
});

test('« N/A » : champs vides et affiche absente ; affiche d’un hôte non déclaré écartée', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.byId({ id: 'tt0000001' }, {}), { title: 'Sans affiche', year: '1894', overview: '', genre: '', image: null, series: false, source: 'OMDb', picked: true });
  assert.equal((await provider.byId({ id: 'tt0000002' }, {})).image, null);
});

test('fiche choisie : numéro IMDb ; inconnu ou illisible : rien d’enregistré', async () => {
  const { provider } = setup();
  const r = await provider.byId({ id: 'tt0234215' }, {});
  assert.equal(r.title, 'The Matrix Reloaded');
  assert.equal(r.picked, true);
  assert.equal(await provider.byId({ id: 'tt0000003' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'movie:12' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('correction de l’utilisateur : autre titre, type et année', async () => {
  const { provider } = setup();
  const r = await provider.scrape(movie('inconnu.mkv'), { title: 'The Matrix', year: '1999' });
  assert.equal(r.title, 'The Matrix');
  const s = await provider.scrape(movie('inconnu.mkv'), { type: 'tv', title: 'Breaking Bad' });
  assert.equal(s.series, true);
});

test('candidats : films et séries seulement (pas les jeux), année en tête, affiche en https', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.candidates({ query: 'matrix', year: '1999' }), [
    { id: 'tt0133093', title: 'The Matrix', year: '1999', sub: 'Film', image: 'https://m.media-amazon.com/images/M/MV5BMatrix.jpg' },
    { id: 'tt0106062', title: 'Matrix', year: '1993', sub: 'Série', image: null },
  ]);
  // Un épisode : seulement des séries.
  const ep = { name: 'S01E01', dir: '/v/Matrix' };
  assert.deepEqual(await provider.candidates({ item: ep, query: 'matrix' }), [{ id: 'tt0106062', title: 'Matrix', year: '1993', sub: 'Série', image: null }]);
  // Rien de trouvé (« Too many results. ») : liste vide.
  assert.deepEqual(await provider.candidates({ query: 'zzzz' }), []);
});

test('sans clé : `requires` dit ce qui manque et aucune requête n’est faite', async () => {
  const { provider, calls } = setup({}, { settings: { key: '  ' } });
  assert.deepEqual(provider.requires(), { skipped: 'films et séries (clé OMDb absente)', error: 'Ajoutez une clé OMDb dans les réglages du plugin OMDb pour chercher les films et séries.' });
  assert.deepEqual(await provider.scrape(movie('The.Matrix.1999.mkv')), { failure: 'Ajoutez une clé OMDb dans les réglages du plugin OMDb pour chercher les films et séries.' });
  assert.equal(calls.length, 0);
  assert.equal(setup().provider.requires(), null);
});

test('clé changée : ce qui a été appris est oublié', async () => {
  const env = setup();
  await env.provider.scrape(movie('The.Matrix.1999.mkv'));
  await env.provider.scrape(movie('The.Matrix.1999.mkv'));
  assert.equal(env.calls.length, 1);
  env.set('key', KEY);
  await env.provider.scrape(movie('The.Matrix.1999.mkv'));
  assert.equal(env.calls.length, 2);
});

test('clé refusée, limite du jour, OMDb injoignable, réponse illisible : messages simples, sans clé ni adresse', async () => {
  const refused = setup({}, { settings: { key: 'mauvaise' } });
  assert.deepEqual(await refused.provider.scrape(movie('The.Matrix.1999.mkv')), {
    failure: 'Clé OMDb refusée. Vérifiez la clé (et que vous avez bien activé votre compte par le courriel d’OMDb) dans les réglages du plugin OMDb.',
  });
  const url = 'https://www.omdbapi.com/?apikey=CLE&r=json&i=tt0000009&plot=full';
  for (const [reply, message] of [
    [{ status: 401, json: { Response: 'False', Error: 'Request limit reached!' } }, 'La limite de demandes du jour de votre clé OMDb est atteinte. Réessayez demain.'],
    [{ unreachable: true }, 'Le catalogue OMDb est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Le catalogue OMDb est injoignable. Vérifiez la connexion Internet.'],
    [{ json: { Response: 'False', Error: 'Something went wrong.' } }, 'Le catalogue OMDb est injoignable. Vérifiez la connexion Internet.'],
    [{ status: 500, json: {} }, 'OMDb a répondu avec le code 500.'],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    const r = await provider.byId({ id: 'tt0000009' }, {});
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify([r, logs]).includes(KEY));
  }
});

test('messages en anglais quand Mire est en anglais', async () => {
  const { provider } = setup({}, { locale: 'en-GB', settings: { key: '' } });
  assert.equal(provider.requires().skipped, 'films and series (no OMDb key)');
  assert.equal((await provider.candidates({ query: 'x' })).failure, 'Add an OMDb key in the OMDb plugin settings to look up films and series.');
});

test('la clé n’est jamais dans un en-tête, et chaque requête a un délai', async () => {
  const { provider, calls } = setup();
  await provider.scrape(movie('The.Matrix.1999.mkv'));
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.ok(c.timeout > 0);
    assert.ok(!JSON.stringify(c.headers).includes(KEY));
  }
});

test('concurrence limitée (clé gratuite : 1 000 demandes par jour) ; récupération groupée : toutes les vidéos', () => {
  const { provider } = setup();
  assert.equal(provider.concurrency, 2);
  assert.deepEqual(provider.collect({ videos: [movie('a.mkv')] }), [movie('a.mkv')]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(movie('a.mkv')), 'v:/v/a.mkv');
});
