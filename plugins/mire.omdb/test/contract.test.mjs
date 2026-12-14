// Contrat attendu par Mire : identifiant, contribution, réglages, hôtes, textes ; adresses et images du client OMDb.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, imageUrl, omdbUrl } from '../src/omdb.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seuls les hôtes d’OMDb, clé en réglage secret sans valeur par défaut', () => {
  assert.equal(manifest.id, 'mire.omdb');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['www.omdbapi.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'omdb', main: 'src/metadata.mjs', kinds: ['video'] }]);
  assert.deepEqual(manifest.settings, [{ key: 'key', type: 'secret' }]);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
  assert.equal(p.group, 'videos');
});

test('textes : ceux du code sont ceux des catalogues i18n (section omdb) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.omdb, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé OMDb/);
  assert.match(read('i18n/en.json').messages.plugin.description, /OMDb key/);
});

test('adresses : paramètres vides omis ; affiches en https sur un hôte déclaré seulement', () => {
  assert.equal(omdbUrl({ apikey: 'k', t: 'Le Destin', y: '', type: null, plot: 'full' }), 'https://www.omdbapi.com/?apikey=k&t=Le+Destin&plot=full');
  assert.equal(imageUrl('http://m.media-amazon.com/images/M/a.jpg'), 'https://m.media-amazon.com/images/M/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('N/A'), null);
  assert.equal(imageUrl(undefined), null);
});
