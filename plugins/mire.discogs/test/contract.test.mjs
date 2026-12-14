// Contrat attendu par Mire : identifiant, contribution, réglage secret, hôtes, textes ; adresses et pochettes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { IMAGE_HOSTS, apiUrl, imageUrl } from '../src/client.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seuls les hôtes de Discogs, le jeton est un réglage secret sans valeur par défaut', () => {
  assert.equal(manifest.id, 'mire.discogs');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.discogs.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'discogs', main: 'src/metadata.mjs', kinds: ['album'] }]);
  assert.deepEqual(manifest.settings, [{ key: 'token', type: 'secret' }]);
});

test('la fabrique rend la contribution déclarée (id attendu par l’hôte)', () => {
  assert.equal(createMetadata(fakeContext().ctx).id, manifest.contributes.metadata[0].id);
});

test('textes : ceux du code sont ceux des catalogues i18n (section discogs) ; le réglage et le jeton exigé sont dits', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.discogs, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'un jeton est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /jeton Discogs/);
  assert.match(read('i18n/en.json').messages.plugin.description, /Discogs token/);
});

test('adresses : paramètres vides omis ; pochettes en https sur un hôte déclaré seulement', () => {
  assert.equal(apiUrl('/database/search', { type: 'master', release_title: 'Un titre', artist: '', per_page: 5, x: null }), 'https://api.discogs.com/database/search?type=master&release_title=Un+titre&per_page=5');
  assert.equal(imageUrl('http://i.discogs.com/a.jpeg'), 'https://i.discogs.com/a.jpeg');
  assert.equal(imageUrl('https://st.discogs.com/spacer.gif'), null);
  assert.equal(imageUrl('https://i.discogs.com.exemple.org/a.jpeg'), null);
  assert.equal(imageUrl(undefined), null);
});
