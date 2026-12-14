// Récupération des images de SteamGridDB, avec des réponses enregistrées rejouées (jamais le vrai service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProvider } from '../src/provider.mjs';
import { API, API_KEY, fakeContext, json, loadFixture } from './helpers.mjs';

const fx = loadFixture('steamgriddb');
const manifest = JSON.parse(readFileSync(new URL('../mire-plugin.json', import.meta.url), 'utf8'));
const ZELDA = { name: 'Legend of Zelda, The - A Link to the Past (USA)', system: 'Nintendo - Super Nintendo Entertainment System', emu: 'snes' };
const PORTRAIT = 'dimensions=600x900%2C342x482%2C660x930&types=static&nsfw=false';
const ANY = 'types=static&nsfw=false';

const SEARCH_ZELDA = `${API}/search/autocomplete/${encodeURIComponent('The Legend of Zelda A Link to the Past')}`;
const routesZelda = () => ({
  [SEARCH_ZELDA]: json(fx.autocompleteZelda),
  [`${API}/grids/game/5254?${PORTRAIT}`]: json(fx.gridsPortrait),
  [`${API}/heroes/game/5254?${ANY}`]: json(fx.heroes),
});
const make = (routes, kind = 'rom', extra = {}) => {
  const env = fakeContext({ routes, ...extra });
  return { ...env, provider: createProvider(env.ctx, kind, { sleep: async () => {} }) };
};

test('requires : sans clé, Mire est prévenu et ne cherche rien', async () => {
  const none = make(routesZelda(), 'rom', { settings: {} });
  assert.deepEqual(none.provider.requires(), {
    skipped: 'jeux (clé SteamGridDB absente)',
    error: 'Ajoutez une clé SteamGridDB dans les réglages du plugin SteamGridDB pour chercher les images des jeux.',
  });
  assert.equal(make(routesZelda()).provider.requires(), null);
  assert.deepEqual(await none.provider.scrape(ZELDA, null), { failure: none.provider.requires().error });
  assert.equal(none.calls.length, 0);
});

test('fiche d’un jeu de console : recherche par titre nettoyé, grille verticale et image de fond, adresses https', async () => {
  const { provider, calls } = make(routesZelda());
  const facts = await provider.scrape(ZELDA, null);
  assert.deepEqual(facts, {
    title: 'The Legend of Zelda: A Link to the Past',
    image: 'https://cdn2.steamgriddb.com/grid/a1b2c3.png',
    backdrop: 'https://cdn2.steamgriddb.com/hero/h1.jpg',
    year: '1991',
    source: 'SteamGridDB',
  });
  assert.equal(calls[0].url, SEARCH_ZELDA);
  // La clé part en en-tête, jamais dans l'adresse.
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.headers.authorization, `Bearer ${API_KEY}`);
    assert.ok(!c.url.includes(API_KEY));
    assert.ok(manifest.permissions.hosts.includes(new URL(c.url).hostname));
  }
  for (const url of [facts.image, facts.backdrop]) {
    assert.equal(new URL(url).protocol, 'https:');
    assert.ok(manifest.permissions.hosts.includes(new URL(url).hostname));
  }
});

test('jeu PC avec identifiant Steam : jeu trouvé par cet identifiant, sans recherche par titre', async () => {
  const { provider, calls } = make(
    {
      [`${API}/games/steam/1145360`]: json(fx.gameSteam),
      [`${API}/grids/game/5258?${PORTRAIT}`]: json(fx.gridsPortrait),
      [`${API}/heroes/game/5258?${ANY}`]: json(fx.heroes),
    },
    'pc',
  );
  const facts = await provider.scrape({ name: 'Hades', appid: '1145360' }, null);
  assert.equal(facts.title, 'Hades');
  assert.equal(facts.year, '2020');
  assert.ok(!calls.some((c) => c.url.includes('/search/')));
  // Identifiant Steam inconnu de SteamGridDB : repli sur le titre. Titre corrigé : l'identifiant n'est plus utilisé.
  const fallback = make({ [`${API}/search/autocomplete/Hades`]: json({ success: true, data: [{ id: 5258, name: 'Hades' }] }), [`${API}/grids/game/5258?${PORTRAIT}`]: json(fx.gridsPortrait) }, 'pc');
  assert.equal((await fallback.provider.scrape({ name: 'Hades', appid: '1' }, null)).image, 'https://cdn2.steamgriddb.com/grid/a1b2c3.png');
  const corrected = make({ [`${API}/search/autocomplete/Hades`]: json({ success: true, data: [{ id: 5258, name: 'Hades' }] }), [`${API}/grids/game/5258?${PORTRAIT}`]: json(fx.gridsPortrait) }, 'pc');
  await corrected.provider.scrape({ name: 'hds', appid: '1145360' }, { title: 'Hades' });
  assert.ok(!corrected.calls.some((c) => c.url.includes('/games/steam/')));
});

test('sans grille verticale aux bonnes dimensions : une autre grille, si elle est verticale ; sinon seulement le fond', async () => {
  const routes = (anyGrids) => ({
    ...routesZelda(),
    [`${API}/grids/game/5254?${PORTRAIT}`]: json(fx.empty),
    [`${API}/grids/game/5254?${ANY}`]: json(anyGrids),
  });
  assert.equal((await make(routes(fx.gridsAny)).provider.scrape(ZELDA, null)).image, 'https://cdn2.steamgriddb.com/grid/tall.webp');
  const wide = await make(routes(fx.gridsWideOnly)).provider.scrape(ZELDA, null);
  assert.equal(wide.image, null);
  assert.equal(wide.backdrop, 'https://cdn2.steamgriddb.com/hero/h1.jpg');
  // Ni grille ni fond : « rien trouvé ».
  const nothing = make({ ...routes(fx.empty), [`${API}/heroes/game/5254?${ANY}`]: json(fx.empty) });
  assert.equal(await nothing.provider.scrape(ZELDA, null), null);
});

test('adresses d’images d’un hôte non déclaré, ou qui ne sont pas des adresses web : écartées', async () => {
  const { provider } = make({ ...routesZelda(), [`${API}/grids/game/5254?${PORTRAIT}`]: json(fx.gridsForeignHost) });
  assert.equal((await provider.scrape(ZELDA, null)).image, 'https://cdn2.steamgriddb.com/grid/clair.png');
});

test('résultat qui ne ressemble pas au jeu, ou jeu inconnu : « rien trouvé » (null)', async () => {
  assert.equal(await make({ [SEARCH_ZELDA]: json(fx.autocompleteAutre) }).provider.scrape(ZELDA, null), null);
  assert.equal(await make({ [SEARCH_ZELDA]: json(fx.empty) }).provider.scrape(ZELDA, null), null);
  assert.equal(await make({ [SEARCH_ZELDA]: json(fx.notFound, 404) }).provider.scrape(ZELDA, null), null);
  assert.equal(await make(routesZelda()).provider.scrape({ name: '' }, null), null);
});

test('clé refusée, service en erreur ou injoignable : texte du plugin, sans rien de la clé', async () => {
  for (const status of [401, 403]) {
    const { provider, logs } = make({ [SEARCH_ZELDA]: { status, headers: {}, text: JSON.stringify({ success: false, errors: [`bad key ${API_KEY}`] }) } });
    const out = await provider.scrape(ZELDA, null);
    assert.deepEqual(out, { failure: 'Clé SteamGridDB refusée. Vérifiez-la dans les réglages du plugin SteamGridDB.' });
    assert.ok(!JSON.stringify([out, logs]).includes(API_KEY));
  }
  assert.deepEqual(await make({ [SEARCH_ZELDA]: { status: 500, headers: {}, text: 'oops' } }).provider.scrape(ZELDA, null), { failure: 'SteamGridDB a répondu avec le code 500.' });
  assert.deepEqual(await make({ [SEARCH_ZELDA]: { unreachable: true } }).provider.scrape(ZELDA, null), { failure: 'SteamGridDB est injoignable. Vérifiez la connexion Internet.' });
  assert.deepEqual(await make({ [SEARCH_ZELDA]: { status: 200, headers: {}, text: '<html>' } }).provider.scrape(ZELDA, null), { failure: 'SteamGridDB est injoignable. Vérifiez la connexion Internet.' });
  const limited = make({ [SEARCH_ZELDA]: { status: 429, headers: {}, text: '' } });
  assert.deepEqual(await limited.provider.scrape(ZELDA, null), { failure: 'SteamGridDB reçoit trop de demandes. Réessayez dans un moment.' });
  assert.equal(limited.calls.length, 2); // un seul nouvel essai
  const en = make({ [SEARCH_ZELDA]: { unreachable: true } }, 'rom', { locale: 'en' });
  assert.deepEqual(await en.provider.scrape(ZELDA, null), { failure: 'Can’t reach SteamGridDB. Check your internet connection.' });
});

test('fiche choisie (byId) : identifiant contrôlé, marquée choisie', async () => {
  const { provider, calls } = make({ [`${API}/grids/game/5300?${PORTRAIT}`]: json(fx.gridsPortrait), [`${API}/heroes/game/5300?${ANY}`]: json(fx.heroes) });
  const facts = await provider.byId({ id: '5300', title: 'Zelda & Four Swords' }, ZELDA);
  assert.equal(facts.title, 'Zelda & Four Swords');
  assert.equal(facts.picked, true);
  assert.equal(facts.image, 'https://cdn2.steamgriddb.com/grid/a1b2c3.png');
  const before = calls.length;
  assert.equal(await provider.byId({ id: '5300/../x' }, ZELDA), undefined);
  assert.equal(calls.length, before);
});

test('candidats : jeux proches classés, jaquette de chacun (sans image si elle manque)', async () => {
  const { provider } = make({
    [`${API}/search/autocomplete/${encodeURIComponent('zelda link to the past')}`]: json(fx.autocompleteZelda),
    [`${API}/grids/game/5254?${PORTRAIT}`]: json(fx.gridsPortrait),
    [`${API}/grids/game/5300?${PORTRAIT}`]: json(fx.empty),
    [`${API}/grids/game/5300?${ANY}`]: json(fx.empty),
  });
  const list = await provider.candidates({ item: ZELDA, query: 'zelda link to the past' });
  assert.deepEqual(list[0], { id: '5254', title: 'The Legend of Zelda: A Link to the Past', year: '1991', sub: 'SteamGridDB ✓', image: 'https://cdn2.steamgriddb.com/grid/a1b2c3.png' });
  assert.deepEqual(list[1], { id: '5300', title: 'The Legend of Zelda: A Link to the Past & Four Swords', year: '2009', sub: 'SteamGridDB', image: null });
  assert.deepEqual(await provider.candidates({ query: '' }), []);
  // Clé refusée : l'échec remonte au lieu de produire des candidats vides.
  const refused = make({ [`${API}/search/autocomplete/zelda`]: json(fx.autocompleteZelda), [`${API}/grids/game/5254?${PORTRAIT}`]: { status: 401, headers: {}, text: '{}' } });
  assert.deepEqual(await refused.provider.candidates({ query: 'zelda' }), { failure: 'Clé SteamGridDB refusée. Vérifiez-la dans les réglages du plugin SteamGridDB.' });
});

test('collecte (hôte qui demande au plugin) : un même jeu une fois ; clés distinctes par nature', () => {
  const { provider } = make({});
  assert.equal(provider.collect({ roms: [{ name: 'A', system: 's' }, { name: 'a', system: 's' }, { name: 'B', system: 's' }] }).length, 2);
  assert.deepEqual(provider.collect({}), []);
  const pc = make({}, 'pc').provider;
  assert.equal(pc.collect({ pcGames: [{ name: 'A' }, { name: 'À' }] }).length, 1);
  assert.notEqual(provider.key({ name: 'A', system: '' }), pc.key({ name: 'A' }));
});
