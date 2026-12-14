// Récupération des fiches d'IGDB, avec des réponses enregistrées rejouées (jamais le vrai service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProvider } from '../src/provider.mjs';
import { CLIENT_ID, CLIENT_SECRET, GAMES_URL, TOKEN_URL, fakeContext, json, loadFixture } from './helpers.mjs';

const fx = loadFixture('igdb');
const ZELDA_ROM = { name: 'Legend of Zelda, The - A Link to the Past (USA)', system: 'Nintendo - Super Nintendo Entertainment System', emu: 'snes' };
const manifest = JSON.parse((await import('node:fs')).readFileSync(new URL('../mire-plugin.json', import.meta.url), 'utf8'));

/** Serveur simulé : jeton d'essai, puis `games(body)` répond aux requêtes de recherche. */
function server(games, { tokens = [fx.token], onGames } = {}) {
  let issued = 0;
  return (url, options) => {
    if (url === TOKEN_URL) return json(tokens[Math.min(issued++, tokens.length - 1)]);
    if (url === GAMES_URL) return onGames ? onGames(options) : json(games(options.body));
    return { status: 404, headers: {}, text: '' };
  };
}
const make = (handler, kind = 'rom', extra = {}) => {
  const env = fakeContext({ handler, ...extra });
  return { ...env, provider: createProvider(env.ctx, kind, { sleep: async () => {} }) };
};
const gameCalls = (calls) => calls.filter((c) => c.url === GAMES_URL);

test('requires : sans identifiant ou sans secret, Mire est prévenu et ne cherche rien', async () => {
  const none = make(server(() => []), 'rom', { settings: {} });
  assert.deepEqual(none.provider.requires(), {
    skipped: 'jeux (identifiants IGDB absents)',
    error: 'Ajoutez l’identifiant et le secret de votre application Twitch dans les réglages du plugin IGDB pour chercher les jeux.',
  });
  assert.ok(make(server(() => []), 'rom', { settings: { clientId: CLIENT_ID } }).provider.requires());
  assert.equal(make(server(() => [])).provider.requires(), null);
  // Sans identifiants, une récupération rend le message, sans aucune requête.
  assert.deepEqual(await none.provider.scrape(ZELDA_ROM, null), { failure: none.provider.requires().error });
  assert.equal(none.calls.length, 0);
});

test('fiche d’un jeu de console : jeton Twitch, requête POST en texte limitée à la plateforme, adresses d’images https', async () => {
  const { provider, calls } = make(server(() => fx.zelda));
  const facts = await provider.scrape(ZELDA_ROM, null);
  assert.deepEqual(facts, {
    title: 'The Legend of Zelda: A Link to the Past',
    image: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co1nsb.jpg',
    backdrop: 'https://images.igdb.com/igdb/image/upload/t_1080p/ar2abc.jpg',
    genre: 'Aventure, Jeu de rôle',
    year: '1991',
    overview: 'Link must rescue the princess and save Hyrule.',
    source: 'IGDB',
  });
  // Jeton : POST en formulaire, secret dans le corps seulement (jamais dans l'adresse).
  assert.equal(calls[0].url, TOKEN_URL);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(calls[0].body, `client_id=${CLIENT_ID}&client_secret=${encodeURIComponent(CLIENT_SECRET)}&grant_type=client_credentials`);
  // Recherche : POST, corps texte, en-têtes de l'API.
  const [query] = gameCalls(calls);
  assert.equal(query.method, 'POST');
  assert.equal(typeof query.body, 'string');
  assert.match(query.body, /^search "The Legend of Zelda A Link to the Past"; fields name,.*; where platforms = \(19\); limit 10;$/);
  assert.equal(query.headers['client-id'], CLIENT_ID);
  assert.equal(query.headers.authorization, 'Bearer jeton-d-essai-1');
  assert.equal(query.headers['content-type'], 'text/plain');
});

test('toutes les adresses rendues sont en https sur un hôte déclaré', async () => {
  const { provider } = make(server(() => fx.zelda));
  const hosts = manifest.permissions.hosts;
  const facts = await provider.scrape(ZELDA_ROM, null);
  const candidates = await provider.candidates({ item: ZELDA_ROM, query: 'zelda link to the past' });
  for (const url of [facts.image, facts.backdrop, ...candidates.map((c) => c.image)].filter(Boolean)) {
    const u = new URL(url);
    assert.equal(u.protocol, 'https:');
    assert.ok(hosts.includes(u.hostname), url);
  }
});

test('anglais : genres d’IGDB tels quels ; fond : capture d’écran à défaut d’illustration', async () => {
  const { provider } = make(server(() => fx.tetris), 'rom', { locale: 'en' });
  const facts = await provider.scrape({ name: 'Tetris (World).gb', system: 'Nintendo - Game Boy' }, null);
  assert.equal(facts.genre, 'Puzzle');
  assert.equal(facts.image, null);
  assert.equal(facts.backdrop, 'https://images.igdb.com/igdb/image/upload/t_1080p/sc9xyz.jpg');
  assert.equal(facts.year, '1989');
  const fr = make(server(() => fx.tetris));
  assert.equal((await fr.provider.scrape({ name: 'Tetris', system: 'Nintendo - Game Boy' }, null)).genre, 'Réflexion');
});

test('jeton gardé dans le stockage du plugin (jamais le secret), réutilisé, partagé entre demandes simultanées', async () => {
  const { provider, calls, storage } = make(server(() => fx.zelda));
  await Promise.all([provider.scrape(ZELDA_ROM, null), provider.scrape(ZELDA_ROM, null), provider.scrape(ZELDA_ROM, null)]);
  await provider.scrape(ZELDA_ROM, null);
  assert.equal(calls.filter((c) => c.url === TOKEN_URL).length, 1);
  assert.equal(gameCalls(calls).length, 4);
  const saved = storage.values.get('token');
  assert.equal(saved.token, 'jeton-d-essai-1');
  assert.equal(saved.clientId, CLIENT_ID);
  assert.ok(saved.expiresAt > Date.now());
  assert.ok(!JSON.stringify([...storage.values]).includes(CLIENT_SECRET));
  // Un autre démarrage (nouvelle fabrique, même stockage) reprend le jeton sans le redemander.
  const again = make(server(() => fx.zelda), 'rom', { storage });
  await again.provider.scrape(ZELDA_ROM, null);
  assert.equal(again.calls.filter((c) => c.url === TOKEN_URL).length, 0);
  assert.equal(gameCalls(again.calls)[0].headers.authorization, 'Bearer jeton-d-essai-1');
});

test('jeton expiré (ou proche de l’être) : un nouveau est demandé', async () => {
  let clock = 1_000_000;
  const env = fakeContext({ handler: server(() => fx.zelda, { tokens: [{ ...fx.token, expires_in: 3600 }, fx.tokenRenewed] }) });
  const provider = createProvider(env.ctx, 'rom', { now: () => clock, sleep: async () => {} });
  await provider.scrape(ZELDA_ROM, null);
  clock += 3600 * 1000 - 60 * 1000; // il reste une minute : trop peu
  await provider.scrape(ZELDA_ROM, null);
  assert.equal(env.calls.filter((c) => c.url === TOKEN_URL).length, 2);
  assert.equal(gameCalls(env.calls)[1].headers.authorization, 'Bearer jeton-d-essai-2');
});

test('IGDB refuse le jeton (401) : un nouveau jeton, un seul nouvel essai ; deux refus : identifiants refusés', async () => {
  let refused = 1;
  const retry = make(server(() => fx.zelda, { tokens: [fx.token, fx.tokenRenewed], onGames: (o) => (refused-- > 0 ? { status: 401, headers: {}, text: '{}' } : json(fx.zelda)) }));
  assert.equal((await retry.provider.scrape(ZELDA_ROM, null)).title, 'The Legend of Zelda: A Link to the Past');
  assert.deepEqual(
    gameCalls(retry.calls).map((c) => c.headers.authorization),
    ['Bearer jeton-d-essai-1', 'Bearer jeton-d-essai-2'],
  );
  const always = make(server(() => [], { tokens: [fx.token, fx.tokenRenewed], onGames: () => ({ status: 401, headers: {}, text: '{}' }) }));
  assert.deepEqual(await always.provider.scrape(ZELDA_ROM, null), { failure: 'Identifiant ou secret Twitch refusé. Vérifiez-les dans les réglages du plugin IGDB.' });
  assert.equal(gameCalls(always.calls).length, 2);
});

test('Twitch refuse l’identifiant ou le secret : message du plugin, sans rien du secret', async () => {
  for (const status of [400, 401, 403]) {
    const { provider, logs } = make(() => ({ status, headers: {}, text: JSON.stringify({ status, message: `invalid client secret ${CLIENT_SECRET}` }) }));
    const out = await provider.scrape(ZELDA_ROM, null);
    assert.deepEqual(out, { failure: 'Identifiant ou secret Twitch refusé. Vérifiez-les dans les réglages du plugin IGDB.' });
    assert.ok(!JSON.stringify([out, logs]).includes(CLIENT_SECRET));
  }
});

test('changer l’identifiant ou le secret oublie le jeton', async () => {
  const { provider, calls, storage, change } = make(server(() => fx.zelda));
  await provider.scrape(ZELDA_ROM, null);
  assert.ok(storage.values.has('token'));
  change('clientSecret', 'un-autre-secret-d-essai');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(storage.values.has('token'), false);
  await provider.scrape(ZELDA_ROM, null);
  assert.equal(calls.filter((c) => c.url === TOKEN_URL).length, 2);
  // Un réglage sans rapport ne touche à rien.
  change('autre', 'x');
  assert.ok(storage.values.has('token'));
});

test('services injoignables ou en erreur : texte du plugin, jamais celui du client HTTP', async () => {
  const down = make(() => {
    throw new Error(`id.twitch.tv could not be resolved (${CLIENT_SECRET})`);
  });
  assert.deepEqual(await down.provider.scrape(ZELDA_ROM, null), { failure: 'IGDB est injoignable. Vérifiez la connexion Internet.' });
  const broken = make(server(() => [], { onGames: () => ({ status: 500, headers: {}, text: 'oops' }) }));
  assert.deepEqual(await broken.provider.scrape(ZELDA_ROM, null), { failure: 'IGDB a répondu avec le code 500.' });
  const garbage = make(server(() => [], { onGames: () => ({ status: 200, headers: {}, text: '<html>' }) }));
  assert.deepEqual(await garbage.provider.scrape(ZELDA_ROM, null), { failure: 'IGDB est injoignable. Vérifiez la connexion Internet.' });
  const limited = make(server(() => [], { onGames: () => ({ status: 429, headers: {}, text: '' }) }));
  assert.deepEqual(await limited.provider.scrape(ZELDA_ROM, null), { failure: 'IGDB reçoit trop de demandes. Réessayez dans un moment.' });
  assert.equal(gameCalls(limited.calls).length, 2); // un seul nouvel essai
});

test('plateforme sans résultat : la recherche est refaite sans limite ; console inconnue : pas de limite', async () => {
  const bodies = [];
  const { provider } = make(server(null, { onGames: (o) => (bodies.push(o.body), json(bodies.length === 1 ? [] : fx.zelda)) }));
  assert.equal((await provider.scrape(ZELDA_ROM, null)).title, 'The Legend of Zelda: A Link to the Past');
  assert.equal(bodies.length, 2);
  assert.match(bodies[0], /where platforms = \(19\);/);
  assert.doesNotMatch(bodies[1], /where/);
  const other = [];
  const unknown = make(server(null, { onGames: (o) => (other.push(o.body), json(fx.tetris)) }));
  await unknown.provider.scrape({ name: 'Tetris', system: '' }, null);
  assert.equal(other.length, 1);
  assert.doesNotMatch(other[0], /where/);
});

test('jeu PC : recherche limitée à la plateforme PC', async () => {
  const bodies = [];
  const { provider } = make(server(null, { onGames: (o) => (bodies.push(o.body), json(fx.tetris)) }), 'pc');
  assert.equal((await provider.scrape({ name: 'Tetris', appid: '1' }, null)).title, 'Tetris');
  assert.match(bodies[0], /where platforms = \(6\);/);
});

test('résultat qui ne ressemble pas au jeu, ou fiche sans rien : « rien trouvé » (null)', async () => {
  assert.equal(await make(server(() => fx.autre)).provider.scrape(ZELDA_ROM, null), null);
  assert.equal(await make(server(() => [])).provider.scrape(ZELDA_ROM, null), null);
  assert.equal(await make(server(() => fx.sansImage)).provider.scrape({ name: 'Jeu vide', system: '' }, null), null);
  assert.equal(await make(server(() => fx.zelda)).provider.scrape({ name: '', system: '' }, null), null);
});

test('titre corrigé par l’utilisateur : c’est lui qui est cherché', async () => {
  const bodies = [];
  const { provider } = make(server(null, { onGames: (o) => (bodies.push(o.body), json(fx.tetris)) }));
  await provider.scrape({ name: 'tetris-v2-final.gb', system: 'Nintendo - Game Boy' }, { title: 'Tetris' });
  assert.match(bodies[0], /^search "Tetris";/);
});

test('fiche choisie (byId) : lue par son identifiant, marquée choisie ; identifiant invalide : rien d’enregistré', async () => {
  const bodies = [];
  const { provider } = make(server(null, { onGames: (o) => (bodies.push(o.body), json([fx.zelda[1]])) }));
  const facts = await provider.byId({ id: '2000', title: 'Zelda' }, ZELDA_ROM);
  assert.equal(facts.title, 'The Legend of Zelda: A Link to the Past & Four Swords');
  assert.equal(facts.picked, true);
  assert.match(bodies[0], /^fields .*; where id = 2000; limit 1;$/);
  assert.equal(await provider.byId({ id: '2000; delete' }, ZELDA_ROM), undefined);
  assert.equal(bodies.length, 1);
  assert.equal(await make(server(() => [])).provider.byId({ id: '5' }, ZELDA_ROM), undefined);
});

test('candidats : jeux proches classés, plateformes en sous-titre, jaquettes en https', async () => {
  const { provider } = make(server(() => fx.zelda));
  const list = await provider.candidates({ item: ZELDA_ROM, query: 'zelda link to the past' });
  assert.deepEqual(list[0], {
    id: '1025',
    title: 'The Legend of Zelda: A Link to the Past',
    year: '1991',
    sub: 'SNES, 3DS',
    image: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1nsb.jpg',
  });
  assert.equal(list.length, 2);
  assert.deepEqual(await make(server(() => fx.zelda)).provider.candidates({ query: '' }), []);
});

test('collecte (hôte qui demande au plugin) : un même jeu une fois ; clés distinctes par nature', () => {
  const { provider } = make(server(() => []));
  assert.equal(provider.collect({ roms: [{ name: 'A', system: 's' }, { name: 'a', system: 's' }, { name: 'B', system: 's' }] }).length, 2);
  assert.deepEqual(provider.collect({}), []);
  const pc = make(server(() => []), 'pc').provider;
  assert.equal(pc.collect({ pcGames: [{ name: 'A' }, { name: 'À' }] }).length, 1);
  assert.notEqual(provider.key({ name: 'A', system: '' }), pc.key({ name: 'A' }));
});
