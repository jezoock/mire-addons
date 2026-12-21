// La contribution construite (`dist/`, celle qui est publiée) : contrat `TvGuideProvider`, réponses relues comme le
// fait Mire (`readTvGuide`), téléchargement à part, guide gardé, échecs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { readTvGuide } from '@mire/plugin-sdk';
import createProvider, { TIMING } from '../dist/guide.mjs';
import { at, CHANNELS, fakeContext, fakeStorage, GUIDE_URL, guideBytes, NOW, settle } from './helpers.mjs';

const refs = CHANNELS.map((c) => c.ref);

function start(options = {}, clock = { now: NOW }) {
  const fake = fakeContext(options);
  const provider = createProvider(fake.ctx, { now: () => clock.now, wait: options.wait ?? 2000 });
  return { ...fake, provider, clock };
}

/** Réponse relue comme par Mire : rien n'est écarté. */
function titles(raw, now = NOW) {
  const read = readTvGuide(raw, refs, now);
  assert.deepEqual([read.failure, read.dropped], [null, 0]);
  return Object.fromEntries([...read.programmes].map(([ref, list]) => [ref, list.map((p) => p.title)]));
}

const ALL = { 0: ['Le journal & la météo', 'Film du soir été'], 1: ['Documentaire'], 2: ['Antenne libre'] };

/** Réponse retenue jusqu'à `release()`. */
function held() {
  let release;
  const promise = new Promise((resolve) => {
    release = () => resolve(guideBytes());
  });
  return { reply: () => promise, release: () => release() };
}

describe('programme des chaînes', () => {
  it('retrouve les chaînes par tvg-id puis par nom, et demande l’adresse en octets, bornée', async () => {
    const { provider, calls } = start({ reply: () => new Uint8Array(gzipSync(guideBytes())) });
    assert.equal(provider.id, 'xmltv');
    assert.deepEqual(provider.kinds, ['tv']);
    const raw = await provider.guide(CHANNELS);
    assert.deepEqual(titles(raw), ALL);
    assert.deepEqual(raw.channels[0].programmes[0], { title: 'Le journal & la météo', start: at(20), end: at(21, 30), description: 'Actualités <du jour> & prévisions.' });
    assert.deepEqual(calls, [{ url: GUIDE_URL, options: { responseType: 'bytes', timeout: 60000, maxBytes: 64 * 1024 * 1024 } }]);
  });

  it('ne retélécharge pas avant 12 heures ; ensuite, répond tout de suite et met à jour à part', async () => {
    const late = held();
    let first = true;
    const { provider, calls, clock } = start({ reply: () => (first ? guideBytes() : late.reply()) });
    await provider.guide(CHANNELS);
    first = false;
    clock.now = NOW + 3600 * 1000;
    await provider.guide(CHANNELS);
    assert.equal(calls.length, 1);
    const later = held();
    const long = start({ reply: () => (long.calls.length === 1 ? guideBytes() : later.reply()), wait: 60000 });
    await long.provider.guide(CHANNELS);
    long.clock.now = NOW + 30 * 60 * 1000 + TIMING.refresh;
    // Guide dépassé (plus rien à venir) : on attend le nouveau.
    const pending = long.provider.guide(CHANNELS);
    await settle();
    assert.equal(long.calls.length, 2);
    later.release();
    await pending;
  });

  it('guide encore utile mais ancien : la réponse n’attend pas le nouveau', async () => {
    const late = held();
    const fake = start({ reply: () => (fake.calls.length === 1 ? longGuide() : late.reply()), wait: 60000 });
    await fake.provider.guide(CHANNELS);
    fake.clock.now = NOW + TIMING.refresh + 1;
    assert.equal(titles(await fake.provider.guide(CHANNELS), fake.clock.now)[0][0], 'Longue émission');
    assert.equal(fake.calls.length, 2);
    late.release();
  });

  it('guide court : retéléchargé dès qu’il n’a plus rien à venir, sans attendre 12 heures', async () => {
    const { provider, calls, clock } = start();
    await provider.guide(CHANNELS);
    // Dernière émission gardée : minuit ; une minute après, il n'y a plus rien.
    clock.now = at(24, 1);
    await provider.guide(CHANNELS);
    assert.equal(calls.length, 2);
  });

  it('téléchargement trop long : « en cours » sans attendre, puis le programme à la demande suivante', async () => {
    const late = held();
    const { provider, calls } = start({ reply: late.reply, wait: 20 });
    assert.deepEqual(await provider.guide(CHANNELS), { failure: 'Le guide est en cours de téléchargement.' });
    assert.deepEqual(await provider.guide(CHANNELS), { failure: 'Le guide est en cours de téléchargement.' });
    assert.equal(calls.length, 1);
    late.release();
    await settle();
    assert.deepEqual(titles(await provider.guide(CHANNELS)), ALL);
  });

  it('sans adresse : rien n’est demandé', async () => {
    const { provider, calls } = start({ url: '' });
    assert.deepEqual(await provider.guide(CHANNELS), { failure: 'Aucune adresse de guide : saisissez-la dans les Réglages.' });
    assert.deepEqual(calls, []);
  });

  it('adresse changée : nouveau guide, celui de l’ancienne adresse n’est plus rendu', async () => {
    const late = held();
    const { provider, calls, set } = start({ reply: (url) => (url === GUIDE_URL ? late.reply() : { status: 404 }), wait: 20 });
    await provider.guide(CHANNELS);
    set('guide', 'https://autre.exemple.org/guide.xml');
    assert.match((await provider.guide(CHANNELS)).failure, /code 404/);
    late.release();
    await settle();
    assert.match((await provider.guide(CHANNELS)).failure, /code 404/);
    assert.equal(calls.length, 2);
  });
});

/** Guide dont une émission couvre largement le moment d'après le rafraîchissement. */
function longGuide() {
  const day = (h) => `20261222${h}0000 +0100`;
  return new TextEncoder().encode(`<tv><programme channel="France2.fr" start="20261221200000 +0100" stop="${day('15')}"><title>Longue émission</title></programme></tv>`);
}

describe('guide gardé', () => {
  it('est rendu au lancement suivant sans réseau ; l’adresse n’est pas écrite', async () => {
    const storage = fakeStorage();
    await start({ storage }).provider.guide(CHANNELS);
    await settle();
    assert.ok(!JSON.stringify([...storage.data]).includes('cle-personnelle'));
    const next = start({ storage, reply: () => assert.fail('pas de requête attendue') });
    assert.deepEqual(titles(await next.provider.guide(CHANNELS)), ALL);
    assert.deepEqual(next.calls, []);
  });

  it('d’une autre adresse ou abîmé : ignoré ; adresse vidée : effacé', async () => {
    const storage = fakeStorage();
    await start({ storage }).provider.guide(CHANNELS);
    await settle();
    const other = start({ storage: fakeStorage(new Map(storage.data)), url: 'https://autre.exemple.org/g.xml' });
    await other.provider.guide(CHANNELS);
    assert.equal(other.calls.length, 1);
    const broken = fakeStorage(new Map(storage.data).set('part0', 'abîmé'));
    const again = start({ storage: broken });
    assert.deepEqual(titles(await again.provider.guide(CHANNELS)), ALL);
    assert.equal(again.calls.length, 1);
    const emptied = start({ storage });
    emptied.set('guide', '');
    await settle();
    assert.deepEqual([...storage.data.keys()], []);
  });

  it('gros guide : écrit en morceaux dans les bornes de Mire, gardé en partie s’il dépasse, puis retéléchargé', async () => {
    const programme = (c) => Array.from({ length: 40 }, (_, i) => `<programme channel="c${c}" start="20261221${String(20 + (i % 4)).padStart(2, '0')}${String(i).padStart(2, '0')}00 +0100" stop="20261222120000 +0100"><title>${'é'.repeat(100)}</title><desc>${'à'.repeat(300)}</desc></programme>`).join('');
    const big = new TextEncoder().encode(`<tv>${Array.from({ length: 300 }, (_, c) => programme(c)).join('')}</tv>`);
    const storage = fakeStorage();
    const asked = [{ ref: '0', tvgId: 'c0', name: '' }];
    await start({ storage, reply: () => big }).provider.guide(asked);
    await settle();
    assert.equal(storage.data.get('meta').partial, true);
    assert.ok(storage.data.get('meta').parts > 1);
    const next = start({ storage, reply: () => big });
    await next.provider.guide(asked);
    assert.equal(next.calls.length, 1);
  });

  it('stockage plein : le guide reste servi', async () => {
    const storage = { ...fakeStorage(), set: async () => Promise.reject(new Error('storage full')) };
    const { provider, logs } = start({ storage });
    assert.deepEqual(titles(await provider.guide(CHANNELS)), ALL);
    await settle();
    assert.deepEqual(logs, ['Le guide n’a pas pu être gardé.']);
  });
});

describe('échecs', () => {
  const error = (code, message = `refus de ${GUIDE_URL}`) => Object.assign(new Error(message), { code });
  const cases = [
    [() => ({ status: 500 }), /code 500/],
    [() => error('http-error'), /injoignable/],
    [() => error('refused'), /autre site/],
    [() => error('too-large'), /trop gros/],
    [() => new TextEncoder().encode('<!DOCTYPE html><html></html>'), /XMLTV lisible/],
    [() => new TextEncoder().encode('<!DOCTYPE tv [<!ENTITY a "b">]><tv></tv>'), /par sécurité/],
    [() => new TextEncoder().encode('<tv></tv>'), /aucune émission à venir/],
  ];

  it('un échec est rendu, jamais levé, sans l’adresse dans le message ni le journal', async () => {
    for (const [reply, expected] of cases) {
      const { provider, logs, calls, clock } = start({ reply });
      const raw = await provider.guide(CHANNELS);
      assert.match(raw.failure, expected);
      assert.ok(!`${raw.failure}${logs}`.includes('cle-personnelle'));
      // Pas de nouvel essai immédiat.
      assert.match((await provider.guide(CHANNELS)).failure, expected);
      assert.equal(calls.length, 1);
      clock.now += TIMING.outdated;
      await provider.guide(CHANNELS);
      assert.equal(calls.length, 2);
    }
  });

  it('après un échec ou un guide vide, le guide précédent reste servi tant qu’il a des émissions à venir', async () => {
    for (const next of [() => error('http-error'), () => new TextEncoder().encode('<tv></tv>')]) {
      const fake = start({ reply: () => (fake.calls.length === 1 ? longGuide() : next()) });
      await fake.provider.guide(CHANNELS);
      fake.clock.now = NOW + TIMING.refresh + 1;
      await fake.provider.guide(CHANNELS);
      await settle();
      assert.equal(titles(await fake.provider.guide(CHANNELS), fake.clock.now)[0][0], 'Longue émission');
      assert.equal(fake.calls.length, 2);
    }
  });

  it('messages en anglais hors du français ; demande mal formée sans erreur', async () => {
    const { provider } = start({ url: '', locale: 'de' });
    assert.match((await provider.guide(CHANNELS)).failure, /No guide address/);
    assert.deepEqual(await start().provider.guide(null), { channels: [] });
  });
});
