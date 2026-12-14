// Infos en ligne TVmaze avec des réponses enregistrées (test/fixtures/tvmaze.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, loadRoutes } from './helpers.mjs';

const noWait = { sleep: async () => {} };

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('tvmaze'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, noWait) };
}
const episode = (n, show = 'The Office') => ({ path: `/v/${show}/S01E0${n}.mkv`, name: `S01E0${n}`, dir: `/v/${show}/Saison 1` });

test('série : titre, année, résumé sans HTML, deux genres, affiche en https', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(episode(1)), {
    title: 'The Office',
    year: '2005',
    overview: 'A mockumentary on a group of typical office workers & their boss.\nSecond line "quoted".',
    genre: 'Comedy, Romance',
    image: 'https://static.tvmaze.com/uploads/images/original_untouched/0/1.jpg',
    series: true,
    source: 'TVmaze',
  });
});

test('une seule recherche pour les épisodes traités ensemble ; une panne n’est pas gardée', async () => {
  const { provider, calls } = setup();
  const [a, b] = await Promise.all([provider.scrape(episode(1)), provider.scrape(episode(2))]);
  assert.equal(a.title, b.title);
  assert.equal(calls.length, 1);

  const url = 'https://api.tvmaze.com/search/shows?q=Panne';
  const down = setup({ [url]: { status: 500, json: {} } });
  const ep = (n) => ({ path: `/v/p${n}`, name: `Panne S01E0${n}` });
  assert.deepEqual(await down.provider.scrape(ep(1)), { failure: 'TVmaze a répondu avec le code 500.' });
  assert.deepEqual(await down.provider.scrape(ep(2)), { failure: 'TVmaze a répondu avec le code 500.' });
  assert.equal(down.calls.filter((c) => c.url === url).length, 2);
});

test('films, titre vide et résultat sans ressemblance : null, sans requête inutile', async () => {
  const { provider, calls } = setup();
  assert.equal(await provider.scrape({ path: '/v/a', name: 'Le.Fabuleux.Destin.2001.1080p' }), null);
  assert.equal(await provider.scrape({ path: '/v/b', name: 'S01E01', dir: '/Saison 1' }), null);
  assert.equal(calls.length, 0);
  // « Bureau Noir » n'est pas « Le Bureau des légendes » : pas d'affiche d'une autre série.
  assert.equal(await provider.scrape({ path: '/v/c', name: 'Le Bureau des légendes S01E01' }), null);
});

test('correction de l’utilisateur : toujours une recherche de série, même sans mention d’épisode', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ path: '/v/x', name: 'x' }, { title: 'The Office', year: '2005' });
  assert.equal(r.title, 'The Office');
  assert.equal(r.year, '2005');
});

test('collect : seulement les épisodes ; clé de la fiche', () => {
  const { provider } = setup();
  const videos = [{ name: 'Film.2001.mkv' }, { name: 'Show.S02E10.mkv' }, { name: 'Autre 1x03.avi' }, {}];
  assert.deepEqual(provider.collect({ videos }), [{ name: 'Show.S02E10.mkv' }, { name: 'Autre 1x03.avi' }]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key({ path: '/a' }), 'v:/a');
});

test('fiche choisie (picked) ; identifiant mal formé ou série inconnue : undefined', async () => {
  const { provider } = setup();
  const r = await provider.byId({ id: '526' }, { path: '/v/c' });
  assert.deepEqual(r, { title: 'The Office', year: '2005', overview: 'Mockumentary.', genre: 'Comedy', image: 'https://static.tvmaze.com/o.jpg', series: true, source: 'TVmaze', picked: true });
  assert.equal(await provider.byId({ id: '999' }, {}), undefined);
  assert.equal(await provider.byId({ id: '../x' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('candidates : séries proposées, l’année demandée d’abord, chaîne ou service indiqué', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.candidates({ query: 'The Office', year: '2001' }), [
    { id: '2381', title: 'The Office', year: '2001', sub: 'Série, Web Network', image: null },
    { id: '526', title: 'The Office', year: '2005', sub: 'Série, BBC Two', image: 'https://static.tvmaze.com/uploads/images/medium_portrait/0/1.jpg' },
  ]);
  assert.deepEqual((await provider.candidates({ query: 'Inconnue' })), []);
  const en = setup({}, { locale: 'en' });
  assert.equal((await en.provider.candidates({ query: 'The Office' }))[0].sub, 'Series, BBC Two');
});

test('erreurs : messages simples dans la langue de Mire, sans adresse ni message technique', async () => {
  const url = 'https://api.tvmaze.com/shows/7';
  for (const [reply, message] of [
    [{ unreachable: true }, 'Le catalogue TVmaze est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Le catalogue TVmaze est injoignable. Vérifiez la connexion Internet.'],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    const r = await provider.byId({ id: '7' }, {});
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify(r).includes('tvmaze.com'));
    assert.deepEqual(logs, []);
  }
  const en = setup({ [url]: { unreachable: true } }, { locale: 'en' });
  assert.deepEqual(await en.provider.byId({ id: '7' }, {}), { failure: "Can't reach the TVmaze catalogue. Check your internet connection." });
});

test('limite de débit (429) : un nouvel essai après l’attente demandée, puis un message simple', async () => {
  const url = 'https://api.tvmaze.com/shows/8';
  const waits = [];
  let n = 0;
  const flaky = fakeContext({ routes: { [url]: () => (++n === 1 ? { status: 429, headers: { 'retry-after': '3' }, json: {} } : { json: { id: 8, name: 'Huit' } }) } });
  const p = createMetadata(flaky.ctx, { sleep: async (ms) => waits.push(ms) });
  assert.equal((await p.byId({ id: '8' }, {})).title, 'Huit');
  assert.deepEqual(waits, [3000]);

  const busy = fakeContext({ routes: { [url]: { status: 429, json: {} } } });
  const q = createMetadata(busy.ctx, { sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(await q.byId({ id: '8' }, {}), { failure: 'TVmaze reçoit trop de demandes pour le moment. Réessayez dans quelques instants.' });
  assert.equal(busy.calls.length, 2);
  assert.equal(waits[1], 2000);
});
