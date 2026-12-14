// Récupération des fiches de RetroAchievements, avec des réponses enregistrées rejouées (jamais le vrai service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata, { bestGame, yearOf } from '../src/metadata.mjs';
import { API_KEY, USERNAME, fakeContext, json, loadFixture } from './helpers.mjs';

const fx = loadFixture('retroachievements');
const manifest = JSON.parse(readFileSync(new URL('../mire-plugin.json', import.meta.url), 'utf8'));
const ZELDA = { name: 'Legend of Zelda, The - A Link to the Past (USA)', system: 'Nintendo - Super Nintendo Entertainment System', emu: 'snes' };
const none = () => ({ status: 404, headers: {}, text: '' });

/** Serveur simulé : une réponse par route de l'API (`API_<nom>`). */
function server({ list = () => json(fx.gameList), progress = () => json(fx.zeldaProgress), extended = () => json(fx.zeldaExtended) } = {}) {
  return (url) => {
    const u = new URL(url);
    if (u.pathname === '/API/API_GetGameList.php') return list(u);
    if (u.pathname === '/API/API_GetGameInfoAndUserProgress.php') return progress(u);
    if (u.pathname === '/API/API_GetGameExtended.php') return extended(u);
    return none();
  };
}
const make = (handler, extra = {}) => {
  const env = fakeContext({ handler, ...extra });
  return { ...env, provider: createMetadata(env.ctx, { sleep: async () => {}, ...extra.options }) };
};
const on = (calls, route) => calls.filter((c) => c.parsed.pathname.endsWith(`/${route}.php`));

test('requires : sans nom d’utilisateur ou sans clé, Mire est prévenu et ne cherche rien', async () => {
  const expected = {
    skipped: 'jeux (compte RetroAchievements absent)',
    error: 'Ajoutez votre nom d’utilisateur et votre clé d’API web RetroAchievements dans les réglages du plugin RetroAchievements pour chercher les succès.',
  };
  for (const settings of [{}, { username: USERNAME }, { apiKey: API_KEY }, { username: '  ', apiKey: API_KEY }]) {
    const env = make(server(), { settings });
    assert.deepEqual(env.provider.requires(), expected);
    assert.deepEqual(await env.provider.scrape(ZELDA, null), { failure: expected.error });
    assert.equal(env.calls.length, 0);
  }
  assert.equal(make(server()).provider.requires(), null);
});

test('fiche : jeu reconnu par son titre dans la liste de sa console, succès et progression dans le résumé, images en https', async () => {
  const { provider, calls } = make(server());
  const facts = await provider.scrape(ZELDA, null);
  assert.deepEqual(facts, {
    title: 'Legend of Zelda, The: A Link to the Past',
    image: 'https://media.retroachievements.org/Images/000041.png',
    backdrop: 'https://media.retroachievements.org/Images/000031.png',
    genre: 'Action RPG',
    year: '1992',
    overview: [
      'Succès : 4 (50 points).',
      'Votre progression : 2 sur 4 (50 %), 15 points sur 50.',
      'Débloqués en mode hardcore : 1.',
      'À débloquer : Tower of Hera (15), Ganon (20).',
    ].join('\n'),
    source: 'RetroAchievements',
  });
  // Liste de la console 3 (SNES) limitée aux jeux qui ont des succès, puis la fiche du jeu avec le compte de l'utilisateur.
  const [list] = on(calls, 'API_GetGameList');
  assert.equal(list.parsed.searchParams.get('i'), '3');
  assert.equal(list.parsed.searchParams.get('f'), '1');
  const [detail] = on(calls, 'API_GetGameInfoAndUserProgress');
  assert.equal(detail.parsed.searchParams.get('g'), '228');
  assert.equal(detail.parsed.searchParams.get('u'), USERNAME);
  // Compte et clé partent dans les paramètres de l'API, vers un hôte déclaré, en GET.
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.parsed.protocol, 'https:');
    assert.equal(c.parsed.searchParams.get('z'), USERNAME);
    assert.equal(c.parsed.searchParams.get('y'), API_KEY);
    assert.ok(manifest.permissions.hosts.includes(c.parsed.hostname));
  }
  for (const url of [facts.image, facts.backdrop]) {
    assert.equal(new URL(url).protocol, 'https:');
    assert.ok(manifest.permissions.hosts.includes(new URL(url).hostname));
  }
});

test('anglais : résumé et textes dans la langue de l’interface', async () => {
  const facts = await make(server(), { locale: 'en' }).provider.scrape(ZELDA, null);
  assert.equal(
    facts.overview,
    ['Achievements: 4 (50 points).', 'Your progress: 2 of 4 (50%), 15 points out of 50.', 'Unlocked in hardcore mode: 1.', 'Still to unlock: Tower of Hera (15), Ganon (20).'].join('\n'),
  );
});

test('aucun succès débloqué, ou tous : résumé adapté', async () => {
  const empty = await make(server({ progress: () => json(fx.zeldaNoneEarned) })).provider.scrape(ZELDA, null);
  assert.equal(empty.year, '1992'); // « April 1992 »
  assert.equal(
    empty.overview,
    ['Succès : 2 (30 points).', 'Votre progression : 0 sur 2 (0 %), 0 points sur 30.', 'Aucun succès débloqué pour l’instant.', 'À débloquer : Master Sword (10), Ganon (20).'].join('\n'),
  );
  const done = await make(server({ progress: () => json(fx.zeldaComplete) })).provider.scrape(ZELDA, null);
  assert.equal(done.overview, ['Succès : 1 (10 points).', 'Votre progression : 1 sur 1 (100 %), 10 points sur 10.', 'Tous les succès sont débloqués. Bravo !'].join('\n'));
});

test('utilisateur inconnu de la fiche avec progression : la fiche du jeu est donnée sans progression', async () => {
  const { provider, calls } = make(server({ progress: none }));
  const facts = await provider.scrape(ZELDA, null);
  assert.equal(facts.overview, 'Succès : 2 (30 points).');
  assert.equal(facts.backdrop, 'https://media.retroachievements.org/Images/000031.png');
  assert.equal(on(calls, 'API_GetGameExtended').length, 1);
  // Les deux fiches absentes : rien d'enregistré.
  assert.equal(await make(server({ progress: none, extended: none })).provider.scrape(ZELDA, null), null);
});

test('liste des jeux : gardée 7 jours dans le stockage du plugin, redemandée ensuite ; une liste vide n’est pas gardée', async () => {
  let clock = 1_000_000;
  const env = make(server(), { options: { now: () => clock } });
  await env.provider.scrape(ZELDA, null);
  await env.provider.scrape(ZELDA, null);
  assert.equal(on(env.calls, 'API_GetGameList').length, 1);
  assert.equal(env.storage.values.get('games:3').at, clock);
  assert.equal(env.storage.values.get('games:3').games.length, 5);
  // Autre démarrage, même stockage : pas de nouvelle demande ; 8 jours plus tard : une nouvelle.
  const again = make(server(), { storage: env.storage, options: { now: () => clock } });
  await again.provider.scrape(ZELDA, null);
  assert.equal(on(again.calls, 'API_GetGameList').length, 0);
  clock += 8 * 24 * 3600 * 1000;
  const later = make(server(), { storage: env.storage, options: { now: () => clock } });
  await later.provider.scrape(ZELDA, null);
  assert.equal(on(later.calls, 'API_GetGameList').length, 1);
  // Liste vide : rien de gardé, nouvel essai à la demande suivante.
  const empty = make(server({ list: () => json(fx.empty) }));
  assert.equal(await empty.provider.scrape(ZELDA, null), null);
  assert.equal(empty.storage.values.size, 0);
  await empty.provider.scrape(ZELDA, null);
  assert.equal(on(empty.calls, 'API_GetGameList').length, 2);
});

test('titre : le même (article, région et extension ignorés), à défaut celui d’un sous-ensemble ; jamais un autre jeu de la série', () => {
  const games = fx.gameList.map((g) => ({ id: String(g.ID), title: g.Title }));
  assert.equal(bestGame(games, 'The Legend of Zelda A Link to the Past')?.id, '228'); // pas le sous-ensemble
  assert.equal(bestGame(games, 'Super Mario World')?.id, '300'); // pas « Super Mario World 2 »
  assert.equal(bestGame(games, 'Super Mario')?.id, undefined);
  assert.equal(bestGame(games, 'Super Mario World 3'), undefined);
  assert.equal(bestGame(games.slice(1, 2), 'The Legend of Zelda A Link to the Past')?.id, '229'); // à défaut, le sous-ensemble
  assert.equal(bestGame(games, ''), undefined);
  assert.equal(yearOf('1992-04-13'), '1992');
  assert.equal(yearOf('April 1992'), '1992');
  assert.equal(yearOf('bientôt'), '');
  assert.equal(yearOf(undefined), '');
});

test('jeu absent de la liste, console sans succès : « rien trouvé » (null), sans interroger le service pour la fiche', async () => {
  const env = make(server());
  assert.equal(await env.provider.scrape({ name: 'Jeu inconnu (Europe).sfc', system: ZELDA.system }, null), null);
  assert.equal(on(env.calls, 'API_GetGameInfoAndUserProgress').length, 0);
  const noConsole = make(server());
  assert.equal(await noConsole.provider.scrape({ name: 'Zelda', system: 'Nintendo - Nintendo 3DS' }, null), null);
  assert.equal(noConsole.calls.length, 0);
  assert.equal(await env.provider.scrape({ name: '', system: ZELDA.system }, null), null);
  assert.equal(await make(server({ list: none })).provider.scrape(ZELDA, null), null);
});

test('console non indiquée : message pour l’utilisateur', async () => {
  const env = make(server());
  assert.deepEqual(await env.provider.scrape({ name: 'Zelda', system: '' }, null), { failure: 'Système de la console inconnu : ajoutez « system » dans sa configuration.' });
  assert.deepEqual(await env.provider.candidates({ item: { name: 'Zelda' }, query: 'zelda' }), { failure: 'Système de la console inconnu : indiquez-le avec « Modifier la console ».' });
  assert.equal(env.calls.length, 0);
});

test('images d’un hôte non déclaré : écartées (la fiche garde son texte)', async () => {
  const facts = await make(server({ progress: () => json(fx.foreignHost) })).provider.scrape({ name: "Jeu d'ailleurs", system: ZELDA.system }, null);
  assert.equal(facts.image, null);
  assert.equal(facts.backdrop, null);
  assert.equal(facts.overview, ['Succès : 1 (5 points).', 'Votre progression : 0 sur 1 (0 %), 0 points sur 5.', 'Aucun succès débloqué pour l’instant.', 'À débloquer : Premier pas (5).'].join('\n'));
  // Ni image ni texte : « rien trouvé ».
  assert.equal(await make(server({ progress: () => json({ ID: 302, Title: "Jeu d'ailleurs", ImageBoxArt: 'https://exemple.org/a.png' }) })).provider.scrape({ name: "Jeu d'ailleurs", system: ZELDA.system }, null), null);
});

test('titre corrigé par l’utilisateur : c’est lui qui est cherché', async () => {
  const { provider, calls } = make(server({ progress: () => json(fx.zeldaProgress) }));
  await provider.scrape({ name: 'zelda-v2-final.sfc', system: ZELDA.system }, { title: 'Legend of Zelda, The: A Link to the Past' });
  assert.equal(on(calls, 'API_GetGameInfoAndUserProgress')[0].parsed.searchParams.get('g'), '228');
});

test('compte refusé, service en erreur ou injoignable : texte du plugin, sans rien de la clé', async () => {
  for (const status of [401, 403]) {
    const { provider, logs } = make(server({ list: () => ({ status, headers: {}, text: JSON.stringify({ message: `Invalid API key ${API_KEY}` }) }) }));
    const out = await provider.scrape(ZELDA, null);
    assert.deepEqual(out, { failure: 'Compte RetroAchievements refusé. Vérifiez le nom d’utilisateur et la clé d’API web dans les réglages du plugin RetroAchievements.' });
    assert.ok(!JSON.stringify([out, logs]).includes(API_KEY));
  }
  assert.deepEqual(await make(server({ list: () => ({ status: 500, headers: {}, text: 'oops' }) })).provider.scrape(ZELDA, null), { failure: 'RetroAchievements a répondu avec le code 500.' });
  const down = make(() => {
    throw new Error(`retroachievements.org could not be resolved (https://retroachievements.org/API/API_GetGameList.php?z=${USERNAME}&y=${API_KEY})`);
  });
  const out = await down.provider.scrape(ZELDA, null);
  assert.deepEqual(out, { failure: 'RetroAchievements est injoignable. Vérifiez la connexion Internet.' });
  assert.ok(!JSON.stringify(out).includes(API_KEY));
  assert.deepEqual(await make(server({ list: () => ({ status: 200, headers: {}, text: '<html>' }) })).provider.scrape(ZELDA, null), { failure: 'RetroAchievements est injoignable. Vérifiez la connexion Internet.' });
  const limited = make(server({ list: () => ({ status: 429, headers: {}, text: '' }) }));
  assert.deepEqual(await limited.provider.scrape(ZELDA, null), { failure: 'RetroAchievements reçoit trop de demandes. Réessayez dans un moment.' });
  assert.equal(on(limited.calls, 'API_GetGameList').length, 2); // un seul nouvel essai
});

test('fiche choisie (byId) : lue par son identifiant sans chercher dans la liste, marquée choisie ; identifiant invalide : rien d’enregistré', async () => {
  const ids = [];
  const { provider, calls } = make(server({ progress: (u) => (ids.push(u.searchParams.get('g')), json(fx.zeldaProgress)) }));
  const facts = await provider.byId({ id: '229', title: 'Zelda bonus' }, { name: 'Autre nom', system: '' });
  assert.equal(facts.title, 'Legend of Zelda, The: A Link to the Past');
  assert.equal(facts.picked, true);
  assert.deepEqual(ids, ['229']);
  assert.equal(on(calls, 'API_GetGameList').length, 0);
  assert.equal(await provider.byId({ id: '229&x=1' }, ZELDA), undefined);
  assert.equal(await provider.byId({ id: '' }, ZELDA), undefined);
  assert.deepEqual(ids, ['229']);
  assert.equal(await make(server({ progress: none, extended: none })).provider.byId({ id: '5' }, ZELDA), undefined);
});

test('candidats : jeux proches classés, console et nombre de succès en sous-titre, vignettes en https', async () => {
  const { provider } = make(server());
  const list = await provider.candidates({ item: ZELDA, query: 'zelda link to the past' });
  assert.deepEqual(list[0], {
    id: '228',
    title: 'Legend of Zelda, The: A Link to the Past',
    year: '',
    sub: 'Super Nintendo Entertainment System, 4 succès',
    image: 'https://media.retroachievements.org/Images/000011.png',
  });
  assert.equal(list[1].id, '229');
  assert.equal(list.length, 2);
  // Vignette d'un hôte non déclaré : aucune.
  assert.equal((await provider.candidates({ item: ZELDA, query: "Jeu d'ailleurs" }))[0].image, null);
  assert.deepEqual(await provider.candidates({ item: { name: '', system: ZELDA.system }, query: '' }), []);
  assert.deepEqual(await provider.candidates({ item: { name: 'x', system: 'Nintendo - Nintendo 3DS' }, query: 'zelda' }), []);
});

test('collecte (hôte qui demande au plugin) : un même jeu une fois', () => {
  const { provider } = make(server());
  assert.equal(provider.collect({ roms: [{ name: 'A', system: 's' }, { name: 'a', system: 's' }, { name: 'B', system: 's' }] }).length, 2);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.key({ name: 'À', system: 's' }), provider.key({ name: 'a', system: 's' }));
});
