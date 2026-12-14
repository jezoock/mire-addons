// Infos en ligne TheTVDB avec des réponses enregistrées (test/fixtures/tvdb.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, KEY, loadRoutes, TOKEN } from './helpers.mjs';

const noWait = { sleep: async () => {} };

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('tvdb'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx, noWait) };
}
const bureau = (n) => ({ path: `/v/Le Bureau des légendes/S01E0${n}.mkv`, name: `S01E0${n}`, dir: '/v/Le Bureau des légendes/Saison 1' });

test('série : titre et résumé traduits, deux genres, affiche en https', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(bureau(1)), {
    title: 'Le Bureau des légendes',
    year: '2015',
    overview: 'Les agents de la DGSE.',
    genre: 'Drama, Thriller',
    image: 'https://artworks.thetvdb.com/banners/v4/series/281622/posters/bdl.jpg',
    series: true,
    source: 'TheTVDB',
  });
});

test('session : une seule ouverture (clé dans le corps, jamais dans l’adresse), jeton dans l’en-tête', async () => {
  const { provider, calls, state } = setup();
  await Promise.all([provider.scrape(bureau(1)), provider.scrape(bureau(2))]);
  await provider.byId({ id: '281622' }, {});
  const logins = calls.filter((c) => c.url.endsWith('/login'));
  assert.equal(logins.length, 1);
  assert.equal(state.logins, 1);
  assert.equal(logins[0].method, 'POST');
  assert.deepEqual(logins[0].body, { apikey: KEY });
  assert.ok(calls.every((c) => !c.url.includes(KEY) && !c.url.includes(TOKEN)));
  for (const c of calls.filter((x) => !x.url.endsWith('/login'))) assert.equal(c.headers.authorization, `Bearer ${TOKEN}`);
  // Une seule recherche pour les deux épisodes.
  assert.equal(calls.filter((c) => c.url.includes('/search')).length, 1);
});

test('PIN : envoyé avec la clé à l’ouverture de session, seulement s’il est saisi', async () => {
  const env = setup({}, { settings: { pin: ' 1234 ' } });
  env.state.pin = '1234';
  assert.equal((await env.provider.byId({ id: '300' }, {})).title, 'Sans traduction');
  assert.deepEqual(env.calls[0].body, { apikey: KEY, pin: '1234' });
});

test('jeton expiré (401) : nouvelle session et un seul nouvel essai ; clé toujours refusée : message simple', async () => {
  const env = setup();
  env.state.issue = ['premier'];
  env.state.valid = 'premier';
  assert.equal((await env.provider.byId({ id: '300' }, {})).title, 'Sans traduction');
  // Le jeton expire côté TheTVDB : la requête suivante échoue en 401, une session neuve la rattrape.
  env.state.valid = 'second';
  env.state.issue = ['second'];
  assert.equal((await env.provider.byId({ id: '300' }, {})).title, 'Sans traduction');
  assert.equal(env.state.logins, 2);

  const refused = setup();
  // Les sessions ouvertes rendent des jetons que TheTVDB refuse aussitôt.
  refused.state.valid = 'jamais';
  refused.state.issue = ['a', 'b', 'c'];
  const r = await refused.provider.byId({ id: '300' }, {});
  assert.deepEqual(r, { failure: 'Clé TheTVDB refusée. Vérifiez la clé (et le code PIN, s’il est demandé) dans les réglages du plugin TheTVDB.' });
  assert.equal(refused.state.logins, 2);
});

test('clé refusée à l’ouverture, TheTVDB injoignable, réponse illisible : messages simples, sans clé ni adresse', async () => {
  const wrongKey = setup({}, { settings: { key: 'mauvaise' } });
  assert.deepEqual(await wrongKey.provider.byId({ id: '300' }, {}), {
    failure: 'Clé TheTVDB refusée. Vérifiez la clé (et le code PIN, s’il est demandé) dans les réglages du plugin TheTVDB.',
  });
  const url = 'https://api4.thetvdb.com/v4/series/7/extended?short=true';
  for (const [reply, message] of [
    [{ unreachable: true }, 'Le catalogue TheTVDB est injoignable. Vérifiez la connexion Internet.'],
    [{ text: 'pas du JSON' }, 'Le catalogue TheTVDB est injoignable. Vérifiez la connexion Internet.'],
    [{ status: 500, json: {} }, 'TheTVDB a répondu avec le code 500.'],
  ]) {
    const { provider, logs } = setup({ [url]: reply });
    const r = await provider.byId({ id: '7' }, {});
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify(r).includes(KEY) && !JSON.stringify(r).includes('thetvdb.com'));
    assert.deepEqual(logs, []);
  }
});

test('une recherche en échec n’est pas gardée ; rien de proche, film ou titre vide : null', async () => {
  const url = 'https://api4.thetvdb.com/v4/search?query=Panne&type=series&limit=10';
  const { provider, calls } = setup({ [url]: { status: 500, json: {} } });
  const ep = (n) => ({ path: `/v/p${n}`, name: `Panne S01E0${n}` });
  assert.deepEqual(await provider.scrape(ep(1)), { failure: 'TheTVDB a répondu avec le code 500.' });
  assert.deepEqual(await provider.scrape(ep(2)), { failure: 'TheTVDB a répondu avec le code 500.' });
  assert.equal(calls.filter((c) => c.url === url).length, 2);

  const ok = setup();
  const before = ok.calls.length;
  assert.equal(await ok.provider.scrape({ path: '/v/a', name: 'Le.Fabuleux.Destin.2001.1080p' }), null);
  assert.equal(await ok.provider.scrape({ path: '/v/b', name: 'S01E01', dir: '/Saison 1' }), null);
  assert.equal(ok.calls.length, before);
  assert.equal(await ok.provider.scrape({ path: '/v/c', name: 'Série introuvable S01E01' }), null);
});

test('requires : clé absente → textes du plugin (français ou anglais) ; sans clé, aucune requête', async () => {
  const { provider, set, calls } = setup();
  assert.equal(provider.requires(), null);
  set('key', ' ');
  assert.deepEqual(provider.requires(), { skipped: 'séries (clé TheTVDB absente)', error: 'Ajoutez une clé TheTVDB dans les réglages du plugin TheTVDB pour chercher les séries.' });
  assert.deepEqual(await provider.candidates({ query: 'Dune' }), { failure: 'Ajoutez une clé TheTVDB dans les réglages du plugin TheTVDB pour chercher les séries.' });
  assert.deepEqual(await provider.scrape(bureau(1)), { failure: 'Ajoutez une clé TheTVDB dans les réglages du plugin TheTVDB pour chercher les séries.' });
  assert.equal(calls.length, 0);
  const en = setup({}, { locale: 'en', settings: { key: undefined } });
  assert.deepEqual(en.provider.requires(), { skipped: 'series (no TheTVDB key)', error: 'Add a TheTVDB key in the TheTVDB plugin settings to look up series.' });
});

test('clé changée : une nouvelle session est ouverte avec la nouvelle clé', async () => {
  const env = setup();
  await env.provider.byId({ id: '300' }, {});
  env.set('key', 'mauvaise');
  const r = await env.provider.byId({ id: '300' }, {});
  assert.match(r.failure, /Clé TheTVDB refusée/);
  env.set('key', KEY);
  assert.equal((await env.provider.byId({ id: '300' }, {})).title, 'Sans traduction');
  assert.equal(env.state.logins, 3);
});

test('fiche choisie (picked) : traduction si elle existe, sinon fiche d’origine ; identifiant faux ou inconnu : undefined', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.byId({ id: '281622' }, { path: '/v/c' }), {
    title: 'Le Bureau des légendes',
    year: '2015',
    overview: 'Les agents de la DGSE.',
    genre: 'Drama, Thriller',
    image: 'https://artworks.thetvdb.com/banners/v4/series/281622/posters/bdl.jpg',
    series: true,
    source: 'TheTVDB',
    picked: true,
  });
  const plain = await provider.byId({ id: '300' }, {});
  assert.equal(plain.title, 'Sans traduction');
  assert.equal(plain.overview, 'Original.');
  assert.equal(plain.image, null);
  assert.equal(await provider.byId({ id: '999' }, {}), undefined);
  assert.equal(await provider.byId({ id: '../x' }, {}), undefined);
});

test('candidates : identifiant et titre traduits, nom d’origine indiqué, entrées sans identifiant valable écartées', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.candidates({ query: 'Dune', year: '2000' }), [
    { id: '12', title: 'Dune (2000)', year: '2000', sub: 'Série, Dune', image: null },
    { id: '11', title: 'Dune: Prophecy', year: '2024', sub: 'Série', image: 'https://artworks.thetvdb.com/banners/dune.jpg' },
  ]);
});

test('langue : réglage fixé, sinon celle de l’interface ; limite de débit (429) : un nouvel essai', async () => {
  const fixed = setup(
    { 'https://api4.thetvdb.com/v4/series/300/translations/deu': { json: { data: { name: 'Ohne Übersetzung', overview: 'Deutsch.' } } } },
    { settings: { language: 'de' } },
  );
  assert.equal((await fixed.provider.byId({ id: '300' }, {})).title, 'Ohne Übersetzung');

  const url = 'https://api4.thetvdb.com/v4/series/300/extended?short=true';
  const waits = [];
  let n = 0;
  const env = fakeContext({ routes: { [url]: () => (++n === 1 ? { status: 429, headers: { 'retry-after': '4' }, json: {} } : { json: { data: { id: 300, name: 'Trois cents' } } }) } });
  const p = createMetadata(env.ctx, { sleep: async (ms) => waits.push(ms) });
  assert.equal((await p.byId({ id: '300' }, {})).title, 'Trois cents');
  assert.deepEqual(waits, [4000]);

  const busy = fakeContext({ routes: { [url]: { status: 429, json: {} } } });
  const q = createMetadata(busy.ctx, noWait);
  assert.deepEqual(await q.byId({ id: '300' }, {}), { failure: 'TheTVDB reçoit trop de demandes pour le moment. Réessayez dans quelques instants.' });
});

test('collect : seulement les épisodes ; clé de la fiche', () => {
  const { provider } = setup();
  assert.deepEqual(provider.collect({ videos: [{ name: 'Film.2001.mkv' }, { name: 'Show.S02E10.mkv' }] }), [{ name: 'Show.S02E10.mkv' }]);
  assert.deepEqual(provider.collect(undefined), []);
  assert.equal(provider.key({ path: '/a' }), 'v:/a');
});
