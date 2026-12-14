// Images fanart.tv avec des réponses enregistrées (test/fixtures/fanart.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, KEY, loadRoutes } from './helpers.mjs';

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('fanart'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx) };
}
// Mire donne le nom du fichier sans son extension.
const video = (file, dir = '/v') => ({ path: `${dir}/${file}`, name: file.replace(/\.mkv$/, ''), dir });
const BASE = 'https://assets.fanart.tv/fanart/';

test('film : numéro TMDB de Wikidata, affiche dans la langue (la plus aimée), fond sans texte, titre de la langue', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(video('The.Matrix.1999.1080p.BluRay.mkv')), {
    title: 'Matrix',
    year: '1999',
    image: `${BASE}movies/603/movieposter/matrix-fr-b.jpg`,
    backdrop: `${BASE}movies/603/moviebackground/matrix-fond.jpg`,
    series: false,
    source: 'fanart.tv',
  });
});

test('langue du réglage : l’affiche de cette langue ; sans elle, l’anglaise, puis une affiche sans texte', async () => {
  const { provider } = setup({}, { settings: { language: 'en' } });
  assert.equal((await provider.scrape(video('The.Matrix.1999.mkv'))).image, `${BASE}movies/603/movieposter/matrix-en.jpg`);
  // Série : pas d'affiche française, l'anglaise passe devant la version sans texte, malgré moins de « j'aime ».
  const fr = setup();
  const r = await fr.provider.scrape(video('Breaking.Bad.S01E01.mkv', '/v/Breaking Bad/Saison 1'));
  assert.equal(r.image, `${BASE}tv/81189/tvposter/bb-en.jpg`);
  // Sans affiche française ni anglaise : la version sans texte.
  const other = setup({ 'https://webservice.fanart.tv/v3/tv/81189?api_key=CLE': { json: { tvposter: [{ url: `${BASE}tv/81189/tvposter/x.jpg`, lang: 'ru', likes: '1' }, { url: `${BASE}tv/81189/tvposter/y.jpg`, lang: '00', likes: '1' }] } } });
  assert.equal((await other.provider.scrape(video('Breaking.Bad.S01E02.mkv', '/v/Breaking Bad/Saison 1'))).image, `${BASE}tv/81189/tvposter/y.jpg`);
});

test('série : numéro TheTVDB de Wikidata ; une recherche et une requête pour tous les épisodes', async () => {
  const { provider, calls } = setup();
  const ep = (n) => video(`Breaking.Bad.S01E0${n}.mkv`, '/v/Breaking Bad/Saison 1');
  const [a, b] = await Promise.all([provider.scrape(ep(1)), provider.scrape(ep(2))]);
  assert.deepEqual(a, {
    title: 'Breaking Bad',
    year: '2008',
    image: `${BASE}tv/81189/tvposter/bb-en.jpg`,
    backdrop: `${BASE}tv/81189/showbackground/bb-fond.jpg`,
    series: true,
    source: 'fanart.tv',
  });
  assert.deepEqual(b, a);
  // Recherche, entité, fanart.tv : une fois.
  assert.equal(calls.length, 3);
});

test('numéro IMDb quand Wikidata n’a pas de TMDB ; numéro inconnu de fanart.tv : le suivant est essayé', async () => {
  const { provider, calls } = setup();
  assert.equal((await provider.scrape(video('Film.Imdb.2001.mkv'))).image, `${BASE}movies/tt0000050/movieposter/p.jpg`);
  const double = await provider.scrape(video('Film.Double.mkv'));
  // Pas d'affiche, mais un fond : la fiche existe, sans affiche.
  assert.deepEqual(double, { title: 'Film Double', year: '', image: null, backdrop: `${BASE}movies/tt0000051/moviebackground/b.jpg`, series: false, source: 'fanart.tv' });
  const fanartCalls = calls.filter((c) => c.url.includes('webservice.fanart.tv')).map((c) => new URL(c.url).pathname);
  assert.deepEqual(fanartCalls, ['/v3/movies/tt0000050', '/v3/movies/90001', '/v3/movies/tt0000051']);
});

test('série sans numéro TheTVDB, film sans image, titre inconnu, épisode d’un titre de film : null', async () => {
  const { provider } = setup();
  assert.equal(await provider.scrape(video('Serie.Sans.Tvdb.S01E01.mkv')), null);
  assert.equal(await provider.scrape(video('Film.Vide.mkv')), null);
  assert.equal(await provider.scrape(video('The.Matrix.S01E01.mkv')), null);
});

test('rien en français : recherche en anglais', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(video('Seven.Samurai.1954.mkv')), { title: 'Seven Samurai', year: '1954', image: `${BASE}movies/346/movieposter/ss.jpg`, series: false, source: 'fanart.tv' });
});

test('image d’un hôte non déclaré écartée, même la plus aimée', async () => {
  const { provider } = setup();
  const r = await provider.scrape(video('The.Matrix.1999.mkv'));
  assert.ok(!JSON.stringify(r).includes('exemple.org'));
});

test('fiche choisie : numéro fanart.tv du candidat ; inconnu, sans image ou illisible : rien d’enregistré', async () => {
  const { provider } = setup();
  const r = await provider.byId({ id: 'movie:603', title: 'The Matrix', year: '1999' }, {});
  assert.equal(r.picked, true);
  assert.equal(r.title, 'The Matrix');
  assert.equal(r.year, '1999');
  assert.equal(r.series, false);
  assert.equal((await provider.byId({ id: 'tv:81189' }, {})).series, true);
  assert.equal((await provider.byId({ id: 'movie:603' }, {})).title, 'The Matrix');
  assert.equal(await provider.byId({ id: 'movie:999999' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'movie:604' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'Q83495' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('correction de l’utilisateur : autre titre, type et année', async () => {
  const { provider } = setup();
  assert.equal((await provider.scrape(video('inconnu.mkv'), { title: 'The Matrix', year: '1999' })).year, '1999');
  assert.equal((await provider.scrape(video('inconnu.mkv'), { type: 'tv', title: 'Breaking Bad' })).series, true);
});

test('candidats : films et séries qui ont un numéro pour fanart.tv ; un épisode : seulement des séries', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.candidates({ query: 'matrix' }), [{ id: 'movie:603', title: 'Matrix', year: '1999', sub: 'Film', image: null }]);
  assert.deepEqual(await provider.candidates({ item: { name: 'S01E01' }, query: 'matrix' }), []);
  assert.deepEqual(await provider.candidates({ item: { tv: true }, query: 'Breaking Bad' }), [{ id: 'tv:81189', title: 'Breaking Bad', year: '2008', sub: 'Série', image: null }]);
});

test('sans clé : `requires` dit ce qui manque et aucune requête n’est faite', async () => {
  const { provider, calls } = setup({}, { settings: { key: '  ' } });
  assert.deepEqual(provider.requires(), {
    skipped: 'films et séries (clé fanart.tv absente)',
    error: 'Ajoutez une clé fanart.tv dans les réglages du plugin fanart.tv pour chercher les images des films et séries.',
  });
  assert.equal(setup().provider.requires(), null);
  // Interrogé quand même (recherche d'une fiche) : la recherche Wikidata a lieu, mais fanart.tv n'est jamais appelé sans clé.
  const r = await provider.scrape(video('The.Matrix.1999.mkv'));
  assert.equal(r.failure, 'Ajoutez une clé fanart.tv dans les réglages du plugin fanart.tv pour chercher les images des films et séries.');
  assert.ok(calls.every((c) => !c.url.includes('webservice.fanart.tv')));
});

test('la clé n’est envoyée qu’à fanart.tv (jamais à Wikidata, jamais dans un en-tête), chaque requête a un délai', async () => {
  const { provider, calls } = setup();
  await provider.scrape(video('The.Matrix.1999.mkv'));
  assert.ok(calls.length >= 3);
  for (const c of calls) {
    const host = new URL(c.url).hostname;
    assert.equal(c.method, 'GET');
    assert.ok(c.timeout > 0);
    assert.deepEqual(Object.keys(c.headers), ['accept']);
    assert.equal(c.url.includes(KEY), host === 'webservice.fanart.tv', c.url);
  }
});

test('clé changée ou autre langue : ce qui a été appris est oublié', async () => {
  const env = setup();
  await env.provider.scrape(video('The.Matrix.1999.mkv'));
  const n = env.calls.length;
  await env.provider.scrape(video('The.Matrix.1999.mkv'));
  assert.equal(env.calls.length, n);
  env.set('language', 'en');
  await env.provider.scrape(video('The.Matrix.1999.mkv'));
  assert.ok(env.calls.length > n);
});

test('clé refusée, services injoignables, trop de demandes, réponse illisible : messages simples, sans clé ni adresse', async () => {
  const refused = setup({}, { settings: { key: 'mauvaise' } });
  assert.deepEqual(await refused.provider.scrape(video('The.Matrix.1999.mkv')), { failure: 'Clé fanart.tv refusée. Vérifiez la clé dans les réglages du plugin fanart.tv.' });
  const matrix = 'https://webservice.fanart.tv/v3/movies/603?api_key=CLE';
  const search = Object.keys(loadRoutes('fanart')).find((u) => u.includes('wbsearchentities') && u.includes('The+Matrix') && u.includes('language=fr'));
  const wikidata = 'Wikidata, qui sert à retrouver le film ou la série pour fanart.tv, est injoignable. Vérifiez la connexion Internet.';
  for (const [route, reply, message] of [
    [matrix, { unreachable: true }, 'fanart.tv est injoignable. Vérifiez la connexion Internet.'],
    [matrix, { text: 'pas du JSON' }, 'fanart.tv est injoignable. Vérifiez la connexion Internet.'],
    [matrix, { status: 429, json: {} }, 'fanart.tv ou Wikidata reçoit trop de demandes pour le moment. Réessayez dans quelques instants.'],
    [matrix, { status: 500, json: {} }, 'fanart.tv ou Wikidata a répondu avec le code 500.'],
    [search, { unreachable: true }, wikidata],
    [search, { text: 'pas du JSON' }, wikidata],
    [search, { json: { error: { code: 'x', info: 'Interne' } } }, wikidata],
  ]) {
    const { provider, logs } = setup({ [route]: reply });
    const r = await provider.scrape(video('The.Matrix.1999.mkv'));
    assert.deepEqual(r, { failure: message });
    assert.ok(!JSON.stringify([r, logs]).includes(KEY));
  }
});

test('messages en anglais quand Mire est en anglais', async () => {
  const { provider } = setup({}, { locale: 'en-GB', settings: { key: '' } });
  assert.equal(provider.requires().skipped, 'films and series (no fanart.tv key)');
});

test('récupération groupée : toutes les vidéos ; clé de la fiche par chemin', () => {
  const { provider } = setup();
  assert.equal(provider.concurrency, 3);
  assert.deepEqual(provider.collect({ videos: [video('a.mkv')] }), [video('a.mkv')]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(video('a.mkv')), 'v:/v/a.mkv');
});
