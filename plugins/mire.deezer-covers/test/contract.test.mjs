// Contrat attendu par Mire : identifiant, contribution, hôtes, textes ; adresses des pochettes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { IMAGE_HOSTS, apiUrl, imageUrl } from '../src/client.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seuls les hôtes de Deezer, aucun réglage (ni clé) ni compte', () => {
  assert.equal(manifest.id, 'mire.deezer-covers');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.deezer.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'deezer-covers', main: 'src/metadata.mjs', kinds: ['album'] }]);
  assert.equal(manifest.settings, undefined);
});

test('la fabrique rend la contribution déclarée (id attendu par l’hôte)', () => {
  assert.equal(createMetadata(fakeContext().ctx).id, manifest.contributes.metadata[0].id);
});

test('textes : ceux du code sont ceux des catalogues i18n (section deezerCovers) ; la description dit : sans clé', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.deezerCovers, TEXT_CATALOGS[lang]);
  }
  assert.match(read('i18n/fr.json').messages.plugin.description, /Aucune clé/);
  assert.match(read('i18n/en.json').messages.plugin.description, /No key/);
});

test('adresses : paramètres vides omis ; pochettes en https sur un hôte déclaré seulement', () => {
  assert.equal(apiUrl('/search/album', { q: 'album:"X"', limit: 5, index: '', x: null }), 'https://api.deezer.com/search/album?q=album%3A%22X%22&limit=5');
  assert.equal(imageUrl('http://cdn-images.dzcdn.net/a.jpg'), 'https://cdn-images.dzcdn.net/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('//cdn-images.dzcdn.net/a.jpg'), null);
  assert.equal(imageUrl(undefined), null);
});
