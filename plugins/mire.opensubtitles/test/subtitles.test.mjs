// Recherche de sous-titres, avec des réponses enregistrées, sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createSubtitles, { candidates, pick, searchParams, wantedCount, wantedLanguages } from '../src/subtitles.mjs';
import { fakeContext, KEY, loadRoutes, PASSWORD, USER } from './helpers.mjs';

const BASE = 'https://api.opensubtitles.com/api/v1';
const MOVIE = '/films/Amelie.2001.1080p.BluRay.x264.mkv';
const EPISODE = '/series/La.Serie.S02E05.720p.mkv';

function setup(options = {}) {
  const env = fakeContext({ ...options, routes: { ...loadRoutes('opensubtitles'), ...(options.routes ?? {}) } });
  return { ...env, provider: createSubtitles(env.ctx) };
}

const requests = (calls) => calls.map((c) => `${c.method} ${c.url.replace(BASE, '')}`);

test('film : connexion, recherche, un téléchargement par sous-titre gardé, les meilleurs d’abord', async () => {
  const { provider, calls } = setup();
  const found = await provider.find(MOVIE);
  assert.deepEqual(found, [
    { url: 'https://www.opensubtitles.com/download/BBB112/subfile/Amelie.2001.DVDRip.srt', lang: 'fr', label: 'OpenSubtitles · Amelie 2001 DVDRip' },
    { url: 'https://www.opensubtitles.com/download/AAA111/subfile/Amelie.2001.1080p.BluRay.x264.srt', lang: 'fr', label: 'OpenSubtitles · Amelie.2001.1080p.BluRay.x264' },
    { url: 'https://www.opensubtitles.com/download/DDD114/subfile/Amelie.2001.720p.WEB.srt', lang: 'fr', label: 'OpenSubtitles · Amelie.2001.720p.WEB · SDH' },
  ]);
  // Le sous-titre en deux fichiers (113) et celui en anglais (115) ne sont pas demandés.
  assert.deepEqual(requests(calls).slice(0, 2), [
    'POST /login',
    'GET /subtitles?ai_translated=exclude&foreign_parts_only=exclude&languages=fr&machine_translated=exclude&query=amelie&type=movie&year=2001',
  ]);
  assert.deepEqual(
    calls.filter((c) => c.url.endsWith('/download')).map((c) => c.body).sort((a, b) => a.file_id - b.file_id),
    [111, 112, 114].map((file_id) => ({ file_id, sub_format: 'srt' })),
  );
});

test('requêtes : la clé dans l’en-tête, le jeton seulement après la connexion, jamais d’identité ni de donnée personnelle', async () => {
  const { provider, calls } = setup();
  await provider.find(MOVIE);
  const [login, ...others] = calls;
  assert.deepEqual(login.body, { username: USER, password: PASSWORD });
  assert.equal(login.headers['api-key'], KEY);
  assert.equal(login.headers.authorization, undefined);
  for (const c of others) {
    assert.equal(c.headers['api-key'], KEY);
    assert.equal(c.headers.authorization, 'Bearer jeton-fictif-aaaaaaaaaaaaaaaaaaaaaaaa');
  }
  // L’identité (`User-Agent`) est imposée par Mire (« Mire/1.0 »), le plugin n’en envoie pas.
  for (const c of calls) {
    assert.equal(Object.keys(c.headers).some((h) => h.toLowerCase() === 'user-agent'), false);
    assert.ok(c.timeout >= 1000 && c.timeout <= 6000);
    assert.doesNotMatch(c.url, new RegExp(`${KEY}|${USER}|${PASSWORD}`));
  }
  // Seuls les hôtes déclarés.
  for (const c of calls) assert.ok(['api.opensubtitles.com', 'vip-api.opensubtitles.com'].includes(new URL(c.url).hostname));
});

test('série : saison et épisode, langues dans l’ordre demandé, une de chaque avant la deuxième d’une langue', async () => {
  const { provider, calls } = setup({ settings: { languages: 'fr, en', count: '2' } });
  const found = await provider.find(EPISODE);
  assert.deepEqual(found.map((f) => [f.lang, f.url.split('/').pop()]), [
    ['fr', 's02e05.fr.srt'],
    ['en', 's02e05.en.srt'],
  ]);
  assert.equal(calls.filter((c) => c.url.endsWith('/download')).length, 2);
});

test('langue : « auto » suit la langue de Mire', async () => {
  const { provider, calls } = setup({ locale: 'en-GB', routes: { [`GET ${BASE}/subtitles?ai_translated=exclude&foreign_parts_only=exclude&languages=en&machine_translated=exclude&query=amelie&type=movie&year=2001`]: { json: { data: [] } } } });
  assert.deepEqual(await provider.find(MOVIE), []);
  assert.match(calls[1].url, /languages=en&/);
});

test('jeton gardé : pas de nouvelle connexion pour une autre vidéo ; un autre compte ou un jeton trop vieux, si', async () => {
  const env = setup();
  await env.provider.find(MOVIE);
  assert.equal(requests(env.calls).filter((r) => r === 'POST /login').length, 1);
  env.calls.length = 0;
  await env.provider.find(EPISODE);
  assert.deepEqual(requests(env.calls).filter((r) => r.endsWith('/login')), []);

  env.set('username', 'autre');
  env.calls.length = 0;
  await env.provider.find('/films/Autre.Film.1999.mkv');
  assert.equal(requests(env.calls)[0], 'POST /login');

  let t = 0;
  const old = fakeContext({ routes: loadRoutes('opensubtitles') });
  const provider = createSubtitles(old.ctx, { now: () => t });
  await provider.find(MOVIE);
  t += 13 * 3600 * 1000;
  old.calls.length = 0;
  await provider.find(EPISODE);
  assert.equal(requests(old.calls)[0], 'POST /login');
});

test('résultat gardé une demi-heure : la même vidéo ne recompte pas de téléchargement', async () => {
  let t = 1000;
  const env = fakeContext({ routes: loadRoutes('opensubtitles') });
  const provider = createSubtitles(env.ctx, { now: () => t });
  const first = await provider.find(MOVIE);
  const n = env.calls.length;
  t += 10 * 60 * 1000;
  assert.deepEqual(await provider.find(MOVIE), first);
  assert.equal(env.calls.length, n);
  t += 21 * 60 * 1000;
  assert.deepEqual(await provider.find(MOVIE), first);
  assert.ok(env.calls.length > n);
});

test('jeton gardé refusé (expiré) : une seule nouvelle connexion, puis la recherche reprend', async () => {
  let refused = true;
  const { provider, calls } = setup({
    stored: { session: { user: USER, token: 'vieux-jeton', base: 'api.opensubtitles.com', at: 0 } },
    routes: {
      [`GET ${BASE}/subtitles?ai_translated=exclude&foreign_parts_only=exclude&languages=fr&machine_translated=exclude&query=amelie&type=movie&year=2001`]: (call) =>
        call.headers.authorization === 'Bearer vieux-jeton' && refused ? { status: 401, json: { message: 'Invalid token' } } : loadRoutes('opensubtitles')[`GET ${BASE}/subtitles?ai_translated=exclude&foreign_parts_only=exclude&languages=fr&machine_translated=exclude&query=amelie&type=movie&year=2001`],
    },
  });
  const found = await provider.find(MOVIE);
  assert.equal(found.length, 3);
  assert.deepEqual(requests(calls).filter((r) => r.endsWith('/login')), ['POST /login']);
  // Un jeton tout juste obtenu et refusé n’est pas renouvelé en boucle.
  refused = false;
});

test('compte VIP : l’hôte de la réponse de connexion est utilisé, un hôte inconnu est ignoré', async () => {
  const vip = setup({ routes: { [`POST ${BASE}/login`]: { json: { token: 't', base_url: 'vip-api.opensubtitles.com' } } } });
  await vip.provider.find(MOVIE);
  assert.equal(new URL(vip.calls[1].url).hostname, 'vip-api.opensubtitles.com');

  const evil = setup({ routes: { [`POST ${BASE}/login`]: { json: { token: 't', base_url: 'api.exemple.test' } } } });
  await evil.provider.find(MOVIE);
  assert.equal(new URL(evil.calls[1].url).hostname, 'api.opensubtitles.com');
});

test('adresse de fichier : https et hôte déclaré seulement', async () => {
  const bad = (link) => ({ json: { link } });
  const { provider } = setup({
    routes: {
      [`POST ${BASE}/download#111`]: bad('https://exemple.test/a.srt'),
      [`POST ${BASE}/download#112`]: bad('http://www.opensubtitles.com/a.srt'),
      [`POST ${BASE}/download#114`]: bad('https://u:p@www.opensubtitles.com/a.srt'),
    },
  });
  assert.deepEqual(await provider.find(MOVIE), []);
});

test('un téléchargement refusé n’empêche pas les autres', async () => {
  const { provider, logs } = setup({ routes: { [`POST ${BASE}/download#112`]: { status: 406, json: { message: 'quota' } } } });
  const found = await provider.find(MOVIE);
  assert.deepEqual(found.map((f) => f.url.split('/').pop()), ['Amelie.2001.1080p.BluRay.x264.srt', 'Amelie.2001.720p.WEB.srt']);
  assert.ok(logs.some((l) => String(l[0]).includes('quota')));
});

test('pannes : rien levé, [] rendu, et ni clé, ni mot de passe, ni jeton, ni adresse au journal', async () => {
  const cases = {
    'pas de clé': { settings: { apiKey: '' }, calls: 0 },
    'pas de compte': { settings: { username: '' }, calls: 0 },
    'pas de mot de passe': { settings: { password: '' }, calls: 0 },
    'compte refusé': { routes: { [`POST ${BASE}/login`]: { status: 401, json: { message: 'bad credentials' } } } },
    'clé refusée': { routes: { [`POST ${BASE}/login`]: { status: 403, json: { message: 'bad key' } } } },
    'limite de débit': { routes: { [`GET ${BASE}/subtitles?ai_translated=exclude&foreign_parts_only=exclude&languages=fr&machine_translated=exclude&query=amelie&type=movie&year=2001`]: { status: 429, json: {} } } },
    'service en panne': { routes: { [`POST ${BASE}/login`]: { status: 500, text: 'oups' } } },
    injoignable: { routes: { [`POST ${BASE}/login`]: { unreachable: true } } },
    'réponse illisible': { routes: { [`POST ${BASE}/login`]: { text: '<html>' } } },
    'jeton absent': { routes: { [`POST ${BASE}/login`]: { json: {} } } },
  };
  for (const [name, c] of Object.entries(cases)) {
    const { provider, calls, logs } = setup(c);
    assert.deepEqual(await provider.find(MOVIE), [], name);
    if (c.calls !== undefined) assert.equal(calls.length, c.calls, name);
    const journal = JSON.stringify(logs);
    for (const secret of [KEY, PASSWORD, 'jeton-fictif', 'opensubtitles.com', 'could not be resolved']) assert.equal(journal.includes(secret), false, `${name} : ${secret}`);
  }
});

test('entrées inutilisables : [] sans requête', async () => {
  const { provider, calls } = setup();
  for (const v of [undefined, null, '', 42, '/v/1080p.mkv']) assert.deepEqual(await provider.find(v), []);
  assert.equal(calls.length, 0);
});

test('stockage en panne : la recherche aboutit quand même', async () => {
  const env = setup();
  env.ctx.storage.get = async () => {
    throw new Error('disque');
  };
  env.ctx.storage.set = async () => {
    throw new Error('disque');
  };
  assert.equal((await env.provider.find(MOVIE)).length, 3);
});

test('wantedLanguages : réglage, auto, valeurs invalides', () => {
  assert.deepEqual(wantedLanguages('auto', 'fr'), ['fr']);
  assert.deepEqual(wantedLanguages('', 'pt-BR'), ['pt']);
  assert.deepEqual(wantedLanguages('FR; en,pt-br , fr', 'de'), ['fr', 'en', 'pt-br']);
  assert.deepEqual(wantedLanguages('x, 123, ../../', 'de'), ['en']);
  assert.deepEqual(wantedLanguages('a1,b2,c3,d4,e5,f6,fr,en,de,es,it,nl', 'fr'), ['fr', 'en', 'de', 'es', 'it']);
  assert.deepEqual(wantedLanguages(undefined, undefined), ['en']);
});

test('wantedCount : 1, 2, 3 ou 5 ; 3 sinon', () => {
  assert.deepEqual(['1', '2', '3', '5', '4', '', undefined, 'x', 9].map(wantedCount), [1, 2, 3, 5, 3, 3, 3, 3, 3]);
});

test('searchParams : épisode, film avec année, titre seul', () => {
  assert.deepEqual(searchParams({ title: 'La Serie', season: 2, episode: 5 }, ['fr']), {
    ai_translated: 'exclude', episode_number: 5, foreign_parts_only: 'exclude', languages: 'fr', machine_translated: 'exclude', query: 'la serie', season_number: 2, type: 'episode', year: '',
  });
  assert.equal(searchParams({ title: 'Amelie', year: 2001 }, ['fr', 'en']).type, 'movie');
  assert.equal(searchParams({ title: 'Amelie', year: 2001 }, ['fr', 'en']).languages, 'fr,en');
  assert.equal(searchParams({ title: 'Amelie' }, ['fr']).type, '');
});

test('candidates et pick : ordre, filtres, répartition par langue', () => {
  const item = (id, language, extra = {}, files = [{ file_id: id }]) => ({ attributes: { language, files, ...extra } });
  const list = candidates(
    [item(1, 'fr', { download_count: 5 }), item(2, 'EN', { download_count: 50 }), item(3, 'fr', { from_trusted: true }), item(4, 'de'), item(5, 'pt-BR', { download_count: 9 }), item(6, 'fr', {}, []), item(7, 'fr', {}, [{ file_id: 1 }, { file_id: 2 }]), null, { attributes: null }, item(0, 'fr')],
    ['fr', 'en', 'pt'],
  );
  // Dignes de confiance d'abord, puis les plus téléchargés.
  assert.deepEqual(list.map((c) => c.fileId), [3, 2, 5, 1]);
  assert.deepEqual(pick(list, ['fr', 'en', 'pt'], 4).map((c) => c.fileId), [3, 2, 5, 1]);
  assert.deepEqual(pick(list, ['fr', 'en', 'pt'], 2).map((c) => c.fileId), [3, 2]);
  assert.deepEqual(pick([], ['fr'], 3), []);
});
