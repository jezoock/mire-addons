// Compte Trakt (code d'appareil, jetons, désactivation) avec des réponses enregistrées, sans réseau ni attente réelle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { ACCESS, CLIENT_ID, CLIENT_SECRET, fakeClock, fakeContext, loadRoutes, REFRESH, settle } from './helpers.mjs';

const fr = TEXT_CATALOGS.fr;
const TOKEN_URL = 'POST https://api.trakt.tv/oauth/device/token';
const tokenReply = { access_token: ACCESS, refresh_token: REFRESH, token_type: 'bearer', expires_in: 7889238, created_at: 1700000000, scope: 'public' };
const pending = { status: 400, json: {} };

function setup({ extra = {}, settings = {}, stored = {} } = {}) {
  const clock = fakeClock();
  const waits = [];
  const env = fakeContext({ routes: { ...loadRoutes('trakt'), ...extra }, settings, stored });
  const sleep = async (ms) => {
    waits.push(ms);
    await clock.sleep(ms);
  };
  const provider = createMetadata(env.ctx, { sleep, now: clock.now });
  return { ...env, provider, clock, waits };
}
const posts = (calls, suffix) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(suffix));

test('activation : code demandé sans le secret, affiché dans les réglages, jetons rangés dans le stockage', async () => {
  const { change, calls, values, data, waits } = setup({ extra: { [TOKEN_URL]: [pending, pending, { json: tokenReply }] } });
  await settle();
  assert.deepEqual(calls, [], 'rien avant l’activation');
  change('sync', true);
  await settle();
  const [code] = posts(calls, '/oauth/device/code');
  assert.deepEqual(code.body, { client_id: CLIENT_ID });
  assert.equal(code.headers.authorization, undefined);
  const polls = posts(calls, '/oauth/device/token');
  assert.equal(polls.length, 3);
  assert.deepEqual(polls[0].body, { code: 'code-appareil-factice', client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
  assert.deepEqual(waits, [5000, 5000, 5000]);
  assert.deepEqual(data.get('tokens'), { access: ACCESS, refresh: REFRESH, expires: (1700000000 + 7889238) * 1000 });
  assert.equal(values.connection, fr.connected);
  assert.ok(!JSON.stringify(values).includes(ACCESS) && !JSON.stringify(values).includes(REFRESH));
});

test('code jamais saisi : l’attente finit à l’expiration du code, avec un message simple', async () => {
  const { change, values, waits } = setup({ extra: { [TOKEN_URL]: pending } });
  change('sync', true);
  await settle();
  assert.equal(values.connection, fr.codeExpired);
  assert.ok(waits.length > 100 && waits.every((w) => w === 5000));
});

test('code affiché : texte avec adresse et code', async () => {
  let shown = '';
  const env = setup({ extra: { [TOKEN_URL]: { json: tokenReply } } });
  const set = env.ctx.settings.set;
  env.ctx.settings.set = async (k, v) => {
    if (k === 'connection' && v.includes('ABCD1234')) shown = v;
    return set(k, v);
  };
  env.change('sync', true);
  await settle();
  assert.equal(shown, 'Ouvrez https://trakt.tv/activate et saisissez le code ABCD1234 pour relier votre compte Trakt.');
});

test('adresse d’activation étrangère à trakt.tv : remplacée par celle de Trakt', async () => {
  const hostile = { json: { device_code: 'x', user_code: 'ZZZZ', verification_url: 'https://exemple.org/hameconnage', expires_in: 600, interval: 5 } };
  const env = setup({ extra: { 'POST https://api.trakt.tv/oauth/device/code': hostile, [TOKEN_URL]: pending } });
  let shown = '';
  const set = env.ctx.settings.set;
  env.ctx.settings.set = async (k, v) => {
    if (v.includes('ZZZZ')) shown = v;
    return set(k, v);
  };
  env.change('sync', true);
  await settle();
  assert.match(shown, /https:\/\/trakt\.tv\/activate/);
  assert.doesNotMatch(shown, /exemple\.org/);
});

test('autorisation refusée sur Trakt, code introuvable : messages simples, rien n’est gardé', async () => {
  for (const [status, text] of [[418, fr.codeDenied], [410, fr.codeExpired], [404, fr.codeExpired], [409, fr.codeExpired]]) {
    const { change, values, data } = setup({ extra: { [TOKEN_URL]: { status, json: {} } } });
    change('sync', true);
    await settle();
    assert.equal(values.connection, text, String(status));
    assert.equal(data.size, 0);
  }
});

test('trop de demandes (429) : l’intervalle s’allonge', async () => {
  const { change, waits, values } = setup({ extra: { [TOKEN_URL]: [{ status: 429, json: {} }, { json: tokenReply }] } });
  change('sync', true);
  await settle();
  assert.deepEqual(waits, [5000, 10000]);
  assert.equal(values.connection, fr.connected);
});

test('Trakt injoignable pendant l’attente : abandon après plusieurs échecs, avec un message du plugin', async () => {
  const { change, values } = setup({ extra: { [TOKEN_URL]: { unreachable: true } } });
  change('sync', true);
  await settle();
  assert.equal(values.connection, fr.unreachable);
  const down = setup({ extra: { 'POST https://api.trakt.tv/oauth/device/code': { unreachable: true } } });
  down.change('sync', true);
  await settle();
  assert.equal(down.values.connection, fr.unreachable);
});

test('application refusée au moment du code : message de l’application', async () => {
  const { change, values } = setup({ extra: { 'POST https://api.trakt.tv/oauth/device/code': { status: 401, json: {} } } });
  change('sync', true);
  await settle();
  assert.equal(values.connection, fr.keyRefused);
});

test('activée sans application saisie : message, aucune requête', async () => {
  const { change, calls, values } = setup({ settings: { clientId: '', clientSecret: '' } });
  change('sync', true);
  await settle();
  assert.equal(values.connection, fr.noKey);
  assert.deepEqual(calls, []);
});

test('jetons déjà rangés : pas de nouveau code, compte déclaré relié', async () => {
  const stored = { tokens: { access: ACCESS, refresh: REFRESH, expires: fakeClock().now() + 90 * 24 * 3600 * 1000 } };
  const { calls, values } = setup({ settings: { sync: true }, stored });
  await settle();
  assert.equal(values.connection, fr.connected);
  assert.deepEqual(calls, []);
});

test('désactivation : attente abandonnée, jeton révoqué chez Trakt puis oublié, état effacé', async () => {
  const stored = { tokens: { access: ACCESS, refresh: REFRESH, expires: fakeClock().now() + 90 * 24 * 3600 * 1000 } };
  const { change, calls, data, values } = setup({ settings: { sync: true }, stored, extra: { 'POST https://api.trakt.tv/oauth/revoke': { json: {} } } });
  await settle();
  change('sync', false);
  await settle();
  const [revoke] = posts(calls, '/oauth/revoke');
  assert.deepEqual(revoke.body, { token: ACCESS, client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
  assert.equal(data.size, 0);
  assert.equal(values.connection, '');
  // Et plus rien ne part ensuite.
  const before = calls.length;
  await createMetadata(fakeContext().ctx).scrape({ name: 'Dune.2021.mkv' });
  assert.equal(calls.length, before);
});

test('désactivation sans compte relié : rien n’est envoyé à Trakt', async () => {
  const { change, calls } = setup({ settings: { sync: true }, extra: { [TOKEN_URL]: pending } });
  await settle();
  const before = calls.length;
  change('sync', false);
  await settle();
  assert.equal(calls.length, before);
  assert.equal(posts(calls, '/oauth/revoke').length, 0);
});

test('désactivée pendant l’attente du code : la connexion s’arrête', async () => {
  const env = setup({ extra: { [TOKEN_URL]: pending } });
  const original = env.ctx.http.request;
  let polls = 0;
  env.ctx.http.request = async (url, options) => {
    if (url.endsWith('/oauth/device/token') && ++polls === 2) env.change('sync', false);
    return original(url, options);
  };
  env.change('sync', true);
  await settle();
  assert.equal(polls, 2);
  assert.equal(env.values.connection, '');
});

test('jeton proche de l’expiration : renouvelé avant la lecture des titres vus', async () => {
  const stored = { tokens: { access: 'ancien', refresh: 'ancien-r', expires: fakeClock().now() + 3600 * 1000 } };
  const renewed = { json: { ...tokenReply, access_token: 'nouveau', refresh_token: 'nouveau-r', created_at: 1700000000, expires_in: 7889238 } };
  const { provider, calls, data } = setup({ settings: { sync: true }, stored, extra: { 'POST https://api.trakt.tv/oauth/token': renewed } });
  await settle();
  const list = await provider.candidates({ query: 'Dune' });
  assert.ok(list.some((c) => c.sub.includes(fr.watched)));
  const [refresh] = posts(calls, '/oauth/token');
  assert.deepEqual(refresh.body, { refresh_token: 'ancien-r', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: 'urn:ietf:wg:oauth:2.0:oob', grant_type: 'refresh_token' });
  assert.equal(data.get('tokens').access, 'nouveau');
  for (const c of calls.filter((x) => x.url.includes('/sync/'))) assert.equal(c.headers.authorization, 'Bearer nouveau');
});

test('renouvellement refusé : compte à relier de nouveau, jeton oublié, les candidats restent là sans marque', async () => {
  const stored = { tokens: { access: 'ancien', refresh: 'ancien-r', expires: fakeClock().now() + 3600 * 1000 } };
  const { provider, data, values } = setup({ settings: { sync: true }, stored, extra: { 'POST https://api.trakt.tv/oauth/token': { status: 401, json: {} } } });
  await settle();
  const list = await provider.candidates({ query: 'Dune' });
  assert.ok(list.length > 0 && list.every((c) => !c.sub.includes(fr.watched)));
  assert.equal(data.size, 0);
  assert.equal(values.connection, fr.reconnect);
});

test('application changée : jetons de l’ancienne oubliés, nouveau code demandé', async () => {
  const stored = { tokens: { access: ACCESS, refresh: REFRESH, expires: fakeClock().now() + 90 * 24 * 3600 * 1000 } };
  const { change, calls, data } = setup({ settings: { sync: true }, stored, extra: { [TOKEN_URL]: pending } });
  await settle();
  assert.equal(posts(calls, '/oauth/device/code').length, 0);
  change('clientId', 'autre-identifiant');
  await settle();
  assert.equal(data.has('tokens'), false);
  assert.equal(posts(calls, '/oauth/device/code').length, 1);
});
