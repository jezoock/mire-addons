// Infos en ligne Trakt avec des réponses enregistrées (test/fixtures/trakt.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { ACCESS, CLIENT_ID, CLIENT_SECRET, fakeClock, fakeContext, loadRoutes, REFRESH, settle } from './helpers.mjs';

const fr = TEXT_CATALOGS.fr;
const clock = fakeClock();
/** Jetons déjà enregistrés (compte relié), valables longtemps. */
const linked = { tokens: { access: ACCESS, refresh: REFRESH, expires: clock.now() + 60 * 24 * 3600 * 1000 } };

function setup({ extra = {}, settings = {}, stored = {}, locale } = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('trakt'), ...extra }, settings: { sync: true, ...settings }, stored, locale });
  return { ...env, provider: createMetadata(env.ctx, { sleep: clock.sleep, now: clock.now }) };
}
const episode = (n) => ({ path: `/v/Le Bureau des légendes/S01E0${n}.mkv`, name: `S01E0${n}`, dir: '/v/Le Bureau des légendes/Saison 1' });
const film = (name) => ({ path: `/v/${name}`, name, dir: '/v' });

test('synchronisation éteinte : aucune requête, jamais, et `requires` le dit', async () => {
  const { provider, calls, change } = setup({ settings: { sync: false } });
  await settle();
  assert.deepEqual(provider.requires(), { skipped: fr.skipped, error: fr.needSync });
  assert.deepEqual(await provider.scrape(episode(1)), { failure: fr.needSync });
  assert.deepEqual(await provider.scrape(film('Dune.2021.mkv')), { failure: fr.needSync });
  assert.deepEqual(await provider.byId({ id: 'movie:1' }, {}), { failure: fr.needSync });
  assert.deepEqual(await provider.candidates({ query: 'Dune' }), { failure: fr.needSync });
  // Même une application saisie, un compte déjà relié et un changement d'un autre réglage ne déclenchent rien.
  change('language', 'en');
  change('clientId', 'autre');
  await settle();
  assert.deepEqual(calls, []);
});

test('`requires` : application absente → message, sinon rien à signaler', () => {
  assert.deepEqual(setup({ settings: { clientSecret: '  ' }, stored: linked }).provider.requires(), { skipped: fr.skipped, error: fr.noKey });
  assert.deepEqual(setup({ settings: { clientId: '' }, stored: linked }).provider.requires(), { skipped: fr.skipped, error: fr.noKey });
  assert.equal(setup({ stored: linked }).provider.requires(), null);
});

test('série : titre et résumé traduits, deux genres, aucune image (Trakt n’en sert pas)', async () => {
  const { provider } = setup({ stored: linked });
  assert.deepEqual(await provider.scrape(episode(1)), {
    title: 'Le Bureau des légendes',
    year: '2015',
    overview: 'Les agents de la DGSE.',
    genre: 'Drama, Thriller',
    image: null,
    series: true,
    source: 'Trakt',
  });
});

test('requêtes de recherche : identifiant d’application en en-tête (jamais dans l’adresse), aucun jeton de compte', async () => {
  const { provider, calls, logs } = setup({ stored: linked });
  await provider.scrape(episode(1));
  await provider.scrape(film('Dune.2021.1080p.mkv'));
  assert.ok(calls.length >= 4);
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(new URL(c.url).hostname, 'api.trakt.tv');
    assert.equal(c.headers['trakt-api-key'], CLIENT_ID);
    assert.equal(c.headers['trakt-api-version'], '2');
    assert.equal(c.headers.authorization, undefined, 'les infos publiques ne portent pas le compte');
    assert.ok(![CLIENT_ID, CLIENT_SECRET, ACCESS, REFRESH].some((s) => c.url.includes(s)));
    assert.equal(c.timeout, 12000);
  }
  assert.deepEqual(logs, []);
});

test('une seule recherche pour les épisodes d’une même série', async () => {
  const { provider, calls } = setup({ stored: linked });
  const [a, b] = await Promise.all([provider.scrape(episode(1)), provider.scrape(episode(2))]);
  assert.equal(a.title, 'Le Bureau des légendes');
  assert.deepEqual(a, b);
  assert.equal(calls.filter((c) => c.url.includes('/search/')).length, 1);
});

test('film : année du nom de fichier, traduction, genres en texte lisible', async () => {
  const { provider, calls } = setup({ stored: linked });
  assert.deepEqual(await provider.scrape(film('Dune.2021.1080p.mkv')), {
    title: 'Dune',
    year: '2021',
    overview: 'Paul Atreides, jeune homme brillant.',
    genre: 'Science fiction, Adventure',
    image: null,
    series: false,
    source: 'Trakt',
  });
  assert.ok(calls[0].url.endsWith('/search/movie?extended=full&limit=10&query=Dune&years=2021'));
});

test('film : une année qui ne donne rien est retirée de la recherche', async () => {
  const { provider, calls } = setup({ stored: linked });
  const facts = await provider.scrape(film('Amelie.2002.mkv'));
  assert.equal(facts.title, 'Amélie');
  assert.equal(facts.year, '2001');
  assert.equal(calls.filter((c) => c.url.includes('/search/movie')).length, 2);
});

test('anglais : pas de traduction demandée, titre et résumé de Trakt', async () => {
  const { provider, calls } = setup({ stored: linked, locale: 'en' });
  const facts = await provider.scrape(episode(1));
  // « Le Bureau des légendes » ne ressemble pas à « The Bureau » : sans traduction, aucune fiche (pas d’affiche d’une autre série).
  assert.equal(facts, null);
  assert.ok(calls.every((c) => !c.url.includes('/translations/')));
  const dune = await provider.scrape(film('Dune.2021.mkv'));
  assert.equal(dune.overview, 'Paul Atreides.');
});

test('rien de ressemblant : aucune fiche ; titre vide : aucune requête', async () => {
  const { provider, calls } = setup({ stored: linked });
  assert.equal(await provider.scrape(film('Zzz.Inconnu.2020.mkv')), null);
  const before = calls.length;
  assert.equal(await provider.scrape({ name: '', dir: '' }), null);
  assert.equal(calls.length, before);
});

test('correction de l’utilisateur : autre titre et type', async () => {
  const { provider } = setup({ stored: linked });
  const facts = await provider.scrape(film('inconnu.mkv'), { type: 'tv', title: 'Le Bureau des légendes' });
  assert.equal(facts.series, true);
  assert.equal(facts.title, 'Le Bureau des légendes');
});

test('fiche choisie : film ou série par numéro Trakt, marquée « choisie » ; numéro ou type invalide ou inconnu : rien', async () => {
  const { provider } = setup({ stored: linked });
  assert.deepEqual(await provider.byId({ id: 'movie:1' }, {}), {
    title: 'Dune',
    year: '2021',
    overview: 'Paul Atreides, jeune homme brillant.',
    genre: 'Science fiction, Adventure',
    image: null,
    series: false,
    source: 'Trakt',
    picked: true,
  });
  const show = await provider.byId({ id: 'show:101' }, {});
  assert.equal(show.title, 'Le Bureau des légendes');
  assert.equal(show.series, true);
  assert.equal(await provider.byId({ id: 'show:abc' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'tv:101' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'movie:999' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('candidats : année identique en tête, nature dans le détail, « Vu sur Trakt » pour ce qui est vu', async () => {
  const { provider, calls } = setup({ stored: linked });
  const list = await provider.candidates({ query: 'Dune', year: '2021' });
  assert.deepEqual(
    list.map((c) => [c.id, c.title, c.year, c.sub, c.image]),
    [
      ['movie:1', 'Dune', '2021', `${fr.movie}, ${fr.watched}`, null],
      ['movie:2', 'Dune', '1984', fr.movie, null],
      ['show:300', 'Dune: Prophecy', '2024', fr.series, null],
    ],
  );
  // Les titres vus se lisent avec le jeton du compte, une fois (gardés quelques minutes).
  const sync = calls.filter((c) => c.url.includes('/sync/watched/'));
  assert.equal(sync.length, 2);
  for (const c of sync) assert.equal(c.headers.authorization, `Bearer ${ACCESS}`);
  await provider.candidates({ query: 'Dune' });
  assert.equal(calls.filter((c) => c.url.includes('/sync/watched/')).length, 2);
});

test('candidats d’un épisode : seulement des séries', async () => {
  const { provider, calls } = setup({ stored: linked, extra: { 'https://api.trakt.tv/search/show?extended=full&limit=20&query=Dune': { json: [] } } });
  assert.deepEqual(await provider.candidates({ item: episode(1), query: 'Dune' }), []);
  assert.ok(calls.some((c) => c.url.includes('/search/show?')));
});

test('compte non relié : les candidats n’ont pas de marque « vu » et le compte n’est pas interrogé', async () => {
  // Pas de jeton enregistré : la liaison démarre (code d'appareil, jamais saisi ici), sans rien lire du compte.
  const { provider, calls } = setup({ settings: { clientSecret: CLIENT_SECRET } });
  await settle();
  const list = await provider.candidates({ query: 'Dune' });
  assert.ok(list.length > 0 && list.every((c) => !c.sub.includes(fr.watched)));
  assert.equal(calls.filter((c) => c.url.includes('/sync/')).length, 0);
  assert.ok(calls.every((c) => c.headers.authorization === undefined));
});

test('échecs attendus : messages simples du plugin, jamais ceux du client HTTP', async () => {
  const url = 'https://api.trakt.tv/search/movie?extended=full&limit=10&query=Dune&years=2021';
  const run = (route) => setup({ stored: linked, extra: { [url]: route } }).provider.scrape(film('Dune.2021.mkv'));
  assert.deepEqual(await run({ unreachable: true }), { failure: fr.unreachable });
  assert.deepEqual(await run({ status: 401, json: {} }), { failure: fr.keyRefused });
  assert.deepEqual(await run({ status: 403, json: {} }), { failure: fr.keyRefused });
  assert.deepEqual(await run({ status: 503, json: {} }), { failure: fr.status.replace('{status}', '503') });
  assert.deepEqual(await run({ status: 200, text: '<html>pas du JSON</html>' }), { failure: fr.unreachable });
});

test('limite de débit (429) : un seul nouvel essai après l’attente demandée, puis un message', async () => {
  const url = 'https://api.trakt.tv/search/movie?extended=full&limit=10&query=Dune&years=2021';
  const ok = loadRoutes('trakt')[url];
  const waits = [];
  const env = fakeContext({ routes: { ...loadRoutes('trakt'), [url]: [{ status: 429, headers: { 'retry-after': '3' }, json: {} }, ok] }, settings: { sync: true }, stored: linked });
  const provider = createMetadata(env.ctx, { sleep: async (ms) => void waits.push(ms), now: clock.now });
  assert.equal((await provider.scrape(film('Dune.2021.mkv'))).title, 'Dune');
  assert.deepEqual(waits, [3000]);

  const busy = fakeContext({ routes: { ...loadRoutes('trakt'), [url]: { status: 429, json: {} } }, settings: { sync: true }, stored: linked });
  const again = createMetadata(busy.ctx, { sleep: async () => {}, now: clock.now });
  assert.deepEqual(await again.scrape(film('Dune.2021.mkv')), { failure: fr.busy });
});

test('aucune application, aucun jeton dans les adresses, les journaux ni les réglages', async () => {
  const { provider, calls, logs, values } = setup({ stored: linked });
  await provider.scrape(episode(1));
  await provider.candidates({ query: 'Dune' });
  await provider.byId({ id: 'movie:1' }, {});
  const secrets = [CLIENT_ID, CLIENT_SECRET, ACCESS, REFRESH];
  for (const c of calls) for (const s of secrets) assert.ok(!c.url.includes(s), c.url);
  assert.equal(JSON.stringify(logs).includes(CLIENT_SECRET), false);
  assert.ok(!secrets.some((s) => String(values.connection).includes(s)));
});
