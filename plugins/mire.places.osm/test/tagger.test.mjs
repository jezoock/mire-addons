import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createTagger, { PLACES_SETTING } from '../src/tagger.mjs';
import { LIMITS } from '../src/geocoder.mjs';
import { ENDPOINT, infosOf, placeOf, roundedPosition } from '../src/nominatim.mjs';
import { fakeContext, photo } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');
const tagger = (t, limits) => createTagger(t.ctx, { ...t.clock, ...(limits ? { limits: { ...LIMITS, ...limits } } : {}) });

test('manifeste : niveau code, un seul hôte, réglage désactivé par défaut, attend la position', () => {
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: [new URL(ENDPOINT).host] });
  assert.equal(new URL(ENDPOINT).protocol, 'https:');
  assert.deepEqual(manifest.settings, [{ key: PLACES_SETTING, type: 'toggle', default: false }]);
  assert.deepEqual(manifest.contributes.taggers[0].needs, ['latitude', 'longitude']);
  assert.deepEqual(manifest.dependencies, { 'mire.tags.exif': '^1.0.0' });
  assert.equal(createTagger(fakeContext().ctx).id, manifest.contributes.taggers[0].id);
});

test('textes : le réglage dit ce qui est envoyé et à qui, en français et en anglais', () => {
  for (const [lang, rounded] of [
    ['fr', /arrondie à environ 1 km/],
    ['en', /rounded to about 1 km/],
  ]) {
    const label = read(`i18n/${lang}.json`).messages.settings[PLACES_SETTING].label;
    assert.match(label, rounded);
    assert.match(label, /OpenStreetMap \(nominatim\.openstreetmap\.org\)/);
  }
});

test('désactivé : rien n’est lu ni envoyé', async () => {
  const t = fakeContext({ enabled: false });
  assert.equal(await tagger(t).compute(photo(48.8566, 2.3522)), null);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.reads, []);
});

test('seules des coordonnées arrondies partent, et rien de l’utilisateur', async () => {
  const t = fakeContext();
  assert.deepEqual(await tagger(t).compute(photo(48.856614, 2.352222)), { infos: { city: 'Paris', country: 'France' } });
  assert.equal(t.calls.length, 1);
  const url = new URL(t.calls[0].url);
  assert.equal(url.origin + url.pathname, ENDPOINT);
  assert.deepEqual(Object.fromEntries(url.searchParams), { format: 'jsonv2', lat: '48.86', lon: '2.35', zoom: '10', addressdetails: '1', namedetails: '1' });
  assert.deepEqual(t.calls[0].headers, { 'accept-language': '*' });
  assert.equal(t.calls[0].timeout, LIMITS.timeout);
});

test('arrondi et positions refusées', () => {
  assert.deepEqual(roundedPosition(-0.001, -30.0049), { lat: '0.00', lon: '-30.00' });
  for (const [lat, lon] of [[0, 0], [91, 0], [0, 181], [NaN, 2], ['48', '2'], [undefined, undefined]]) assert.equal(roundedPosition(lat, lon), null, `${lat},${lon}`);
});

test('pas une image, ou sans position : aucune demande', async () => {
  const t = fakeContext();
  const places = tagger(t);
  assert.equal(await places.compute(photo(48.8566, 2.3522, { tags: ['audio'] })), null);
  assert.equal(await places.compute(photo(undefined, undefined)), null);
  assert.equal(await places.compute(photo(0, 0)), null);
  assert.deepEqual(t.calls, []);
});

test('noms dans la langue de l’interface, choisis sur place', async () => {
  const names = async (locale, lat, lon) => (await tagger(fakeContext({ locale })).compute(photo(lat, lon)))?.infos;
  assert.deepEqual(await names('fr-FR', 51.5074, -0.1278), { city: 'Londres', country: 'Royaume-Uni' });
  assert.deepEqual(await names('en', 51.5074, -0.1278), { city: 'London', country: 'United Kingdom' });
  // Nom local dans un autre alphabet : traduit, sinon l'anglais.
  assert.deepEqual(await names('fr', 35.6595, 139.7005), { city: 'Arrondissement de Shibuya', country: 'Japon' });
  assert.deepEqual(await names('de', 35.6595, 139.7005), { city: 'Shibuya', country: 'Japan' });
  // Le lieu rendu n'est pas la ville (un district) : ses noms traduits ne sont pas pris pour elle.
  assert.deepEqual(await names('fr', 46.0001, 7.7501), { city: 'Zermatt', country: 'Suisse' });
});

test('désert ou pleine mer : le pays seul, ou rien ; la réponse est gardée', async () => {
  const t = fakeContext();
  const places = tagger(t);
  assert.deepEqual(await places.compute(photo(24, 10)), { infos: { country: 'Algérie' } });
  assert.equal(await places.compute(photo(0.001, -30)), null);
  assert.equal(await places.compute(photo(0.002, -30)), null);
  assert.equal(t.calls.length, 2);
});

test('une demande à la fois, une par seconde au plus ; un même carré n’est demandé qu’une fois', async () => {
  const t = fakeContext();
  const places = tagger(t);
  const results = await Promise.all([
    places.compute(photo(48.8566, 2.3522)),
    places.compute(photo(48.8601, 2.3479)),
    places.compute(photo(51.5074, -0.1278)),
    places.compute(photo(35.6595, 139.7005)),
  ]);
  assert.deepEqual(results.map((r) => r.infos.country), ['France', 'France', 'Royaume-Uni', 'Japon']);
  assert.deepEqual(t.calls.map((c) => c.at), [0, LIMITS.gap, 2 * LIMITS.gap]);
  assert.ok(LIMITS.gap >= 1000);
  // Lot de 16 demandes au délai maximal : sous les 120 s que Mire laisse à un lot.
  assert.ok(16 * Math.max(LIMITS.gap, LIMITS.timeout) < 120_000);
});

test('les réponses sont gardées d’un lancement à l’autre, sans demande ni position exacte', async () => {
  const first = fakeContext();
  await tagger(first).compute(photo(48.856614, 2.352222));
  assert.deepEqual(Object.keys(first.store.get('places').cells), ['48.86,2.35']);
  assert.doesNotMatch(JSON.stringify(first.store.get('places')), /48\.856|2\.352|photos|IMG_/);

  const second = fakeContext({ store: first.store, locale: 'en' });
  assert.deepEqual(await tagger(second).compute(photo(48.8571, 2.3519)), { infos: { city: 'Paris', country: 'France' } });
  assert.deepEqual(second.calls, []);
});

test('nombre de demandes borné par lancement ; les endroits gardés répondent toujours', async () => {
  const t = fakeContext();
  const places = tagger(t, { requests: 2 });
  assert.ok(await places.compute(photo(48.8566, 2.3522)));
  assert.ok(await places.compute(photo(51.5074, -0.1278)));
  assert.equal(await places.compute(photo(35.6595, 139.7005)), null);
  assert.ok(await places.compute(photo(48.8566, 2.3522)));
  assert.equal(t.calls.length, 2);
  assert.ok(Number.isFinite(LIMITS.requests));
});

test('nombre d’endroits gardés borné', async () => {
  const t = fakeContext();
  const places = tagger(t, { cells: 2 });
  for (const [lat, lon] of [[48.8566, 2.3522], [51.5074, -0.1278], [35.6595, 139.7005]]) await places.compute(photo(lat, lon));
  assert.deepEqual(Object.keys(t.store.get('places').cells), ['51.51,-0.13', '35.66,139.70']);
});

test('service en panne : plus de demande pendant un moment, rien de gardé, aucune position au journal', async () => {
  for (const failure of [{ unreachable: true }, { status: 503 }, { text: '<html>' }, { json: [1] }]) {
    let down = true;
    const t = fakeContext({ reply: () => (down ? failure : { json: { name: 'Paris', address: { city: 'Paris', country_code: 'fr' } } }) });
    const places = tagger(t);
    assert.equal(await places.compute(photo(48.8566, 2.3522)), null);
    assert.equal(await places.compute(photo(51.5074, -0.1278)), null);
    assert.equal(t.calls.length, 1, JSON.stringify(failure));
    assert.equal(t.store.size, 0);
    assert.doesNotMatch(t.logs.join('\n'), /48\.8|2\.35|lat=|https:/);
    down = false;
    t.clock.advance(LIMITS.pause);
    assert.ok(await places.compute(photo(48.8566, 2.3522)), JSON.stringify(failure));
  }
});

test('service qui refuse (403, 429) : plus de demande jusqu’au prochain lancement', async () => {
  for (const status of [403, 429]) {
    const t = fakeContext({ reply: () => ({ status }) });
    const places = tagger(t);
    assert.equal(await places.compute(photo(48.8566, 2.3522)), null);
    t.clock.advance(24 * 60 * 60 * 1000);
    assert.equal(await places.compute(photo(51.5074, -0.1278)), null);
    assert.equal(t.calls.length, 1);
  }
});

test('réglage désactivé pendant l’attente : la demande suivante ne part pas', async () => {
  const t = fakeContext();
  const places = createTagger(t.ctx, {
    now: t.clock.now,
    sleep: async (ms) => {
      t.settings.findPlaces = false;
      t.clock.advance(ms);
    },
  });
  const results = await Promise.all([places.compute(photo(48.8566, 2.3522)), places.compute(photo(51.5074, -0.1278))]);
  assert.equal(results[1], null);
  assert.equal(t.calls.length, 1);
});

test('réponses inattendues : texte nettoyé et borné, stockage en panne sans erreur', async () => {
  assert.equal(placeOf(null), null);
  assert.equal(placeOf({}), null);
  const place = placeOf({ name: 'x', address: { city: `A\u0000\u202eB${'c'.repeat(300)}`, country_code: 'zzz', country: 12 } });
  assert.equal(place.city.length, 100);
  assert.ok(place.city.startsWith('A B'));
  assert.deepEqual(Object.keys(place), ['city']);
  assert.equal(infosOf({}, 'fr'), null);

  const t = fakeContext();
  t.ctx.storage.get = async () => {
    throw new Error('disque');
  };
  t.ctx.storage.set = async () => {
    throw new Error('disque');
  };
  assert.deepEqual(await tagger(t).compute(photo(48.8566, 2.3522)), { infos: { city: 'Paris', country: 'France' } });
});
