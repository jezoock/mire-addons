// Contrat attendu par Mire : identifiant, contribution, réglage secret, hôtes, textes ; adresses et pochettes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { IMAGE_HOSTS, imageUrl, lastfmUrl, summaryLanguage } from '../src/client.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seuls les hôtes de Last.fm, la clé est un réglage secret sans valeur par défaut', () => {
  assert.equal(manifest.id, 'mire.lastfm');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['ws.audioscrobbler.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'lastfm', main: 'src/metadata.mjs', kinds: ['album'] }]);
  assert.deepEqual(manifest.settings, [{ key: 'key', type: 'secret' }]);
});

test('la fabrique rend la contribution déclarée (id attendu par l’hôte)', () => {
  assert.equal(createMetadata(fakeContext().ctx).id, manifest.contributes.metadata[0].id);
});

test('textes : ceux du code sont ceux des catalogues i18n (section lastfm) ; le réglage et la clé exigée sont dits', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.lastfm, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé d’API Last\.fm/);
  assert.match(read('i18n/en.json').messages.plugin.description, /Last\.fm API key/);
});

test('adresses : paramètres vides omis, clé et format en dernier ; pochettes en https sur un hôte déclaré, pas la pochette vide', () => {
  assert.equal(lastfmUrl('album.search', { album: 'Un titre', limit: 5, artist: '', x: null }, 'K'), 'https://ws.audioscrobbler.com/2.0/?method=album.search&album=Un+titre&limit=5&api_key=K&format=json');
  assert.equal(imageUrl('http://lastfm.freetls.fastly.net/i/u/300x300/a.png'), 'https://lastfm.freetls.fastly.net/i/u/300x300/a.png');
  assert.equal(imageUrl('https://exemple.org/a.png'), null);
  assert.equal(imageUrl('https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png'), null);
  assert.equal(imageUrl(undefined), null);
});

test('langue des résumés : deux lettres de la langue de l’interface, sinon anglais', () => {
  assert.equal(summaryLanguage('fr-BE'), 'fr');
  assert.equal(summaryLanguage('EN_us'), 'en');
  assert.equal(summaryLanguage(''), 'en');
  assert.equal(summaryLanguage('!!'), 'en');
});
