// Contrat attendu par Mire : identifiant, contribution, réglages, hôtes, textes ; adresses et langues du client TheTVDB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, imageUrl, metadataLanguage, tvdbUrl } from '../src/tvdb.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seuls les hôtes de TheTVDB, clé et PIN en réglages secrets', () => {
  assert.equal(manifest.id, 'mire.tvdb');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api4.thetvdb.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'tvdb', main: 'src/metadata.mjs', kinds: ['video'] }]);
  const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
  assert.deepEqual(Object.keys(byKey), ['key', 'pin', 'language']);
  assert.equal(byKey.key.type, 'secret');
  assert.equal(byKey.pin.type, 'secret');
  assert.equal(byKey.language.default, 'auto');
  // Aucune clé dans le dépôt : aucun réglage secret n'a de valeur par défaut.
  assert.equal(byKey.key.default, undefined);
  assert.equal(byKey.pin.default, undefined);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
});

test('textes : ceux du code sont ceux des catalogues i18n (section tvdb) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.tvdb, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé d’API TheTVDB/);
  assert.match(read('i18n/en.json').messages.plugin.description, /TheTVDB API key/);
});

test('adresses : paramètres vides omis ; images en https sur un hôte déclaré seulement', () => {
  assert.equal(tvdbUrl('/search', { query: 'Le Destin', type: 'series', limit: 10, year: '', x: null }), 'https://api4.thetvdb.com/v4/search?query=Le+Destin&type=series&limit=10');
  assert.equal(imageUrl('http://artworks.thetvdb.com/a.jpg'), 'https://artworks.thetvdb.com/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('/banners/a.jpg'), null);
  assert.equal(imageUrl(undefined), null);
});

test('langue des fiches (trois lettres) : réglage fixé, sinon langue de l’interface ; inconnue → anglais', () => {
  assert.equal(metadataLanguage('auto', 'fr'), 'fra');
  assert.equal(metadataLanguage(undefined, 'fr-BE'), 'fra');
  assert.equal(metadataLanguage('', 'en-US'), 'eng');
  assert.equal(metadataLanguage(' DEU ', 'fr'), 'deu');
  assert.equal(metadataLanguage('pt-BR', 'fr'), 'por');
  assert.equal(metadataLanguage('auto', 'xx'), 'eng');
  assert.equal(metadataLanguage('auto', '!!'), 'eng');
});
