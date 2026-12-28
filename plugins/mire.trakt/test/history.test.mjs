// Historique Trakt d'après les fins de lecture de Mire (`playback.ended`), avec des réponses enregistrées, sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { movieIds, PLAYBACK_ENDED, wasWatched } from '../src/history.mjs';
import { ACCESS, fakeClock, fakeContext, loadRoutes, REFRESH } from './helpers.mjs';

const HISTORY = 'POST https://api.trakt.tv/sync/history';
const DUNE = 'https://api.trakt.tv/search/movie?extended=full&limit=10&query=Dune';

function setup({ settings = {}, linked = true, history = { status: 201, json: {} } } = {}) {
  const clock = fakeClock();
  const stored = linked ? { tokens: { access: ACCESS, refresh: REFRESH, expires: clock.now() + 60 * 24 * 3600 * 1000 } } : {};
  const routes = { ...loadRoutes('trakt'), [DUNE]: loadRoutes('trakt')[`${DUNE}&years=2021`], [HISTORY]: history };
  const env = fakeContext({ routes, settings: { sync: true, ...settings }, stored });
  createMetadata(env.ctx, { sleep: clock.sleep, now: clock.now });
  const end = async (ev) => (await Promise.all(env.emit(PLAYBACK_ENDED, ev)))[0];
  const sent = () => env.calls.filter((c) => `${c.method} ${c.url}` === HISTORY);
  return { ...env, clock, end, sent };
}

const film = (extra = {}) => ({ key: 'local:/films/Dune.2021.mkv', kind: 'movie', title: 'Dune', position: 9000, duration: 9300, ...extra });
const episode = (extra = {}) => ({
  key: 'remote:https://nas.local:8096/Videos/abc/stream.mkv?static=true',
  kind: 'episode',
  title: 'Pilote',
  series: 'Le Bureau des légendes',
  season: 1,
  episode: 3,
  position: 3000,
  duration: 3100,
  ...extra,
});

test('vu : film ou épisode, durée connue, quatre cinquièmes au moins', () => {
  assert.ok(wasWatched(film()));
  assert.ok(wasWatched(film({ position: 7440 })));
  assert.ok(!wasWatched(film({ position: 7000 })));
  assert.ok(!wasWatched(film({ duration: null })));
  assert.ok(!wasWatched({ ...film(), kind: 'video' }));
  assert.ok(!wasWatched({ ...film(), kind: 'audio' }));
  assert.ok(!wasWatched(undefined));
});

test('identifiants : IMDb « tt… », TMDB et TVDB en nombres ; le reste écarté', () => {
  assert.deepEqual(movieIds({ imdb: 'tt1160419', tmdb: '438631' }), { imdb: 'tt1160419', tmdb: 438631 });
  assert.deepEqual(movieIds({ imdb: '1160419', tmdb: 'abc', tvdb: '12' }), { tvdb: 12 });
  assert.deepEqual(movieIds(undefined), {});
});

test('film avec identifiants : ajouté à l’historique, sans recherche ni clé de l’élément', async () => {
  const { end, sent, calls, clock } = setup();
  assert.equal(await end(film({ ids: { imdb: 'tt1160419', tmdb: '438631' } })), 'sent');
  assert.deepEqual(
    calls.map((c) => c.method),
    ['POST'],
  );
  const [call] = sent();
  assert.equal(call.headers.authorization, `Bearer ${ACCESS}`);
  assert.deepEqual(call.body, { movies: [{ ids: { imdb: 'tt1160419', tmdb: 438631 }, watched_at: new Date(clock.now()).toISOString() }] });
  assert.ok(!JSON.stringify(call.body).includes('Dune.2021.mkv'));
});

test('film sans identifiant : cherché par son titre, envoyé par son numéro Trakt', async () => {
  const { end, sent } = setup();
  assert.equal(await end(film()), 'sent');
  assert.deepEqual(sent()[0].body.movies[0].ids, { trakt: 1 });
});

test('épisode : série cherchée, puis saison et numéro', async () => {
  const { end, sent } = setup();
  assert.equal(await end(episode()), 'sent');
  const [show] = sent()[0].body.shows;
  assert.ok(Number.isInteger(show.ids.trakt) && show.ids.trakt > 0);
  assert.deepEqual(show.seasons, [{ number: 1, episodes: [{ number: 3, watched_at: show.seasons[0].episodes[0].watched_at }] }]);
  assert.ok(!JSON.stringify(sent()[0].body).includes('nas.local'));
});

test('rien n’est envoyé : synchronisation éteinte, compte non relié, pas assez vu, épisode incomplet', async () => {
  const off = setup({ settings: { sync: false } });
  assert.equal(await off.end(film()), 'ignored');
  assert.deepEqual(off.calls, []);
  const unlinked = setup({ linked: false });
  assert.equal(await unlinked.end(film()), 'ignored');
  assert.deepEqual(unlinked.sent(), []);
  const { end, sent } = setup();
  assert.equal(await end(film({ position: 60 })), 'ignored');
  assert.equal(await end({ ...episode(), kind: 'video' }), 'ignored');
  assert.equal(await end(episode({ season: undefined })), 'unknown');
  assert.deepEqual(sent(), []);
});

test('même élément annoncé de nouveau dans les six heures : envoyé une fois ; après un refus, réessayé', async () => {
  const { end, sent, clock } = setup();
  assert.equal(await end(film()), 'sent');
  assert.equal(await end(film()), 'repeated');
  clock.time += 6 * 3600 * 1000;
  assert.equal(await end(film()), 'sent');
  assert.equal(sent().length, 2);

  const refused = setup({ history: [{ status: 500, json: {} }, { status: 201, json: {} }] });
  assert.equal(await refused.end(film()), 'refused');
  assert.equal(await refused.end(film()), 'sent');
});

test('Trakt injoignable : rien ne remonte, le journal ne dit pas ce qui a été vu', async () => {
  const { end, logs } = setup({ history: { unreachable: true } });
  assert.equal(await end(film()), 'failed');
  assert.ok(logs.length > 0);
  assert.ok(!JSON.stringify(logs).includes('Dune'));
});
