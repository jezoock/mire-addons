// Récupération des fiches de TheGamesDB, avec des réponses enregistrées rejouées (jamais le vrai service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProvider } from '../src/provider.mjs';
import { API, API_KEY, fakeContext, json, loadFixture } from './helpers.mjs';

const fx = loadFixture('thegamesdb');
const manifest = JSON.parse(readFileSync(new URL('../mire-plugin.json', import.meta.url), 'utf8'));
const ZELDA = { name: 'Legend of Zelda, The - A Link to the Past (USA)', system: 'Nintendo - Super Nintendo Entertainment System', emu: 'snes' };

/** Serveur simulé : `byName(parsed)` répond aux recherches, `/Genres` aux genres. */
function server({ byName = () => json(fx.zelda), byId, genres = () => json(fx.genres) } = {}) {
  return (url) => {
    const u = new URL(url);
    if (u.pathname === '/v1/Games/ByGameName') return byName(u);
    if (u.pathname === '/v1/Games/ByGameID') return byId(u);
    if (u.pathname === '/v1/Genres') return genres(u);
    return { status: 404, headers: {}, text: '' };
  };
}
const make = (handler, kind = 'rom', extra = {}) => {
  const env = fakeContext({ handler, ...extra });
  return { ...env, provider: createProvider(env.ctx, kind, { sleep: async () => {}, ...extra.options }) };
};
const searches = (calls) => calls.filter((c) => c.parsed.pathname.endsWith('/ByGameName'));

test('requires : sans clé, Mire est prévenu et ne cherche rien', async () => {
  const none = make(server(), 'rom', { settings: {} });
  assert.deepEqual(none.provider.requires(), {
    skipped: 'jeux (clé TheGamesDB absente)',
    error: 'Ajoutez une clé d’API TheGamesDB dans les réglages du plugin TheGamesDB pour chercher les jeux.',
  });
  assert.equal(make(server()).provider.requires(), null);
  assert.deepEqual(await none.provider.scrape(ZELDA, null), { failure: none.provider.requires().error });
  assert.equal(none.calls.length, 0);
});

test('fiche d’un jeu de console : recherche limitée à la plateforme, jaquette avant, illustration de fond, genres traduits', async () => {
  const { provider, calls } = make(server());
  const facts = await provider.scrape(ZELDA, null);
  assert.deepEqual(facts, {
    title: 'The Legend of Zelda: A Link to the Past',
    image: 'https://cdn.thegamesdb.net/images/large/boxart/front/1001-1.jpg',
    backdrop: 'https://cdn.thegamesdb.net/images/original/fanart/original/1001-1.jpg',
    genre: 'Aventure, Action',
    year: '1992',
    overview: 'Link must rescue the princess and save Hyrule.',
    source: 'TheGamesDB',
  });
  const [search] = searches(calls);
  assert.equal(search.parsed.searchParams.get('name'), 'The Legend of Zelda A Link to the Past');
  assert.equal(search.parsed.searchParams.get('filter[platform]'), '6');
  assert.equal(search.parsed.searchParams.get('include'), 'boxart,platform');
  assert.equal(search.parsed.searchParams.get('fields'), 'overview,genres');
  // La clé part dans le paramètre de l'API, vers l'hôte déclaré, en GET.
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.parsed.searchParams.get('apikey'), API_KEY);
    assert.ok(manifest.permissions.hosts.includes(c.parsed.hostname));
  }
  for (const url of [facts.image, facts.backdrop]) {
    assert.equal(new URL(url).protocol, 'https:');
    assert.ok(manifest.permissions.hosts.includes(new URL(url).hostname));
  }
});

test('anglais : genres tels que TheGamesDB les nomme ; sans image de face, fond d’après la capture d’écran', async () => {
  const { provider } = make(server({ byName: () => json(fx.tetris) }), 'rom', { locale: 'en' });
  const facts = await provider.scrape({ name: 'Tetris (World).gb', system: 'Nintendo - Game Boy' }, null);
  assert.equal(facts.image, null);
  assert.equal(facts.backdrop, 'https://cdn.thegamesdb.net/images/original/screenshots/77-1.jpg');
  assert.equal(facts.genre, ''); // genre 999 inconnu de la liste
  assert.equal(facts.overview, 'Un jeu de blocs.');
  const fr = make(server());
  assert.equal((await fr.provider.scrape(ZELDA, null)).genre, 'Aventure, Action');
  const en = make(server(), 'rom', { locale: 'en' });
  assert.equal((await en.provider.scrape(ZELDA, null)).genre, 'Adventure, Action');
});

test('genres : liste gardée 30 jours dans le stockage du plugin, redemandée ensuite ; liste indisponible : fiche sans genre', async () => {
  let clock = 1_000_000;
  const env = make(server(), 'rom', { options: { now: () => clock } });
  await env.provider.scrape(ZELDA, null);
  await env.provider.scrape(ZELDA, null);
  const genreCalls = () => env.calls.filter((c) => c.parsed.pathname.endsWith('/Genres')).length;
  assert.equal(genreCalls(), 1);
  assert.deepEqual(env.storage.values.get('genres'), { at: clock, names: { 1: 'Action', 2: 'Adventure', 7: 'Role-Playing' } });
  // Autre démarrage, même stockage : pas de nouvelle demande ; 31 jours plus tard : une nouvelle.
  const again = make(server(), 'rom', { storage: env.storage, options: { now: () => clock } });
  await again.provider.scrape(ZELDA, null);
  assert.equal(again.calls.filter((c) => c.parsed.pathname.endsWith('/Genres')).length, 0);
  clock += 31 * 24 * 3600 * 1000;
  const later = make(server(), 'rom', { storage: env.storage, options: { now: () => clock } });
  await later.provider.scrape(ZELDA, null);
  assert.equal(later.calls.filter((c) => c.parsed.pathname.endsWith('/Genres')).length, 1);
  // Liste en panne : la fiche vient quand même.
  const down = make(server({ genres: () => ({ status: 500, headers: {}, text: '' }) }));
  const facts = await down.provider.scrape(ZELDA, null);
  assert.equal(facts.title, 'The Legend of Zelda: A Link to the Past');
  assert.equal(facts.genre, '');
});

test('plateforme sans résultat : la recherche est refaite sans limite ; console inconnue : pas de limite ; PC : plateforme 1', async () => {
  const seen = [];
  const { provider } = make(server({ byName: (u) => (seen.push(u.searchParams.get('filter[platform]')), json(seen.length === 1 ? fx.empty : fx.zelda)) }));
  assert.equal((await provider.scrape(ZELDA, null)).title, 'The Legend of Zelda: A Link to the Past');
  assert.deepEqual(seen, ['6', null]);
  const other = [];
  const unknown = make(server({ byName: (u) => (other.push(u.searchParams.get('filter[platform]')), json(fx.tetris)) }));
  await unknown.provider.scrape({ name: 'Tetris', system: '' }, null);
  assert.deepEqual(other, [null]);
  const pc = [];
  const pcEnv = make(server({ byName: (u) => (pc.push(u.searchParams.get('filter[platform]')), json(fx.tetris)) }), 'pc');
  await pcEnv.provider.scrape({ name: 'Tetris', appid: '1' }, null);
  assert.deepEqual(pc, ['1']);
});

test('images d’un hôte non déclaré : écartées (la fiche garde son texte)', async () => {
  const { provider } = make(server({ byName: () => json(fx.foreignHost) }));
  assert.equal(await provider.scrape({ name: "Jeu d'ailleurs", system: '' }, null), null); // ni image, ni texte
  const withText = structuredClone(fx.foreignHost);
  withText.data.games[0].overview = 'Un résumé.';
  const facts = await make(server({ byName: () => json(withText) })).provider.scrape({ name: "Jeu d'ailleurs", system: '' }, null);
  assert.equal(facts.image, null);
  assert.equal(facts.backdrop, null);
  assert.equal(facts.overview, 'Un résumé.');
});

test('résultat qui ne ressemble pas au jeu, ou fiche sans rien : « rien trouvé » (null)', async () => {
  assert.equal(await make(server({ byName: () => json(fx.autre) })).provider.scrape(ZELDA, null), null);
  assert.equal(await make(server({ byName: () => json(fx.empty) })).provider.scrape(ZELDA, null), null);
  assert.equal(await make(server({ byName: () => json(fx.sansRien) })).provider.scrape({ name: 'Jeu vide', system: '' }, null), null);
  assert.equal(await make(server({ byName: () => ({ status: 404, headers: {}, text: '' }) })).provider.scrape(ZELDA, null), null);
  assert.equal(await make(server()).provider.scrape({ name: '' }, null), null);
});

test('titre corrigé par l’utilisateur : c’est lui qui est cherché', async () => {
  const { provider, calls } = make(server({ byName: () => json(fx.tetris) }));
  await provider.scrape({ name: 'tetris-v2-final.gb', system: 'Nintendo - Game Boy' }, { title: 'Tetris' });
  assert.equal(searches(calls)[0].parsed.searchParams.get('name'), 'Tetris');
});

test('clé refusée ou quota dépassé, service en erreur ou injoignable : texte du plugin, sans rien de la clé', async () => {
  for (const status of [401, 403]) {
    const { provider, logs } = make(server({ byName: () => ({ status, headers: {}, text: JSON.stringify({ code: status, status: `Invalid API key ${API_KEY}` }) }) }));
    const out = await provider.scrape(ZELDA, null);
    assert.deepEqual(out, { failure: 'Clé TheGamesDB refusée, ou limite mensuelle atteinte. Vérifiez la clé dans les réglages du plugin TheGamesDB.' });
    assert.ok(!JSON.stringify([out, logs]).includes(API_KEY));
  }
  assert.deepEqual(await make(server({ byName: () => ({ status: 500, headers: {}, text: 'oops' }) })).provider.scrape(ZELDA, null), { failure: 'TheGamesDB a répondu avec le code 500.' });
  const down = make(() => {
    throw new Error(`api.thegamesdb.net could not be resolved (https://api.thegamesdb.net/v1/Games/ByGameName?apikey=${API_KEY})`);
  });
  const out = await down.provider.scrape(ZELDA, null);
  assert.deepEqual(out, { failure: 'TheGamesDB est injoignable. Vérifiez la connexion Internet.' });
  assert.ok(!JSON.stringify(out).includes(API_KEY));
  assert.deepEqual(await make(server({ byName: () => ({ status: 200, headers: {}, text: '<html>' }) })).provider.scrape(ZELDA, null), { failure: 'TheGamesDB est injoignable. Vérifiez la connexion Internet.' });
  const limited = make(server({ byName: () => ({ status: 429, headers: {}, text: '' }) }));
  assert.deepEqual(await limited.provider.scrape(ZELDA, null), { failure: 'TheGamesDB reçoit trop de demandes. Réessayez dans un moment.' });
  assert.equal(searches(limited.calls).length, 2); // un seul nouvel essai
});

test('fiche choisie (byId) : lue par son identifiant, marquée choisie ; identifiant invalide : rien d’enregistré', async () => {
  const ids = [];
  const { provider } = make(server({ byId: (u) => (ids.push(u.searchParams.get('id')), json({ ...fx.zelda, data: { count: 1, games: [fx.zelda.data.games[1]] } })) }));
  const facts = await provider.byId({ id: '1002', title: 'Zelda' }, ZELDA);
  assert.equal(facts.title, 'The Legend of Zelda: A Link to the Past & Four Swords');
  assert.equal(facts.image, 'https://cdn.thegamesdb.net/images/large/boxart/front/1002-1.jpg');
  assert.equal(facts.picked, true);
  assert.deepEqual(ids, ['1002']);
  assert.equal(await provider.byId({ id: '1002&x=1' }, ZELDA), undefined);
  assert.deepEqual(ids, ['1002']);
  assert.equal(await make(server({ byId: () => json(fx.empty) })).provider.byId({ id: '5' }, ZELDA), undefined);
});

test('candidats : jeux proches classés, plateforme en sous-titre, jaquettes en https', async () => {
  const { provider } = make(server());
  const list = await provider.candidates({ item: ZELDA, query: 'zelda link to the past' });
  assert.deepEqual(list[0], {
    id: '1001',
    title: 'The Legend of Zelda: A Link to the Past',
    year: '1992',
    sub: 'Super Nintendo (SNES)',
    image: 'https://cdn.thegamesdb.net/images/medium/boxart/front/1001-1.jpg',
  });
  assert.equal(list[1].sub, 'Nintendo Game Boy Advance');
  assert.deepEqual(await make(server()).provider.candidates({ query: '' }), []);
});

test('collecte (hôte qui demande au plugin) : un même jeu une fois ; clés distinctes par nature', () => {
  const { provider } = make(server());
  assert.equal(provider.collect({ roms: [{ name: 'A', system: 's' }, { name: 'a', system: 's' }, { name: 'B', system: 's' }] }).length, 2);
  assert.deepEqual(provider.collect({}), []);
  const pc = make(server(), 'pc').provider;
  assert.equal(pc.collect({ pcGames: [{ name: 'A' }, { name: 'À' }] }).length, 1);
  assert.notEqual(provider.key({ name: 'A', system: '' }), pc.key({ name: 'A' }));
});
