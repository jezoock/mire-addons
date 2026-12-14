// Infos en ligne Wikipédia et Wikidata avec des réponses enregistrées (test/fixtures/wikidata.json), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { fakeContext, loadRoutes } from './helpers.mjs';

function setup(extra = {}, options = {}) {
  const env = fakeContext({ routes: { ...loadRoutes('wikidata'), ...extra }, ...options });
  return { ...env, provider: createMetadata(env.ctx) };
}
// Mire donne le nom du fichier sans son extension.
const video = (file, dir = '/v') => ({ path: `${dir}/${file}`, name: file.replace(/\.mkv$/, ''), dir });
const hosts = (calls) => [...new Set(calls.map((c) => new URL(c.url).hostname))];

test('film : résumé et image de l’article, année la plus ancienne, deux genres', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(video('Blade.Runner.1982.1080p.BluRay.mkv')), {
    title: 'Blade Runner',
    year: '1982',
    overview: 'Blade Runner est un film de science-fiction américain réalisé par Ridley Scott, sorti en 1982.',
    genre: 'film de science-fiction, film noir',
    image: 'https://upload.wikimedia.org/wikipedia/fr/thumb/2/2e/Blade_Runner.jpg/320px-Blade_Runner.jpg',
    series: false,
    source: 'Wikipedia',
  });
});

test('le titre exact passe devant « Blade Runner 2049 », qui n’est pas confondu avec lui ; un homonyme de jeu vidéo est écarté', async () => {
  const { provider } = setup();
  assert.equal((await provider.scrape(video('Blade.Runner.mkv'))).year, '1982');
  assert.equal((await provider.scrape(video('Blade.Runner.2049.2017.mkv'))).year, '2017');
});

test('une seule recherche pour les épisodes d’une série ; la série est décrite, avec son année de début', async () => {
  const { provider, calls } = setup();
  const ep = (n) => video(`Breaking.Bad.S01E0${n}.mkv`, '/v/Breaking Bad/Saison 1');
  const [a, b] = await Promise.all([provider.scrape(ep(1)), provider.scrape(ep(2))]);
  assert.deepEqual(a, {
    title: 'Breaking Bad',
    year: '2008',
    overview: 'Breaking Bad est une série télévisée américaine créée par Vince Gilligan.',
    genre: 'film noir',
    image: 'https://upload.wikimedia.org/wikipedia/fr/thumb/9/9d/Breaking_Bad.jpg/320px-Breaking_Bad.jpg',
    series: true,
    source: 'Wikipedia',
  });
  assert.deepEqual(b, a);
  // Recherche, entité, résumé, genres : une fois.
  assert.equal(calls.length, 4);
});

test('un épisode n’est jamais décrit par un film du même nom', async () => {
  const { provider } = setup();
  assert.equal(await provider.scrape(video('Blade.Runner.S01E01.mkv')), null);
});

test('rien en français : recherche en anglais, article et libellés anglais, hôte anglais', async () => {
  const { provider, calls } = setup();
  assert.deepEqual(await provider.scrape(video('Seven.Samurai.1954.mkv')), {
    title: 'Seven Samurai',
    year: '1954',
    overview: 'Seven Samurai is a 1954 Japanese epic samurai drama film.',
    genre: '',
    image: 'https://upload.wikimedia.org/wikipedia/en/thumb/a/a3/Seven_Samurai.jpg/320px-Seven_Samurai.jpg',
    series: false,
    source: 'Wikipedia',
  });
  assert.deepEqual(hosts(calls), ['www.wikidata.org', 'en.wikipedia.org']);
});

test('sans article : la description de Wikidata ; page d’homonymie : ni résumé ni image ; ni film ni série : rien', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.scrape(video('Court.Metrage.2020.mkv')), {
    title: 'Court Métrage',
    year: '2020',
    overview: 'court métrage de 2020',
    genre: '',
    image: null,
    series: false,
    source: 'Wikidata',
  });
  // Homonymie : il ne reste que la courte description, donc une fiche de Wikidata seulement (sans résumé).
  const homonyme = await provider.scrape(video('Homonyme.1999.mkv'));
  assert.equal(homonyme.overview, 'film de 1999');
  assert.equal(homonyme.image, null);
  assert.equal(homonyme.source, 'Wikidata');
  // « Paris » est une ville : son article n'est jamais lu.
  const env = setup();
  assert.equal(await env.provider.scrape(video('Paris.mkv')), null);
  assert.ok(!env.calls.some((c) => c.url.includes('rest_v1')));
});

test('langue du réglage : article, hôte et libellés dans la langue choisie', async () => {
  const { provider, calls, set } = setup({}, { settings: { language: 'de' } });
  const r = await provider.scrape(video('Blade.Runner.1982.mkv'));
  assert.equal(r.overview, 'Blade Runner ist ein US-amerikanischer Science-Fiction-Film von Ridley Scott.');
  assert.deepEqual(hosts(calls), ['www.wikidata.org', 'de.wikipedia.org']);
  // Une autre langue : la recherche déjà faite est oubliée.
  set('language', 'fr');
  assert.equal((await provider.scrape(video('Blade.Runner.1982.mkv'))).year, '1982');
  assert.ok(calls.some((c) => c.url.startsWith('https://fr.wikipedia.org/')));
});

test('image d’un hôte non déclaré écartée ; fiche choisie : numéro Wikidata, fiche marquée choisie', async () => {
  const { provider } = setup();
  // L'article de « Blade Runner 2049 » a une image sur un hôte non déclaré : elle est écartée, le résumé reste.
  const other = await provider.scrape(video('Blade.Runner.2049.2017.mkv'));
  assert.equal(other.image, null);
  assert.equal(other.overview, 'Suite de Blade Runner, sortie en 2017.');
  const picked = await provider.byId({ id: 'Q184843' }, {});
  assert.equal(picked.picked, true);
  assert.equal(picked.title, 'Blade Runner');
  assert.equal(await provider.byId({ id: 'Q90000040' }, {}), undefined);
  assert.equal(await provider.byId({ id: 'movie:12' }, {}), undefined);
  assert.equal(await provider.byId({}, {}), undefined);
});

test('correction de l’utilisateur : autre titre, type et année', async () => {
  const { provider } = setup();
  assert.equal((await provider.scrape(video('inconnu.mkv'), { title: 'Blade Runner', year: '1982' })).year, '1982');
  const s = await provider.scrape(video('inconnu.mkv'), { type: 'tv', title: 'Breaking Bad' });
  assert.equal(s.series, true);
});

test('candidats : films et séries seulement, avec leur description ; un épisode : seulement des séries', async () => {
  const { provider } = setup();
  assert.deepEqual(await provider.candidates({ query: 'Blade Runner', year: '1982' }), [
    { id: 'Q184843', title: 'Blade Runner', year: '1982', sub: 'Film, film américain de 1982', image: null },
    { id: 'Q90000002', title: 'Blade Runner 2049', year: '2017', sub: 'Film, film américain de 2017', image: null },
  ]);
  assert.deepEqual(await provider.candidates({ item: video('S01E01.mkv'), query: 'Blade Runner' }), []);
  assert.deepEqual((await provider.candidates({ item: { tv: true }, query: 'Breaking Bad' })).map((c) => c.id), ['Q1079']);
});

test('aucune clé, aucun compte : rien n’est envoyé que des paramètres de recherche, et pas d’identité du plugin', async () => {
  const { provider, calls } = setup();
  await provider.scrape(video('Blade.Runner.1982.mkv'));
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.ok(c.timeout > 0);
    assert.deepEqual(Object.keys(c.headers), ['accept']);
    assert.ok(!/key|token|user/i.test(new URL(c.url).search));
  }
});

test('Wikipédia injoignable, trop de demandes, réponse illisible, erreur de l’API : messages simples, sans adresse', async () => {
  const search = Object.keys(loadRoutes('wikidata')).find((u) => u.includes('wbsearchentities') && u.includes('Blade'));
  const messages = {
    unreachable: 'Wikipédia et Wikidata sont injoignables. Vérifiez la connexion Internet.',
    busy: 'Wikipédia reçoit trop de demandes pour le moment. Réessayez dans quelques instants.',
  };
  for (const [reply, message] of [
    [{ unreachable: true }, messages.unreachable],
    [{ status: 429, json: {} }, messages.busy],
    [{ text: 'pas du JSON' }, messages.unreachable],
    [{ json: { error: { code: 'internal_api_error', info: 'Interne' } } }, messages.unreachable],
    [{ status: 503, json: {} }, 'Wikipédia ou Wikidata a répondu avec le code 503.'],
  ]) {
    const { provider } = setup({ [search]: reply });
    assert.deepEqual(await provider.scrape(video('Blade.Runner.1982.mkv')), { failure: message });
  }
  // Un échec n'est pas gardé : l'essai suivant refait la recherche.
  let first = true;
  const { provider } = setup({ [search]: (url) => (first ? ((first = false), { unreachable: true }) : loadRoutes('wikidata')[url]) });
  assert.ok((await provider.scrape(video('Blade.Runner.1982.mkv'))).failure);
  assert.equal((await provider.scrape(video('Blade.Runner.1982.mkv'))).year, '1982');
});

test('messages en anglais quand Mire est en anglais', async () => {
  const down = setup({}, { locale: 'en' });
  down.ctx.http.request = async () => {
    throw new Error('x');
  };
  assert.deepEqual(await down.provider.scrape(video('Blade.Runner.mkv')), { failure: "Can't reach Wikipedia and Wikidata. Check your internet connection." });
});

test('récupération groupée : toutes les vidéos ; clé de la fiche par chemin', () => {
  const { provider } = setup();
  assert.equal(provider.concurrency, 3);
  assert.deepEqual(provider.collect({ videos: [video('a.mkv')] }), [video('a.mkv')]);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key(video('a.mkv')), 'v:/v/a.mkv');
});
