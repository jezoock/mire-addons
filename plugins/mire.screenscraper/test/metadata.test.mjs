// Récupération des fiches de ScreenScraper, avec des réponses enregistrées rejouées (jamais le vrai service).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProvider } from '../src/provider.mjs';
import { DEV_ID, DEV_PASSWORD, LOGIN, PASSWORD, SECRETS, fakeContext, json, loadFixture } from './helpers.mjs';

const fx = loadFixture('screenscraper');
const manifest = JSON.parse(readFileSync(new URL('../mire-plugin.json', import.meta.url), 'utf8'));
const ZELDA = { name: 'Legend of Zelda, The - A Link to the Past (USA)', system: 'Nintendo - Super Nintendo Entertainment System', emu: 'snes' };
const none = { status: 404, headers: {}, text: 'Erreur : Jeu non trouvé !' };

/** Serveur simulé : `search(parsed)` répond aux recherches, `infos(parsed)` aux fiches. */
function server({ search = () => json(fx.zeldaSearch), infos = () => json(fx.zeldaInfos) } = {}) {
  return (url) => {
    const u = new URL(url);
    if (u.pathname === '/api2/jeuRecherche.php') return search(u);
    if (u.pathname === '/api2/jeuInfos.php') return infos(u);
    return none;
  };
}
const make = (handler, extra = {}) => {
  const env = fakeContext({ handler, ...extra });
  return { ...env, provider: createProvider(env.ctx, { sleep: async () => {} }) };
};
const route = (calls, name) => calls.filter((c) => c.parsed.pathname.endsWith(name));
const ZELDA_FACTS_FR = {
  title: 'The Legend of Zelda : A Link to the Past (FR)',
  image: `https://api.screenscraper.fr/api2/mediaJeu.php?crc=&md5=&sha1=&systemeid=4&jeuid=1001&media=box-2D%28eu%29&devid=${DEV_ID}&devpassword=${DEV_PASSWORD}&softname=Mire`,
  backdrop: `https://api.screenscraper.fr/api2/mediaJeu.php?crc=&md5=&sha1=&systemeid=4&jeuid=1001&media=fanart&devid=${DEV_ID}&devpassword=${DEV_PASSWORD}&softname=Mire`,
  genre: 'Aventure, Action',
  year: '1992',
  overview: 'Link doit sauver la princesse et Hyrule.',
  source: 'ScreenScraper',
};

test('requires : sans identifiants développeur, Mire est prévenu et ne cherche rien ; le compte est facultatif', async () => {
  const empty = make(server(), { settings: { login: LOGIN, password: PASSWORD } });
  assert.deepEqual(empty.provider.requires(), {
    skipped: 'jeux (identifiants développeur ScreenScraper absents)',
    error: 'Ajoutez les identifiants développeur ScreenScraper dans les réglages du plugin ScreenScraper pour chercher les jeux.',
  });
  assert.deepEqual(await empty.provider.scrape(ZELDA, null), { failure: empty.provider.requires().error });
  assert.deepEqual(await empty.provider.candidates({ query: 'zelda' }), { failure: empty.provider.requires().error });
  assert.equal(empty.calls.length, 0);
  assert.equal(make(server()).provider.requires(), null);
  assert.equal(make(server(), { settings: { devId: DEV_ID, devPassword: DEV_PASSWORD } }).provider.requires(), null);
  assert.notEqual(make(server(), { settings: { devId: DEV_ID } }).provider.requires(), null);
});

test('fiche d’un jeu de console : recherche limitée au système, puis fiche complète ; régions, langue et genres du service', async () => {
  const { provider, calls } = make(server());
  const facts = await provider.scrape(ZELDA, null);
  assert.deepEqual(facts, ZELDA_FACTS_FR);
  const [search] = route(calls, 'jeuRecherche.php');
  assert.equal(search.parsed.searchParams.get('recherche'), 'The Legend of Zelda A Link to the Past');
  assert.equal(search.parsed.searchParams.get('systemeid'), '4');
  const [infos] = route(calls, 'jeuInfos.php');
  assert.equal(infos.parsed.searchParams.get('gameid'), '1001'); // le meilleur titre, pas le premier résultat
  assert.equal(calls.length, 2);
  // Identifiants dans l'adresse, vers un hôte déclaré, en GET ; compte de l'utilisateur à l'API seulement.
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.parsed.searchParams.get('devid'), DEV_ID);
    assert.equal(c.parsed.searchParams.get('devpassword'), DEV_PASSWORD);
    assert.equal(c.parsed.searchParams.get('ssid'), LOGIN);
    assert.equal(c.parsed.searchParams.get('sspassword'), PASSWORD);
    assert.equal(c.parsed.searchParams.get('softname'), 'Mire');
    assert.equal(c.parsed.searchParams.get('output'), 'json');
    assert.ok(manifest.permissions.hosts.includes(c.parsed.hostname));
  }
});

test('adresses d’images : https, hôtes déclarés, jamais le compte de l’utilisateur ni les valeurs que le service y avait mises', async () => {
  const { provider } = make(server());
  const facts = await provider.scrape(ZELDA, null);
  for (const url of [facts.image, facts.backdrop]) {
    const u = new URL(url);
    assert.equal(u.protocol, 'https:');
    assert.ok(manifest.permissions.hosts.includes(u.hostname));
    assert.equal(u.searchParams.get('devid'), DEV_ID);
    assert.equal(u.searchParams.has('ssid'), false);
    assert.equal(u.searchParams.has('sspassword'), false);
    for (const leak of ['compte-fuite', 'mdp-fuite', 'xxx', 'yyy', LOGIN, PASSWORD]) assert.ok(!url.includes(leak), leak);
  }
});

test('anglais : titre, résumé, date et genres dans la langue de l’interface (région américaine d’abord)', async () => {
  const { provider } = make(server(), { locale: 'en' });
  const facts = await provider.scrape(ZELDA, null);
  assert.equal(facts.title, 'The Legend of Zelda: A Link to the Past');
  assert.equal(facts.overview, 'Link must rescue the princess and save Hyrule.');
  assert.equal(facts.genre, 'Adventure, Action');
  assert.equal(new URL(facts.image).searchParams.get('media'), 'box-2D(us)');
});

test('résumé dans une autre langue : anglais, sinon le premier ; genre sans noms traduits : nom anglais ; capture d’écran si pas d’illustration', async () => {
  const { provider } = make(server({ search: () => json(fx.tetrisSearch), infos: () => none }), { locale: 'fr' });
  const facts = await provider.scrape({ name: 'Tetris (World).gb', system: 'Nintendo - Game Boy' }, null);
  assert.equal(facts.title, 'Tetris');
  assert.equal(facts.overview, 'A block game.');
  assert.equal(facts.genre, 'Puzzle');
  assert.equal(facts.year, '1989');
  assert.equal(facts.image, null); // la seule jaquette est d'un hôte non déclaré
  assert.equal(new URL(facts.backdrop).searchParams.get('media'), 'ss(wor)');
  // La fiche complète est en panne (404) : l'entrée de la recherche suffit.
});

test('images d’un hôte non déclaré ou d’un autre protocole : écartées ; adresse directe : identifiants retirés, https', async () => {
  const foreign = make(server({ search: () => json(fx.foreignSearch), infos: () => none }));
  assert.equal(await foreign.provider.scrape({ name: "Jeu d'ailleurs", system: '' }, null), null); // ni image, ni texte
  const direct = make(server({ search: () => json(fx.directSearch), infos: () => none }));
  const facts = await direct.provider.scrape({ name: 'Image directe', system: '' }, null);
  assert.equal(facts.image, 'https://www.screenscraper.fr/image.php?gameid=4001&media=box-2D&hd=0&region=wor');
});

test('système inconnu : pas de limite ; système sans résultat : la recherche est refaite sans limite', async () => {
  const unknown = make(server());
  await unknown.provider.scrape({ name: 'Legend of Zelda, The - A Link to the Past', system: '' }, null);
  assert.equal(route(unknown.calls, 'jeuRecherche.php')[0].parsed.searchParams.has('systemeid'), false);
  const seen = [];
  const retried = make(server({ search: (u) => (seen.push(u.searchParams.get('systemeid')), json(seen.length === 1 ? fx.empty : fx.zeldaSearch)) }));
  assert.equal((await retried.provider.scrape(ZELDA, null)).title, ZELDA_FACTS_FR.title);
  assert.deepEqual(seen, ['4', null]);
});

test('résultat qui ne ressemble pas au jeu, fiche sans rien, rien trouvé, nom vide : « rien trouvé » (null)', async () => {
  assert.equal(await make(server({ search: () => json(fx.autreSearch) })).provider.scrape(ZELDA, null), null);
  assert.equal(await make(server({ search: () => json(fx.empty) })).provider.scrape(ZELDA, null), null);
  assert.equal(await make(server({ search: () => json(fx.videSearch), infos: () => none })).provider.scrape({ name: 'Jeu vide', system: '' }, null), null);
  assert.equal(await make(server({ search: () => none })).provider.scrape(ZELDA, null), null);
  const blank = make(server());
  assert.equal(await blank.provider.scrape({ name: '' }, null), null);
  assert.equal(blank.calls.length, 0);
});

test('titre corrigé par l’utilisateur : c’est lui qui est cherché', async () => {
  const { provider, calls } = make(server({ search: () => json(fx.tetrisSearch), infos: () => none }));
  await provider.scrape({ name: 'tetris-v2-final.gb', system: 'Nintendo - Game Boy' }, { title: 'Tetris' });
  assert.equal(route(calls, 'jeuRecherche.php')[0].parsed.searchParams.get('recherche'), 'Tetris');
});

test('identifiants refusés, limite du jour, service fermé ou en erreur, injoignable : texte du plugin, sans rien des identifiants', async () => {
  const refused = 'ScreenScraper a refusé les identifiants. Vérifiez-les dans les réglages du plugin ScreenScraper.';
  for (const status of [401, 403]) {
    const { provider, logs } = make(server({ search: () => ({ status, headers: {}, text: `Erreur de login : ${DEV_ID} ${PASSWORD}` }) }));
    const out = await provider.scrape(ZELDA, null);
    assert.deepEqual(out, { failure: refused });
    assert.ok(!JSON.stringify([out, logs]).includes(PASSWORD));
  }
  const fail = async (status) => make(server({ search: () => ({ status, headers: {}, text: 'x' }) })).provider.scrape(ZELDA, null);
  assert.deepEqual(await fail(430), { failure: 'ScreenScraper : limite de requêtes du jour atteinte. Réessayez demain.' });
  assert.deepEqual(await fail(431), { failure: 'ScreenScraper : limite de requêtes du jour atteinte. Réessayez demain.' });
  assert.deepEqual(await fail(423), { failure: 'Le service ScreenScraper est fermé pour le moment. Réessayez plus tard.' });
  assert.deepEqual(await fail(500), { failure: 'ScreenScraper a répondu avec le code 500.' });
  const down = make(() => {
    throw new Error(`api.screenscraper.fr could not be resolved (https://api.screenscraper.fr/api2/jeuRecherche.php?devpassword=${DEV_PASSWORD}&sspassword=${PASSWORD})`);
  });
  const out = await down.provider.scrape(ZELDA, null);
  assert.deepEqual(out, { failure: 'ScreenScraper est injoignable. Vérifiez la connexion Internet.' });
  for (const secret of SECRETS) assert.ok(!JSON.stringify([out, down.logs]).includes(secret));
  assert.deepEqual(await make(server({ search: () => ({ status: 200, headers: {}, text: 'Erreur : <html>' }) })).provider.scrape(ZELDA, null), {
    failure: 'ScreenScraper est injoignable. Vérifiez la connexion Internet.',
  });
  const busy = make(server({ search: () => ({ status: 429, headers: {}, text: '' }) }));
  assert.deepEqual(await busy.provider.scrape(ZELDA, null), { failure: 'ScreenScraper reçoit trop de demandes. Réessayez dans un moment.' });
  assert.equal(route(busy.calls, 'jeuRecherche.php').length, 2); // un seul nouvel essai
  let first = true;
  const recovers = make(server({ search: () => (first ? ((first = false), { status: 429, headers: {}, text: '' }) : json(fx.zeldaSearch)) }));
  assert.equal((await recovers.provider.scrape(ZELDA, null)).title, ZELDA_FACTS_FR.title);
});

test('fiche choisie (byId) : lue par son identifiant, marquée choisie ; identifiant invalide : rien d’enregistré', async () => {
  const ids = [];
  const { provider, calls } = make(server({ infos: (u) => (ids.push(u.searchParams.get('gameid')), json(fx.fourInfos)) }));
  const facts = await provider.byId({ id: '1002', title: 'Zelda' }, ZELDA);
  assert.equal(facts.title, 'The Legend of Zelda: A Link to the Past & Four Swords');
  assert.equal(new URL(facts.image).searchParams.get('jeuid'), '1002');
  assert.equal(facts.year, '2002');
  assert.equal(facts.picked, true);
  assert.deepEqual(ids, ['1002']);
  assert.equal(route(calls, 'jeuRecherche.php').length, 0);
  assert.equal(await provider.byId({ id: '1002&x=1' }, ZELDA), undefined);
  assert.deepEqual(ids, ['1002']);
  assert.equal(await make(server({ infos: () => none })).provider.byId({ id: '5' }, ZELDA), undefined);
});

test('candidats : jeux proches classés, système en sous-titre ; vignettes sans aucun identifiant (l’interface les montre telles quelles)', async () => {
  const { provider } = make(server());
  const list = await provider.candidates({ item: ZELDA, query: 'The Legend of Zelda: A Link to the Past' });
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { id: '1001', title: 'The Legend of Zelda : A Link to the Past (FR)', year: '1992', sub: 'Super Nintendo', image: null });
  assert.equal(list[1].sub, 'Game Boy Advance');
  assert.ok(!JSON.stringify(list).includes(DEV_ID));
  assert.deepEqual(await make(server()).provider.candidates({ query: '' }), []);
  // Une vignette qui ne demande aucun identifiant est gardée.
  const direct = await make(server({ search: () => json(fx.directSearch) })).provider.candidates({ query: 'Image directe' });
  assert.equal(direct[0].image, 'https://www.screenscraper.fr/image.php?gameid=4001&media=box-2D&hd=0&region=wor');
});

test('collecte (hôte qui demande au plugin) : un même jeu une fois ; un seul fil de requêtes', () => {
  const { provider } = make(server());
  assert.equal(provider.collect({ roms: [{ name: 'A', system: 's' }, { name: 'a', system: 's' }, { name: 'B', system: 's' }] }).length, 2);
  assert.deepEqual(provider.collect({}), []);
  assert.equal(provider.concurrency, 1);
});
