// Infos en ligne AniList avec des réponses enregistrées (test/fixtures/anilist.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, loadRoutes } from './helpers.mjs';

const noWait = { sleep: async () => {} };

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('anilist'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, noWait) };
}
const aot = (n) => ({ path: `/v/[Groupe] Shingeki no Kyojin - 0${n} [1080p].mkv`, name: `[Groupe] Shingeki no Kyojin - 0${n} [1080p]`, dir: '/v' });

test('animation : titre romaji, résumé sans balises ni spoiler, deux genres, couverture et fond en https', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(aot(1)), {
    title: 'Shingeki no Kyojin',
    year: '2013',
    overview: 'Humanity lives inside walls.\n\nSecond paragraph & more.',
    genre: 'Action, Drama',
    image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-xl.jpg',
    backdrop: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/16498-banner.jpg',
    series: true,
    source: 'AniList',
  });
});

test('requête GraphQL : un POST JSON { query, variables } sur l’API, animations sans contenu pour adultes, sans clé', async () => {
  const { provider, calls } = setup();
  await provider.scrape(aot(1));
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, 'https://graphql.anilist.co');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['content-type'], 'application/json');
  assert.deepEqual(call.variables, { search: 'Shingeki no Kyojin', perPage: 10 });
  assert.match(call.query, /type: ANIME/);
  assert.match(call.query, /isAdult: false/);
  // Les variables portent la recherche : jamais de texte de l'utilisateur dans le document GraphQL lui-même.
  assert.ok(!call.query.includes('Shingeki'));
  assert.equal(Object.keys(call.headers).some((h) => /authorization/i.test(h)), false);
});

test('une seule recherche pour les épisodes traités ensemble ; une panne n’est pas gardée', async () => {
  const { provider, calls } = setup();
  const [a, b] = await Promise.all([provider.scrape(aot(1)), provider.scrape(aot(2))]);
  assert.equal(a.title, b.title);
  assert.equal(calls.length, 1);

  const down = setup({ 'search:Panne': { status: 500, json: {} } });
  const ep = (n) => ({ path: `/v/p${n}`, name: `Panne - 0${n}` });
  assert.deepEqual(await down.provider.scrape(ep(1)), { failure: 'AniList a répondu avec le code 500.' });
  assert.deepEqual(await down.provider.scrape(ep(2)), { failure: 'AniList a répondu avec le code 500.' });
  assert.equal(down.calls.length, 2);
});

test('titres : réglage anglais ou japonais, sinon repli sur un titre existant ; un titre connu sous un autre nom est reconnu', async () => {
  const english = setup({}, { settings: { titles: 'english' } });
  assert.equal((await english.provider.scrape(aot(1))).title, 'Attack on Titan');
  const native = setup({}, { settings: { titles: 'native' } });
  assert.equal((await native.provider.scrape(aot(1))).title, '進撃の巨人');
  // Un nom français est l'un des synonymes d'AniList.
  const fr = await english.provider.scrape({ path: '/v/a', name: "L'Attaque des Titans S01E01", dir: '/v' });
  assert.equal(fr.title, 'Attack on Titan');
  // Changer le réglage fait oublier ce qui a été appris : nouvelle requête, nouveaux titres.
  english.set('titles', 'romaji');
  assert.equal((await english.provider.scrape(aot(1))).title, 'Shingeki no Kyojin');
});

test('images hors des hôtes déclarés : écartées (la fiche reste) ; http converti en https', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ path: '/v/a', name: "L'Attaque des Titans S01E01", dir: '/v' });
  assert.equal(r.image, null);
  assert.equal(r.backdrop, 'https://s4.anilist.co/file/b.jpg');
  assert.equal(r.overview, '');
  assert.equal(r.genre, '');
});

test('film d’animation : series faux ; titre sans ressemblance ou vide : null', async () => {
  const { provider, calls } = setup();
  const r = await provider.scrape({ path: '/v/y', name: 'Your.Name.2016.1080p', dir: '/v' });
  assert.equal(r.title, 'Kimi no Na wa.');
  assert.equal(r.series, false);
  assert.equal(r.year, '2016');
  assert.equal(await provider.scrape({ path: '/v/b', name: 'S01E01', dir: '/Saison 1' }), null);
  const before = calls.length;
  // Rien dans le catalogue ou rien qui ressemble : pas la fiche d'une autre animation.
  assert.equal(await provider.scrape({ path: '/v/c', name: 'Inconnu - 01' }), null);
  assert.equal(calls.length, before + 1);
  assert.equal(await provider.scrape({ path: '/v/d', name: 'Kimi no Na wa. - 01' }), null);
});

test('correction de l’utilisateur : toujours une recherche, avec le titre donné', async () => {
  const { provider } = setup();
  const r = await provider.scrape({ path: '/v/x', name: 'x' }, { title: 'Shingeki no Kyojin - 12', year: '' });
  assert.equal(r.title, 'Shingeki no Kyojin');
});

test('fiche choisie (picked) ; numéro faux ou animation inconnue : undefined', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.byId({ id: '21519' }, { path: '/v/c' }), {
    title: 'Kimi no Na wa.',
    year: '2016',
    overview: 'Two strangers.',
    genre: 'Drama, Romance',
    image: 'https://s4.anilist.co/file/c.jpg',
    backdrop: 'https://s4.anilist.co/file/b.jpg',
    series: false,
    source: 'AniList',
    picked: true,
  });
  assert.equal(await provider.byId({ id: '404' }, {}), undefined);
  assert.equal(await provider.byId({ id: '../x' }, {}), undefined);
  assert.equal(await provider.byId({ id: '99999999999' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('candidates : type indiqué, titre romaji rappelé, entrées inutilisables écartées, année demandée d’abord', async () => {
  const { provider, calls } = setup();
  assert.deepEqual(await provider.candidates({ query: 'Your Name', year: '2017' }), [
    { id: '99999', title: 'Your Name Special', year: '2017', sub: 'Épisode spécial', image: 'https://s4.anilist.co/file/p.jpg' },
    {
      id: '21519',
      title: 'Kimi no Na wa.',
      year: '2016',
      sub: 'Film',
      image: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx21519-l.jpg',
    },
  ]);
  assert.deepEqual(calls[0].variables, { search: 'Your Name', perPage: 12 });
  const en = setup({}, { locale: 'en', settings: { titles: 'english' } });
  const list = await en.provider.candidates({ query: 'Your Name' });
  assert.deepEqual(list.map((c) => [c.title, c.sub]), [['Your Name.', 'Movie, Kimi no Na wa.'], ['Your Name Special', 'Special']]);
  assert.deepEqual(await provider.candidates({ query: 'Rien' }), []);
});

test('erreurs : messages simples dans la langue de Mire, sans adresse ni message technique', async () => {
  for (const [reply, message] of [
    [{ unreachable: true }, 'Le catalogue AniList est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Le catalogue AniList est injoignable. Vérifiez la connexion Internet.'],
    [{ json: { data: null } }, 'Le catalogue AniList est injoignable. Vérifiez la connexion Internet.'],
    [{ status: 500, json: {} }, 'AniList a répondu avec le code 500.'],
    [{ status: 200, json: { errors: [{ message: 'Validation', status: 400 }] } }, 'AniList a répondu avec le code 400.'],
  ]) {
    const { provider, logs } = setup({ 'id:7': reply });
    const r = await provider.byId({ id: '7' }, {});
    assert.deepEqual(r, { failure: message }, JSON.stringify(reply));
    assert.ok(!JSON.stringify(r).includes('anilist.co'));
    assert.deepEqual(logs, []);
  }
  const en = setup({ 'id:7': { unreachable: true } }, { locale: 'en' });
  assert.deepEqual(await en.provider.byId({ id: '7' }, {}), { failure: "Can't reach the AniList catalogue. Check your internet connection." });
});

test('limite de débit (429) : un nouvel essai après l’attente demandée, puis un message simple', async () => {
  const waits = [];
  let n = 0;
  const flaky = fakeContext({ routes: { 'id:8': () => (++n === 1 ? { status: 429, headers: { 'retry-after': '7' }, json: {} } : { json: { data: { Media: { id: 8, title: { romaji: 'Huit' } } } } }) } });
  const p = createMetadata(flaky.ctx, { sleep: async (ms) => waits.push(ms) });
  assert.equal((await p.byId({ id: '8' }, {})).title, 'Huit');
  assert.deepEqual(waits, [7000]);

  const busy = fakeContext({ routes: { 'id:8': { status: 429, json: {} } } });
  const q = createMetadata(busy.ctx, { sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(await q.byId({ id: '8' }, {}), { failure: 'AniList reçoit trop de demandes pour le moment. Réessayez dans quelques instants.' });
  assert.equal(busy.calls.length, 2);
});

test('collect : seulement ce qui ressemble à un épisode ; clé de la fiche', () => {
  const { provider } = setup();
  const videos = [{ name: 'Film.2001.mkv' }, { name: 'Show.S02E10.mkv' }, { name: '[Groupe] Titre - 05 [1080p]' }, {}];
  assert.deepEqual(provider.collect({ videos }), [{ name: 'Show.S02E10.mkv' }, { name: '[Groupe] Titre - 05 [1080p]' }]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key({ path: '/a' }), 'v:/a');
});
